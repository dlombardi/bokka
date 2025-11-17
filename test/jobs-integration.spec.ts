import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/config/prisma.service';
import { RedisService } from '../src/config/redis.service';
import { JobsService } from '../src/jobs/jobs.service';
import { QueueService } from '../src/queue/queue.service';
import { ApiKeyService } from '../src/auth/api-key.service';
import { Job, JobStatus, Tenant } from '@prisma/client';

/**
 * Integration Test: Complete Job Flow
 *
 * This test suite verifies the end-to-end job creation and queueing flow:
 * 1. Create API key for tenant
 * 2. Create job via JobsService
 * 3. Verify job is saved in PostgreSQL
 * 4. Verify job message is published to Redis Streams
 * 5. Verify idempotency key behavior
 *
 * Note: This is a unit integration test using mocks, not a full E2E test
 */
describe('Jobs Integration (Unit)', () => {
  let app: INestApplication;
  let jobsService: JobsService;
  let queueService: QueueService;
  let apiKeyService: ApiKeyService;
  let prisma: PrismaService;
  let redisService: RedisService;

  const mockTenant: Tenant = {
    id: 'tenant-integration-123',
    name: 'Integration Test Tenant',
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockJob: Job = {
    id: 'job-integration-123',
    tenantId: mockTenant.id,
    idempotencyKey: 'test-idempotency-key',
    task: 'Integration Test Task',
    payload: { test: true },
    status: JobStatus.PENDING,
    attempts: 0,
    maxRetries: 3,
    maxCost: 100,
    createdAt: new Date(),
    updatedAt: new Date(),
    startedAt: null,
    completedAt: null,
    error: null,
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      providers: [
        JobsService,
        QueueService,
        ApiKeyService,
        {
          provide: PrismaService,
          useValue: {
            job: {
              create: jest.fn(),
              findUnique: jest.fn(),
              update: jest.fn(),
            },
            apiKey: {
              create: jest.fn(),
              findUnique: jest.fn(),
              update: jest.fn(),
            },
            tenant: {
              findUnique: jest.fn(),
            },
          },
        },
        {
          provide: RedisService,
          useValue: {
            getClient: jest.fn().mockReturnValue({
              xadd: jest.fn(),
              xgroup: jest.fn(),
            }),
          },
        },
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();

    jobsService = moduleFixture.get<JobsService>(JobsService);
    queueService = moduleFixture.get<QueueService>(QueueService);
    apiKeyService = moduleFixture.get<ApiKeyService>(ApiKeyService);
    prisma = moduleFixture.get<PrismaService>(PrismaService);
    redisService = moduleFixture.get<RedisService>(RedisService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('End-to-End Job Creation Flow', () => {
    it('should create job and publish to Redis Streams', async () => {
      // Setup mocks
      (prisma.job.create as jest.Mock).mockResolvedValue(mockJob);
      (prisma.job.findUnique as jest.Mock).mockResolvedValue(null);

      const redisClient = redisService.getClient() as any;
      redisClient.xadd.mockResolvedValue('1234567890-0');

      // Execute
      const result = await jobsService.createJob({
        tenantId: mockTenant.id,
        idempotencyKey: 'test-idempotency-key',
        task: 'Integration Test Task',
        payload: { test: true },
        policy: {
          maxRetries: 3,
          maxCost: 100,
        },
      });

      // Verify job creation
      expect(result).toEqual(mockJob);
      expect(prisma.job.create).toHaveBeenCalledWith({
        data: {
          tenantId: mockTenant.id,
          idempotencyKey: 'test-idempotency-key',
          task: 'Integration Test Task',
          payload: { test: true },
          status: JobStatus.PENDING,
          attempts: 0,
          maxRetries: 3,
          maxCost: 100,
        },
      });

      // Verify Redis Streams publish
      expect(redisClient.xadd).toHaveBeenCalledWith(
        'stream:jobs',
        'MAXLEN',
        '~',
        10000,
        '*',
        'jobId',
        mockJob.id,
        'tenantId',
        mockTenant.id,
        'task',
        'Integration Test Task',
        'priority',
        '0',
        'enqueuedAt',
        expect.any(String),
      );
    });

    it('should enforce idempotency - return existing job', async () => {
      // Setup mocks - job already exists
      (prisma.job.findUnique as jest.Mock).mockResolvedValue(mockJob);

      const redisClient = redisService.getClient() as any;

      // Execute
      const result = await jobsService.createJob({
        tenantId: mockTenant.id,
        idempotencyKey: 'test-idempotency-key',
        task: 'Integration Test Task',
        payload: { test: true },
        policy: {
          maxRetries: 3,
          maxCost: 100,
        },
      });

      // Verify existing job is returned
      expect(result).toEqual(mockJob);
      expect(prisma.job.create).not.toHaveBeenCalled();
      expect(redisClient.xadd).not.toHaveBeenCalled();
    });

    it('should handle Redis publish failure gracefully (degraded mode)', async () => {
      // Setup mocks
      (prisma.job.create as jest.Mock).mockResolvedValue(mockJob);
      (prisma.job.findUnique as jest.Mock).mockResolvedValue(null);

      const redisClient = redisService.getClient() as any;
      redisClient.xadd.mockRejectedValue(new Error('Redis connection failed'));

      // Execute - should succeed despite Redis failure
      const result = await jobsService.createJob({
        tenantId: mockTenant.id,
        idempotencyKey: 'test-idempotency-key',
        task: 'Integration Test Task',
        payload: { test: true },
        policy: {
          maxRetries: 3,
          maxCost: 100,
        },
      });

      // Verify job was still created in DB
      expect(result).toEqual(mockJob);
      expect(prisma.job.create).toHaveBeenCalled();
    });

    it('should create multiple jobs concurrently', async () => {
      const jobs = Array.from({ length: 5 }, (_, i) => ({
        ...mockJob,
        id: `job-${i}`,
        idempotencyKey: `key-${i}`,
        task: `Task ${i}`,
      }));

      (prisma.job.findUnique as jest.Mock).mockResolvedValue(null);
      (prisma.job.create as jest.Mock).mockImplementation((args) => {
        const index = parseInt(args.data.task.split(' ')[1]!);
        return Promise.resolve(jobs[index]);
      });

      const redisClient = redisService.getClient() as any;
      redisClient.xadd.mockResolvedValue('1234567890-0');

      // Execute all job creations concurrently
      const results = await Promise.all(
        jobs.map((job) =>
          jobsService.createJob({
            tenantId: mockTenant.id,
            idempotencyKey: job.idempotencyKey!,
            task: job.task,
            payload: job.payload,
            policy: {
              maxRetries: 3,
              maxCost: 100,
            },
          }),
        ),
      );

      expect(results).toHaveLength(5);
      expect(prisma.job.create).toHaveBeenCalledTimes(5);
      expect(redisClient.xadd).toHaveBeenCalledTimes(5);
    });
  });

  describe('Job Retrieval', () => {
    it('should retrieve job by ID', async () => {
      (prisma.job.findUnique as jest.Mock).mockResolvedValue(mockJob);

      const result = await jobsService.getJob(mockJob.id, mockTenant.id);

      expect(result).toEqual(mockJob);
      expect(prisma.job.findUnique).toHaveBeenCalledWith({
        where: {
          id_tenantId: {
            id: mockJob.id,
            tenantId: mockTenant.id,
          },
        },
      });
    });

    it('should return null for non-existent job', async () => {
      (prisma.job.findUnique as jest.Mock).mockResolvedValue(null);

      const result = await jobsService.getJob('non-existent', mockTenant.id);

      expect(result).toBeNull();
    });
  });

  describe('API Key Authentication Integration', () => {
    it('should generate API key and validate it', async () => {
      const mockApiKey = {
        id: 'key-123',
        tenantId: mockTenant.id,
        keyHash: 'hash',
        name: 'Test Key',
        description: null,
        isActive: true,
        lastUsedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        tenant: mockTenant,
      };

      (prisma.apiKey.create as jest.Mock).mockResolvedValue(mockApiKey);
      (prisma.apiKey.findUnique as jest.Mock).mockResolvedValue(mockApiKey);
      (prisma.apiKey.update as jest.Mock).mockResolvedValue(mockApiKey);

      // Generate API key
      const { plainKey } = await apiKeyService.generateApiKey(
        mockTenant.id,
        'Test Key',
      );

      expect(plainKey).toMatch(/^bokka_/);

      // Validate API key
      const validatedTenant = await apiKeyService.validateApiKey(plainKey);

      expect(validatedTenant).toBeDefined();
      expect(validatedTenant?.id).toBe(mockTenant.id);
    });
  });

  describe('Policy Configuration', () => {
    it('should create job with custom retry policy', async () => {
      const jobWithPolicy = {
        ...mockJob,
        maxRetries: 5,
        maxCost: 200,
      };

      (prisma.job.create as jest.Mock).mockResolvedValue(jobWithPolicy);
      (prisma.job.findUnique as jest.Mock).mockResolvedValue(null);

      const redisClient = redisService.getClient() as any;
      redisClient.xadd.mockResolvedValue('1234567890-0');

      const result = await jobsService.createJob({
        tenantId: mockTenant.id,
        idempotencyKey: 'policy-test',
        task: 'Policy Test Task',
        payload: {},
        policy: {
          maxRetries: 5,
          maxCost: 200,
        },
      });

      expect(result.maxRetries).toBe(5);
      expect(result.maxCost).toBe(200);
    });

    it('should apply default policy when not specified', async () => {
      const jobWithDefaults = {
        ...mockJob,
        maxRetries: 3,
        maxCost: null,
      };

      (prisma.job.create as jest.Mock).mockResolvedValue(jobWithDefaults);
      (prisma.job.findUnique as jest.Mock).mockResolvedValue(null);

      const redisClient = redisService.getClient() as any;
      redisClient.xadd.mockResolvedValue('1234567890-0');

      const result = await jobsService.createJob({
        tenantId: mockTenant.id,
        idempotencyKey: 'default-policy-test',
        task: 'Default Policy Task',
        payload: {},
        policy: {},
      });

      expect(result.maxRetries).toBe(3);
    });
  });

  describe('Error Scenarios', () => {
    it('should handle database errors during job creation', async () => {
      (prisma.job.findUnique as jest.Mock).mockResolvedValue(null);
      (prisma.job.create as jest.Mock).mockRejectedValue(
        new Error('Database connection failed'),
      );

      await expect(
        jobsService.createJob({
          tenantId: mockTenant.id,
          idempotencyKey: 'error-test',
          task: 'Error Test Task',
          payload: {},
          policy: {},
        }),
      ).rejects.toThrow('Database connection failed');
    });

    it('should handle Redis unavailable (null client)', async () => {
      // Mock Redis as unavailable
      (redisService.getClient as jest.Mock).mockReturnValue(null);

      (prisma.job.create as jest.Mock).mockResolvedValue(mockJob);
      (prisma.job.findUnique as jest.Mock).mockResolvedValue(null);

      // Should still create job in degraded mode
      const result = await jobsService.createJob({
        tenantId: mockTenant.id,
        idempotencyKey: 'redis-unavailable',
        task: 'Redis Unavailable Task',
        payload: {},
        policy: {},
      });

      expect(result).toEqual(mockJob);

      // Restore Redis mock
      (redisService.getClient as jest.Mock).mockReturnValue({
        xadd: jest.fn(),
        xgroup: jest.fn(),
      });
    });
  });

  describe('Queue Health', () => {
    it('should report queue metrics', async () => {
      const metrics = queueService.getMetrics();

      expect(metrics).toHaveProperty('publishedCount');
      expect(metrics).toHaveProperty('failedPublishCount');
      expect(metrics).toHaveProperty('avgPublishLatencyMs');
      expect(metrics).toHaveProperty('redisHealthy');
    });
  });
});
