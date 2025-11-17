import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../config/prisma.service';
import { ModelProvider, AttemptOutcome, Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';

export interface RecordAttemptRequest {
  jobId: string;
  attemptNumber: number;
  model: string;
  provider: ModelProvider;
  tokensPrompt: number;
  tokensCompletion: number;
  totalTokens: number;
  costUsd: Decimal;
  latencyMs: number;
  outcome: AttemptOutcome;
  error?: string;
  stackTrace?: string;
  response?: unknown;
  workerId?: string;
  region?: string;
  startedAt: Date;
  completedAt: Date;
}

/**
 * Attempt Recorder Service
 *
 * Records job execution attempts in the job_attempts table with
 * complete metrics: tokens, cost, latency, outcome, and error details.
 */
@Injectable()
export class AttemptRecorderService {
  private readonly logger = new Logger(AttemptRecorderService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Record a job execution attempt
   *
   * @param request - Attempt details including metrics and outcome
   * @returns The created JobAttempt record
   */
  async recordAttempt(request: RecordAttemptRequest) {
    this.logger.log('Recording job attempt', {
      jobId: request.jobId,
      attemptNumber: request.attemptNumber,
      model: request.model,
      provider: request.provider,
      outcome: request.outcome,
      latencyMs: request.latencyMs,
      totalTokens: request.totalTokens,
      costUsd: request.costUsd.toString(),
    });

    try {
      const attempt = await this.prisma.jobAttempt.create({
        data: {
          jobId: request.jobId,
          attemptNumber: request.attemptNumber,
          model: request.model,
          provider: request.provider,
          tokensPrompt: request.tokensPrompt,
          tokensCompletion: request.tokensCompletion,
          totalTokens: request.totalTokens,
          costUsd: request.costUsd,
          latencyMs: request.latencyMs,
          outcome: request.outcome,
          error: request.error,
          stackTrace: request.stackTrace,
          response: request.response as Prisma.InputJsonValue,
          workerId: request.workerId,
          region: request.region,
          startedAt: request.startedAt,
          completedAt: request.completedAt,
        },
      });

      this.logger.log('Job attempt recorded successfully', {
        attemptId: attempt.id,
        jobId: request.jobId,
        attemptNumber: request.attemptNumber,
        outcome: request.outcome,
      });

      return attempt;
    } catch (error) {
      this.logger.error('Failed to record job attempt', {
        jobId: request.jobId,
        attemptNumber: request.attemptNumber,
        error: error instanceof Error ? error.message : String(error),
      });

      throw error;
    }
  }

  /**
   * Get the next attempt number for a job
   *
   * @param jobId - The job ID
   * @returns The next attempt number (1-based)
   */
  async getNextAttemptNumber(jobId: string): Promise<number> {
    const latestAttempt = await this.prisma.jobAttempt.findFirst({
      where: { jobId },
      orderBy: { attemptNumber: 'desc' },
      select: { attemptNumber: true },
    });

    return latestAttempt ? latestAttempt.attemptNumber + 1 : 1;
  }
}
