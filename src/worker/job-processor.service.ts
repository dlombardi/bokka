import { Injectable } from '@nestjs/common';
import { JobLoaderService } from './job-loader.service';
import { StatusManagerService } from './status-manager.service';
import { WorkerLoggerService } from './worker-logger.service';
import { JobMessage } from '../queue/queue.types';
import { OpenAIProvider, OpenAIExecutionRequest } from '../providers/openai.provider';
import { PricingService } from '../providers/pricing.service';
import { AttemptRecorderService } from '../providers/attempt-recorder.service';
import { ModelProvider, AttemptOutcome } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';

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
    private readonly openaiProvider: OpenAIProvider,
    private readonly pricingService: PricingService,
    private readonly attemptRecorder: AttemptRecorderService,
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

      // 3. Execute the OpenAI provider with the job payload
      const attemptStartTime = new Date();
      const attemptNumber = await this.attemptRecorder.getNextAttemptNumber(job.id);

      this.logger.log('Executing OpenAI provider', {
        correlationId,
        jobId: job.id,
        task: job.task,
        attemptNumber,
        tenantId: job.tenantId,
      });

      // Parse and validate the job payload
      const request = job.payload as unknown as OpenAIExecutionRequest;

      let executionResult;
      try {
        // Execute the OpenAI chat completion
        executionResult = await this.openaiProvider.executeChatCompletion(request);
      } catch (providerError) {
        const attemptFailedTime = new Date();
        const errorMessage =
          providerError instanceof Error ? providerError.message : String(providerError);
        const stackTrace =
          providerError instanceof Error ? providerError.stack : undefined;

        this.logger.error('OpenAI execution failed', {
          correlationId,
          jobId: job.id,
          attemptNumber,
          error: errorMessage,
        });

        // Record failed attempt
        await this.attemptRecorder.recordAttempt({
          jobId: job.id,
          attemptNumber,
          model: request.model,
          provider: ModelProvider.OPENAI,
          tokensPrompt: 0,
          tokensCompletion: 0,
          totalTokens: 0,
          costUsd: new Decimal(0),
          latencyMs: attemptFailedTime.getTime() - attemptStartTime.getTime(),
          outcome: AttemptOutcome.FAILURE_TRANSIENT,
          error: errorMessage,
          stackTrace,
          startedAt: attemptStartTime,
          completedAt: attemptFailedTime,
        });

        // Re-throw to trigger job failure
        throw providerError;
      }

      const attemptCompletedTime = new Date();

      // Calculate cost based on token usage
      const costCalculation = await this.pricingService.calculateCost(
        executionResult.model,
        ModelProvider.OPENAI,
        executionResult.tokensPrompt,
        executionResult.tokensCompletion,
        attemptCompletedTime,
      );

      // Record the attempt in job_attempts table
      await this.attemptRecorder.recordAttempt({
        jobId: job.id,
        attemptNumber,
        model: executionResult.model,
        provider: ModelProvider.OPENAI,
        tokensPrompt: executionResult.tokensPrompt,
        tokensCompletion: executionResult.tokensCompletion,
        totalTokens: executionResult.totalTokens,
        costUsd: costCalculation.costUsd,
        latencyMs: executionResult.latencyMs,
        outcome: AttemptOutcome.SUCCESS,
        response: executionResult.rawResponse,
        startedAt: attemptStartTime,
        completedAt: attemptCompletedTime,
      });

      this.logger.log('OpenAI execution completed successfully', {
        correlationId,
        jobId: job.id,
        attemptNumber,
        model: executionResult.model,
        tokensPrompt: executionResult.tokensPrompt,
        tokensCompletion: executionResult.tokensCompletion,
        totalTokens: executionResult.totalTokens,
        costUsd: costCalculation.costUsd.toString(),
        latencyMs: executionResult.latencyMs,
      });

      // 4. Mark job as completed with result
      const completedAt = new Date();
      await this.statusManager.markCompleted(job.id, completedAt, executionResult.content);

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
