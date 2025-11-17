import { Injectable, LoggerService as NestLoggerService } from '@nestjs/common';
import pino, { Logger as PinoLogger } from 'pino';

/**
 * Worker Logger Service
 *
 * Structured JSON logging with Pino for worker processes
 * Provides correlation IDs, contextual logging, and JSON formatting
 */
@Injectable()
export class WorkerLoggerService implements NestLoggerService {
  private logger: PinoLogger;

  constructor() {
    this.logger = pino({
      level: process.env.LOG_LEVEL || 'info',
      formatters: {
        level: (label) => {
          return { level: label.toUpperCase() };
        },
        bindings: (bindings) => {
          return {
            pid: bindings.pid,
            hostname: bindings.hostname,
            service: 'worker',
            consumerId: process.env.CONSUMER_ID || 'unknown',
          };
        },
      },
      timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
      serializers: {
        error: (error) => ({
          type: error.constructor.name,
          message: error.message,
          stack: error.stack,
        }),
      },
    });
  }

  /**
   * Log informational message
   */
  log(message: string, context?: Record<string, unknown>) {
    this.logger.info({ ...context }, message);
  }

  /**
   * Log error message
   */
  error(message: string, context?: Record<string, unknown>) {
    this.logger.error({ ...context }, message);
  }

  /**
   * Log warning message
   */
  warn(message: string, context?: Record<string, unknown>) {
    this.logger.warn({ ...context }, message);
  }

  /**
   * Log debug message
   */
  debug(message: string, context?: Record<string, unknown>) {
    this.logger.debug({ ...context }, message);
  }

  /**
   * Log verbose message (same as debug)
   */
  verbose(message: string, context?: Record<string, unknown>) {
    this.logger.debug({ ...context }, message);
  }

  /**
   * Log fatal error
   */
  fatal(message: string, context?: Record<string, unknown>) {
    this.logger.fatal({ ...context }, message);
  }

  /**
   * Create child logger with persistent context
   */
  child(bindings: Record<string, unknown>): PinoLogger {
    return this.logger.child(bindings);
  }

  /**
   * Get underlying Pino logger
   */
  getPinoLogger(): PinoLogger {
    return this.logger;
  }
}
