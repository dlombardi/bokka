import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';

/**
 * Health Module
 *
 * Provides public health check endpoints for monitoring and load balancers.
 */
@Module({
  controllers: [HealthController],
})
export class HealthModule {}
