import { isOtelExportEnabled } from '../utils/otel-env';
import type { Telemetry } from '../otel/telemetry';

/**
 * With an OTLP endpoint set (`utils/otel-env.ts`), exports logs, traces and
 * metrics (`otel/telemetry.ts`). The SDK is imported only then, so Azure,
 * Vercel and local runs never load it.
 *
 * On `close` (SIGTERM/SIGINT) the console is restored and pending telemetry is
 * flushed before the process exits.
 */
export default defineNitroPlugin((nitroApp) => {
  if (!isOtelExportEnabled()) return;

  let telemetry: Telemetry | undefined;
  // Nitro doesn't wait for an async plugin, so requests wait for it below.
  const started = import('../otel/telemetry')
    .then(({ startTelemetry }) => {
      telemetry = startTelemetry();
    })
    .catch((error: unknown) => {
      console.error('OpenTelemetry did not start:', error);
    });

  // A `request` hook can't make the span current for the handler: hookable
  // calls it in a promise callback, so its context ends with the hook. Nitro
  // wraps `h3App.handler` the same way for its own async context; h3's node
  // listener reads `app.handler` and `app.options.onError` per request.
  const h3App = nitroApp.h3App;
  const handler = h3App.handler;
  h3App.handler = async (event) => {
    if (!telemetry) await started;
    return telemetry ? telemetry.handle(event, handler) : handler(event);
  };

  const onError = h3App.options.onError;
  if (onError) {
    h3App.options.onError = (error, event) =>
      telemetry
        ? telemetry.onError(error, event, onError)
        : onError(error, event);
  }

  nitroApp.hooks.hook('error', (error, { event }) => {
    if (event) telemetry?.recordError(event, error);
  });
  nitroApp.hooks.hook('afterResponse', (event) => telemetry?.endRequest(event));
  nitroApp.hooks.hook('close', async () => {
    await started;
    await telemetry?.close();
  });
});
