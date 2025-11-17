import { JobStatus } from '@prisma/client';

/**
 * Job Response DTO
 *
 * Standardized response format for job creation and retrieval.
 * Contains essential job information to return to the client.
 */
export interface JobResponseDto {
  /**
   * Unique job identifier (CUID)
   */
  id: string;

  /**
   * Current status of the job
   * One of: PENDING, RUNNING, COMPLETED, FAILED, CANCELLED, RETRYING, PAUSED
   */
  status: JobStatus;

  /**
   * Human-readable task description
   */
  task: string;

  /**
   * When the job was created
   */
  createdAt: Date;

  /**
   * Optional: Tenant ID (for internal use)
   */
  tenantId?: string;

  /**
   * Optional: Job result (only present for completed jobs)
   */
  result?: any;

  /**
   * Optional: Error message (only present for failed jobs)
   */
  error?: string;

  /**
   * Optional: When the job was completed
   */
  completedAt?: Date;

  /**
   * Optional: Current attempt number
   */
  currentAttempt?: number;

  /**
   * Optional: Maximum attempts allowed
   */
  maxAttempts?: number;
}

/**
 * Factory function to create a JobResponseDto from a Prisma Job model
 *
 * @param job - Prisma Job model instance
 * @returns JobResponseDto with formatted data
 */
export function toJobResponseDto(job: any): JobResponseDto {
  return {
    id: job.id,
    status: job.status,
    task: job.task,
    createdAt: job.createdAt,
    tenantId: job.tenantId,
    result: job.result,
    error: job.finalError,
    completedAt: job.completedAt,
    currentAttempt: job.currentAttempt,
    maxAttempts: job.maxAttempts,
  };
}
