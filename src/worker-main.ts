import { NestFactory } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { WorkerModule } from './worker/worker.module';
import { WorkerLoggerService } from './worker/worker-logger.service';

/**
 * Worker Application Module
 *
 * Minimal application module for running the worker process
 */
@Module({
  imports: [WorkerModule],
})
class WorkerAppModule {}

/**
 * Bootstrap Worker Application
 *
 * Entry point for the Redis Streams worker process
 */
async function bootstrap() {
  const app = await NestFactory.create(WorkerAppModule, {
    bufferLogs: true,
  });

  // Use custom Pino logger
  const logger = app.get(WorkerLoggerService);
  app.useLogger(logger);

  // Worker doesn't need HTTP server, but we need the app to initialize
  // Don't call app.listen() - we're not serving HTTP requests

  logger.log('Worker application bootstrapped', {
    pid: process.pid,
    nodeVersion: process.version,
    env: process.env.NODE_ENV || 'development',
  });

  // Keep the process alive
  await app.init();
}

bootstrap().catch((error) => {
  console.error('Failed to bootstrap worker application:', error);
  process.exit(1);
});
