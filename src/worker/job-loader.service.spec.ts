import { Test, TestingModule } from '@nestjs/testing';
import { JobLoaderService } from './job-loader.service';
import { PrismaService } from '../config/prisma.service';
import { WorkerLoggerService } from './worker-logger.service';
import { JobStatus, PolicyType } from '@prisma/client';

describe('JobLoaderService', () => {
  let service: JobLoaderService;
  let prismaService: PrismaService;
  let logger: WorkerLoggerService;

  const mockJob = {
    id: 'job-123',
    tenantId: 'tenant-123',
    task: 'test-task',
    payload: { test: 'data' },
    status: JobStatus.PENDING,
    policyType: PolicyType.IMMEDIATE,
    policyConfig: null,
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
        JobLoaderService,
        {
          provide: PrismaService,
          useValue: {
            job: {
              findUnique: jest.fn(),
            },
          },
        },
        {
          provide: WorkerLoggerService,
          useValue: {
            debug: jest.fn(),
            warn: jest.fn(),
            error: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<JobLoaderService>(JobLoaderService);
    prismaService = module.get<PrismaService>(PrismaService);
    logger = module.get<WorkerLoggerService>(WorkerLoggerService);
  });

  describe('loadJob', () => {
    it('should load job from database successfully', async () => {
      (prismaService.job.findUnique as jest.Mock).mockResolvedValue(mockJob);

      const result = await service.loadJob('job-123');

      expect(result).toEqual(mockJob);
      expect(prismaService.job.findUnique).toHaveBeenCalledWith({
        where: { id: 'job-123' },
      });
      expect(logger.debug).toHaveBeenCalledWith('Job loaded from database', {
        jobId: 'job-123',
        task: 'test-task',
        status: JobStatus.PENDING,
      });
    });

    it('should return null when job not found', async () => {
      (prismaService.job.findUnique as jest.Mock).mockResolvedValue(null);

      const result = await service.loadJob('nonexistent');

      expect(result).toBeNull();
      expect(logger.warn).toHaveBeenCalledWith('Job not found in database', {
        jobId: 'nonexistent',
      });
    });

    it('should throw error on database failure', async () => {
      const dbError = new Error('Database connection failed');
      (prismaService.job.findUnique as jest.Mock).mockRejectedValue(dbError);

      await expect(service.loadJob('job-123')).rejects.toThrow(dbError);
      expect(logger.error).toHaveBeenCalledWith(
        'Failed to load job from database',
        {
          jobId: 'job-123',
          error: 'Database connection failed',
        },
      );
    });
  });
});
