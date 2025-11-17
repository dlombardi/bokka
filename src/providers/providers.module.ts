import { Module } from '@nestjs/common';
import { ProvidersService } from './providers.service';
import { OpenAIProvider } from './openai.provider';
import { PricingService } from './pricing.service';
import { AttemptRecorderService } from './attempt-recorder.service';
import { DatabaseModule } from '../config/database.module';

/**
 * Providers Module
 * Manages external service providers (e.g., OpenAI, other LLM providers)
 * and tracks execution attempts with cost calculation
 */
@Module({
  imports: [DatabaseModule],
  providers: [
    ProvidersService,
    OpenAIProvider,
    PricingService,
    AttemptRecorderService,
  ],
  exports: [
    ProvidersService,
    OpenAIProvider,
    PricingService,
    AttemptRecorderService,
  ],
})
export class ProvidersModule {}
