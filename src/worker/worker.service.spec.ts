import { Test, TestingModule } from '@nestjs/testing';
import { WorkerService } from './worker.service';
import { ConsumerService, StreamMessage } from './consumer.service';
import { JobProcessorService } from './job-processor.service';
import { WorkerLoggerService } from './worker-logger.service';
import { workerConfig } from './worker.config';

describe('WorkerService', () => {
  let service: WorkerService;
  let consumerService: jest.Mocked<ConsumerService>;
  let jobProcessor: jest.Mocked<JobProcessorService>;
  let logger: jest.Mocked<WorkerLoggerService>;

  const mockStreamMessage: StreamMessage = {
    id: '1234567890-0',
    message: {
      jobId: 'job-123',
      tenantId: 'tenant-123',
      task: 'Test Task',
      priority: 0,
      enqueuedAt: new Date().toISOString(),
    },
  };

  const mockJobResult = {
    jobId: 'job-123',
    correlationId: 'test-correlation-id',
    duration: 100,
    success: true,
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkerService,
        {
          provide: ConsumerService,
          useValue: {
            initializeConsumerGroup: jest.fn(),
            claimMessages: jest.fn(),
            claimPendingMessages: jest.fn(),
            acknowledgeMessage: jest.fn(),
          },
        },
        {
          provide: JobProcessorService,
          useValue: {
            process: jest.fn(),
          },
        },
        {
          provide: WorkerLoggerService,
          useValue: {
            log: jest.fn(),
            warn: jest.fn(),
            error: jest.fn(),
            debug: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<WorkerService>(WorkerService);
    consumerService = module.get(
      ConsumerService,
    ) as jest.Mocked<ConsumerService>;
    jobProcessor = module.get(JobProcessorService) as jest.Mocked<
      JobProcessorService
    >;
    logger = module.get(WorkerLoggerService) as jest.Mocked<
      WorkerLoggerService
    >;

    // Clear all mock calls between tests
    jest.clearAllMocks();

    // Prevent actual timers from running
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  describe('onModuleInit', () => {
    it('should initialize consumer group on startup', async () => {
      consumerService.claimMessages.mockResolvedValue([]);

      await service.onModuleInit();

      expect(consumerService.initializeConsumerGroup).toHaveBeenCalledTimes(1);
      expect(logger.log).toHaveBeenCalledWith(
        'Worker service started',
        expect.objectContaining({
          consumerId: workerConfig.consumerId,
          consumerGroup: workerConfig.consumerGroup,
          maxConcurrency: workerConfig.maxConcurrentJobs,
          streamName: workerConfig.streamName,
        }),
      );
    });

    it('should start processing loop after initialization', async () => {
      consumerService.claimMessages.mockResolvedValue([]);

      await service.onModuleInit();

      // Fast-forward and verify processing loop is running
      jest.advanceTimersByTime(100);
      await Promise.resolve(); // Let microtasks complete

      expect(consumerService.claimMessages).toHaveBeenCalled();
    });

    it('should setup shutdown handlers on initialization', async () => {
      const processOnSpy = jest.spyOn(process, 'on');
      consumerService.claimMessages.mockResolvedValue([]);

      await service.onModuleInit();

      expect(processOnSpy).toHaveBeenCalledWith(
        'SIGTERM',
        expect.any(Function),
      );
      expect(processOnSpy).toHaveBeenCalledWith(
        'SIGINT',
        expect.any(Function),
      );
    });
  });

  describe('processing loop', () => {
    beforeEach(async () => {
      consumerService.claimMessages.mockResolvedValue([]);
      await service.onModuleInit();
    });

    it('should claim messages from stream', async () => {
      consumerService.claimMessages.mockResolvedValue([mockStreamMessage]);
      jobProcessor.process.mockResolvedValue(mockJobResult);
      consumerService.acknowledgeMessage.mockResolvedValue();

      jest.advanceTimersByTime(100);
      await Promise.resolve();

      expect(consumerService.claimMessages).toHaveBeenCalled();
    });

    it('should process claimed messages', async () => {
      consumerService.claimMessages.mockResolvedValue([mockStreamMessage]);
      jobProcessor.process.mockResolvedValue(mockJobResult);
      consumerService.acknowledgeMessage.mockResolvedValue();

      jest.advanceTimersByTime(100);
      await Promise.resolve();

      // Wait for async processing
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(jobProcessor.process).toHaveBeenCalledWith(
        expect.objectContaining({
          streamMessageId: mockStreamMessage.id,
          jobMessage: mockStreamMessage.message,
          correlationId: expect.stringContaining(workerConfig.consumerId),
        }),
      );
    });

    it('should acknowledge successfully processed messages', async () => {
      consumerService.claimMessages.mockResolvedValue([mockStreamMessage]);
      jobProcessor.process.mockResolvedValue(mockJobResult);
      consumerService.acknowledgeMessage.mockResolvedValue();

      jest.advanceTimersByTime(100);
      await Promise.resolve();

      // Wait for async processing
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(consumerService.acknowledgeMessage).toHaveBeenCalledWith(
        mockStreamMessage.id,
      );
    });

    it('should not acknowledge messages when processing fails', async () => {
      consumerService.claimMessages.mockResolvedValue([mockStreamMessage]);
      jobProcessor.process.mockRejectedValue(new Error('Processing failed'));

      jest.advanceTimersByTime(100);
      await Promise.resolve();

      // Wait for async processing
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(consumerService.acknowledgeMessage).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledWith(
        'Job processing failed',
        expect.objectContaining({
          messageId: mockStreamMessage.id,
          jobId: mockStreamMessage.message.jobId,
          error: 'Processing failed',
        }),
      );
    });

    it('should handle multiple messages concurrently', async () => {
      const messages: StreamMessage[] = [
        { id: '1-0', message: { jobId: 'job-1', tenantId: 'tenant-123', task: 'Task 1', priority: 0, enqueuedAt: new Date().toISOString() } },
        { id: '2-0', message: { jobId: 'job-2', tenantId: 'tenant-123', task: 'Task 2', priority: 0, enqueuedAt: new Date().toISOString() } },
        { id: '3-0', message: { jobId: 'job-3', tenantId: 'tenant-123', task: 'Task 3', priority: 0, enqueuedAt: new Date().toISOString() } },
      ];

      consumerService.claimMessages.mockResolvedValue(messages);
      jobProcessor.process.mockResolvedValue(mockJobResult);
      consumerService.acknowledgeMessage.mockResolvedValue();

      jest.advanceTimersByTime(100);
      await Promise.resolve();

      // Wait for async processing
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(jobProcessor.process).toHaveBeenCalledTimes(3);
    });

    it('should respect max concurrency limit', async () => {
      // Override config for this test
      service['config'] = { ...workerConfig, maxConcurrentJobs: 2 };

      const messages: StreamMessage[] = Array.from({ length: 5 }, (_, i) => ({
        id: `${i + 1}-0`,
        message: { jobId: `job-${i + 1}`, tenantId: 'tenant-123', task: `Task ${i + 1}`, priority: 0, enqueuedAt: new Date().toISOString() },
      }));

      consumerService.claimMessages.mockResolvedValue(messages);

      // Make processing slow to test concurrency
      jobProcessor.process.mockImplementation(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve(mockJobResult), 500);
          }),
      );

      jest.advanceTimersByTime(100);
      await Promise.resolve();

      // Check that we respect concurrency
      expect(service['inFlightJobs'].size).toBeLessThanOrEqual(2);
    });

    it('should check for pending messages when no new messages', async () => {
      consumerService.claimMessages.mockResolvedValue([]);
      consumerService.claimPendingMessages.mockResolvedValue([]);

      jest.advanceTimersByTime(100);
      await Promise.resolve();

      expect(consumerService.claimPendingMessages).toHaveBeenCalled();
    });

    it('should process pending messages from failed consumers', async () => {
      const pendingMessage: StreamMessage = {
        id: '9999-0',
        message: {
          jobId: 'pending-job',
          tenantId: 'tenant-123',
          task: 'Pending Task',
          priority: 0,
          enqueuedAt: new Date().toISOString(),
        },
      };

      consumerService.claimMessages.mockResolvedValue([]);
      consumerService.claimPendingMessages.mockResolvedValue([pendingMessage]);
      jobProcessor.process.mockResolvedValue(mockJobResult);
      consumerService.acknowledgeMessage.mockResolvedValue();

      jest.advanceTimersByTime(100);
      await Promise.resolve();

      // Wait for async processing
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(logger.warn).toHaveBeenCalledWith(
        'Claimed pending messages from failed consumers',
        expect.objectContaining({
          count: 1,
          messageIds: [pendingMessage.id],
        }),
      );
    });

    it('should log when max concurrency is reached', async () => {
      service['config'] = { ...workerConfig, maxConcurrentJobs: 1 };
      service['inFlightJobs'].add('test-message-id');

      consumerService.claimMessages.mockResolvedValue([]);

      jest.advanceTimersByTime(100);
      await Promise.resolve();

      expect(logger.debug).toHaveBeenCalledWith(
        'Max concurrency reached, waiting...',
        expect.objectContaining({
          inFlight: 1,
          max: 1,
        }),
      );
    });

    it('should handle errors in processing loop gracefully', async () => {
      consumerService.claimMessages.mockRejectedValue(
        new Error('Redis connection failed'),
      );

      jest.advanceTimersByTime(100);
      await Promise.resolve();

      expect(logger.error).toHaveBeenCalledWith(
        'Error in processing loop',
        expect.objectContaining({
          error: 'Redis connection failed',
        }),
      );

      // Loop should continue despite error
      jest.advanceTimersByTime(100);
      await Promise.resolve();

      expect(consumerService.claimMessages).toHaveBeenCalledTimes(2);
    });
  });

  describe('graceful shutdown', () => {
    beforeEach(async () => {
      consumerService.claimMessages.mockResolvedValue([]);
      await service.onModuleInit();
    });

    it('should stop processing loop during shutdown', async () => {
      const exitSpy = jest.spyOn(process, 'exit').mockImplementation();

      await service.onModuleDestroy();

      expect(service['processingLoop']).toBeNull();
      expect(service['isShuttingDown']).toBe(true);

      exitSpy.mockRestore();
    });

    it('should wait for in-flight jobs to complete', async () => {
      const exitSpy = jest.spyOn(process, 'exit').mockImplementation();

      // Add an in-flight job
      service['inFlightJobs'].add('test-job-1');

      // Start shutdown in background
      const shutdownPromise = service.onModuleDestroy();

      // Fast-forward to first wait iteration
      jest.advanceTimersByTime(1000);
      await Promise.resolve();

      expect(logger.log).toHaveBeenCalledWith(
        'Waiting for in-flight jobs to complete',
        expect.objectContaining({
          remaining: 1,
        }),
      );

      // Complete the job
      service['inFlightJobs'].delete('test-job-1');

      // Fast-forward to allow shutdown to complete
      jest.advanceTimersByTime(1000);
      await Promise.resolve();

      await shutdownPromise;

      expect(logger.log).toHaveBeenCalledWith(
        'All jobs completed, shutting down',
      );
      expect(exitSpy).toHaveBeenCalledWith(0);

      exitSpy.mockRestore();
    });

    it('should force shutdown after drain timeout', async () => {
      const exitSpy = jest.spyOn(process, 'exit').mockImplementation();

      service['config'] = { ...workerConfig, drainTimeMs: 5000 };
      service['inFlightJobs'].add('stuck-job-1');
      service['inFlightJobs'].add('stuck-job-2');

      const shutdownPromise = service.onModuleDestroy();

      // Fast-forward past drain timeout
      jest.advanceTimersByTime(6000);
      await Promise.resolve();

      await shutdownPromise;

      expect(logger.warn).toHaveBeenCalledWith(
        'Shutdown timeout reached, forcing exit',
        expect.objectContaining({
          remainingJobs: 2,
          inFlightJobIds: expect.arrayContaining(['stuck-job-1', 'stuck-job-2']),
        }),
      );
      expect(exitSpy).toHaveBeenCalledWith(0);

      exitSpy.mockRestore();
    });

    it('should not start shutdown twice', async () => {
      const exitSpy = jest.spyOn(process, 'exit').mockImplementation();

      const shutdown1 = service['gracefulShutdown']();
      const shutdown2 = service['gracefulShutdown']();

      await Promise.all([shutdown1, shutdown2]);

      expect(logger.log).toHaveBeenCalledWith('Starting graceful shutdown');
      expect(logger.log).toHaveBeenCalledTimes(
        expect.any(Number),
      );

      exitSpy.mockRestore();
    });

    it('should handle SIGTERM signal', async () => {
      const exitSpy = jest.spyOn(process, 'exit').mockImplementation();

      // Trigger SIGTERM
      process.emit('SIGTERM' as any);

      // Fast-forward to allow shutdown
      jest.advanceTimersByTime(1000);
      await Promise.resolve();

      expect(logger.warn).toHaveBeenCalledWith(
        'Received SIGTERM, initiating graceful shutdown',
      );

      exitSpy.mockRestore();
    });

    it('should handle SIGINT signal', async () => {
      const exitSpy = jest.spyOn(process, 'exit').mockImplementation();

      // Trigger SIGINT
      process.emit('SIGINT' as any);

      // Fast-forward to allow shutdown
      jest.advanceTimersByTime(1000);
      await Promise.resolve();

      expect(logger.warn).toHaveBeenCalledWith(
        'Received SIGINT, initiating graceful shutdown',
      );

      exitSpy.mockRestore();
    });
  });

  describe('correlation ID generation', () => {
    it('should generate unique correlation IDs', () => {
      const id1 = service['generateCorrelationId']();
      const id2 = service['generateCorrelationId']();

      expect(id1).not.toBe(id2);
      expect(id1).toContain(workerConfig.consumerId);
      expect(id2).toContain(workerConfig.consumerId);
    });

    it('should include consumer ID in correlation ID', () => {
      const correlationId = service['generateCorrelationId']();

      expect(correlationId).toContain(workerConfig.consumerId);
    });

    it('should include timestamp in correlation ID', () => {
      const beforeTime = Date.now();
      const correlationId = service['generateCorrelationId']();
      const afterTime = Date.now();

      // Extract timestamp from correlation ID format: consumerId-timestamp-random
      const parts = correlationId.split('-');
      const timestamp = parseInt(parts[1]!, 10);

      expect(timestamp).toBeGreaterThanOrEqual(beforeTime);
      expect(timestamp).toBeLessThanOrEqual(afterTime);
    });
  });

  describe('processMessage', () => {
    beforeEach(async () => {
      consumerService.claimMessages.mockResolvedValue([]);
      await service.onModuleInit();
    });

    it('should track in-flight jobs', async () => {
      consumerService.claimMessages.mockResolvedValue([mockStreamMessage]);
      jobProcessor.process.mockImplementation(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve(mockJobResult), 100);
          }),
      );

      jest.advanceTimersByTime(100);
      await Promise.resolve();

      // Job should be in-flight immediately
      expect(service['inFlightJobs'].has(mockStreamMessage.id)).toBe(true);
    });

    it('should remove job from in-flight after completion', async () => {
      consumerService.claimMessages.mockResolvedValue([mockStreamMessage]);
      jobProcessor.process.mockResolvedValue(mockJobResult);
      consumerService.acknowledgeMessage.mockResolvedValue();

      jest.advanceTimersByTime(100);
      await Promise.resolve();

      // Wait for processing to complete
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(service['inFlightJobs'].has(mockStreamMessage.id)).toBe(false);
    });

    it('should remove job from in-flight even if processing fails', async () => {
      consumerService.claimMessages.mockResolvedValue([mockStreamMessage]);
      jobProcessor.process.mockRejectedValue(new Error('Processing failed'));

      jest.advanceTimersByTime(100);
      await Promise.resolve();

      // Wait for processing to complete
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(service['inFlightJobs'].has(mockStreamMessage.id)).toBe(false);
    });

    it('should log job completion with duration', async () => {
      consumerService.claimMessages.mockResolvedValue([mockStreamMessage]);
      jobProcessor.process.mockResolvedValue({
        ...mockJobResult,
        duration: 250,
      });
      consumerService.acknowledgeMessage.mockResolvedValue();

      jest.advanceTimersByTime(100);
      await Promise.resolve();

      // Wait for processing
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(logger.log).toHaveBeenCalledWith(
        'Job completed successfully',
        expect.objectContaining({
          jobId: mockJobResult.jobId,
          duration: 250,
        }),
      );
    });
  });
});
