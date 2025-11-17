import { Module } from '@nestjs/common';
import { ProvidersService } from './providers.service';

/**
 * Providers Module
 * Manages external service providers (e.g., OpenAI, other LLM providers)
 */
@Module({
  providers: [ProvidersService],
  exports: [ProvidersService],
})
export class ProvidersModule {}
