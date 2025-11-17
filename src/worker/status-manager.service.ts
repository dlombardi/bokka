import { Injectable } from '@nestjs/common';
import { PrismaService } from '../config/prisma.service';
import { JobStatus } from '@prisma/client';
import { WorkerLoggerService } from './worker-logger.service';

/**
 * Status Manager Service
 *
 * Manages job status transitions in PostgreSQL
 */
@Injectable()
export class StatusManagerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: WorkerLoggerService,
  ) {}

  /**
   * Mark job as running
   */
  async markRunning(jobId: string, startedAt: Date): Promise<void> {
    try {
      await this.prisma.job.update({
        where: { id: jobId },
        data: {
          status: JobStatus.RUNNING,
          updatedAt: startedAt,
        },
      });

      this.logger.debug('Job marked as running', { jobId, startedAt });
    } catch (error) {
      this.logger.error('Failed to update job status to running', {
        jobId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  /**
   * Mark job as completed
   */
  async markCompleted(
    jobId: string,
    completedAt: Date,
    result?: string,
  ): Promise<void> {
    try {
      await this.prisma.job.update({
        where: { id: jobId },
        data: {
          status: JobStatus.COMPLETED,
          result,
          completedAt,
          updatedAt: new Date(),
        },
      });

      this.logger.debug('Job marked as completed', { jobId, completedAt });
    } catch (error) {
      this.logger.error('Failed to update job status to completed', {
        jobId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  /**
   * Mark job as failed
   */
  async markFailed(
    jobId: string,
    errorMessage: string,
    failedAt: Date,
  ): Promise<void> {
    try {
      await this.prisma.job.update({
        where: { id: jobId },
        data: {
          status: JobStatus.FAILED,
          finalError: errorMessage,
          completedAt: failedAt,
          updatedAt: new Date(),
        },
      });

      this.logger.debug('Job marked as failed', { jobId, errorMessage });
    } catch (error) {
      this.logger.error('Failed to update job status to failed', {
        jobId,
        error: error instanceof Error ? error.message : String(error),
      });
      // Don't throw - job processing already failed
    }
  }
}
