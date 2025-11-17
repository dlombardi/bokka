import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JobsModule } from './jobs/jobs.module';
import { WorkersModule } from './workers/workers.module';
import { PoliciesModule } from './policies/policies.module';
import { ProvidersModule } from './providers/providers.module';
import { DatabaseModule } from './config/database.module';
import { RedisModule } from './config/redis.module';

/**
 * Root application module
 * Imports all feature modules and configuration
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

    // Feature modules
    JobsModule,
    WorkersModule,
    PoliciesModule,
    ProvidersModule,
  ],
})
export class AppModule {}
