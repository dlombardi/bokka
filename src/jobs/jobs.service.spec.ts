import { Test, TestingModule } from '@nestjs/testing';
import { describe, it, expect, beforeEach } from 'bun:test';
import { JobsService } from './jobs.service';
import { PrismaService } from '../config/prisma.service';
import { JobStatus, PolicyType } from '.prisma/client';
import { CreateJobDto } from './dto/create-job.dto';

/**
 * Unit Tests for JobsService
 *
 * Test coverage:
 * - Job creation with valid data
 * - Idempotency behavior
 * - Policy configuration handling
 * - Tenant isolation
 * - MaxAttempts calculation
 */
describe('JobsService', () => {
  let service: JobsService;
  let prismaService: PrismaService;

  // Mock Prisma client
  const mockPrismaService = {
    job: {
      create: async (args: any) => ({
        id: 'test-job-id',
        tenantId: args.data.tenantId,
        task: args.data.task,
        payload: args.data.payload,
        policyType: args.data.policyType,
        policyConfig: args.data.policyConfig,
        status: args.data.status,
        maxAttempts: args.data.maxAttempts,
        retryBackoffMs: args.data.retryBackoffMs,
        currentAttempt: args.data.currentAttempt,
        idempotencyKey: args.data.idempotencyKey,
        tags: args.data.tags,
        priority: args.data.priority,
        createdAt: new Date(),
        updatedAt: new Date(),
        scheduledFor: null,
        startedAt: null,
        completedAt: null,
        result: null,
        finalError: null,
      }),
      findUnique: async (args: any) => null,
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JobsService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
      ],
    }).compile();

    service = module.get<JobsService>(JobsService);
    prismaService = module.get<PrismaService>(PrismaService);
  });

  describe('createJob', () => {
    const tenantId = 'tenant-123';

    it('should create a job with valid data', async () => {
      const dto: CreateJobDto = {
        task: 'Test task',
        payload: { test: 'data' },
      };

      const result = await service.createJob(tenantId, dto);

      expect(result.id).toBe('test-job-id');
      expect(result.status).toBe(JobStatus.PENDING);
      expect(result.task).toBe('Test task');
    });

    it('should create a job with policy configuration', async () => {
      const dto: CreateJobDto = {
        task: 'Test task with policy',
        payload: { test: 'data' },
        policy: {
          maxCost: 0.05,
          maxRetries: 5,
          fallbacks: ['gpt-4o', 'gpt-3.5-turbo'],
          maxLatencyMs: 30000,
        },
      };

      const createSpy = async (args: any) => {
        // Verify policy is stored correctly
        expect(args.data.policyConfig).toEqual(dto.policy);
        expect(args.data.maxAttempts).toBe(6); // 1 initial + 5 retries

        return {
          id: 'test-job-id',
          tenantId: args.data.tenantId,
          task: args.data.task,
          payload: args.data.payload,
          policyType: args.data.policyType,
          policyConfig: args.data.policyConfig,
          status: args.data.status,
          maxAttempts: args.data.maxAttempts,
          retryBackoffMs: args.data.retryBackoffMs,
          currentAttempt: args.data.currentAttempt,
          idempotencyKey: args.data.idempotencyKey,
          tags: args.data.tags,
          priority: args.data.priority,
          createdAt: new Date(),
          updatedAt: new Date(),
          scheduledFor: null,
          startedAt: null,
          completedAt: null,
          result: null,
          finalError: null,
        };
      };

      prismaService.job.create = createSpy;

      const result = await service.createJob(tenantId, dto);

      expect(result.id).toBe('test-job-id');
      expect(result.maxAttempts).toBe(6);
    });

    it('should use default maxRetries when not specified', async () => {
      const dto: CreateJobDto = {
        task: 'Test task',
        payload: { test: 'data' },
        policy: {
          maxCost: 0.05,
        },
      };

      const createSpy = async (args: any) => {
        // Should default to 4 attempts (1 initial + 3 retries)
        expect(args.data.maxAttempts).toBe(4);

        return {
          id: 'test-job-id',
          tenantId: args.data.tenantId,
          task: args.data.task,
          payload: args.data.payload,
          policyType: args.data.policyType,
          policyConfig: args.data.policyConfig,
          status: args.data.status,
          maxAttempts: args.data.maxAttempts,
          retryBackoffMs: args.data.retryBackoffMs,
          currentAttempt: args.data.currentAttempt,
          idempotencyKey: args.data.idempotencyKey,
          tags: args.data.tags,
          priority: args.data.priority,
          createdAt: new Date(),
          updatedAt: new Date(),
          scheduledFor: null,
          startedAt: null,
          completedAt: null,
          result: null,
          finalError: null,
        };
      };

      prismaService.job.create = createSpy;

      await service.createJob(tenantId, dto);
    });

    it('should handle maxRetries = 0', async () => {
      const dto: CreateJobDto = {
        task: 'Test task',
        payload: { test: 'data' },
        policy: {
          maxRetries: 0,
        },
      };

      const createSpy = async (args: any) => {
        // maxRetries = 0 means 1 attempt total (no retries)
        expect(args.data.maxAttempts).toBe(1);

        return {
          id: 'test-job-id',
          tenantId: args.data.tenantId,
          task: args.data.task,
          payload: args.data.payload,
          policyType: args.data.policyType,
          policyConfig: args.data.policyConfig,
          status: args.data.status,
          maxAttempts: args.data.maxAttempts,
          retryBackoffMs: args.data.retryBackoffMs,
          currentAttempt: args.data.currentAttempt,
          idempotencyKey: args.data.idempotencyKey,
          tags: args.data.tags,
          priority: args.data.priority,
          createdAt: new Date(),
          updatedAt: new Date(),
          scheduledFor: null,
          startedAt: null,
          completedAt: null,
          result: null,
          finalError: null,
        };
      };

      prismaService.job.create = createSpy;

      await service.createJob(tenantId, dto);
    });

    it('should return existing job if idempotency key matches', async () => {
      const dto: CreateJobDto = {
        task: 'Test task',
        payload: { test: 'data' },
        idempotency_key: 'unique-key-123',
      };

      const existingJob = {
        id: 'existing-job-id',
        tenantId,
        task: 'Test task',
        payload: { test: 'data' },
        policyType: PolicyType.IMMEDIATE,
        policyConfig: null,
        status: JobStatus.PENDING,
        maxAttempts: 4,
        retryBackoffMs: 1000,
        currentAttempt: 0,
        idempotencyKey: 'unique-key-123',
        tags: [],
        priority: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
        scheduledFor: null,
        startedAt: null,
        completedAt: null,
        result: null,
        finalError: null,
      };

      // Mock findUnique to return existing job
      prismaService.job.findUnique = async (args: any) => existingJob;

      const result = await service.createJob(tenantId, dto);

      // Should return existing job, not create new one
      expect(result.id).toBe('existing-job-id');
    });

    it('should create new job if idempotency key is different', async () => {
      const dto1: CreateJobDto = {
        task: 'Test task 1',
        payload: { test: 'data1' },
        idempotency_key: 'key-1',
      };

      const dto2: CreateJobDto = {
        task: 'Test task 2',
        payload: { test: 'data2' },
        idempotency_key: 'key-2',
      };

      // Mock findUnique to return null (no existing jobs)
      prismaService.job.findUnique = async () => null;

      // Mock create to return jobs with different IDs
      let callCount = 0;
      prismaService.job.create = async (args: any) => {
        callCount++;
        return {
          id: `test-job-id-${callCount}`,
          tenantId: args.data.tenantId,
          task: args.data.task,
          payload: args.data.payload,
          policyType: args.data.policyType,
          policyConfig: args.data.policyConfig,
          status: args.data.status,
          maxAttempts: args.data.maxAttempts,
          retryBackoffMs: args.data.retryBackoffMs,
          currentAttempt: args.data.currentAttempt,
          idempotencyKey: args.data.idempotencyKey,
          tags: args.data.tags,
          priority: args.data.priority,
          createdAt: new Date(),
          updatedAt: new Date(),
          scheduledFor: null,
          startedAt: null,
          completedAt: null,
          result: null,
          finalError: null,
        };
      };

      // First job
      const result1 = await service.createJob(tenantId, dto1);
      expect(result1.id).toBe('test-job-id-1');

      // Second job with different key should create new job
      const result2 = await service.createJob(tenantId, dto2);
      expect(result2.id).toBe('test-job-id-2');
    });

    it('should isolate jobs by tenant (same idempotency key, different tenant)', async () => {
      const dto: CreateJobDto = {
        task: 'Test task',
        payload: { test: 'data' },
        idempotency_key: 'shared-key',
      };

      const tenant1 = 'tenant-1';
      const tenant2 = 'tenant-2';

      // Track which tenants have been queried
      const queriedTenants = new Set<string>();

      // Mock findUnique to check tenant isolation
      prismaService.job.findUnique = async (args: any) => {
        const { tenantId: queryTenantId, idempotencyKey } = args.where.idx_job_idempotency;

        // First call for tenant1 - no existing job
        // Second call for tenant1 - return existing job (it was created)
        // First call for tenant2 - no existing job

        const key = `${queryTenantId}-${idempotencyKey}`;

        if (queriedTenants.has(key)) {
          // Job was already created for this tenant+key
          return {
            id: `${queryTenantId}-job`,
            tenantId: queryTenantId,
            task: 'Test task',
            payload: { test: 'data' },
            policyType: PolicyType.IMMEDIATE,
            policyConfig: null,
            status: JobStatus.PENDING,
            maxAttempts: 4,
            retryBackoffMs: 1000,
            currentAttempt: 0,
            idempotencyKey: 'shared-key',
            tags: [],
            priority: 0,
            createdAt: new Date(),
            updatedAt: new Date(),
            scheduledFor: null,
            startedAt: null,
            completedAt: null,
            result: null,
            finalError: null,
          };
        }

        queriedTenants.add(key);
        return null;
      };

      // Mock create to return tenant-specific jobs
      prismaService.job.create = async (args: any) => {
        return {
          id: `${args.data.tenantId}-job`,
          tenantId: args.data.tenantId,
          task: args.data.task,
          payload: args.data.payload,
          policyType: args.data.policyType,
          policyConfig: args.data.policyConfig,
          status: args.data.status,
          maxAttempts: args.data.maxAttempts,
          retryBackoffMs: args.data.retryBackoffMs,
          currentAttempt: args.data.currentAttempt,
          idempotencyKey: args.data.idempotencyKey,
          tags: args.data.tags,
          priority: args.data.priority,
          createdAt: new Date(),
          updatedAt: new Date(),
          scheduledFor: null,
          startedAt: null,
          completedAt: null,
          result: null,
          finalError: null,
        };
      };

      // Create job for tenant 1 - should create new
      const result1 = await service.createJob(tenant1, dto);
      expect(result1.id).toBe('tenant-1-job');

      // Create job for tenant 2 with same key - should also create new (tenant isolation)
      const result2 = await service.createJob(tenant2, dto);
      expect(result2.id).toBe('tenant-2-job');
    });

    it('should set correct default values', async () => {
      const dto: CreateJobDto = {
        task: 'Test task',
        payload: { test: 'data' },
      };

      const createSpy = async (args: any) => {
        expect(args.data.status).toBe(JobStatus.PENDING);
        expect(args.data.policyType).toBe(PolicyType.IMMEDIATE);
        expect(args.data.currentAttempt).toBe(0);
        expect(args.data.retryBackoffMs).toBe(1000);
        expect(args.data.tags).toEqual([]);
        expect(args.data.priority).toBe(0);

        return {
          id: 'test-job-id',
          tenantId: args.data.tenantId,
          task: args.data.task,
          payload: args.data.payload,
          policyType: args.data.policyType,
          policyConfig: args.data.policyConfig,
          status: args.data.status,
          maxAttempts: args.data.maxAttempts,
          retryBackoffMs: args.data.retryBackoffMs,
          currentAttempt: args.data.currentAttempt,
          idempotencyKey: args.data.idempotencyKey,
          tags: args.data.tags,
          priority: args.data.priority,
          createdAt: new Date(),
          updatedAt: new Date(),
          scheduledFor: null,
          startedAt: null,
          completedAt: null,
          result: null,
          finalError: null,
        };
      };

      prismaService.job.create = createSpy;

      await service.createJob(tenantId, dto);
    });
  });

  describe('getJob', () => {
    it('should retrieve a job by ID', async () => {
      const jobId = 'job-123';

      const mockJob = {
        id: jobId,
        tenantId: 'tenant-123',
        task: 'Test task',
        payload: { test: 'data' },
        policyType: PolicyType.IMMEDIATE,
        policyConfig: null,
        status: JobStatus.COMPLETED,
        maxAttempts: 4,
        retryBackoffMs: 1000,
        currentAttempt: 1,
        idempotencyKey: null,
        tags: [],
        priority: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
        scheduledFor: null,
        startedAt: new Date(),
        completedAt: new Date(),
        result: { output: 'result' },
        finalError: null,
      };

      prismaService.job.findUnique = async () => mockJob;

      const result = await service.getJob(jobId);

      expect(result.id).toBe(jobId);
      expect(result.status).toBe(JobStatus.COMPLETED);
      expect(result.result).toEqual({ output: 'result' });
    });

    it('should throw error if job not found', async () => {
      const jobId = 'non-existent-job';

      prismaService.job.findUnique = async () => null;

      expect(async () => {
        await service.getJob(jobId);
      }).toThrow('Job not found: non-existent-job');
    });
  });
});
