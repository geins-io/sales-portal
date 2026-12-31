// Kept free of OpenTelemetry SDK imports: the plugin and `logger.ts` read it on
// every start, and the SDK (`server/otel/sdk.ts`) is only loaded when export is on.

const ENDPOINT_VARIABLES = [
  'OTEL_EXPORTER_OTLP_ENDPOINT',
  'OTEL_EXPORTER_OTLP_LOGS_ENDPOINT',
  'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT',
  'OTEL_EXPORTER_OTLP_METRICS_ENDPOINT',
] as const;

/**
 * OTLP export is on when an endpoint is set. In Litium Cloud the platform sets
 * one (a collector next to the app); Azure, Vercel and local runs set none and
 * the SDK is never loaded.
 */
export function isOtelExportEnabled(): boolean {
  if (process.env.OTEL_SDK_DISABLED?.trim().toLowerCase() === 'true') {
    return false;
  }
  return ENDPOINT_VARIABLES.some((name) => !!process.env[name]?.trim());
}

/** Whether `OTEL_{signal}_EXPORTER` turns a signal off (`none`). */
export function isOtelSignalOff(
  signal: 'LOGS' | 'TRACES' | 'METRICS',
): boolean {
  return (
    process.env[`OTEL_${signal}_EXPORTER`]
      ?.split(',')
      .some((name) => name.trim().toLowerCase() === 'none') ?? false
  );
}

// On globalThis, like the OpenTelemetry API's own globals: the SDK sets it from
// a lazily loaded chunk, and it must be the flag `logger.ts` reads even if the
// two end up with separate copies of this module.
const LOG_EXPORT_ACTIVE = Symbol.for('sales-portal.otel.log-export-active');

type OtelGlobal = typeof globalThis & { [LOG_EXPORT_ACTIVE]?: boolean };

/** Whether the running SDK exports logs; `logger.ts` emits to it instead of printing. */
export function isOtelLogExportActive(): boolean {
  return (globalThis as OtelGlobal)[LOG_EXPORT_ACTIVE] === true;
}

/** Set by the SDK when it starts and stops. */
export function setOtelLogExportActive(active: boolean): void {
  (globalThis as OtelGlobal)[LOG_EXPORT_ACTIVE] = active;
}
