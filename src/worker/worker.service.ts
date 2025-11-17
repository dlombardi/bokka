import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConsumerService, StreamMessage } from './consumer.service';
import { JobProcessorService } from './job-processor.service';
import { WorkerLoggerService } from './worker-logger.service';
import { WorkerConfig, workerConfig } from './worker.config';

/**
 * Worker Service
 *
 * Main orchestrator for job processing:
 * - Claims messages from Redis Streams
 * - Processes jobs concurrently with configurable parallelism
 * - Implements graceful shutdown with in-flight job draining
 * - Handles errors and message acknowledgment
 */
@Injectable()
export class WorkerService implements OnModuleInit, OnModuleDestroy {
  private isShuttingDown = false;
  private inFlightJobs = new Set<string>();
  private processingLoop: NodeJS.Timeout | null = null;
  private config: WorkerConfig;

  constructor(
    private readonly consumerService: ConsumerService,
    private readonly jobProcessor: JobProcessorService,
    private readonly logger: WorkerLoggerService,
  ) {
    this.config = workerConfig;
  }

  async onModuleInit() {
    // Initialize consumer group
    await this.consumerService.initializeConsumerGroup();

    // Setup graceful shutdown handlers
    this.setupShutdownHandlers();

    // Start processing loop
    this.startProcessingLoop();

    this.logger.log('Worker service started', {
      consumerId: this.config.consumerId,
      consumerGroup: this.config.consumerGroup,
      maxConcurrency: this.config.maxConcurrentJobs,
      streamName: this.config.streamName,
    });
  }

  async onModuleDestroy() {
    await this.gracefulShutdown();
  }

  private startProcessingLoop() {
    this.processingLoop = setInterval(async () => {
      if (this.isShuttingDown) return;

      // Check if we have capacity for more jobs
      if (this.inFlightJobs.size >= this.config.maxConcurrentJobs) {
        this.logger.debug('Max concurrency reached, waiting...', {
          inFlight: this.inFlightJobs.size,
          max: this.config.maxConcurrentJobs,
        });
        return;
      }

      const availableSlots =
        this.config.maxConcurrentJobs - this.inFlightJobs.size;
      const batchSize = Math.min(this.config.batchSize, availableSlots);

      try {
        // Claim new messages from stream
        const messages = await this.consumerService.claimMessages(batchSize);

        if (messages.length === 0) {
          // Also check for pending messages (claim from other failed consumers)
          await this.claimPendingMessages();
          return;
        }

        this.logger.log('Claimed messages from stream', {
          count: messages.length,
          messageIds: messages.map((m) => m.id),
        });

        // Process messages concurrently
        await Promise.allSettled(
          messages.map((msg) => this.processMessage(msg)),
        );
      } catch (error) {
        this.logger.error('Error in processing loop', {
          error: error instanceof Error ? error.message : String(error),
          stack: error instanceof Error ? error.stack : undefined,
        });
      }
    }, 100); // Check every 100ms for new work
  }

  private async processMessage(message: StreamMessage) {
    const { id: messageId, message: jobMessage } = message;
    const correlationId = this.generateCorrelationId();

    this.inFlightJobs.add(messageId);

    try {
      this.logger.log('Processing message', {
        correlationId,
        messageId,
        jobId: jobMessage.jobId,
        task: jobMessage.task,
      });

      // Process the job
      const result = await this.jobProcessor.process({
        streamMessageId: messageId,
        jobMessage,
        correlationId,
      });

      // Acknowledge successful processing
      await this.consumerService.acknowledgeMessage(messageId);

      this.logger.log('Job completed successfully', {
        correlationId,
        messageId,
        jobId: result.jobId,
        duration: result.duration,
      });
    } catch (error) {
      this.logger.error('Job processing failed', {
        correlationId,
        messageId,
        jobId: jobMessage.jobId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });

      // Error handler will determine retry/DLQ logic
      // Message will NOT be acknowledged if processing fails
    } finally {
      this.inFlightJobs.delete(messageId);
    }
  }

  private async claimPendingMessages() {
    try {
      const pendingMessages = await this.consumerService.claimPendingMessages(
        this.config.claimIdleTimeMs,
      );

      if (pendingMessages.length > 0) {
        this.logger.warn('Claimed pending messages from failed consumers', {
          count: pendingMessages.length,
          messageIds: pendingMessages.map((m) => m.id),
        });

        await Promise.allSettled(
          pendingMessages.map((msg) => this.processMessage(msg)),
        );
      }
    } catch (error) {
      this.logger.error('Error claiming pending messages', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private setupShutdownHandlers() {
    const signals: NodeJS.Signals[] = ['SIGTERM', 'SIGINT'];

    signals.forEach((signal) => {
      process.on(signal, async () => {
        this.logger.warn(`Received ${signal}, initiating graceful shutdown`);
        await this.gracefulShutdown();
      });
    });
  }

  private async gracefulShutdown() {
    if (this.isShuttingDown) return;

    this.isShuttingDown = true;
    this.logger.log('Starting graceful shutdown');

    // Stop accepting new work
    if (this.processingLoop) {
      clearInterval(this.processingLoop);
      this.processingLoop = null;
    }

    // Wait for in-flight jobs to complete
    const shutdownStart = Date.now();
    const maxWaitTime = this.config.drainTimeMs;

    while (this.inFlightJobs.size > 0) {
      const elapsed = Date.now() - shutdownStart;

      if (elapsed > maxWaitTime) {
        this.logger.warn('Shutdown timeout reached, forcing exit', {
          remainingJobs: this.inFlightJobs.size,
          inFlightJobIds: Array.from(this.inFlightJobs),
        });
        break;
      }

      this.logger.log('Waiting for in-flight jobs to complete', {
        remaining: this.inFlightJobs.size,
        elapsed,
      });

      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    this.logger.log('All jobs completed, shutting down');
    process.exit(0);
  }

  private generateCorrelationId(): string {
    return `${this.config.consumerId}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }
}
