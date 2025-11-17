import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { Redis as UpstashRedis } from '@upstash/redis';

/**
 * Redis Service
 * Environment-aware Redis client that automatically detects and uses:
 * - ioredis for local development (with Docker Redis)
 * - Upstash REST client for production/staging (managed Redis)
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private ioredisClient: Redis | null = null;
  private upstashClient: UpstashRedis | null = null;
  private readonly isUpstash: boolean;

  constructor(private configService: ConfigService) {
    // Detect which Redis client to use based on environment variables
    const upstashUrl = this.configService.get<string>('UPSTASH_REDIS_REST_URL');
    const upstashToken = this.configService.get<string>('UPSTASH_REDIS_REST_TOKEN');

    this.isUpstash = !!(upstashUrl && upstashToken);

    if (this.isUpstash) {
      this.initializeUpstash(upstashUrl!, upstashToken!);
    } else {
      this.initializeIoredis();
    }
  }

  /**
   * Initialize ioredis client for local development
   */
  private initializeIoredis(): void {
    const redisUrl = this.configService.get<string>('REDIS_URL', 'redis://localhost:6379');

    this.ioredisClient = new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
      retryStrategy: (times: number) => {
        if (times > 3) {
          this.logger.error('Redis connection failed after 3 retries');
          return null;
        }
        return Math.min(times * 100, 3000);
      },
    });

    this.ioredisClient.on('connect', () => {
      this.logger.log('Connected to Redis (ioredis) at ' + redisUrl);
    });

    this.ioredisClient.on('error', (err) => {
      this.logger.error('Redis connection error:', err);
    });
  }

  /**
   * Initialize Upstash REST client for production
   */
  private initializeUpstash(url: string, token: string): void {
    this.upstashClient = new UpstashRedis({
      url,
      token,
    });

    this.logger.log('Initialized Upstash Redis REST client');
  }

  /**
   * Set a key-value pair in Redis
   */
  async set(key: string, value: string, expirationSeconds?: number): Promise<void> {
    try {
      if (this.isUpstash && this.upstashClient) {
        if (expirationSeconds) {
          await this.upstashClient.set(key, value, { ex: expirationSeconds });
        } else {
          await this.upstashClient.set(key, value);
        }
      } else if (this.ioredisClient) {
        if (expirationSeconds) {
          await this.ioredisClient.set(key, value, 'EX', expirationSeconds);
        } else {
          await this.ioredisClient.set(key, value);
        }
      }
    } catch (error) {
      this.logger.error(`Error setting key ${key}:`, error);
      throw error;
    }
  }

  /**
   * Get a value by key from Redis
   */
  async get(key: string): Promise<string | null> {
    try {
      if (this.isUpstash && this.upstashClient) {
        return await this.upstashClient.get<string>(key);
      } else if (this.ioredisClient) {
        return await this.ioredisClient.get(key);
      }
      return null;
    } catch (error) {
      this.logger.error(`Error getting key ${key}:`, error);
      throw error;
    }
  }

  /**
   * Delete a key from Redis
   */
  async del(key: string): Promise<void> {
    try {
      if (this.isUpstash && this.upstashClient) {
        await this.upstashClient.del(key);
      } else if (this.ioredisClient) {
        await this.ioredisClient.del(key);
      }
    } catch (error) {
      this.logger.error(`Error deleting key ${key}:`, error);
      throw error;
    }
  }

  /**
   * Check if a key exists in Redis
   */
  async exists(key: string): Promise<boolean> {
    try {
      if (this.isUpstash && this.upstashClient) {
        const result = await this.upstashClient.exists(key);
        return result === 1;
      } else if (this.ioredisClient) {
        const result = await this.ioredisClient.exists(key);
        return result === 1;
      }
      return false;
    } catch (error) {
      this.logger.error(`Error checking existence of key ${key}:`, error);
      throw error;
    }
  }

  /**
   * Get the underlying Redis client (for advanced operations)
   */
  getClient(): Redis | UpstashRedis | null {
    return this.isUpstash ? this.upstashClient : this.ioredisClient;
  }

  /**
   * Cleanup on module destroy
   */
  async onModuleDestroy() {
    if (this.ioredisClient) {
      await this.ioredisClient.quit();
      this.logger.log('Redis connection closed');
    }
  }
}
