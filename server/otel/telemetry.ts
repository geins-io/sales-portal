import util from 'node:util';
import {
  context,
  metrics,
  propagation,
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  trace,
  type Attributes,
  type Context,
  type Span,
} from '@opentelemetry/api';
import {
  logs,
  SeverityNumber,
  type LogAttributes,
  type Logger as OtelLogger,
} from '@opentelemetry/api-logs';
import { suppressTracing } from '@opentelemetry/core';
import { getRequestHost, getRequestProtocol, type H3Event } from 'h3';
import {
  isOtelLogExportActive,
  isOtelMetricExportActive,
  isOtelTraceExportActive,
  shutdownOtel,
  startOtel,
} from './sdk';
import { maskQuery } from '../utils/telemetry-url';

type ConsoleMethod = 'trace' | 'debug' | 'info' | 'log' | 'warn' | 'error';

const CONSOLE_SEVERITY: Record<ConsoleMethod, [SeverityNumber, string]> = {
  trace: [SeverityNumber.TRACE, 'TRACE'],
  debug: [SeverityNumber.DEBUG, 'DEBUG'],
  info: [SeverityNumber.INFO, 'INFO'],
  log: [SeverityNumber.INFO, 'INFO'],
  warn: [SeverityNumber.WARN, 'WARN'],
  error: [SeverityNumber.ERROR, 'ERROR'],
};

// Also printed, so they reach `kubectl logs` when the collector is down.
const PRINTED_METHODS = new Set<ConsoleMethod>(['warn', 'error']);

const HTTP_METHODS = new Set([
  'CONNECT',
  'DELETE',
  'GET',
  'HEAD',
  'OPTIONS',
  'PATCH',
  'POST',
  'PUT',
  'TRACE',
]);

// The semconv-recommended boundaries for http.server.request.duration.
const DURATION_BUCKETS = [
  0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10,
];

// Static files and the health probe: frequent, and telling nothing. The same
// paths `01.request-logging` leaves out.
const UNTRACED_PREFIXES = ['/_nuxt/'];
const UNTRACED_PATHS = new Set(['/api/health', '/favicon.ico', '/robots.txt']);

function isUntraced(path: string): boolean {
  return (
    UNTRACED_PATHS.has(path) ||
    UNTRACED_PREFIXES.some((prefix) => path.startsWith(prefix))
  );
}

function formatArgs(args: unknown[]): string {
  return args
    .map((arg) =>
      typeof arg === 'object' && arg !== null
        ? util.inspect(arg, { depth: 5, colors: false })
        : util.stripVTControlCharacters(String(arg)),
    )
    .join(' ');
}

function exceptionAttributes(args: unknown[]): LogAttributes {
  const error = args.find((arg): arg is Error => arg instanceof Error);
  if (!error) return {};
  const attributes: LogAttributes = {
    'exception.type': error.name,
    'exception.message': error.message,
  };
  if (error.stack) attributes['exception.stacktrace'] = error.stack;
  return attributes;
}

function forward(
  logger: OtelLogger,
  method: ConsoleMethod,
  original: (...args: unknown[]) => void,
) {
  const [severityNumber, severityText] = CONSOLE_SEVERITY[method];
  const print = PRINTED_METHODS.has(method);
  // The SDK logger stamps each record with the active span, so a line logged
  // while a request is handled carries its trace and span id.
  return (...args: unknown[]): void => {
    logger.emit({
      severityNumber,
      severityText,
      body: formatArgs(args),
      attributes: exceptionAttributes(args),
    });
    if (print) original(...args);
  };
}

interface RequestTelemetry {
  span: Span;
  context: Context;
  method: string;
  startedAt: number;
  error?: unknown;
}

/** The request side of the telemetry, called by the plugin's hooks. */
export interface Telemetry {
  handle(event: H3Event, handler: (event: H3Event) => unknown): unknown;
  onError<T>(
    error: unknown,
    event: H3Event,
    onError: (error: never, event: H3Event) => T,
  ): T;
  recordError(event: H3Event, error: unknown): void;
  endRequest(event: H3Event): void;
  close(): Promise<void>;
}

/**
 * Starts the SDK (`sdk.ts`) and the telemetry on top of it:
 * - a SERVER span per request, named by the matched route, with outgoing
 *   `fetch` calls (undici) as children, except for static files and the
 *   health probe;
 * - `http.server.request.duration` plus the Node runtime metrics;
 * - every `console.*` call, ours and our dependencies' (Nuxt, Sentry, ...), as
 *   a log record; warnings and errors are printed as well. `logger.ts` emits
 *   its own records. `process.stdout`/`stderr` are left alone, so a crash on
 *   startup still reaches the container console.
 */
