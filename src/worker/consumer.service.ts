import { Injectable, OnModuleDestroy } from '@nestjs/common';
import type Redis from 'ioredis';
import type { Redis as UpstashRedis } from '@upstash/redis';
import { RedisService } from '../config/redis.service';
import { WorkerLoggerService } from './worker-logger.service';
import { WorkerConfig, workerConfig } from './worker.config';
import { JobMessage } from '../queue/queue.types';

export interface StreamMessage {
  id: string; // Redis message ID (e.g., '1234567890-0')
  message: JobMessage; // Parsed job data
}

/**
 * Consumer Service
 *
 * Handles Redis Streams consumer operations:
 * - XREADGROUP: Claim new messages from stream
 * - XCLAIM: Claim pending messages from failed consumers
 * - XACK: Acknowledge processed messages
 */
@Injectable()
export class ConsumerService implements OnModuleDestroy {
  private config: WorkerConfig;
  private redis: Redis | UpstashRedis | null;

  constructor(
    private readonly redisService: RedisService,
    private readonly logger: WorkerLoggerService,
  ) {
    this.config = workerConfig;
    this.redis = this.redisService.getClient();

    if (!this.redis) {
      throw new Error('Redis client not available for consumer service');
    }

    // Type guard check
    if (!this.isIoredis(this.redis)) {
      throw new Error('ConsumerService requires ioredis client');
    }
  }

  /**
   * Initialize consumer group
   * Safe to call multiple times (idempotent)
   */
  async initializeConsumerGroup(): Promise<void> {
    if (!this.redis || !this.isIoredis(this.redis)) {
      throw new Error('Redis client not available');
    }

    try {
      // Create consumer group if it doesn't exist
      // XGROUP CREATE stream:jobs job-processors 0 MKSTREAM
      await this.redis.xgroup(
        'CREATE',
        this.config.streamName,
        this.config.consumerGroup,
        '0', // Start from beginning for existing streams
        'MKSTREAM', // Create stream if doesn't exist
      );

      this.logger.log('Consumer group created', {
        stream: this.config.streamName,
        group: this.config.consumerGroup,
        consumerId: this.config.consumerId,
      });
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);

      if (errorMessage.includes('BUSYGROUP')) {
        // Consumer group already exists, this is fine
        this.logger.debug('Consumer group already exists', {
          stream: this.config.streamName,
          group: this.config.consumerGroup,
        });
      } else {
        throw error;
      }
    }
  }

  /**
   * Claim new messages from stream using XREADGROUP
   *
   * @param count - Number of messages to read
   * @returns Array of stream messages
   */
  async claimMessages(count: number): Promise<StreamMessage[]> {
    if (!this.redis || !this.isIoredis(this.redis)) {
      throw new Error('Redis client not available');
    }

    try {
      // XREADGROUP GROUP job-processors worker-1 COUNT 5 BLOCK 5000 STREAMS stream:jobs >
      const results = await this.redis.xreadgroup(
        'GROUP',
        this.config.consumerGroup,
        this.config.consumerId,
        'COUNT',
        count,
        'BLOCK',
        this.config.blockTimeMs,
        'STREAMS',
        this.config.streamName,
        '>', // Only new messages not yet delivered
      );

      if (!results || results.length === 0) {
        return [];
      }

      // Parse results: [[streamName, [[messageId, [field1, value1, field2, value2...]]]]]
      const [, messages] = results[0] as [string, [string, string[]][]];

      const streamMessages = messages.map(([messageId, fields]) => {
        const messageData = this.parseStreamFields(fields);
        return {
          id: messageId,
          message: messageData as unknown as JobMessage,
        };
      });

      this.logger.debug('Claimed messages from stream', {
        count: streamMessages.length,
        messageIds: streamMessages.map((m) => m.id),
      });

      return streamMessages;
    } catch (error) {
      this.logger.error('Error reading from stream', {
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  /**
   * Claim pending messages that have been idle for too long
   * (from consumers that may have crashed or are stuck)
   *
   * @param idleTimeMs - Minimum idle time before claiming
   * @returns Array of stream messages
   */
  async claimPendingMessages(idleTimeMs: number): Promise<StreamMessage[]> {
    if (!this.redis || !this.isIoredis(this.redis)) {
      throw new Error('Redis client not available');
    }

    try {
      // XPENDING stream:jobs job-processors - + 10
      const pending = await this.redis.xpending(
        this.config.streamName,
        this.config.consumerGroup,
        '-',
        '+',
        10,
      );

      if (!pending || pending.length === 0) {
        return [];
      }

      // Filter messages that have been idle long enough
      // Type: [messageId, consumer, idleTime, deliveryCount][]
      type PendingEntry = [string, string, number, number];
      const messagesToClaim = (pending as unknown as PendingEntry[])
        .filter(
          ([, , messageIdleTime]) =>
            typeof messageIdleTime === 'number' && messageIdleTime >= idleTimeMs,
        )
        .map(([messageId]) => messageId);

      if (messagesToClaim.length === 0) {
        return [];
      }

      this.logger.warn('Found pending messages to claim', {
        count: messagesToClaim.length,
        messageIds: messagesToClaim,
        idleTimeMs,
      });

      // XCLAIM stream:jobs job-processors worker-1 60000 messageId1 messageId2...
      const claimed = await this.redis.xclaim(
        this.config.streamName,
        this.config.consumerGroup,
        this.config.consumerId,
        idleTimeMs,
        ...messagesToClaim,
      );

      // Type: [messageId, [field1, value1, field2, value2, ...]][]
      type ClaimedEntry = [string, string[]];
      return (claimed as unknown as ClaimedEntry[]).map(([messageId, fields]) => {
        const messageData = this.parseStreamFields(fields);
        return {
          id: messageId,
          message: messageData as unknown as JobMessage,
        };
      });
    } catch (error) {
      this.logger.error('Error claiming pending messages', {
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  /**
   * Acknowledge successful message processing
   *
   * @param messageId - Redis stream message ID
   */
  async acknowledgeMessage(messageId: string): Promise<void> {
    if (!this.redis || !this.isIoredis(this.redis)) {
      throw new Error('Redis client not available');
    }

    try {
      // XACK stream:jobs job-processors messageId
      await this.redis.xack(
        this.config.streamName,
        this.config.consumerGroup,
        messageId,
      );

      this.logger.debug('Message acknowledged', { messageId });
    } catch (error) {
      this.logger.error('Error acknowledging message', {
        messageId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  /**
   * Parse Redis Stream field-value pairs into an object
   */
  private parseStreamFields(fields: string[]): Record<string, unknown> {
    const result: Record<string, unknown> = {};

    for (let i = 0; i < fields.length; i += 2) {
      const key = fields[i];
      const value = fields[i + 1];

      if (!key || value === undefined) {
        continue;
      }

      try {
        // Try to parse as JSON for complex types
        result[key] = JSON.parse(value);
      } catch {
        // If not JSON, check if it's a number
        const numValue = Number(value);
        if (!isNaN(numValue) && value.trim() !== '') {
          result[key] = numValue;
        } else {
          // Store as string
          result[key] = value;
        }
      }
    }

    return result;
  }

  /**
   * Type guard for ioredis client
   */
  private isIoredis(client: any): client is Redis {
    return (
      client &&
      typeof client.xreadgroup === 'function' &&
      typeof client.xgroup === 'function'
    );
  }

  async onModuleDestroy() {
    // Redis connection is managed by RedisService, don't close here
    this.logger.debug('Consumer service shutting down');
  }
}
