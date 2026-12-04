import pino from 'pino';
import { BatchCapture } from '../batch/context.js';

export type Logger = pino.Logger;

/** True for `logger.error({ error }, …)` about a tool that approve_batch stopped on purpose to describe it. */
function isBatchCapture(first: unknown): boolean {
  return typeof first === 'object' && first !== null && (first as { error?: unknown }).error instanceof BatchCapture;
}

/**
 * @param destination where the JSON lines go (tests); stderr by default
 */
export function createLogger(level: string = 'info', destination: pino.DestinationStream = pino.destination(2)): Logger {
  return pino(
    {
      name: 'mcp-twake-mail',
      level,
      hooks: {
        // The tools catch every error and log it: approve_batch stopping one is not an error
        logMethod(args, method, levelValue) {
          if (levelValue >= 50 && isBatchCapture(args[0])) {
            this.debug(...(args as Parameters<pino.LogFn>));
            return;
          }
          method.apply(this, args);
        },
      },
    },
    destination // CRITICAL: fd 2 = stderr by default. NEVER use stdout.
  );
}