export function startTelemetry(): Telemetry | undefined {
  if (!startOtel()) return undefined;

  const tracer = trace.getTracer('sales-portal');
  const requestDuration = metrics
    .getMeter('sales-portal')
    .createHistogram('http.server.request.duration', {
      description: 'Duration of HTTP server requests.',
      unit: 's',
      advice: { explicitBucketBoundaries: DURATION_BUCKETS },
    });
  const requests = new WeakMap<H3Event, RequestTelemetry>();
  // With traces and metrics both `none` the spans and the histogram would be no-ops.
  const recordsRequests =
    isOtelTraceExportActive() || isOtelMetricExportActive();

  function startRequest(event: H3Event, path: string): RequestTelemetry {
    const rawMethod = event.method.toUpperCase();
    const method = HTTP_METHODS.has(rawMethod) ? rawMethod : '_OTHER';
    const attributes: Attributes = {
      'http.request.method': method,
      'url.path': path,
      'network.protocol.version': event.node.req.httpVersion,
    };
    const queryStart = event.path.indexOf('?');
    if (queryStart !== -1 && queryStart < event.path.length - 1) {
      attributes['url.query'] = maskQuery(event.path.slice(queryStart + 1));
    }
    if (method === '_OTHER') {
      attributes['http.request.method_original'] = rawMethod;
    }
    const userAgent = event.node.req.headers['user-agent'];
    if (userAgent) attributes['user_agent.original'] = userAgent;

    const parent = propagation.extract(ROOT_CONTEXT, event.node.req.headers);
    const span = tracer.startSpan(
      method,
      { kind: SpanKind.SERVER, attributes },
      parent,
    );
    const telemetry: RequestTelemetry = {
      span,
      context: trace.setSpan(parent, span),
      method,
      startedAt: performance.now(),
    };
    requests.set(event, telemetry);
    // An aborted request never reaches afterResponse.
    event.node.res.once('close', () => endRequest(event));
    return telemetry;
  }

  function endRequest(event: H3Event) {
    const telemetry = requests.get(event);
    if (!telemetry) return;
    requests.delete(event);

    const { span, method, error } = telemetry;
    const status = event.node.res.statusCode;
    // The API routes are file routes, and the catch-alls (`/api/**`, which
    // answers 404, and the page renderer `/**`) keep their pattern, so route
    // names stay few whatever path a client sends.
    const route: unknown = event.context.matchedRoute?.path;
    // Read here, not at the start: in Litium Cloud `00.litium-cloud-proxy`
    // rewrites the host and scheme in a `request` hook, which runs inside the
    // wrapped handler.
    const host = getRequestHost(event, { xForwardedHost: true });
    const attributes: Attributes = {
      'http.request.method': method,
      'url.scheme': getRequestProtocol(event),
      'http.response.status_code': status,
    };
    if (typeof route === 'string') {
      attributes['http.route'] = route;
      span.updateName(`${method} ${route}`);
    }
    // Per semconv a 4xx is the client's fault and leaves a server span unset.
    if (status >= 500) {
      attributes['error.type'] =
        error instanceof Error ? error.name : String(status);
      if (error instanceof Error) span.recordException(error);
      span.setStatus({ code: SpanStatusCode.ERROR });
    }
    span.setAttributes({
      ...attributes,
      'server.address': host.replace(/:\d+$/, ''),
    });
    span.end();
    requestDuration.record(
      (performance.now() - telemetry.startedAt) / 1000,
      attributes,
    );
  }

  const methods = Object.keys(CONSOLE_SEVERITY) as ConsoleMethod[];
  const originals = new Map(methods.map((m) => [m, console[m]] as const));
  if (isOtelLogExportActive()) {
    const otelLogger = logs.getLogger('console');
    for (const [method, original] of originals) {
      console[method] = forward(otelLogger, method, original);
    }
  }

  return {
    handle(event, handler) {
      if (!recordsRequests) return handler(event);
      const path = event.path.split('?')[0] ?? '/';
      // Nor are the fetch calls such a request makes.
      if (isUntraced(path)) {
        return context.with(suppressTracing(context.active()), () =>
          handler(event),
        );
      }
      return context.with(startRequest(event, path).context, () =>
        handler(event),
      );
    },
    // Nitro's error handler logs outside the handler, so its log records need
    // the request's context set again.
    onError(error, event, onError) {
      const telemetry = requests.get(event);
      if (!telemetry) return onError(error as never, event);
      return context.with(telemetry.context, () =>
        onError(error as never, event),
      );
    },
    recordError(event, error) {
      const telemetry = requests.get(event);
      if (telemetry) telemetry.error = error;
    },
    endRequest,
    async close() {
      for (const [method, original] of originals) console[method] = original;
      await shutdownOtel();
    },
  };
}
