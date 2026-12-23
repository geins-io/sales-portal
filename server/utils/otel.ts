/**
 * OpenTelemetry export (Litium Cloud).
 *
 * When an OTLP endpoint is configured (in Litium Cloud the platform sets one,
 * a collector next to the app), the NodeSDK exports traces, metrics and logs.
 * `plugins/00.otel.ts` starts it; `logger.ts` emits under the `app` scope.
 * Without an endpoint (Azure, Vercel, local) nothing is started.
 */

import {
  context,
  diag,
  DiagConsoleLogger,
  DiagLogLevel,
  metrics,
  propagation,
  ProxyTracerProvider,
  trace,
  type TracerProvider,
} from '@opentelemetry/api';
import { logs } from '@opentelemetry/api-logs';
import { RuntimeNodeInstrumentation } from '@opentelemetry/instrumentation-runtime-node';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import { NodeSDK, type NodeSDKConfiguration } from '@opentelemetry/sdk-node';

const ENDPOINT_VARIABLES = [
  'OTEL_EXPORTER_OTLP_ENDPOINT',
  'OTEL_EXPORTER_OTLP_LOGS_ENDPOINT',
  'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT',
  'OTEL_EXPORTER_OTLP_METRICS_ENDPOINT',
] as const;

/** OTLP export is on when an endpoint is set and `OTEL_SDK_DISABLED` is not `true`. */
export function isOtelExportEnabled(): boolean {
  if (process.env.OTEL_SDK_DISABLED?.trim().toLowerCase() === 'true') {
    return false;
  }
  return ENDPOINT_VARIABLES.some((name) => !!process.env[name]?.trim());
}

let sdk: NodeSDK | undefined;
let instrumentations: (UndiciInstrumentation | RuntimeNodeInstrumentation)[] =
  [];
let logsExported = false;
let tracesExported = false;
let metricsExported = false;

// The API hands out the same proxy before and after registration; only its delegate changes.
function tracerProvider(): TracerProvider {
  const provider = trace.getTracerProvider();
  return provider instanceof ProxyTracerProvider
    ? provider.getDelegate()
    : provider;
}

function exporterOff(signal: 'LOGS' | 'TRACES' | 'METRICS'): boolean {
  return (
    process.env[`OTEL_${signal}_EXPORTER`]?.trim().toLowerCase() === 'none'
  );
}

/**
 * Sentry (when NUXT_SENTRY_DSN is set) is imported first and registers the
 * OpenTelemetry globals with its own, older API version; the API then refuses
 * the NodeSDK's registrations, so those signals export nothing.
 */
function warnIfSentryHoldsTheGlobals(): void {
  if (!process.env.NUXT_SENTRY_DSN) return;
  const refused = [
    !logsExported && !exporterOff('LOGS') && 'logs',
    !tracesExported && !exporterOff('TRACES') && 'traces',
    !metricsExported && !exporterOff('METRICS') && 'metrics',
  ].filter(Boolean);
  if (refused.length === 0) return;
  // Not diag: its logger is one of the globals Sentry's API version holds.
  console.warn(
    `OTLP export of ${refused.join(', ')} is off: Sentry (NUXT_SENTRY_DSN) ` +
      'already registered the OpenTelemetry globals. Unset NUXT_SENTRY_DSN ' +
      'or the OTLP endpoint.',
  );
}

/**
 * Starts the NodeSDK once, when export is enabled. Exporters, protocol,
 * sampler and resource detectors come from the `OTEL_*` variables (sdk-node
 * reads them); `config` overrides them, which only the tests do.
 *
 * @returns whether the SDK is running
 */
export function startOtel(config: Partial<NodeSDKConfiguration> = {}): boolean {
  if (sdk) return true;
  if (!isOtelExportEnabled()) return false;

  // NodeSDK only installs a diag logger when OTEL_LOG_LEVEL is set, which leaves
  // failed exports silent. DiagConsoleLogger keeps the console methods from
  // before ours replace them, so it prints instead of feeding the log export.
  if (!process.env.OTEL_LOG_LEVEL) {
    diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.WARN);
  }

  // No preload is possible, so nothing patches modules on import: undici is
  // traced through its diagnostics channels, which need no patching.
  instrumentations = [
    new UndiciInstrumentation(),
    new RuntimeNodeInstrumentation(),
  ];
  const noLoggerProvider = logs.getLoggerProvider();
  const noTracerProvider = tracerProvider();
  const noMeterProvider = metrics.getMeterProvider();
  sdk = new NodeSDK({ instrumentations, ...config });
  sdk.start();
  logsExported = logs.getLoggerProvider() !== noLoggerProvider;
  tracesExported = tracerProvider() !== noTracerProvider;
  metricsExported = metrics.getMeterProvider() !== noMeterProvider;
  // sdk-node registers the propagator even without a tracer provider, which
  // would pass an incoming traceparent on to the upstream APIs untraced.
  if (!tracesExported) propagation.disable();
  warnIfSentryHoldsTheGlobals();
  return true;
}

/** Whether the running SDK exports logs (`OTEL_LOGS_EXPORTER=none` turns them off). */
export function isOtelLogExportActive(): boolean {
  return !!sdk && logsExported;
}

/** Whether the running SDK exports traces (`OTEL_TRACES_EXPORTER=none` turns them off). */
export function isOtelTraceExportActive(): boolean {
  return !!sdk && tracesExported;
}

/** Whether the running SDK exports metrics (`OTEL_METRICS_EXPORTER=none` turns them off). */
export function isOtelMetricExportActive(): boolean {
  return !!sdk && metricsExported;
}

/** Flushes pending telemetry, stops the SDK and unregisters its globals. */
export async function shutdownOtel(): Promise<void> {
  const current = sdk;
  if (!current) return;
  sdk = undefined;
  logsExported = false;
  tracesExported = false;
  metricsExported = false;
  for (const instrumentation of instrumentations) instrumentation.disable();
  instrumentations = [];
  try {
    await current.shutdown();
  } finally {
    // NodeSDK.shutdown leaves its providers registered, and the API refuses a
    // second registration, so a later start would be a no-op.
    trace.disable();
    logs.disable();
    metrics.disable();
    propagation.disable();
    context.disable();
  }
}
