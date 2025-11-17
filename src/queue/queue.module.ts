import { Module } from '@nestjs/common';
import { QueueService } from './queue.service';
import { RedisModule } from '../config/redis.module';

/**
 * QueueModule - Redis Streams-based job queue
 *
 * Provides:
 * - QueueService for publishing jobs to Redis Stream
 * - Graceful degradation if Redis is unavailable
 * - Circuit breaker for Redis connection failures
 * - Observable metrics for monitoring
 */
@Module({
  imports: [RedisModule],
  providers: [QueueService],
  exports: [QueueService],
})
export class QueueModule {}
