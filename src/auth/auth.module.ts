import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ApiKeyService } from './api-key.service';
import { ApiKeyGuard } from './api-key.guard';
import { DatabaseModule } from '../config/database.module';

/**
 * Authentication Module
 *
 * Provides API key authentication for the Bokka job processing system.
 *
 * Features:
 * - API key generation and management
 * - Request authentication via ApiKeyGuard
 * - Global guard applied to all routes (except @Public())
 * - Secure key hashing with SHA-256
 * - Constant-time comparison for validation
 */
@Module({
  imports: [DatabaseModule],
  providers: [
    ApiKeyService,
    // Register ApiKeyGuard as a global guard
    {
      provide: APP_GUARD,
      useClass: ApiKeyGuard,
    },
  ],
  exports: [ApiKeyService],
})
export class AuthModule {}
