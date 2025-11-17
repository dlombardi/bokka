import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { RedisService } from '../config/redis.service';
import {
  JobMessage,
  PublishResult,
  StreamConfig,
  QueueMetrics,
} from './queue.types';
import { QueueMetricsCollector } from './queue.metrics';
import type Redis from 'ioredis';
import type { Redis as UpstashRedis } from '@upstash/redis';

/**
 * QueueService - Redis Streams-based job queue
 *
 * Responsibilities:
 * - Publish job IDs to Redis Stream after DB insert
 * - Handle Redis connection failures gracefully (circuit breaker pattern)
 * - Provide observability through metrics
 * - Initialize consumer group (for future workers)
 *
 * Design principles:
 * - Fail-safe: If Redis fails, jobs still saved to DB (degraded mode)
 * - Simple: Single global stream, consumer groups for competing consumers
 * - Observable: Comprehensive logging and metrics
 */
@Injectable()
export class QueueService implements OnModuleInit {
  private readonly logger = new Logger(QueueService.name);
  private readonly metrics: QueueMetricsCollector;

  // Stream configuration
  private readonly config: StreamConfig = {
    streamName: 'stream:jobs',
    consumerGroup: 'job-processors',
    maxStreamLength: 100000, // Keep last 100k messages
    consumerIdleTimeMs: 60000, // 1 minute before claim
    ackTimeoutMs: 30000, // 30 second ack timeout
  };

  // Circuit breaker state
  private redisHealthy: boolean = true;
  private failureCount: number = 0;
  private readonly maxFailures: number = 5;
  private lastHealthCheck: Date = new Date();
  private readonly healthCheckIntervalMs: number = 30000; // 30 seconds

  constructor(private readonly redisService: RedisService) {
    this.metrics = new QueueMetricsCollector();
  }

  /**
   * Initialize consumer group on module startup
   * Creates the stream and consumer group if they don't exist
   */
  async onModuleInit() {
    await this.initializeStream();
  }

  /**
   * Initialize Redis Stream and consumer group
   * Safe to run multiple times (idempotent)
   */
  private async initializeStream(): Promise<void> {
    try {
      const client = this.redisService.getClient();

      if (!client) {
        this.logger.warn(
          'Redis client not available, skipping stream initialization',
        );
        this.redisHealthy = false;
        return;
      }

      // ioredis supports XGROUP CREATE directly
      if (this.isIoredis(client)) {
        try {
          // Create consumer group (MKSTREAM creates stream if not exists)
          await client.xgroup(
            'CREATE',
            this.config.streamName,
            this.config.consumerGroup,
            '0', // Start from beginning
            'MKSTREAM', // Create stream if not exists
          );

          this.logger.log(
            `Stream initialized: ${this.config.streamName} with group ${this.config.consumerGroup}`,
          );
        } catch (error: unknown) {
          // BUSYGROUP error means group already exists - this is fine
          const errorMessage = error instanceof Error ? error.message : String(error);
          if (errorMessage.includes('BUSYGROUP')) {
            this.logger.log(
              `Consumer group ${this.config.consumerGroup} already exists`,
            );
          } else {
            throw error;
          }
        }
      } else {
        // Upstash REST API - consumer group initialization may be limited
        this.logger.warn(
          'Upstash detected - consumer group initialization may be limited',
        );
      }

      this.redisHealthy = true;
      this.failureCount = 0;
    } catch (error) {
      this.logger.error('Failed to initialize Redis Stream:', error);
      this.redisHealthy = false;
    }
  }

