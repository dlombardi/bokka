import { Test, TestingModule } from '@nestjs/testing';
import { JobProcessorService } from './job-processor.service';
import { JobLoaderService } from './job-loader.service';
import { StatusManagerService } from './status-manager.service';
import { WorkerLoggerService } from './worker-logger.service';
import { OpenAIProvider } from '../providers/openai.provider';
import { PricingService } from '../providers/pricing.service';
import { AttemptRecorderService } from '../providers/attempt-recorder.service';
import { JobStatus, PolicyType, ModelProvider, AttemptOutcome } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';

describe('JobProcessorService', () => {
  let service: JobProcessorService;
  let jobLoader: JobLoaderService;
  let statusManager: StatusManagerService;
  let logger: WorkerLoggerService;
  let openaiProvider: OpenAIProvider;
  let pricingService: PricingService;
  let attemptRecorder: AttemptRecorderService;

  const mockJob = {
    id: 'job-123',
    tenantId: 'tenant-123',
    task: 'test-task',
    payload: {
      model: 'gpt-4-turbo-2024-04-09',
      messages: [{ role: 'user', content: 'Hello!' }],
      temperature: 0.7,
    },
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

  const mockOpenAIResponse = {
    content: 'Hello! How can I help you today?',
    model: 'gpt-4-turbo-2024-04-09',
    tokensPrompt: 10,
    tokensCompletion: 8,
    totalTokens: 18,
    latencyMs: 1500,
    rawResponse: {
      id: 'chatcmpl-123',
      object: 'chat.completion',
      created: 1677652288,
      model: 'gpt-4-turbo-2024-04-09',
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: 'Hello! How can I help you today?',
            refusal: null,
          },
          finish_reason: 'stop',
          logprobs: null,
        },
      ],
      usage: {
        prompt_tokens: 10,
        completion_tokens: 8,
        total_tokens: 18,
      },
    },
  };

  const mockCostCalculation = {
    costUsd: new Decimal('0.0003'),
    inputCost: new Decimal('0.0001'),
    outputCost: new Decimal('0.0002'),
    priceBookEntryId: 'price-123',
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
        {
          provide: OpenAIProvider,
          useValue: {
            executeChatCompletion: jest.fn(),
          },
        },
        {
          provide: PricingService,
          useValue: {
            calculateCost: jest.fn(),
          },
        },
        {
          provide: AttemptRecorderService,
          useValue: {
            getNextAttemptNumber: jest.fn(),
            recordAttempt: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<JobProcessorService>(JobProcessorService);
    jobLoader = module.get<JobLoaderService>(JobLoaderService);
    statusManager = module.get<StatusManagerService>(StatusManagerService);
    logger = module.get<WorkerLoggerService>(WorkerLoggerService);
    openaiProvider = module.get<OpenAIProvider>(OpenAIProvider);
    pricingService = module.get<PricingService>(PricingService);
    attemptRecorder = module.get<AttemptRecorderService>(AttemptRecorderService);
  });

  afterEach(() => {
    jest.clearAllMocks();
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

    it('should process job successfully with OpenAI execution', async () => {
      (jobLoader.loadJob as jest.Mock).mockResolvedValue(mockJob);
      (statusManager.markRunning as jest.Mock).mockResolvedValue(undefined);
      (statusManager.markCompleted as jest.Mock).mockResolvedValue(undefined);
      (attemptRecorder.getNextAttemptNumber as jest.Mock).mockResolvedValue(1);
      (openaiProvider.executeChatCompletion as jest.Mock).mockResolvedValue(mockOpenAIResponse);
      (pricingService.calculateCost as jest.Mock).mockResolvedValue(mockCostCalculation);
      (attemptRecorder.recordAttempt as jest.Mock).mockResolvedValue({});

      const result = await service.process(processOptions);

      expect(result.success).toBe(true);
      expect(result.jobId).toBe('job-123');
      expect(result.correlationId).toBe('corr-123');
      expect(result.duration).toBeGreaterThanOrEqual(0);

      // Verify workflow
      expect(jobLoader.loadJob).toHaveBeenCalledWith('job-123');
      expect(statusManager.markRunning).toHaveBeenCalledWith(
        'job-123',
        expect.any(Date),
      );

      // Verify OpenAI execution
      expect(openaiProvider.executeChatCompletion).toHaveBeenCalledWith({
        model: 'gpt-4-turbo-2024-04-09',
        messages: [{ role: 'user', content: 'Hello!' }],
        temperature: 0.7,
      });

      // Verify cost calculation
      expect(pricingService.calculateCost).toHaveBeenCalledWith(
        'gpt-4-turbo-2024-04-09',
        ModelProvider.OPENAI,
        10,
        8,
        expect.any(Date),
      );

      // Verify attempt recording
      expect(attemptRecorder.recordAttempt).toHaveBeenCalledWith({
        jobId: 'job-123',
        attemptNumber: 1,
        model: 'gpt-4-turbo-2024-04-09',
        provider: ModelProvider.OPENAI,
        tokensPrompt: 10,
        tokensCompletion: 8,
        totalTokens: 18,
        costUsd: new Decimal('0.0003'),
        latencyMs: 1500,
        outcome: AttemptOutcome.SUCCESS,
        response: mockOpenAIResponse.rawResponse,
        startedAt: expect.any(Date),
        completedAt: expect.any(Date),
      });

      // Verify job marked as completed with result
      expect(statusManager.markCompleted).toHaveBeenCalledWith(
        'job-123',
        expect.any(Date),
        'Hello! How can I help you today?',
      );
    });

    it('should handle OpenAI provider errors and record failed attempt', async () => {
      const providerError = new Error('API rate limit exceeded');
      (jobLoader.loadJob as jest.Mock).mockResolvedValue(mockJob);
      (statusManager.markRunning as jest.Mock).mockResolvedValue(undefined);
      (statusManager.markFailed as jest.Mock).mockResolvedValue(undefined);
      (attemptRecorder.getNextAttemptNumber as jest.Mock).mockResolvedValue(1);
      (openaiProvider.executeChatCompletion as jest.Mock).mockRejectedValue(providerError);
      (attemptRecorder.recordAttempt as jest.Mock).mockResolvedValue({});

      const result = await service.process(processOptions);

      expect(result.success).toBe(false);
      expect(result.error).toBe(providerError);

      // Verify failed attempt was recorded
      expect(attemptRecorder.recordAttempt).toHaveBeenCalledWith({
        jobId: 'job-123',
        attemptNumber: 1,
        model: 'gpt-4-turbo-2024-04-09',
        provider: ModelProvider.OPENAI,
        tokensPrompt: 0,
        tokensCompletion: 0,
        totalTokens: 0,
        costUsd: new Decimal(0),
        latencyMs: expect.any(Number),
        outcome: AttemptOutcome.FAILURE_TRANSIENT,
        error: 'API rate limit exceeded',
        stackTrace: expect.any(String),
        startedAt: expect.any(Date),
        completedAt: expect.any(Date),
      });

      // Verify job marked as failed
      expect(statusManager.markFailed).toHaveBeenCalledWith(
        'job-123',
        'API rate limit exceeded',
        expect.any(Date),
      );
    });

    it('should get next attempt number before execution', async () => {
      (jobLoader.loadJob as jest.Mock).mockResolvedValue(mockJob);
      (statusManager.markRunning as jest.Mock).mockResolvedValue(undefined);
      (statusManager.markCompleted as jest.Mock).mockResolvedValue(undefined);
      (attemptRecorder.getNextAttemptNumber as jest.Mock).mockResolvedValue(3);
      (openaiProvider.executeChatCompletion as jest.Mock).mockResolvedValue(mockOpenAIResponse);
      (pricingService.calculateCost as jest.Mock).mockResolvedValue(mockCostCalculation);
      (attemptRecorder.recordAttempt as jest.Mock).mockResolvedValue({});

      await service.process(processOptions);

      expect(attemptRecorder.getNextAttemptNumber).toHaveBeenCalledWith('job-123');
      expect(attemptRecorder.recordAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          attemptNumber: 3,
        }),
      );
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

    it('should log detailed execution metrics', async () => {
      (jobLoader.loadJob as jest.Mock).mockResolvedValue(mockJob);
      (statusManager.markRunning as jest.Mock).mockResolvedValue(undefined);
      (statusManager.markCompleted as jest.Mock).mockResolvedValue(undefined);
      (attemptRecorder.getNextAttemptNumber as jest.Mock).mockResolvedValue(1);
      (openaiProvider.executeChatCompletion as jest.Mock).mockResolvedValue(mockOpenAIResponse);
      (pricingService.calculateCost as jest.Mock).mockResolvedValue(mockCostCalculation);
      (attemptRecorder.recordAttempt as jest.Mock).mockResolvedValue({});

      await service.process(processOptions);

      expect(logger.log).toHaveBeenCalledWith('Executing OpenAI provider', {
        correlationId: 'corr-123',
        jobId: 'job-123',
        task: 'test-task',
        attemptNumber: 1,
        tenantId: 'tenant-123',
      });

      expect(logger.log).toHaveBeenCalledWith('OpenAI execution completed successfully', {
        correlationId: 'corr-123',
        jobId: 'job-123',
        attemptNumber: 1,
        model: 'gpt-4-turbo-2024-04-09',
        tokensPrompt: 10,
        tokensCompletion: 8,
        totalTokens: 18,
        costUsd: '0.0003',
        latencyMs: 1500,
      });
    });

    it('should include timing information', async () => {
      (jobLoader.loadJob as jest.Mock).mockResolvedValue(mockJob);
      (statusManager.markRunning as jest.Mock).mockResolvedValue(undefined);
      (statusManager.markCompleted as jest.Mock).mockResolvedValue(undefined);
      (attemptRecorder.getNextAttemptNumber as jest.Mock).mockResolvedValue(1);
      (openaiProvider.executeChatCompletion as jest.Mock).mockResolvedValue(mockOpenAIResponse);
      (pricingService.calculateCost as jest.Mock).mockResolvedValue(mockCostCalculation);
      (attemptRecorder.recordAttempt as jest.Mock).mockResolvedValue({});

      const result = await service.process(processOptions);

      expect(result.duration).toBeGreaterThanOrEqual(0);
      expect(result.duration).toBeLessThan(10000); // Less than 10 seconds
    });

    it('should handle errors during status update to running', async () => {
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

    it('should pass payload to OpenAI provider correctly', async () => {
      const customPayload = {
        model: 'gpt-4',
        messages: [
          { role: 'system', content: 'You are helpful' },
          { role: 'user', content: 'Test' },
        ],
        temperature: 0.5,
        max_tokens: 100,
      };

      const jobWithCustomPayload = {
        ...mockJob,
        payload: customPayload,
      };

      (jobLoader.loadJob as jest.Mock).mockResolvedValue(jobWithCustomPayload);
      (statusManager.markRunning as jest.Mock).mockResolvedValue(undefined);
      (statusManager.markCompleted as jest.Mock).mockResolvedValue(undefined);
      (attemptRecorder.getNextAttemptNumber as jest.Mock).mockResolvedValue(1);
      (openaiProvider.executeChatCompletion as jest.Mock).mockResolvedValue(mockOpenAIResponse);
      (pricingService.calculateCost as jest.Mock).mockResolvedValue(mockCostCalculation);
      (attemptRecorder.recordAttempt as jest.Mock).mockResolvedValue({});

      await service.process(processOptions);

      expect(openaiProvider.executeChatCompletion).toHaveBeenCalledWith(customPayload);
    });
  });
});
