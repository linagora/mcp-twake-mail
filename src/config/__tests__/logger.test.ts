import { describe, it, expect } from 'vitest';
import { createLogger } from '../logger.js';
import { BatchCapture } from '../../batch/context.js';

describe('createLogger', () => {
  it('should create a pino logger instance', () => {
    const logger = createLogger('info');

    // Verify it's a valid logger with expected methods
    expect(logger).toHaveProperty('info');
    expect(logger).toHaveProperty('error');
    expect(logger).toHaveProperty('warn');
    expect(logger).toHaveProperty('debug');
    expect(logger).toHaveProperty('trace');
    expect(logger).toHaveProperty('fatal');
  });

  it('should use the provided log level', () => {
    const logger = createLogger('debug');

    expect(logger.level).toBe('debug');
  });

  it('should default to info level', () => {
    const logger = createLogger();

    expect(logger.level).toBe('info');
  });

  it('should have mcp-twake-mail as name', () => {
    const logger = createLogger();

    // Pino logger has bindings for the name
    expect(logger.bindings()).toHaveProperty('name', 'mcp-twake-mail');
  });
});

describe('createLogger and approve_batch captures', () => {
  /** A logger writing its JSON lines into an array. */
  function capturing(level: string) {
    const lines: Array<{ level: number; msg: string }> = [];
    const logger = createLogger(level, { write: (line: string) => lines.push(JSON.parse(line)) });
    return { logger, lines };
  }

  it('logs a tool stopped by approve_batch at debug, not as an error', () => {
    const { logger, lines } = capturing('debug');

    logger.error({ error: new BatchCapture() }, 'Exception in reply_draft');

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 20, msg: 'Exception in reply_draft' });
  });

  it('says nothing about it at the default level', () => {
    const { logger, lines } = capturing('info');

    logger.error({ error: new BatchCapture(), emailId: 'e1' }, 'Exception in mark_as_read');

    expect(lines).toEqual([]);
  });

  it('still logs other errors as errors', () => {
    const { logger, lines } = capturing('info');

    logger.error({ error: new Error('boom') }, 'Exception in reply_draft');

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 50, msg: 'Exception in reply_draft' });
  });
});
