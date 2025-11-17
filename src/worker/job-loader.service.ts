import { Injectable } from '@nestjs/common';
import { PrismaService } from '../config/prisma.service';
import { WorkerLoggerService } from './worker-logger.service';
import type { Job } from '@prisma/client';

/**
 * Job Loader Service
 *
 * Loads full job details from PostgreSQL database
 */
@Injectable()
export class JobLoaderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: WorkerLoggerService,
  ) {}

  /**
   * Load job from database by ID
   *
   * @param jobId - Job ID
   * @returns Full job entity or null if not found
   */
  async loadJob(jobId: string): Promise<Job | null> {
    try {
      const job = await this.prisma.job.findUnique({
        where: { id: jobId },
      });

      if (!job) {
        this.logger.warn('Job not found in database', { jobId });
        return null;
      }

      this.logger.debug('Job loaded from database', {
        jobId,
        task: job.task,
        status: job.status,
      });

      return job;
    } catch (error) {
      this.logger.error('Failed to load job from database', {
        jobId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }
}
