import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JobsModule } from './jobs/jobs.module';
import { WorkersModule } from './workers/workers.module';
import { PoliciesModule } from './policies/policies.module';
import { ProvidersModule } from './providers/providers.module';
import { DatabaseModule } from './config/database.module';
import { RedisModule } from './config/redis.module';
import { AuthModule } from './auth/auth.module';
import { HealthModule } from './health/health.module';

/**
 * Root application module
 * Imports all feature modules and configuration
 *
 * Security:
 * - AuthModule provides global API key authentication
 * - All routes require valid API keys except those marked with @Public()
 * - Health check endpoints are public for monitoring
 */
@Module({
  imports: [
    // Global configuration
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [
        `.env.${process.env.NODE_ENV || 'development'}`,
        '.env',
      ],
    }),

    // Infrastructure modules
    DatabaseModule,
    RedisModule,

    // Authentication (global guard applied)
    AuthModule,

    // Health checks (public endpoints)
    HealthModule,

    // Feature modules
    JobsModule,
    WorkersModule,
    PoliciesModule,
    ProvidersModule,
  ],
})
export class AppModule {}
