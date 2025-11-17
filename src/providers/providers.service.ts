import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';

/**
 * Providers Service
 * Manages connections and interactions with external service providers
 */
@Injectable()
export class ProvidersService {
  private readonly logger = new Logger(ProvidersService.name);
  private openai: OpenAI | null = null;

  constructor(private configService: ConfigService) {
    this.initializeOpenAI();
  }

  /**
   * Initialize OpenAI client if API key is available
   */
  private initializeOpenAI(): void {
    const apiKey = this.configService.get<string>('OPENAI_API_KEY');

    if (apiKey) {
      this.openai = new OpenAI({ apiKey });
      this.logger.log('OpenAI client initialized');
    } else {
      this.logger.warn('OPENAI_API_KEY not found - OpenAI features will be disabled');
    }
  }

  /**
   * Get OpenAI client instance
   */
  getOpenAI(): OpenAI | null {
    return this.openai;
  }

  /**
   * Placeholder method for provider health check
   * TODO: Implement provider health check logic
   */
  async checkHealth(): Promise<Record<string, boolean>> {
    return {
      openai: this.openai !== null,
    };
  }
}