  /**
   * Publish a job to Redis Stream
   *
   * @param jobMessage - Job metadata to publish
   * @returns PublishResult with success status and message ID
   *
   * Error handling:
   * - If Redis fails, logs error and returns degraded success
   * - Circuit breaker pattern: after N failures, skip Redis temporarily
   * - Job is always in DB first, so processing can continue via polling
   */
  async publish(jobMessage: JobMessage): Promise<PublishResult> {
    const startTime = Date.now();

    // Circuit breaker: skip Redis if unhealthy
    if (!this.redisHealthy) {
      await this.checkCircuitBreaker();

      if (!this.redisHealthy) {
        this.logger.warn(
          `Circuit breaker OPEN - skipping Redis publish for job ${jobMessage.jobId}`,
        );
        this.metrics.recordFailure();
        return {
          success: true, // DB insert succeeded
          degraded: true, // Redis skipped
        };
      }
    }

    try {
      const client = this.redisService.getClient();

      if (!client) {
        throw new Error('Redis client not available');
      }

      // Publish to stream
      let messageId: string | null;

      if (this.isIoredis(client)) {
        // XADD stream:jobs MAXLEN ~ 100000 * field1 value1 field2 value2 ...
        messageId = await client.xadd(
          this.config.streamName,
          'MAXLEN',
          '~',
          this.config.maxStreamLength.toString(),
          '*', // Auto-generate ID
          'jobId',
          jobMessage.jobId,
          'tenantId',
          jobMessage.tenantId,
          'task',
          jobMessage.task,
          'priority',
          jobMessage.priority.toString(),
          'enqueuedAt',
          jobMessage.enqueuedAt,
        );
      } else {
        // Upstash REST API
        const upstashClient = client as UpstashRedis;

        // Upstash xadd format
        const result = await upstashClient.xadd(
          this.config.streamName,
          '*',
          {
            jobId: jobMessage.jobId,
            tenantId: jobMessage.tenantId,
            task: jobMessage.task,
            priority: jobMessage.priority.toString(),
            enqueuedAt: jobMessage.enqueuedAt,
          },
        );

        messageId = result as string | null;
      }

      if (!messageId) {
        throw new Error('Failed to publish to Redis Stream: no message ID returned');
      }

      const latencyMs = Date.now() - startTime;

      this.logger.log(
        `Published job ${jobMessage.jobId} to stream (${latencyMs}ms): ${messageId}`,
      );

      // Record success
      this.metrics.recordSuccess(latencyMs);
      this.failureCount = 0;
      this.redisHealthy = true;

      return {
        success: true,
        messageId,
        degraded: false,
      };
    } catch (error) {
      const latencyMs = Date.now() - startTime;

      this.logger.error(
        `Failed to publish job ${jobMessage.jobId} to stream (${latencyMs}ms):`,
        error,
      );

      // Track failure for circuit breaker
      this.failureCount++;
      this.metrics.recordFailure();

      // Open circuit breaker if too many failures
      if (this.failureCount >= this.maxFailures) {
        this.redisHealthy = false;
        this.lastHealthCheck = new Date();

        this.logger.error(
          `Circuit breaker OPENED after ${this.failureCount} failures`,
        );
      }

      return {
        success: true, // DB insert succeeded
        degraded: true, // Redis failed
        error: error instanceof Error ? error : new Error(String(error)),
      };
    }
  }

  /**
   * Check if circuit breaker should close (retry Redis)
   * Called periodically when circuit is open
   */
  private async checkCircuitBreaker(): Promise<void> {
    const now = new Date();
    const timeSinceCheck = now.getTime() - this.lastHealthCheck.getTime();

    // Try to close circuit after health check interval
    if (timeSinceCheck >= this.healthCheckIntervalMs) {
      this.logger.log('Circuit breaker: attempting to close circuit');

      try {
        // Simple health check: ping Redis
        const client = this.redisService.getClient();

        if (client && this.isIoredis(client)) {
          await client.ping();
        } else if (client) {
          // Upstash - try a simple get
          await (client as UpstashRedis).get('health-check');
        }

        // Success - close circuit
        this.redisHealthy = true;
        this.failureCount = 0;
        this.lastHealthCheck = now;

        this.logger.log('Circuit breaker CLOSED - Redis healthy');
      } catch (error) {
        this.logger.warn('Circuit breaker check failed:', error);
        this.lastHealthCheck = now;
      }
    }
  }

  /**
   * Get current queue metrics for observability
   */
  getMetrics(): QueueMetrics {
    return {
      ...this.metrics.getStats(),
      redisHealthy: this.redisHealthy,
    };
  }

  /**
   * Type guard for ioredis client
   */
  private isIoredis(client: Redis | UpstashRedis): client is Redis {
    return 'xadd' in client && typeof (client as any).xgroup === 'function';
  }
}
