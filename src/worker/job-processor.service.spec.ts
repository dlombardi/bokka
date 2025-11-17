import { Test, TestingModule } from '@nestjs/testing';
import { JobProcessorService } from './job-processor.service';
import { JobLoaderService } from './job-loader.service';
import { StatusManagerService } from './status-manager.service';
import { WorkerLoggerService } from './worker-logger.service';
import { JobStatus, PolicyType } from '@prisma/client';

describe('JobProcessorService', () => {
  let service: JobProcessorService;
  let jobLoader: JobLoaderService;
  let statusManager: StatusManagerService;
  let logger: WorkerLoggerService;

  const mockJob = {
    id: 'job-123',
    tenantId: 'tenant-123',
    task: 'test-task',
    payload: { test: 'data' },
    status: JobStatus.PENDING,
    policyType: PolicyType.IMMEDIATE,
    policyConfig: { setting: 'value' },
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
        JobProcessorService,
        {
          provide: JobLoaderService,
          useValue: {
            loadJob: jest.fn(),
          },
        },
        {
          provide: StatusManagerService,
          useValue: {
            markRunning: jest.fn(),
            markCompleted: jest.fn(),
            markFailed: jest.fn(),
          },
        },
        {
          provide: WorkerLoggerService,
          useValue: {
            log: jest.fn(),
            error: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<JobProcessorService>(JobProcessorService);
    jobLoader = module.get<JobLoaderService>(JobLoaderService);
    statusManager = module.get<StatusManagerService>(StatusManagerService);
    logger = module.get<WorkerLoggerService>(WorkerLoggerService);
  });

  describe('process', () => {
    const processOptions = {
      streamMessageId: 'stream-msg-123',
      jobMessage: {
        jobId: 'job-123',
        tenantId: 'tenant-123',
        task: 'test-task',
        priority: 0,
        enqueuedAt: new Date().toISOString(),
      },
      correlationId: 'corr-123',
    };

    it('should process job successfully', async () => {
      (jobLoader.loadJob as jest.Mock).mockResolvedValue(mockJob);
      (statusManager.markRunning as jest.Mock).mockResolvedValue(undefined);
      (statusManager.markCompleted as jest.Mock).mockResolvedValue(undefined);

      const result = await service.process(processOptions);

      expect(result.success).toBe(true);
      expect(result.jobId).toBe('job-123');
      expect(result.correlationId).toBe('corr-123');
      expect(result.duration).toBeGreaterThan(0);

      // Verify workflow
      expect(jobLoader.loadJob).toHaveBeenCalledWith('job-123');
      expect(statusManager.markRunning).toHaveBeenCalledWith(
        'job-123',
        expect.any(Date),
      );
      expect(statusManager.markCompleted).toHaveBeenCalledWith(
        'job-123',
        expect.any(Date),
      );

      // Verify logging
      expect(logger.log).toHaveBeenCalledWith('Job loaded from database', {
        correlationId: 'corr-123',
        jobId: 'job-123',
        task: 'test-task',
        status: JobStatus.PENDING,
        policyType: PolicyType.IMMEDIATE,
      });

      expect(logger.log).toHaveBeenCalledWith('Processing job payload', {
        correlationId: 'corr-123',
        jobId: 'job-123',
        task: 'test-task',
        payload: { test: 'data' },
        policyType: PolicyType.IMMEDIATE,
        policyConfig: { setting: 'value' },
        tenantId: 'tenant-123',
      });
    });

    it('should handle job not found error', async () => {
      (jobLoader.loadJob as jest.Mock).mockResolvedValue(null);
      (statusManager.markFailed as jest.Mock).mockResolvedValue(undefined);

      const result = await service.process(processOptions);

      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
      expect(result.error?.message).toContain('Job not found');

      expect(statusManager.markFailed).toHaveBeenCalledWith(
        'job-123',
        'Job not found: job-123',
        expect.any(Date),
      );

      expect(logger.error).toHaveBeenCalledWith('Job processing failed', {
        correlationId: 'corr-123',
        jobId: 'job-123',
        error: 'Job not found: job-123',
        stack: expect.any(String),
        duration: expect.any(Number),
      });
    });

    it('should handle database errors gracefully', async () => {
      const dbError = new Error('Database connection failed');
      (jobLoader.loadJob as jest.Mock).mockRejectedValue(dbError);
      (statusManager.markFailed as jest.Mock).mockResolvedValue(undefined);

      const result = await service.process(processOptions);

      expect(result.success).toBe(false);
      expect(result.error).toBe(dbError);

      expect(statusManager.markFailed).toHaveBeenCalledWith(
        'job-123',
        'Database connection failed',
        expect.any(Date),
      );
    });

    it('should handle processing errors', async () => {
      (jobLoader.loadJob as jest.Mock).mockResolvedValue(mockJob);
      (statusManager.markRunning as jest.Mock).mockRejectedValue(
        new Error('Update failed'),
      );
      (statusManager.markFailed as jest.Mock).mockResolvedValue(undefined);

      const result = await service.process(processOptions);

      expect(result.success).toBe(false);
      expect(result.error?.message).toBe('Update failed');

      expect(statusManager.markFailed).toHaveBeenCalled();
    });

    it('should include timing information', async () => {
      (jobLoader.loadJob as jest.Mock).mockResolvedValue(mockJob);
      (statusManager.markRunning as jest.Mock).mockResolvedValue(undefined);
      (statusManager.markCompleted as jest.Mock).mockResolvedValue(undefined);

      const result = await service.process(processOptions);

      expect(result.duration).toBeGreaterThan(0);
      expect(result.duration).toBeLessThan(10000); // Less than 10 seconds
    });
  });
});
