import { Test, TestingModule } from '@nestjs/testing';
import { AttemptRecorderService, RecordAttemptRequest } from './attempt-recorder.service';
import { PrismaService } from '../config/prisma.service';
import { ModelProvider, AttemptOutcome } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';

describe('AttemptRecorderService', () => {
  let service: AttemptRecorderService;
  let prisma: {
    jobAttempt: {
      create: jest.Mock;
      findFirst: jest.Mock;
    };
  };

  const mockAttempt = {
    id: 'attempt-123',
    jobId: 'job-123',
    attemptNumber: 1,
    model: 'gpt-4-turbo-2024-04-09',
    provider: ModelProvider.OPENAI,
    tokensPrompt: 100,
    tokensCompletion: 200,
    totalTokens: 300,
    costUsd: new Decimal('0.05'),
    latencyMs: 1500,
    outcome: AttemptOutcome.SUCCESS,
    error: null,
    stackTrace: null,
    response: { content: 'Test response' },
    workerId: null,
    region: null,
    startedAt: new Date('2024-05-01T10:00:00Z'),
    completedAt: new Date('2024-05-01T10:00:01.5Z'),
    createdAt: new Date(),
  };

  beforeEach(async () => {
    const mockPrisma = {
      jobAttempt: {
        create: jest.fn(),
        findFirst: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AttemptRecorderService,
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
      ],
    }).compile();

    // Suppress logger output in tests
    module.useLogger(false);

    service = module.get<AttemptRecorderService>(AttemptRecorderService);
    prisma = mockPrisma;
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('recordAttempt', () => {
    it('should record a successful attempt with all fields', async () => {
      const request: RecordAttemptRequest = {
        jobId: 'job-123',
        attemptNumber: 1,
        model: 'gpt-4-turbo-2024-04-09',
        provider: ModelProvider.OPENAI,
        tokensPrompt: 100,
        tokensCompletion: 200,
        totalTokens: 300,
        costUsd: new Decimal('0.05'),
        latencyMs: 1500,
        outcome: AttemptOutcome.SUCCESS,
        response: { content: 'Test response' },
        startedAt: new Date('2024-05-01T10:00:00Z'),
        completedAt: new Date('2024-05-01T10:00:01.5Z'),
      };

      (prisma.jobAttempt.create as jest.Mock).mockResolvedValueOnce(mockAttempt);

      const result = await service.recordAttempt(request);

      expect(prisma.jobAttempt.create).toHaveBeenCalledWith({
        data: {
          jobId: 'job-123',
          attemptNumber: 1,
          model: 'gpt-4-turbo-2024-04-09',
          provider: ModelProvider.OPENAI,
          tokensPrompt: 100,
          tokensCompletion: 200,
          totalTokens: 300,
          costUsd: new Decimal('0.05'),
          latencyMs: 1500,
          outcome: AttemptOutcome.SUCCESS,
          error: undefined,
          stackTrace: undefined,
          response: { content: 'Test response' },
          workerId: undefined,
          region: undefined,
          startedAt: new Date('2024-05-01T10:00:00Z'),
          completedAt: new Date('2024-05-01T10:00:01.5Z'),
        },
      });

      expect(result).toEqual(mockAttempt);
    });

    it('should record a failed attempt with error details', async () => {
      const failedAttempt = {
        ...mockAttempt,
        outcome: AttemptOutcome.FAILURE_TRANSIENT,
        error: 'API rate limit exceeded',
        stackTrace: 'Error: API rate limit exceeded\n  at ...',
        tokensPrompt: 0,
        tokensCompletion: 0,
        totalTokens: 0,
        costUsd: new Decimal('0'),
        response: null,
      };

      const request: RecordAttemptRequest = {
        jobId: 'job-123',
        attemptNumber: 1,
        model: 'gpt-4-turbo-2024-04-09',
        provider: ModelProvider.OPENAI,
        tokensPrompt: 0,
        tokensCompletion: 0,
        totalTokens: 0,
        costUsd: new Decimal('0'),
        latencyMs: 500,
        outcome: AttemptOutcome.FAILURE_TRANSIENT,
        error: 'API rate limit exceeded',
        stackTrace: 'Error: API rate limit exceeded\n  at ...',
        startedAt: new Date('2024-05-01T10:00:00Z'),
        completedAt: new Date('2024-05-01T10:00:00.5Z'),
      };

      (prisma.jobAttempt.create as jest.Mock).mockResolvedValueOnce(failedAttempt);

      const result = await service.recordAttempt(request);

      expect(prisma.jobAttempt.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          outcome: AttemptOutcome.FAILURE_TRANSIENT,
          error: 'API rate limit exceeded',
          stackTrace: 'Error: API rate limit exceeded\n  at ...',
          tokensPrompt: 0,
          tokensCompletion: 0,
        }),
      });

      expect(result.outcome).toBe(AttemptOutcome.FAILURE_TRANSIENT);
    });

    it('should record attempt with optional workerId and region', async () => {
      const request: RecordAttemptRequest = {
        jobId: 'job-123',
        attemptNumber: 1,
        model: 'gpt-4-turbo-2024-04-09',
        provider: ModelProvider.OPENAI,
        tokensPrompt: 100,
        tokensCompletion: 200,
        totalTokens: 300,
        costUsd: new Decimal('0.05'),
        latencyMs: 1500,
        outcome: AttemptOutcome.SUCCESS,
        workerId: 'worker-456',
        region: 'us-east-1',
        startedAt: new Date('2024-05-01T10:00:00Z'),
        completedAt: new Date('2024-05-01T10:00:01.5Z'),
      };

      (prisma.jobAttempt.create as jest.Mock).mockResolvedValueOnce({
        ...mockAttempt,
        workerId: 'worker-456',
        region: 'us-east-1',
      });

      await service.recordAttempt(request);

      expect(prisma.jobAttempt.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          workerId: 'worker-456',
          region: 'us-east-1',
        }),
      });
    });

    it('should handle attempt with zero cost', async () => {
      const request: RecordAttemptRequest = {
        jobId: 'job-123',
        attemptNumber: 1,
        model: 'gpt-4-turbo-2024-04-09',
        provider: ModelProvider.OPENAI,
        tokensPrompt: 0,
        tokensCompletion: 0,
        totalTokens: 0,
        costUsd: new Decimal('0'),
        latencyMs: 100,
        outcome: AttemptOutcome.SUCCESS,
        startedAt: new Date('2024-05-01T10:00:00Z'),
        completedAt: new Date('2024-05-01T10:00:00.1Z'),
      };

      (prisma.jobAttempt.create as jest.Mock).mockResolvedValueOnce({
        ...mockAttempt,
        tokensPrompt: 0,
        tokensCompletion: 0,
        totalTokens: 0,
        costUsd: new Decimal('0'),
      });

      await service.recordAttempt(request);

      expect(prisma.jobAttempt.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          costUsd: new Decimal('0'),
        }),
      });
    });

    it('should throw error when database create fails', async () => {
      const request: RecordAttemptRequest = {
        jobId: 'job-123',
        attemptNumber: 1,
        model: 'gpt-4-turbo-2024-04-09',
        provider: ModelProvider.OPENAI,
        tokensPrompt: 100,
        tokensCompletion: 200,
        totalTokens: 300,
        costUsd: new Decimal('0.05'),
        latencyMs: 1500,
        outcome: AttemptOutcome.SUCCESS,
        startedAt: new Date('2024-05-01T10:00:00Z'),
        completedAt: new Date('2024-05-01T10:00:01.5Z'),
      };

      const dbError = new Error('Database connection failed');
      (prisma.jobAttempt.create as jest.Mock).mockRejectedValueOnce(dbError);

      await expect(service.recordAttempt(request)).rejects.toThrow(
        'Database connection failed',
      );
    });

    it('should handle complex response objects', async () => {
      const complexResponse = {
        id: 'chatcmpl-123',
        object: 'chat.completion',
        created: 1677652288,
        model: 'gpt-4-turbo-2024-04-09',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: 'Complex response',
            },
            finish_reason: 'stop',
          },
        ],
      };

      const request: RecordAttemptRequest = {
        jobId: 'job-123',
        attemptNumber: 1,
        model: 'gpt-4-turbo-2024-04-09',
        provider: ModelProvider.OPENAI,
        tokensPrompt: 100,
        tokensCompletion: 200,
        totalTokens: 300,
        costUsd: new Decimal('0.05'),
        latencyMs: 1500,
        outcome: AttemptOutcome.SUCCESS,
        response: complexResponse,
        startedAt: new Date('2024-05-01T10:00:00Z'),
        completedAt: new Date('2024-05-01T10:00:01.5Z'),
      };

      (prisma.jobAttempt.create as jest.Mock).mockResolvedValueOnce({
        ...mockAttempt,
        response: complexResponse,
      });

      await service.recordAttempt(request);

      expect(prisma.jobAttempt.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          response: complexResponse,
        }),
      });
    });

    it('should record multiple attempts for same job', async () => {
      const attempts = [
        { attemptNumber: 1, outcome: AttemptOutcome.FAILURE_TRANSIENT },
        { attemptNumber: 2, outcome: AttemptOutcome.FAILURE_TRANSIENT },
        { attemptNumber: 3, outcome: AttemptOutcome.SUCCESS },
      ];

      for (const attempt of attempts) {
        const request: RecordAttemptRequest = {
          jobId: 'job-123',
          attemptNumber: attempt.attemptNumber,
          model: 'gpt-4-turbo-2024-04-09',
          provider: ModelProvider.OPENAI,
          tokensPrompt: 100,
          tokensCompletion: 200,
          totalTokens: 300,
          costUsd: new Decimal('0.05'),
          latencyMs: 1500,
          outcome: attempt.outcome,
          startedAt: new Date('2024-05-01T10:00:00Z'),
          completedAt: new Date('2024-05-01T10:00:01.5Z'),
        };

        (prisma.jobAttempt.create as jest.Mock).mockResolvedValueOnce({
          ...mockAttempt,
          attemptNumber: attempt.attemptNumber,
          outcome: attempt.outcome,
        });

        await service.recordAttempt(request);
      }

      expect(prisma.jobAttempt.create).toHaveBeenCalledTimes(3);
    });
  });

  describe('getNextAttemptNumber', () => {
    it('should return 1 for first attempt', async () => {
      (prisma.jobAttempt.findFirst as jest.Mock).mockResolvedValueOnce(null);

      const result = await service.getNextAttemptNumber('job-123');

      expect(prisma.jobAttempt.findFirst).toHaveBeenCalledWith({
        where: { jobId: 'job-123' },
        orderBy: { attemptNumber: 'desc' },
        select: { attemptNumber: true },
      });

      expect(result).toBe(1);
    });

    it('should return incremented number for subsequent attempts', async () => {
      (prisma.jobAttempt.findFirst as jest.Mock).mockResolvedValueOnce({
        attemptNumber: 3,
      });

      const result = await service.getNextAttemptNumber('job-123');

      expect(result).toBe(4);
    });

    it('should handle multiple previous attempts', async () => {
      (prisma.jobAttempt.findFirst as jest.Mock).mockResolvedValueOnce({
        attemptNumber: 10,
      });

      const result = await service.getNextAttemptNumber('job-123');

      expect(result).toBe(11);
    });

    it('should query by jobId correctly', async () => {
      (prisma.jobAttempt.findFirst as jest.Mock).mockResolvedValueOnce(null);

      await service.getNextAttemptNumber('specific-job-456');

      expect(prisma.jobAttempt.findFirst).toHaveBeenCalledWith({
        where: { jobId: 'specific-job-456' },
        orderBy: { attemptNumber: 'desc' },
        select: { attemptNumber: true },
      });
    });

    it('should order by attemptNumber descending to get latest', async () => {
      (prisma.jobAttempt.findFirst as jest.Mock).mockResolvedValueOnce({
        attemptNumber: 5,
      });

      await service.getNextAttemptNumber('job-123');

      expect(prisma.jobAttempt.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: { attemptNumber: 'desc' },
        }),
      );
    });
  });
});
