import { Test, TestingModule } from '@nestjs/testing';
import { QueueService } from './queue.service';
import { RedisService } from '../config/redis.service';
import { Logger } from '@nestjs/common';

describe('QueueService', () => {
  let service: QueueService;
  let redisService: RedisService;
  let mockRedisClient: any;

  beforeEach(async () => {
    // Create mock ioredis client
    mockRedisClient = {
      xadd: jest.fn().mockResolvedValue('1234567890-0'),
      xgroup: jest.fn().mockResolvedValue('OK'),
      ping: jest.fn().mockResolvedValue('PONG'),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        QueueService,
        {
          provide: RedisService,
          useValue: {
            getClient: jest.fn().mockReturnValue(mockRedisClient),
          },
        },
      ],
    }).compile();

    service = module.get<QueueService>(QueueService);
    redisService = module.get<RedisService>(RedisService);

    // Suppress logger output during tests
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('onModuleInit', () => {
    it('should initialize stream and consumer group', async () => {
      await service.onModuleInit();

      expect(mockRedisClient.xgroup).toHaveBeenCalledWith(
        'CREATE',
        'stream:jobs',
        'job-processors',
        '0',
        'MKSTREAM',
      );
    });

    it('should handle BUSYGROUP error gracefully', async () => {
      const busyError = new Error('BUSYGROUP Consumer Group name already exists');
      mockRedisClient.xgroup.mockRejectedValueOnce(busyError);

      await service.onModuleInit();

      // Should not throw, should log that group exists
      expect(mockRedisClient.xgroup).toHaveBeenCalled();
    });

    it('should handle Redis unavailable', async () => {
      jest.spyOn(redisService, 'getClient').mockReturnValue(null);

      await service.onModuleInit();

      const metrics = service.getMetrics();
      expect(metrics.redisHealthy).toBe(false);
    });
  });

  describe('publish', () => {
    beforeEach(async () => {
      // Initialize service
      await service.onModuleInit();
    });

    it('should successfully publish job to Redis Stream', async () => {
      const jobMessage = {
        jobId: 'job-123',
        tenantId: 'tenant-123',
        task: 'Test task',
        priority: 0,
        enqueuedAt: new Date().toISOString(),
      };

      const result = await service.publish(jobMessage);

      expect(result.success).toBe(true);
      expect(result.degraded).toBe(false);
      expect(result.messageId).toBe('1234567890-0');
      expect(mockRedisClient.xadd).toHaveBeenCalledWith(
        'stream:jobs',
        'MAXLEN',
        '~',
        '100000',
        '*',
        'jobId',
        'job-123',
        'tenantId',
        'tenant-123',
        'task',
        'Test task',
        'priority',
        '0',
        'enqueuedAt',
        jobMessage.enqueuedAt,
      );
    });

    it('should record metrics on successful publish', async () => {
      const jobMessage = {
        jobId: 'job-123',
        tenantId: 'tenant-123',
        task: 'Test task',
        priority: 0,
        enqueuedAt: new Date().toISOString(),
      };

      await service.publish(jobMessage);

      const metrics = service.getMetrics();
      expect(metrics.publishedCount).toBe(1);
      expect(metrics.failedPublishCount).toBe(0);
      expect(metrics.redisHealthy).toBe(true);
    });

    it('should handle Redis failure gracefully', async () => {
      mockRedisClient.xadd.mockRejectedValueOnce(new Error('Connection failed'));

      const jobMessage = {
        jobId: 'job-123',
        tenantId: 'tenant-123',
        task: 'Test task',
        priority: 0,
        enqueuedAt: new Date().toISOString(),
      };

      const result = await service.publish(jobMessage);

      expect(result.success).toBe(true); // DB insert succeeded
      expect(result.degraded).toBe(true); // Redis failed
      expect(result.error).toBeDefined();
    });

    it('should open circuit breaker after max failures', async () => {
      mockRedisClient.xadd.mockRejectedValue(new Error('Connection failed'));

      const jobMessage = {
        jobId: 'job-123',
        tenantId: 'tenant-123',
        task: 'Test task',
        priority: 0,
        enqueuedAt: new Date().toISOString(),
      };

      // Trigger 5 failures to open circuit breaker
      for (let i = 0; i < 5; i++) {
        await service.publish(jobMessage);
      }

      const metrics = service.getMetrics();
      expect(metrics.redisHealthy).toBe(false);
      expect(metrics.failedPublishCount).toBe(5);
    });

    it('should skip Redis when circuit breaker is open', async () => {
      // Open circuit breaker
      mockRedisClient.xadd.mockRejectedValue(new Error('Connection failed'));
      for (let i = 0; i < 5; i++) {
        await service.publish({
          jobId: `job-${i}`,
          tenantId: 'tenant-123',
          task: 'Test',
          priority: 0,
          enqueuedAt: new Date().toISOString(),
        });
      }

      // Reset mock to ensure xadd is not called
      mockRedisClient.xadd.mockClear();

      // Try to publish with circuit open
      const result = await service.publish({
        jobId: 'job-new',
        tenantId: 'tenant-123',
        task: 'Test',
        priority: 0,
        enqueuedAt: new Date().toISOString(),
      });

      expect(result.success).toBe(true);
      expect(result.degraded).toBe(true);
      expect(mockRedisClient.xadd).not.toHaveBeenCalled();
    });

    it('should handle null Redis client', async () => {
      jest.spyOn(redisService, 'getClient').mockReturnValue(null);

      const jobMessage = {
        jobId: 'job-123',
        tenantId: 'tenant-123',
        task: 'Test task',
        priority: 0,
        enqueuedAt: new Date().toISOString(),
      };

      const result = await service.publish(jobMessage);

      expect(result.success).toBe(true);
      expect(result.degraded).toBe(true);
      expect(result.error).toBeDefined();
    });
  });

  describe('getMetrics', () => {
    beforeEach(async () => {
      await service.onModuleInit();
    });

    it('should return queue metrics', () => {
      const metrics = service.getMetrics();

      expect(metrics).toHaveProperty('publishedCount');
      expect(metrics).toHaveProperty('failedPublishCount');
      expect(metrics).toHaveProperty('avgPublishLatencyMs');
      expect(metrics).toHaveProperty('redisHealthy');
    });

    it('should track metrics across multiple publishes', async () => {
      const jobMessage = {
        jobId: 'job-123',
        tenantId: 'tenant-123',
        task: 'Test task',
        priority: 0,
        enqueuedAt: new Date().toISOString(),
      };

      // Publish 3 jobs
      await service.publish(jobMessage);
      await service.publish({ ...jobMessage, jobId: 'job-456' });
      await service.publish({ ...jobMessage, jobId: 'job-789' });

      const metrics = service.getMetrics();
      expect(metrics.publishedCount).toBe(3);
      expect(metrics.avgPublishLatencyMs).toBeGreaterThanOrEqual(0);
    });
  });
});
