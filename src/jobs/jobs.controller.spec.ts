import { Test, TestingModule } from '@nestjs/testing';
import { JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';
import { JobStatus } from '@prisma/client';

describe('JobsController', () => {
  let controller: JobsController;
  let service: JobsService;

  const mockTenant = {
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

  const mockJobResponse = {
    id: 'job-123',
    status: JobStatus.PENDING,
    task: 'Test task',
    createdAt: new Date(),
    tenantId: 'tenant-123',
    result: null,
    error: null,
    completedAt: null,
    currentAttempt: 0,
    maxAttempts: 4,
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [JobsController],
      providers: [
        {
          provide: JobsService,
          useValue: {
            createJob: jest.fn().mockResolvedValue(mockJobResponse),
            getJob: jest.fn().mockResolvedValue(mockJobResponse),
          },
        },
      ],
    }).compile();

    controller = module.get<JobsController>(JobsController);
    service = module.get<JobsService>(JobsService);
  });

  describe('create', () => {
    it('should create a job', async () => {
      const createJobDto = {
        task: 'Test task',
        payload: { test: 'data' },
      };

      const result = await controller.create(mockTenant as any, createJobDto);

      expect(service.createJob).toHaveBeenCalledWith('tenant-123', createJobDto);
      expect(result).toEqual(mockJobResponse);
    });

    it('should pass policy configuration to service', async () => {
      const createJobDto = {
        task: 'Test task',
        payload: { test: 'data' },
        policy: {
          maxRetries: 5,
          maxCost: 10.00,
        },
      };

      await controller.create(mockTenant as any, createJobDto);

      expect(service.createJob).toHaveBeenCalledWith('tenant-123', createJobDto);
    });

    it('should handle idempotency key', async () => {
      const createJobDto = {
        task: 'Test task',
        payload: { test: 'data' },
        idempotency_key: 'test-key-123',
      };

      await controller.create(mockTenant as any, createJobDto);

      expect(service.createJob).toHaveBeenCalledWith('tenant-123', createJobDto);
    });
  });

  describe('findOne', () => {
    it('should return a job by id', async () => {
      const result = await controller.findOne('job-123');

      expect(service.getJob).toHaveBeenCalledWith('job-123');
      expect(result).toEqual(mockJobResponse);
    });
  });
});
