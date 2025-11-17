import { Test, TestingModule } from '@nestjs/testing';
import { StatusManagerService } from './status-manager.service';
import { PrismaService } from '../config/prisma.service';
import { WorkerLoggerService } from './worker-logger.service';
import { JobStatus } from '@prisma/client';

describe('StatusManagerService', () => {
  let service: StatusManagerService;
  let prismaService: PrismaService;
  let logger: WorkerLoggerService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StatusManagerService,
        {
          provide: PrismaService,
          useValue: {
            job: {
              update: jest.fn(),
            },
          },
        },
        {
          provide: WorkerLoggerService,
          useValue: {
            debug: jest.fn(),
            error: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<StatusManagerService>(StatusManagerService);
    prismaService = module.get<PrismaService>(PrismaService);
    logger = module.get<WorkerLoggerService>(WorkerLoggerService);
  });

  describe('markRunning', () => {
    it('should update job status to RUNNING', async () => {
      const startedAt = new Date();
      (prismaService.job.update as jest.Mock).mockResolvedValue({});

      await service.markRunning('job-123', startedAt);

      expect(prismaService.job.update).toHaveBeenCalledWith({
        where: { id: 'job-123' },
        data: {
          status: JobStatus.RUNNING,
          updatedAt: startedAt,
        },
      });
      expect(logger.debug).toHaveBeenCalledWith('Job marked as running', {
        jobId: 'job-123',
        startedAt,
      });
    });

    it('should throw error on database failure', async () => {
      const startedAt = new Date();
      const dbError = new Error('Update failed');
      (prismaService.job.update as jest.Mock).mockRejectedValue(dbError);

      await expect(service.markRunning('job-123', startedAt)).rejects.toThrow(
        dbError,
      );
      expect(logger.error).toHaveBeenCalledWith(
        'Failed to update job status to running',
        {
          jobId: 'job-123',
          error: 'Update failed',
        },
      );
    });
  });

  describe('markCompleted', () => {
    it('should update job status to COMPLETED without result', async () => {
      const completedAt = new Date();
      (prismaService.job.update as jest.Mock).mockResolvedValue({});

      await service.markCompleted('job-123', completedAt);

      expect(prismaService.job.update).toHaveBeenCalledWith({
        where: { id: 'job-123' },
        data: {
          status: JobStatus.COMPLETED,
          result: undefined,
          completedAt,
          updatedAt: expect.any(Date),
        },
      });
      expect(logger.debug).toHaveBeenCalledWith('Job marked as completed', {
        jobId: 'job-123',
        completedAt,
      });
    });

    it('should update job status to COMPLETED with result', async () => {
      const completedAt = new Date();
      const result = 'Here is the response from the AI model...';
      (prismaService.job.update as jest.Mock).mockResolvedValue({});

      await service.markCompleted('job-123', completedAt, result);

      expect(prismaService.job.update).toHaveBeenCalledWith({
        where: { id: 'job-123' },
        data: {
          status: JobStatus.COMPLETED,
          result: 'Here is the response from the AI model...',
          completedAt,
          updatedAt: expect.any(Date),
        },
      });
    });

    it('should throw error on database failure', async () => {
      const completedAt = new Date();
      const dbError = new Error('Update failed');
      (prismaService.job.update as jest.Mock).mockRejectedValue(dbError);

      await expect(
        service.markCompleted('job-123', completedAt),
      ).rejects.toThrow(dbError);
      expect(logger.error).toHaveBeenCalledWith(
        'Failed to update job status to completed',
        {
          jobId: 'job-123',
          error: 'Update failed',
        },
      );
    });
  });

  describe('markFailed', () => {
    it('should update job status to FAILED', async () => {
      const failedAt = new Date();
      const errorMessage = 'Processing failed';
      (prismaService.job.update as jest.Mock).mockResolvedValue({});

      await service.markFailed('job-123', errorMessage, failedAt);

      expect(prismaService.job.update).toHaveBeenCalledWith({
        where: { id: 'job-123' },
        data: {
          status: JobStatus.FAILED,
          finalError: errorMessage,
          completedAt: failedAt,
          updatedAt: expect.any(Date),
        },
      });
      expect(logger.debug).toHaveBeenCalledWith('Job marked as failed', {
        jobId: 'job-123',
        errorMessage,
      });
    });

    it('should not throw error on database failure (graceful degradation)', async () => {
      const failedAt = new Date();
      const dbError = new Error('Update failed');
      (prismaService.job.update as jest.Mock).mockRejectedValue(dbError);

      // Should not throw - job processing already failed
      await service.markFailed('job-123', 'Processing failed', failedAt);

      expect(logger.error).toHaveBeenCalledWith(
        'Failed to update job status to failed',
        {
          jobId: 'job-123',
          error: 'Update failed',
        },
      );
    });
  });
});
