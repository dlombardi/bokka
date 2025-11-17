import { Test, TestingModule } from '@nestjs/testing';
import { JobsService } from './jobs.service';
import { PrismaService } from '../config/prisma.service';
import { QueueService } from '../queue/queue.service';
import { JobStatus, PolicyType } from '@prisma/client';

describe('JobsService', () => {
  let service: JobsService;
  let prismaService: PrismaService;
  let queueService: QueueService;

  const mockJob = {
    id: 'job-123',
    tenantId: 'tenant-123',
    task: 'Test task',
    payload: { test: 'data' },
    policyType: PolicyType.IMMEDIATE,
    policyConfig: null,
    status: JobStatus.PENDING,
    maxAttempts: 4,
    retryBackoffMs: 1000,
    currentAttempt: 0,
    idempotencyKey: null,
    tags: [],
    priority: 0,
    result: null,
    completedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    scheduledFor: null,
    lockedUntil: null,
    finalError: null,
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JobsService,
        {
          provide: PrismaService,
          useValue: {
            job: {
              create: jest.fn().mockResolvedValue(mockJob),
              findUnique: jest.fn().mockResolvedValue(null),
            },
          },
        },
        {
          provide: QueueService,
          useValue: {
            publish: jest.fn().mockResolvedValue({
              success: true,
              degraded: false,
              messageId: '1234567890-0',
            }),
          },
        },
      ],
    }).compile();

    service = module.get<JobsService>(JobsService);
    prismaService = module.get<PrismaService>(PrismaService);
    queueService = module.get<QueueService>(QueueService);
  });

  describe('createJob', () => {
    it('should create a new job', async () => {
      const createJobDto = {
        task: 'Test task',
        payload: { test: 'data' },
      };

      const result = await service.createJob('tenant-123', createJobDto);

      expect(prismaService.job.create).toHaveBeenCalled();
      expect(result.id).toBe('job-123');
      expect(result.task).toBe('Test task');
      expect(result.status).toBe(JobStatus.PENDING);
    });

    it('should set maxAttempts from policy maxRetries', async () => {
      const createJobDto = {
        task: 'Test task',
        payload: { test: 'data' },
        policy: {
          maxRetries: 5,
        },
      };

      await service.createJob('tenant-123', createJobDto);

      const createCall = (prismaService.job.create as jest.Mock).mock.calls[0][0];
      expect(createCall.data.maxAttempts).toBe(6); // 1 initial + 5 retries
    });

    it('should use default maxAttempts when no policy provided', async () => {
      const createJobDto = {
        task: 'Test task',
        payload: { test: 'data' },
      };

      await service.createJob('tenant-123', createJobDto);

      const createCall = (prismaService.job.create as jest.Mock).mock.calls[0][0];
      expect(createCall.data.maxAttempts).toBe(4); // 1 initial + 3 default retries
    });

    it('should handle idempotency - return existing job', async () => {
      const existingJob = { ...mockJob, id: 'existing-job-123' };
      (prismaService.job.findUnique as jest.Mock).mockResolvedValueOnce(existingJob);

      const createJobDto = {
        task: 'Test task',
        payload: { test: 'data' },
        idempotency_key: 'test-key-123',
      };

      const result = await service.createJob('tenant-123', createJobDto);

      expect(prismaService.job.findUnique).toHaveBeenCalled();
      expect(prismaService.job.create).not.toHaveBeenCalled();
      expect(result.id).toBe('existing-job-123');
    });

    it('should create new job when idempotency key has no match', async () => {
      (prismaService.job.findUnique as jest.Mock).mockResolvedValueOnce(null);

      const createJobDto = {
        task: 'Test task',
        payload: { test: 'data' },
        idempotency_key: 'test-key-123',
      };

      const result = await service.createJob('tenant-123', createJobDto);

      expect(prismaService.job.findUnique).toHaveBeenCalled();
      expect(prismaService.job.create).toHaveBeenCalled();
      expect(result.id).toBe('job-123');
    });

    it('should publish job to queue after creation', async () => {
      const createJobDto = {
        task: 'Test task',
        payload: { test: 'data' },
      };

      await service.createJob('tenant-123', createJobDto);

      expect(queueService.publish).toHaveBeenCalledWith({
        jobId: 'job-123',
        tenantId: 'tenant-123',
        task: 'Test task',
        priority: 0,
        enqueuedAt: mockJob.createdAt.toISOString(),
      });
    });

    it('should handle queue publish failure gracefully', async () => {
      (queueService.publish as jest.Mock).mockResolvedValueOnce({
        success: true,
        degraded: true,
        error: new Error('Redis unavailable'),
      });

      const createJobDto = {
        task: 'Test task',
        payload: { test: 'data' },
      };

      // Should not throw even if queue fails
      const result = await service.createJob('tenant-123', createJobDto);

      expect(result.id).toBe('job-123');
      expect(queueService.publish).toHaveBeenCalled();
    });
  });

  describe('getJob', () => {
    it('should return a job by id', async () => {
      (prismaService.job.findUnique as jest.Mock).mockResolvedValueOnce(mockJob);

      const result = await service.getJob('job-123');

      expect(prismaService.job.findUnique).toHaveBeenCalledWith({
        where: { id: 'job-123' },
      });
      expect(result.id).toBe('job-123');
    });

    it('should throw error when job not found', async () => {
      (prismaService.job.findUnique as jest.Mock).mockResolvedValueOnce(null);

      await expect(service.getJob('nonexistent')).rejects.toThrow('Job not found');
    });
  });
});
