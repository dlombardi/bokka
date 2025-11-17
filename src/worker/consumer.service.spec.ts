import { Test, TestingModule } from '@nestjs/testing';
import { ConsumerService, StreamMessage } from './consumer.service';
import { RedisService } from '../config/redis.service';
import { WorkerLoggerService } from './worker-logger.service';
import { workerConfig } from './worker.config';
import type Redis from 'ioredis';

describe('ConsumerService', () => {
  let service: ConsumerService;
  let mockRedis: any;
  let logger: any;

  beforeEach(async () => {
    mockRedis = {
      xgroup: jest.fn(),
      xreadgroup: jest.fn(),
      xpending: jest.fn(),
      xclaim: jest.fn(),
      xack: jest.fn(),
    };

    const mockRedisService = {
      getClient: jest.fn().mockReturnValue(mockRedis),
    };

    const mockLogger = {
      log: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ConsumerService,
        {
          provide: RedisService,
          useValue: mockRedisService,
        },
        {
          provide: WorkerLoggerService,
          useValue: mockLogger,
        },
      ],
    }).compile();

    service = module.get<ConsumerService>(ConsumerService);
    logger = mockLogger;

    jest.clearAllMocks();
  });

  describe('constructor', () => {
    it('should initialize with Redis client', () => {
      expect(service).toBeDefined();
    });

    it('should throw if Redis client is not available', () => {
      const mockRedisServiceNull = {
        getClient: jest.fn().mockReturnValue(null),
      };

      expect(
        () =>
          new ConsumerService(
            mockRedisServiceNull as any,
            logger as any,
          ),
      ).toThrow('Redis client not available for consumer service');
    });

    it('should throw if Redis client is not ioredis', () => {
      const invalidClient = { someOtherMethod: jest.fn() };
      const mockRedisServiceInvalid = {
        getClient: jest.fn().mockReturnValue(invalidClient),
      };

      expect(
        () =>
          new ConsumerService(
            mockRedisServiceInvalid as any,
            logger as any,
          ),
      ).toThrow('ConsumerService requires ioredis client');
    });
  });

  describe('initializeConsumerGroup', () => {
    it('should create consumer group successfully', async () => {
      (mockRedis.xgroup as jest.Mock).mockResolvedValueOnce('OK' as any);

      await service.initializeConsumerGroup();

      expect(mockRedis.xgroup).toHaveBeenCalledWith(
        'CREATE',
        workerConfig.streamName,
        workerConfig.consumerGroup,
        '0',
        'MKSTREAM',
      );
      expect(logger.log).toHaveBeenCalledWith(
        'Consumer group created',
        expect.objectContaining({
          stream: workerConfig.streamName,
          group: workerConfig.consumerGroup,
          consumerId: workerConfig.consumerId,
        }),
      );
    });

    it('should handle existing consumer group gracefully (BUSYGROUP)', async () => {
      const busygroupError = new Error('BUSYGROUP Consumer Group name already exists');
      (mockRedis.xgroup as jest.Mock).mockRejectedValueOnce(busygroupError);

      await service.initializeConsumerGroup();

      expect(logger.debug).toHaveBeenCalledWith(
        'Consumer group already exists',
        expect.objectContaining({
          stream: workerConfig.streamName,
          group: workerConfig.consumerGroup,
        }),
      );
    });

    it('should throw on other errors', async () => {
      const otherError = new Error('Connection failed');
      (mockRedis.xgroup as jest.Mock).mockRejectedValueOnce(otherError);

      await expect(service.initializeConsumerGroup()).rejects.toThrow(
        'Connection failed',
      );
    });
  });

  describe('claimMessages', () => {
    it('should claim messages from stream successfully', async () => {
      const mockResults: any = [
        [
          'stream:jobs',
          [
            [
              '1234567890-0',
              ['jobId', 'job-123', 'task', 'Test Task', 'payload', '{"data":"test"}'],
            ],
          ],
        ],
      ];

      (mockRedis.xreadgroup as jest.Mock).mockResolvedValueOnce(mockResults);

      const messages = await service.claimMessages(5);

      expect(mockRedis.xreadgroup).toHaveBeenCalledWith(
        'GROUP',
        workerConfig.consumerGroup,
        workerConfig.consumerId,
        'COUNT',
        5,
        'BLOCK',
        workerConfig.blockTimeMs,
        'STREAMS',
        workerConfig.streamName,
        '>',
      );

      expect(messages).toHaveLength(1);
      expect(messages[0]).toEqual({
        id: '1234567890-0',
        message: {
          jobId: 'job-123',
          task: 'Test Task',
          payload: { data: 'test' },
        },
      });
    });

    it('should return empty array when no messages available', async () => {
      (mockRedis.xreadgroup as jest.Mock).mockResolvedValueOnce(null);

      const messages = await service.claimMessages(5);

      expect(messages).toEqual([]);
    });

    it('should parse multiple messages correctly', async () => {
      const mockResults: any = [
        [
          'stream:jobs',
          [
            ['1-0', ['jobId', 'job-1', 'task', 'Task 1', 'payload', '{}']],
            ['2-0', ['jobId', 'job-2', 'task', 'Task 2', 'payload', '{}']],
            ['3-0', ['jobId', 'job-3', 'task', 'Task 3', 'payload', '{}']],
          ],
        ],
      ];

      (mockRedis.xreadgroup as jest.Mock).mockResolvedValueOnce(mockResults);

      const messages = await service.claimMessages(3);

      expect(messages).toHaveLength(3);
      expect(messages[0]!.message.jobId).toBe('job-1');
      expect(messages[1]!.message.jobId).toBe('job-2');
      expect(messages[2]!.message.jobId).toBe('job-3');
    });

    it('should handle Redis errors', async () => {
      (mockRedis.xreadgroup as jest.Mock).mockRejectedValueOnce(new Error('Connection timeout'));

      await expect(service.claimMessages(5)).rejects.toThrow(
        'Connection timeout',
      );
      expect(logger.error).toHaveBeenCalledWith(
        'Error reading from stream',
        expect.objectContaining({
          error: 'Connection timeout',
        }),
      );
    });

    it('should log claimed messages', async () => {
      const mockResults: any = [
        [
          'stream:jobs',
          [['1-0', ['jobId', 'job-1', 'task', 'Task 1', 'payload', '{}']]],
        ],
      ];

      (mockRedis.xreadgroup as jest.Mock).mockResolvedValueOnce(mockResults);

      await service.claimMessages(5);

      expect(logger.debug).toHaveBeenCalledWith(
        'Claimed messages from stream',
        expect.objectContaining({
          count: 1,
          messageIds: ['1-0'],
        }),
      );
    });
  });

  describe('claimPendingMessages', () => {
    it('should claim pending messages that are idle', async () => {
      const mockPending: any = [
        ['1-0', 'consumer-1', 60000, 1], // messageId, consumer, idleTime, deliveryCount
        ['2-0', 'consumer-2', 120000, 2],
      ];

      const mockClaimedResults: any = [
        ['1-0', ['jobId', 'job-1', 'task', 'Task 1', 'payload', '{}']],
        ['2-0', ['jobId', 'job-2', 'task', 'Task 2', 'payload', '{}']],
      ];

      (mockRedis.xpending as jest.Mock).mockResolvedValueOnce(mockPending);
      (mockRedis.xclaim as jest.Mock).mockResolvedValueOnce(mockClaimedResults);

      const messages = await service.claimPendingMessages(30000);

      expect(mockRedis.xpending).toHaveBeenCalledWith(
        workerConfig.streamName,
        workerConfig.consumerGroup,
        '-',
        '+',
        10,
      );

      expect(mockRedis.xclaim).toHaveBeenCalledWith(
        workerConfig.streamName,
        workerConfig.consumerGroup,
        workerConfig.consumerId,
        30000,
        '1-0',
        '2-0',
      );

      expect(messages).toHaveLength(2);
    });

    it('should filter out messages below idle threshold', async () => {
      const mockPending: any = [
        ['1-0', 'consumer-1', 20000, 1], // Below threshold
        ['2-0', 'consumer-2', 60000, 1], // Above threshold
      ];

      const mockClaimedResults: any = [
        ['2-0', ['jobId', 'job-2', 'task', 'Task 2', 'payload', '{}']],
      ];

      (mockRedis.xpending as jest.Mock).mockResolvedValueOnce(mockPending);
      (mockRedis.xclaim as jest.Mock).mockResolvedValueOnce(mockClaimedResults);

      const messages = await service.claimPendingMessages(30000);

      expect(mockRedis.xclaim).toHaveBeenCalledWith(
        workerConfig.streamName,
        workerConfig.consumerGroup,
        workerConfig.consumerId,
        30000,
        '2-0', // Only the message above threshold
      );

      expect(messages).toHaveLength(1);
    });

    it('should return empty array when no pending messages', async () => {
      (mockRedis.xpending as jest.Mock).mockResolvedValueOnce(null);

      const messages = await service.claimPendingMessages(30000);

      expect(messages).toEqual([]);
    });

    it('should return empty array when no messages meet idle threshold', async () => {
      const mockPending: any = [
        ['1-0', 'consumer-1', 10000, 1],
        ['2-0', 'consumer-2', 15000, 1],
      ];

      (mockRedis.xpending as jest.Mock).mockResolvedValueOnce(mockPending);

      const messages = await service.claimPendingMessages(30000);

      expect(messages).toEqual([]);
      expect(mockRedis.xclaim).not.toHaveBeenCalled();
    });

    it('should log warning when claiming pending messages', async () => {
      const mockPending: any = [['1-0', 'consumer-1', 60000, 1]];
      const mockClaimedResults: any = [
        ['1-0', ['jobId', 'job-1', 'task', 'Task 1', 'payload', '{}']],
      ];

      (mockRedis.xpending as jest.Mock).mockResolvedValueOnce(mockPending);
      (mockRedis.xclaim as jest.Mock).mockResolvedValueOnce(mockClaimedResults);

      await service.claimPendingMessages(30000);

      expect(logger.warn).toHaveBeenCalledWith(
        'Found pending messages to claim',
        expect.objectContaining({
          count: 1,
          messageIds: ['1-0'],
          idleTimeMs: 30000,
        }),
      );
    });

    it('should handle errors gracefully', async () => {
      (mockRedis.xpending as jest.Mock).mockRejectedValueOnce(new Error('Redis error'));

      await expect(service.claimPendingMessages(30000)).rejects.toThrow(
        'Redis error',
      );
      expect(logger.error).toHaveBeenCalledWith(
        'Error claiming pending messages',
        expect.objectContaining({
          error: 'Redis error',
        }),
      );
    });
  });

  describe('acknowledgeMessage', () => {
    it('should acknowledge message successfully', async () => {
      (mockRedis.xack as jest.Mock).mockResolvedValueOnce(1 as any);

      await service.acknowledgeMessage('1234567890-0');

      expect(mockRedis.xack).toHaveBeenCalledWith(
        workerConfig.streamName,
        workerConfig.consumerGroup,
        '1234567890-0',
      );

      expect(logger.debug).toHaveBeenCalledWith('Message acknowledged', {
        messageId: '1234567890-0',
      });
    });

    it('should handle acknowledgment errors', async () => {
      (mockRedis.xack as jest.Mock).mockRejectedValueOnce(new Error('XACK failed'));

      await expect(service.acknowledgeMessage('1234567890-0')).rejects.toThrow(
        'XACK failed',
      );

      expect(logger.error).toHaveBeenCalledWith(
        'Error acknowledging message',
        expect.objectContaining({
          messageId: '1234567890-0',
          error: 'XACK failed',
        }),
      );
    });
  });

  describe('parseStreamFields', () => {
    it('should parse simple string fields', () => {
      const fields = ['jobId', 'job-123', 'task', 'Test Task'];

      const result = service['parseStreamFields'](fields);

      expect(result).toEqual({
        jobId: 'job-123',
        task: 'Test Task',
      });
    });

    it('should parse JSON fields', () => {
      const fields = [
        'jobId',
        'job-123',
        'payload',
        '{"data":"test","count":42}',
      ];

      const result = service['parseStreamFields'](fields);

      expect(result).toEqual({
        jobId: 'job-123',
        payload: { data: 'test', count: 42 },
      });
    });

    it('should parse numeric fields', () => {
      const fields = ['jobId', 'job-123', 'retries', '3', 'maxCost', '100.50'];

      const result = service['parseStreamFields'](fields);

      expect(result).toEqual({
        jobId: 'job-123',
        retries: 3,
        maxCost: 100.5,
      });
    });

    it('should handle mixed field types', () => {
      const fields = [
        'jobId',
        'job-123',
        'task',
        'Test Task',
        'payload',
        '{"nested":true}',
        'retries',
        '5',
      ];

      const result = service['parseStreamFields'](fields);

      expect(result).toEqual({
        jobId: 'job-123',
        task: 'Test Task',
        payload: { nested: true },
        retries: 5,
      });
    });

    it('should handle empty fields array', () => {
      const result = service['parseStreamFields']([]);

      expect(result).toEqual({});
    });

    it('should handle malformed JSON gracefully', () => {
      const fields = ['payload', '{invalid json}'];

      const result = service['parseStreamFields'](fields);

      expect(result).toEqual({
        payload: '{invalid json}',
      });
    });

    it('should handle odd number of fields (incomplete pair)', () => {
      const fields = ['jobId', 'job-123', 'task'];

      const result = service['parseStreamFields'](fields);

      expect(result).toEqual({
        jobId: 'job-123',
      });
    });

    it('should handle numeric strings vs actual numbers', () => {
      const fields = [
        'count',
        '42',
        'percentage',
        '99.9',
        'notANumber',
        'text123',
      ];

      const result = service['parseStreamFields'](fields);

      expect(result).toEqual({
        count: 42,
        percentage: 99.9,
        notANumber: 'text123',
      });
    });

    it('should handle empty string values', () => {
      const fields = ['jobId', 'job-123', 'emptyField', ''];

      const result = service['parseStreamFields'](fields);

      expect(result).toEqual({
        jobId: 'job-123',
        emptyField: '',
      });
    });

    it('should handle boolean JSON values', () => {
      const fields = [
        'isActive',
        'true',
        'isDeleted',
        'false',
        'config',
        '{"enabled":true,"disabled":false}',
      ];

      const result = service['parseStreamFields'](fields);

      expect(result).toEqual({
        isActive: true, // JSON.parse('true') === true
        isDeleted: false, // JSON.parse('false') === false
        config: { enabled: true, disabled: false },
      });
    });

    it('should handle null and undefined JSON values', () => {
      const fields = ['value1', 'null', 'value2', 'undefined'];

      const result = service['parseStreamFields'](fields);

      expect(result).toEqual({
        value1: null, // JSON.parse('null') === null
        value2: 'undefined', // 'undefined' is not valid JSON
      });
    });

    it('should handle array JSON values', () => {
      const fields = ['items', '[1,2,3]', 'tags', '["tag1","tag2"]'];

      const result = service['parseStreamFields'](fields);

      expect(result).toEqual({
        items: [1, 2, 3],
        tags: ['tag1', 'tag2'],
      });
    });
  });

  describe('isIoredis type guard', () => {
    it('should return true for valid ioredis client', () => {
      const validClient = {
        xreadgroup: jest.fn(),
        xgroup: jest.fn(),
      };

      expect(service['isIoredis'](validClient)).toBe(true);
    });

    it('should return false for invalid client', () => {
      const invalidClient = {
        someOtherMethod: jest.fn(),
      };

      expect(service['isIoredis'](invalidClient)).toBe(false);
    });

    it('should return false for null', () => {
      expect(service['isIoredis'](null)).toBeFalsy();
    });

    it('should return false for undefined', () => {
      expect(service['isIoredis'](undefined)).toBeFalsy();
    });

    it('should return false if missing xreadgroup', () => {
      const partialClient = {
        xgroup: jest.fn(),
      };

      expect(service['isIoredis'](partialClient)).toBe(false);
    });

    it('should return false if missing xgroup', () => {
      const partialClient = {
        xreadgroup: jest.fn(),
      };

      expect(service['isIoredis'](partialClient)).toBe(false);
    });
  });

  describe('onModuleDestroy', () => {
    it('should log shutdown message', async () => {
      await service.onModuleDestroy();

      expect(logger.debug).toHaveBeenCalledWith('Consumer service shutting down');
    });

    it('should not close Redis connection', async () => {
      await service.onModuleDestroy();

      // Redis connection management is handled by RedisService
      // Consumer should not close the connection
      expect(mockRedis.xreadgroup).not.toHaveBeenCalled();
    });
  });
});
