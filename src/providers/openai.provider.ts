import { Injectable, Logger } from '@nestjs/common';
import OpenAI from 'openai';

export interface OpenAIExecutionRequest {
  model: string;
  messages: OpenAI.Chat.ChatCompletionMessageParam[];
  temperature?: number;
  max_tokens?: number;
}

export interface OpenAIExecutionResponse {
  content: string;
  model: string;
  tokensPrompt: number;
  tokensCompletion: number;
  totalTokens: number;
  latencyMs: number;
  rawResponse: OpenAI.Chat.ChatCompletion;
}

/**
 * OpenAI Provider Service
 *
 * Executes chat completion requests using the OpenAI API.
 * Tracks token usage and latency for cost calculation and monitoring.
 */
@Injectable()
export class OpenAIProvider {
  private readonly logger = new Logger(OpenAIProvider.name);
  private readonly client: OpenAI;

  constructor() {
    const apiKey = process.env.OPENAI_API_KEY;

    if (!apiKey) {
      this.logger.warn(
        'OPENAI_API_KEY not configured - OpenAI provider will not be available',
      );
    }

    this.client = new OpenAI({
      apiKey: apiKey || 'dummy-key-for-testing',
    });
  }

  /**
   * Execute a chat completion request
   *
   * @param request - The chat completion parameters
   * @returns Response with content, token usage, and timing information
   */
  async executeChatCompletion(
    request: OpenAIExecutionRequest,
  ): Promise<OpenAIExecutionResponse> {
    const startTime = Date.now();

    this.logger.log('Executing OpenAI chat completion', {
      model: request.model,
      messageCount: request.messages.length,
      temperature: request.temperature,
      maxTokens: request.max_tokens,
    });

    try {
      const response = await this.client.chat.completions.create({
        model: request.model,
        messages: request.messages,
        temperature: request.temperature,
        max_tokens: request.max_tokens,
      });

      const latencyMs = Date.now() - startTime;

      // Extract token usage from response
      const tokensPrompt = response.usage?.prompt_tokens || 0;
      const tokensCompletion = response.usage?.completion_tokens || 0;
      const totalTokens = response.usage?.total_tokens || 0;

      // Extract content from first choice
      const content = response.choices[0]?.message?.content || '';

      this.logger.log('OpenAI chat completion successful', {
        model: response.model,
        tokensPrompt,
        tokensCompletion,
        totalTokens,
        latencyMs,
        finishReason: response.choices[0]?.finish_reason,
      });

      return {
        content,
        model: response.model,
        tokensPrompt,
        tokensCompletion,
        totalTokens,
        latencyMs,
        rawResponse: response,
      };
    } catch (error) {
      const latencyMs = Date.now() - startTime;

      this.logger.error('OpenAI chat completion failed', {
        model: request.model,
        latencyMs,
        error: error instanceof Error ? error.message : String(error),
      });

      throw error;
    }
  }

  /**
   * Check if the OpenAI provider is properly configured
   */
  isConfigured(): boolean {
    return !!process.env.OPENAI_API_KEY;
  }
}
