import { Test, TestingModule } from '@nestjs/testing';
import { describe, it, expect, beforeEach } from 'bun:test';
import { BadRequestException } from '@nestjs/common';
import { JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';
import { CreateJobDto, CreateJobSchema } from './dto/create-job.dto';
import { JobResponseDto } from './dto/job-response.dto';
import { JobStatus } from '.prisma/client';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';

/**
 * Integration Tests for JobsController
 *
 * Test coverage:
 * - Request validation with Zod
 * - Controller-Service integration
 * - Tenant injection
 * - Response formatting
 * - Error handling
 */
describe('JobsController', () => {
  let controller: JobsController;
  let service: JobsService;

  // Mock tenant type for testing (matches Prisma Tenant model)
  type MockTenant = {
    id: string;
    name: string;
    dailyBudgetUsd: any;
    currentSpendUsd: any;
    spendResetAt: Date;
    isActive: boolean;
    maxConcurrentJobs: number;
    createdAt: Date;
    updatedAt: Date;
  };

  // Mock tenant
  const mockTenant: MockTenant = {
    id: 'tenant-123',
    name: 'Test Tenant',
    dailyBudgetUsd: 100,
    currentSpendUsd: 0,
    spendResetAt: new Date(),
    isActive: true,
    maxConcurrentJobs: 10,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  // Mock JobsService
  const mockJobsService = {
    createJob: async (tenantId: string, dto: CreateJobDto): Promise<JobResponseDto> => {
      return {
        id: 'job-123',
        status: JobStatus.PENDING,
        task: dto.task,
        createdAt: new Date(),
        tenantId,
        maxAttempts: 4,
        currentAttempt: 0,
      };
    },
    getJob: async (id: string): Promise<JobResponseDto> => {
      return {
        id,
        status: JobStatus.COMPLETED,
        task: 'Test task',
        createdAt: new Date(),
        tenantId: 'tenant-123',
      };
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [JobsController],
      providers: [
        {
          provide: JobsService,
          useValue: mockJobsService,
        },
      ],
    }).compile();

    controller = module.get<JobsController>(JobsController);
    service = module.get<JobsService>(JobsService);
  });

  describe('POST /v1/jobs', () => {
    it('should create a job with valid data', async () => {
      const dto: CreateJobDto = {
        task: 'Summarize this document',
        payload: {
          document: 'Lorem ipsum dolor sit amet',
        },
      };

      const result = await controller.create(mockTenant as any, dto);

      expect(result.id).toBe('job-123');
      expect(result.status).toBe(JobStatus.PENDING);
      expect(result.task).toBe('Summarize this document');
      expect(result.tenantId).toBe('tenant-123');
    });

    it('should create a job with policy configuration', async () => {
      const dto: CreateJobDto = {
        task: 'Translate text',
        payload: {
          text: 'Hello world',
          targetLanguage: 'es',
        },
        policy: {
          maxCost: 0.05,
          maxRetries: 5,
          fallbacks: ['gpt-4o', 'gpt-3.5-turbo'],
          maxLatencyMs: 30000,
        },
      };

      const result = await controller.create(mockTenant as any, dto);

      expect(result.id).toBe('job-123');
      expect(result.status).toBe(JobStatus.PENDING);
    });

    it('should create a job with idempotency key', async () => {
      const dto: CreateJobDto = {
        task: 'Process payment',
        payload: {
          amount: 100,
          currency: 'USD',
        },
        idempotency_key: 'payment-123-retry',
      };

      const result = await controller.create(mockTenant as any, dto);

      expect(result.id).toBe('job-123');
    });

    it('should return existing job for duplicate idempotency key', async () => {
      const dto: CreateJobDto = {
        task: 'Process payment',
        payload: {
          amount: 100,
        },
        idempotency_key: 'payment-123',
      };

      // Mock service to return existing job
      service.createJob = async (tenantId: string, dto: CreateJobDto) => {
        return {
          id: 'existing-job-456',
          status: JobStatus.COMPLETED,
          task: dto.task,
          createdAt: new Date('2025-01-01'),
          tenantId,
        };
      };

      const result = await controller.create(mockTenant as any, dto);

      // Should return existing job
      expect(result.id).toBe('existing-job-456');
      expect(result.status).toBe(JobStatus.COMPLETED);
    });
  });

  describe('GET /v1/jobs/:id', () => {
    it('should retrieve a job by ID', async () => {
      const jobId = 'job-123';

      const result = await controller.findOne(jobId);

      expect(result.id).toBe(jobId);
      expect(result.status).toBe(JobStatus.COMPLETED);
      expect(result.task).toBe('Test task');
    });
  });

  describe('Validation with Zod', () => {
    const validationPipe = new ZodValidationPipe(CreateJobSchema);

    it('should accept valid job data', () => {
      const dto = {
        task: 'Valid task',
        payload: { test: 'data' },
      };

      const result = validationPipe.transform(dto);

      expect(result.task).toBe('Valid task');
      expect(result.payload).toEqual({ test: 'data' });
    });

    it('should reject empty task', () => {
      const dto = {
        task: '',
        payload: { test: 'data' },
      };

      expect(() => {
        validationPipe.transform(dto);
      }).toThrow(BadRequestException);
    });

    it('should reject task longer than 500 characters', () => {
      const dto = {
        task: 'a'.repeat(501),
        payload: { test: 'data' },
      };

      expect(() => {
        validationPipe.transform(dto);
      }).toThrow(BadRequestException);
    });

    it('should reject missing task', () => {
      const dto = {
        payload: { test: 'data' },
      };

      expect(() => {
        validationPipe.transform(dto);
      }).toThrow(BadRequestException);
    });

    it('should reject missing payload', () => {
      const dto = {
        task: 'Valid task',
      };

      expect(() => {
        validationPipe.transform(dto);
      }).toThrow(BadRequestException);
    });

    it('should reject negative maxCost', () => {
      const dto = {
        task: 'Valid task',
        payload: { test: 'data' },
        policy: {
          maxCost: -0.01,
        },
      };

      expect(() => {
        validationPipe.transform(dto);
      }).toThrow(BadRequestException);
    });

    it('should reject maxCost = 0', () => {
      const dto = {
        task: 'Valid task',
        payload: { test: 'data' },
        policy: {
          maxCost: 0,
        },
      };

      expect(() => {
        validationPipe.transform(dto);
      }).toThrow(BadRequestException);
    });

    it('should reject negative maxRetries', () => {
      const dto = {
        task: 'Valid task',
        payload: { test: 'data' },
        policy: {
          maxRetries: -1,
        },
      };

      expect(() => {
        validationPipe.transform(dto);
      }).toThrow(BadRequestException);
    });

    it('should reject maxRetries > 10', () => {
      const dto = {
        task: 'Valid task',
        payload: { test: 'data' },
        policy: {
          maxRetries: 11,
        },
      };

      expect(() => {
        validationPipe.transform(dto);
      }).toThrow(BadRequestException);
    });

    it('should accept maxRetries = 0', () => {
      const dto = {
        task: 'Valid task',
        payload: { test: 'data' },
        policy: {
          maxRetries: 0,
        },
      };

      const result = validationPipe.transform(dto);

      expect(result.policy?.maxRetries).toBe(0);
    });

    it('should accept maxRetries = 10', () => {
      const dto = {
        task: 'Valid task',
        payload: { test: 'data' },
        policy: {
          maxRetries: 10,
        },
      };

      const result = validationPipe.transform(dto);

      expect(result.policy?.maxRetries).toBe(10);
    });

    it('should default maxRetries to 3 when not provided', () => {
      const dto = {
        task: 'Valid task',
        payload: { test: 'data' },
        policy: {},
      };

      const result = validationPipe.transform(dto);

      expect(result.policy?.maxRetries).toBe(3);
    });

    it('should accept valid fallbacks array', () => {
      const dto = {
        task: 'Valid task',
        payload: { test: 'data' },
        policy: {
          fallbacks: ['gpt-4o', 'gpt-3.5-turbo', 'claude-3-opus'],
        },
      };

      const result = validationPipe.transform(dto);

      expect(result.policy?.fallbacks).toEqual(['gpt-4o', 'gpt-3.5-turbo', 'claude-3-opus']);
    });

    it('should reject non-integer maxLatencyMs', () => {
      const dto = {
        task: 'Valid task',
        payload: { test: 'data' },
        policy: {
          maxLatencyMs: 30000.5,
        },
      };

      expect(() => {
        validationPipe.transform(dto);
      }).toThrow(BadRequestException);
    });

    it('should reject negative maxLatencyMs', () => {
      const dto = {
        task: 'Valid task',
        payload: { test: 'data' },
        policy: {
          maxLatencyMs: -1000,
        },
      };

      expect(() => {
        validationPipe.transform(dto);
      }).toThrow(BadRequestException);
    });

    it('should accept valid maxLatencyMs', () => {
      const dto = {
        task: 'Valid task',
        payload: { test: 'data' },
        policy: {
          maxLatencyMs: 30000,
        },
      };

      const result = validationPipe.transform(dto);

      expect(result.policy?.maxLatencyMs).toBe(30000);
    });

    it('should accept valid idempotency_key', () => {
      const dto = {
        task: 'Valid task',
        payload: { test: 'data' },
        idempotency_key: 'user-123-action-456',
      };

      const result = validationPipe.transform(dto);

      expect(result.idempotency_key).toBe('user-123-action-456');
    });

    it('should reject empty idempotency_key', () => {
      const dto = {
        task: 'Valid task',
        payload: { test: 'data' },
        idempotency_key: '',
      };

      expect(() => {
        validationPipe.transform(dto);
      }).toThrow(BadRequestException);
    });

    it('should reject idempotency_key longer than 255 characters', () => {
      const dto = {
        task: 'Valid task',
        payload: { test: 'data' },
        idempotency_key: 'a'.repeat(256),
      };

      expect(() => {
        validationPipe.transform(dto);
      }).toThrow(BadRequestException);
    });
  });
});
