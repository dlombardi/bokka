import { Injectable } from '@nestjs/common';
import { JobLoaderService } from './job-loader.service';
import { StatusManagerService } from './status-manager.service';
import { WorkerLoggerService } from './worker-logger.service';
import { JobMessage } from '../queue/queue.types';

export interface ProcessOptions {
  streamMessageId: string;
  jobMessage: JobMessage;
  correlationId: string;
}

export interface ProcessingResult {
  success: boolean;
  jobId: string;
  correlationId: string;
  duration: number;
  error?: Error;
}

/**
 * Job Processor Service
 *
 * Orchestrates job processing:
 * 1. Load job from database
 * 2. Update status to 'running'
 * 3. Log job payload (main processing for now)
 * 4. Update status to 'completed' or 'failed'
 */
@Injectable()
export class JobProcessorService {
  constructor(
    private readonly jobLoader: JobLoaderService,
    private readonly statusManager: StatusManagerService,
    private readonly logger: WorkerLoggerService,
  ) {}

  async process(options: ProcessOptions): Promise<ProcessingResult> {
    const { streamMessageId, jobMessage, correlationId } = options;
    const startTime = Date.now();

    try {
      // 1. Load job from database
      const job = await this.jobLoader.loadJob(jobMessage.jobId);

      if (!job) {
        throw new Error(`Job not found: ${jobMessage.jobId}`);
      }

      this.logger.log('Job loaded from database', {
        correlationId,
        jobId: job.id,
        task: job.task,
        status: job.status,
        policyType: job.policyType,
      });

      // 2. Update job status to 'running'
      const claimedAt = new Date();
      await this.statusManager.markRunning(job.id, claimedAt);

      this.logger.log('Job status updated to RUNNING', {
        correlationId,
        jobId: job.id,
      });

      // 3. Log job payload (main processing logic for now)
      this.logger.log('Processing job payload', {
        correlationId,
        jobId: job.id,
        task: job.task,
        payload: job.payload,
        policyType: job.policyType,
        policyConfig: job.policyConfig,
        tenantId: job.tenantId,
      });

      // Simulate some processing time
      await new Promise((resolve) => setTimeout(resolve, 100));

      // 4. Mark job as completed
      const completedAt = new Date();
      await this.statusManager.markCompleted(job.id, completedAt);

      const duration = Date.now() - startTime;

      this.logger.log('Job processing completed successfully', {
        correlationId,
        jobId: job.id,
        duration,
      });

      return {
        success: true,
        jobId: job.id,
        correlationId,
        duration,
      };
    } catch (error) {
      const duration = Date.now() - startTime;

      this.logger.error('Job processing failed', {
        correlationId,
        jobId: jobMessage.jobId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
        duration,
      });

      // Update job status to failed
      await this.statusManager.markFailed(
        jobMessage.jobId,
        error instanceof Error ? error.message : String(error),
        new Date(),
      );

      return {
        success: false,
        jobId: jobMessage.jobId,
        correlationId,
        duration,
        error: error instanceof Error ? error : new Error(String(error)),
      };
    }
  }
}
