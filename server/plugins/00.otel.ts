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
import { getRequestHost, getRequestProtocol, type H3Event } from 'h3';
import {
  isOtelLogExportActive,
  isOtelMetricExportActive,
  isOtelTraceExportActive,
  shutdownOtel,
  startOtel,
} from '../utils/otel';

type ConsoleMethod = 'trace' | 'debug' | 'info' | 'log' | 'warn' | 'error';

const CONSOLE_SEVERITY: Record<ConsoleMethod, [SeverityNumber, string]> = {
  trace: [SeverityNumber.TRACE, 'TRACE'],
  debug: [SeverityNumber.DEBUG, 'DEBUG'],
  info: [SeverityNumber.INFO, 'INFO'],
  log: [SeverityNumber.INFO, 'INFO'],
  warn: [SeverityNumber.WARN, 'WARN'],
  error: [SeverityNumber.ERROR, 'ERROR'],
};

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
  severityNumber: SeverityNumber,
  severityText: string,
) {
  // The SDK logger stamps each record with the active span, so a line logged
  // while a request is handled carries its trace and span id.
  return (...args: unknown[]): void => {
    logger.emit({
      severityNumber,
      severityText,
      body: formatArgs(args),
      attributes: exceptionAttributes(args),
    });
  };
}

interface RequestTelemetry {
  span: Span;
  context: Context;
  method: string;
  startedAt: number;
  error?: unknown;
}

/**
 * With an OTLP endpoint set (`utils/otel.ts`), the server exports traces,
 * metrics and logs:
 * - a SERVER span per request, with outgoing `fetch` calls (undici) as children;
 * - `http.server.request.duration` plus the Node runtime metrics;
 * - every `console.*` call, ours and our dependencies' (Nuxt, Sentry, ...), as
 *   a log record instead of console output; `logger.ts` emits its own records.
 *   `process.stdout`/`stderr` are left alone, so anything logged before this
 *   plugin runs, and a crash on startup, still reach the container console.
 *
 * On `close` (SIGTERM/SIGINT) the console is restored and pending telemetry is
 * flushed before the process exits. Without an endpoint nothing is started.
 */
export default defineNitroPlugin((nitroApp) => {
  if (!startOtel()) return;

  const tracer = trace.getTracer('sales-portal');
  const requestDuration = metrics
    .getMeter('sales-portal')
    .createHistogram('http.server.request.duration', {
      description: 'Duration of HTTP server requests.',
      unit: 's',
      advice: { explicitBucketBoundaries: DURATION_BUCKETS },
    });
  const requests = new WeakMap<H3Event, RequestTelemetry>();

  function startRequest(event: H3Event): RequestTelemetry {
    const rawMethod = event.method.toUpperCase();
    const method = HTTP_METHODS.has(rawMethod) ? rawMethod : '_OTHER';
    const attributes: Attributes = {
      'http.request.method': method,
      'url.path': event.path.split('?')[0],
      'network.protocol.version': event.node.req.httpVersion,
    };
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

  installRequestTelemetry();

  function installRequestTelemetry() {
    // With traces and metrics both `none` the spans and the histogram would be no-ops.
    if (!isOtelTraceExportActive() && !isOtelMetricExportActive()) return;

    // A `request` hook can't make the span current for the handler: hookable
    // calls it in a promise callback, so its context ends with the hook. Nitro
    // wraps `h3App.handler` the same way for its own async context; h3's node
    // listener reads `app.handler` and `app.options.onError` per request.
    const h3App = nitroApp.h3App;
    const handler = h3App.handler;
    h3App.handler = (event) =>
      context.with(startRequest(event).context, () => handler(event));

    // Errors are logged by Nitro's error handler, outside the wrapped handler.
    const onError = h3App.options.onError;
    if (onError) {
      h3App.options.onError = (error, event) => {
        const telemetry = requests.get(event);
        if (!telemetry) return onError(error, event);
        return context.with(telemetry.context, () => onError(error, event));
      };
    }

    nitroApp.hooks.hook('error', (error, { event }) => {
      const telemetry = event && requests.get(event);
      if (telemetry) telemetry.error = error;
    });
    nitroApp.hooks.hook('afterResponse', (event) => endRequest(event));
  }

  const methods = Object.keys(CONSOLE_SEVERITY) as ConsoleMethod[];
  const originals = new Map(methods.map((m) => [m, console[m]] as const));
  if (isOtelLogExportActive()) {
    const otelLogger = logs.getLogger('console');
    for (const method of methods) {
      const [severityNumber, severityText] = CONSOLE_SEVERITY[method];
      console[method] = forward(otelLogger, severityNumber, severityText);
    }
  }

  nitroApp.hooks.hook('close', async () => {
    for (const [method, original] of originals) console[method] = original;
    await shutdownOtel();
  });
});
