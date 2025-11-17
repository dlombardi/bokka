import { Injectable, Logger, ConflictException } from '@nestjs/common';
import { PrismaService } from '../config/prisma.service';
import { QueueService } from '../queue/queue.service';
import { CreateJobDto } from './dto/create-job.dto';
import { JobResponseDto, toJobResponseDto } from './dto/job-response.dto';
import { JobStatus, PolicyType } from '.prisma/client';
import type { Job } from '.prisma/client';

/**
 * Jobs Service
 * Provides business logic for job management
 *
 * Key responsibilities:
 * - Create jobs with idempotency support
 * - Validate job creation requests
 * - Manage job lifecycle and state transitions
 * - Handle policy configuration
 * - Publish jobs to Redis Stream for processing
 */
@Injectable()
export class JobsService {
  private readonly logger = new Logger(JobsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly queueService: QueueService,
  ) {}

  /**
   * Create a new job with idempotency support
   *
   * Idempotency behavior:
   * - If idempotency_key is provided and a job exists for the same tenant + key,
   *   return the existing job instead of creating a duplicate
   * - If no idempotency_key or no existing job, create a new job
   *
   * @param tenantId - The authenticated tenant's ID
   * @param dto - Job creation data (task, payload, policy, idempotency_key)
   * @returns Created or existing job as JobResponseDto
   * @throws ConflictException if job already exists (for debugging)
   */
  async createJob(tenantId: string, dto: CreateJobDto): Promise<JobResponseDto> {
    this.logger.log(`Creating job for tenant ${tenantId}: ${dto.task}`);

    // Check for existing job if idempotency key is provided
    if (dto.idempotency_key) {
      const existingJob = await this.findJobByIdempotencyKey(
        tenantId,
        dto.idempotency_key,
      );

      if (existingJob) {
        this.logger.log(
          `Job already exists for idempotency key: ${dto.idempotency_key}`,
        );
        return toJobResponseDto(existingJob);
      }
    }

    // Prepare policy configuration
    // Serialize the policy DTO to JSON for storage in policyConfig field
    const policyConfig = dto.policy ? dto.policy : null;

    // Determine max attempts from policy (default to 3 if not specified)
    const maxAttempts = dto.policy?.maxRetries !== undefined
      ? dto.policy.maxRetries + 1  // maxRetries = 3 means 1 initial + 3 retries = 4 attempts
      : 3 + 1; // Default: 1 initial + 3 retries = 4 attempts

    // Create the job
    const job = await this.prisma.job.create({
      data: {
        // Multi-tenancy
        tenantId,

        // Job definition
        task: dto.task,
        payload: dto.payload as any, // Cast to satisfy Prisma's InputJsonValue type

        // Execution policy
        policyType: PolicyType.IMMEDIATE, // Default to immediate execution
        policyConfig: policyConfig as any, // Store policy as JSON

        // Retry configuration
        maxAttempts,
        retryBackoffMs: 1000, // 1 second base backoff

        // Job state
        status: JobStatus.PENDING,
        currentAttempt: 0,

        // Idempotency
        idempotencyKey: dto.idempotency_key || null,

        // Default metadata
        tags: [],
        priority: 0,
      },
    });

    this.logger.log(`Job created successfully: ${job.id}`);

    // Publish to Redis Stream (best-effort, fails gracefully if Redis unavailable)
    await this.publishJobToQueue(job);

    return toJobResponseDto(job);
  }

  /**
   * Publish job to Redis Stream for processing
   *
   * This is best-effort - if Redis fails, the job is still in DB
   * and will be picked up by polling fallback (future implementation)
   *
   * @param job - The job to publish
   */
  private async publishJobToQueue(job: Job): Promise<void> {
    try {
      const result = await this.queueService.publish({
        jobId: job.id,
        tenantId: job.tenantId,
        task: job.task,
        priority: job.priority,
        enqueuedAt: job.createdAt.toISOString(),
      });

      if (result.degraded) {
        this.logger.warn(
          `Job ${job.id} published in degraded mode (Redis unavailable)`,
        );
      } else {
        this.logger.log(
          `Job ${job.id} published to Redis Stream: ${result.messageId}`,
        );
      }
    } catch (error) {
      // This should never happen (QueueService catches all errors),
      // but log defensively just in case
      this.logger.error(
        `Unexpected error publishing job ${job.id} to queue:`,
        error,
      );
    }
  }

  /**
   * Find a job by idempotency key for a specific tenant
   *
   * @param tenantId - The tenant's ID
   * @param idempotencyKey - The idempotency key to search for
   * @returns Job if found, null otherwise
   */
  private async findJobByIdempotencyKey(
    tenantId: string,
    idempotencyKey: string,
  ): Promise<Job | null> {
    return this.prisma.job.findUnique({
      where: {
        idx_job_idempotency: {
          tenantId,
          idempotencyKey,
        },
      },
    });
  }

  /**
   * Get a job by ID
   *
   * @param id - The job ID to retrieve
   * @returns Job if found
   */
  async getJob(id: string): Promise<JobResponseDto> {
    this.logger.log(`Getting job ${id}`);

    const job = await this.prisma.job.findUnique({
      where: { id },
    });

    if (!job) {
      throw new Error(`Job not found: ${id}`);
    }

    return toJobResponseDto(job);
  }
}
