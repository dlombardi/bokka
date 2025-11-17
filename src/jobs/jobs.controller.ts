import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Logger,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { JobsService } from './jobs.service';
import { CreateJobDto, CreateJobSchema } from './dto/create-job.dto';
import { JobResponseDto } from './dto/job-response.dto';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { CurrentTenant } from '../auth/decorators/tenant.decorator';
import type { Tenant } from '.prisma/client';

/**
 * Jobs Controller
 * Handles HTTP requests for job operations
 *
 * Routes:
 * - POST /v1/jobs - Create a new job
 * - GET /v1/jobs/:id - Get a job by ID
 *
 * All routes require authentication via API key
 * The authenticated tenant is automatically injected via @CurrentTenant() decorator
 */
@Controller('v1/jobs')
export class JobsController {
  private readonly logger = new Logger(JobsController.name);

  constructor(private readonly jobsService: JobsService) {}

  /**
   * Create a new job
   * POST /v1/jobs
   *
   * Request body validation:
   * - task: string (1-500 chars, required)
   * - payload: object (required)
   * - policy: object (optional)
   *   - maxCost: positive number (optional)
   *   - maxRetries: integer 0-10 (optional, default: 3)
   *   - fallbacks: string array (optional)
   *   - maxLatencyMs: positive integer (optional)
   * - idempotency_key: string (1-255 chars, optional)
   *
   * Idempotency:
   * - If idempotency_key is provided and a job exists with same tenant + key,
   *   the existing job is returned (no duplicate created)
   *
   * @param tenant - Authenticated tenant (injected by ApiKeyGuard)
   * @param createJobDto - Validated job creation data
   * @returns Created or existing job
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentTenant() tenant: Tenant,
    @Body(new ZodValidationPipe(CreateJobSchema)) createJobDto: CreateJobDto,
  ): Promise<JobResponseDto> {
    this.logger.log(
      `POST /v1/jobs - Creating job for tenant ${tenant.id}: ${createJobDto.task}`,
    );

    return this.jobsService.createJob(tenant.id, createJobDto);
  }

  /**
   * Get a job by ID
   * GET /v1/jobs/:id
   *
   * @param id - Job ID (CUID)
   * @returns Job details
   */
  @Get(':id')
  async findOne(@Param('id') id: string): Promise<JobResponseDto> {
    this.logger.log(`GET /v1/jobs/${id} - Retrieving job`);
    return this.jobsService.getJob(id);
  }
}
