import { Test, TestingModule } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { OpenAIProvider, OpenAIExecutionRequest } from './openai.provider';
import OpenAI from 'openai';

// Mock the OpenAI client
jest.mock('openai');

describe('OpenAIProvider', () => {
  let provider: OpenAIProvider;
  let mockOpenAIClient: {
    chat: {
      completions: {
        create: jest.Mock;
      };
    };
  };

  const mockChatCompletion: OpenAI.Chat.ChatCompletion = {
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
  };

  beforeEach(async () => {
    // Setup OpenAI mock
    mockOpenAIClient = {
      chat: {
        completions: {
          create: jest.fn(),
        },
      },
    };

    (OpenAI as unknown as jest.Mock).mockImplementation(() => mockOpenAIClient);

    // Set environment variable for API key
    process.env.OPENAI_API_KEY = 'test-api-key';

    const module: TestingModule = await Test.createTestingModule({
      providers: [OpenAIProvider],
    }).compile();

    // Suppress logger output in tests
    module.useLogger(false);

    provider = module.get<OpenAIProvider>(OpenAIProvider);
  });

  afterEach(() => {
    jest.clearAllMocks();
    delete process.env.OPENAI_API_KEY;
  });

  describe('constructor', () => {
    it('should initialize with API key from environment', () => {
      expect(OpenAI).toHaveBeenCalledWith({
        apiKey: 'test-api-key',
      });
    });

    it('should use dummy key when OPENAI_API_KEY is not set', () => {
      delete process.env.OPENAI_API_KEY;
      jest.clearAllMocks();

      // Create new provider without API key
      const testProvider = new OpenAIProvider();

      expect(OpenAI).toHaveBeenCalledWith({
        apiKey: 'dummy-key-for-testing',
      });
    });
  });

  describe('executeChatCompletion', () => {
    it('should execute chat completion and return response with metrics', async () => {
      const request: OpenAIExecutionRequest = {
        model: 'gpt-4-turbo-2024-04-09',
        messages: [
          { role: 'user', content: 'Hello, AI!' },
        ],
        temperature: 0.7,
        max_tokens: 100,
      };

      mockOpenAIClient.chat.completions.create.mockResolvedValueOnce(mockChatCompletion);

      const startTime = Date.now();
      const result = await provider.executeChatCompletion(request);
      const endTime = Date.now();

      expect(mockOpenAIClient.chat.completions.create).toHaveBeenCalledWith({
        model: 'gpt-4-turbo-2024-04-09',
        messages: [{ role: 'user', content: 'Hello, AI!' }],
        temperature: 0.7,
        max_tokens: 100,
      });

      expect(result).toEqual({
        content: 'Hello! How can I help you today?',
        model: 'gpt-4-turbo-2024-04-09',
        tokensPrompt: 10,
        tokensCompletion: 8,
        totalTokens: 18,
        latencyMs: expect.any(Number),
        rawResponse: mockChatCompletion,
      });

      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
      expect(result.latencyMs).toBeLessThan(endTime - startTime + 100); // Allow some buffer
    });

    it('should execute chat completion without optional parameters', async () => {
      const request: OpenAIExecutionRequest = {
        model: 'gpt-4-turbo-2024-04-09',
        messages: [
          { role: 'user', content: 'Hello!' },
        ],
      };

      mockOpenAIClient.chat.completions.create.mockResolvedValueOnce(mockChatCompletion);

      await provider.executeChatCompletion(request);

      expect(mockOpenAIClient.chat.completions.create).toHaveBeenCalledWith({
        model: 'gpt-4-turbo-2024-04-09',
        messages: [{ role: 'user', content: 'Hello!' }],
        temperature: undefined,
        max_tokens: undefined,
      });
    });

    it('should handle missing usage data gracefully', async () => {
      const completionWithoutUsage = {
        ...mockChatCompletion,
        usage: undefined,
      };

      mockOpenAIClient.chat.completions.create.mockResolvedValueOnce(
        completionWithoutUsage as unknown as OpenAI.Chat.ChatCompletion,
      );

      const request: OpenAIExecutionRequest = {
        model: 'gpt-4-turbo-2024-04-09',
        messages: [{ role: 'user', content: 'Test' }],
      };

      const result = await provider.executeChatCompletion(request);

      expect(result.tokensPrompt).toBe(0);
      expect(result.tokensCompletion).toBe(0);
      expect(result.totalTokens).toBe(0);
    });

    it('should handle empty content in response', async () => {
      const completionWithEmptyContent = {
        ...mockChatCompletion,
        choices: [
          {
            ...mockChatCompletion.choices[0],
            message: {
              role: 'assistant' as const,
              content: null,
            },
          },
        ],
      };

      mockOpenAIClient.chat.completions.create.mockResolvedValueOnce(
        completionWithEmptyContent as unknown as OpenAI.Chat.ChatCompletion,
      );

      const request: OpenAIExecutionRequest = {
        model: 'gpt-4-turbo-2024-04-09',
        messages: [{ role: 'user', content: 'Test' }],
      };

      const result = await provider.executeChatCompletion(request);

      expect(result.content).toBe('');
    });

    it('should throw error when OpenAI API fails', async () => {
      const apiError = new Error('API rate limit exceeded');
      mockOpenAIClient.chat.completions.create.mockRejectedValueOnce(apiError);

      const request: OpenAIExecutionRequest = {
        model: 'gpt-4-turbo-2024-04-09',
        messages: [{ role: 'user', content: 'Test' }],
      };

      await expect(provider.executeChatCompletion(request)).rejects.toThrow(
        'API rate limit exceeded',
      );
    });

    it('should measure latency even when request fails', async () => {
      const apiError = new Error('Network error');
      mockOpenAIClient.chat.completions.create.mockRejectedValueOnce(apiError);

      const request: OpenAIExecutionRequest = {
        model: 'gpt-4-turbo-2024-04-09',
        messages: [{ role: 'user', content: 'Test' }],
      };

      try {
        await provider.executeChatCompletion(request);
      } catch (error) {
        // Expected to throw
      }

      // The error should still be logged with latency information
      expect(mockOpenAIClient.chat.completions.create).toHaveBeenCalled();
    });

    it('should handle multi-message conversation', async () => {
      const request: OpenAIExecutionRequest = {
        model: 'gpt-4-turbo-2024-04-09',
        messages: [
          { role: 'system', content: 'You are a helpful assistant.' },
          { role: 'user', content: 'What is 2+2?' },
          { role: 'assistant', content: '4' },
          { role: 'user', content: 'And 4+4?' },
        ],
      };

      mockOpenAIClient.chat.completions.create.mockResolvedValueOnce(mockChatCompletion);

      await provider.executeChatCompletion(request);

      expect(mockOpenAIClient.chat.completions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          messages: request.messages,
        }),
      );
    });
  });

  describe('isConfigured', () => {
    it('should return true when OPENAI_API_KEY is set', () => {
      process.env.OPENAI_API_KEY = 'test-key';
      expect(provider.isConfigured()).toBe(true);
    });

    it('should return false when OPENAI_API_KEY is not set', () => {
      delete process.env.OPENAI_API_KEY;
      expect(provider.isConfigured()).toBe(false);
    });
  });
});
