import { Controller, Get, Post, Body, Param, Logger } from '@nestjs/common';
import { JobsService } from './jobs.service';

/**
 * Jobs Controller
 * Handles HTTP requests for job operations
 */
@Controller('jobs')
export class JobsController {
  private readonly logger = new Logger(JobsController.name);

  constructor(private readonly jobsService: JobsService) {}

  /**
   * Create a new job
   * POST /jobs
   */
  @Post()
  async create(@Body() createJobDto: any) {
    this.logger.log('POST /jobs - Creating new job');
    return this.jobsService.createJob(createJobDto);
  }

  /**
   * Get a job by ID
   * GET /jobs/:id
   */
  @Get(':id')
  async findOne(@Param('id') id: string) {
    this.logger.log(`GET /jobs/${id} - Retrieving job`);
    return this.jobsService.getJob(id);
  }
}
