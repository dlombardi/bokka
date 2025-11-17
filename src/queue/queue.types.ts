/**
 * Queue Type Definitions
 *
 * Type definitions for Redis Streams-based job queueing system
 */

/**
 * Job message published to Redis Stream
 * Minimal payload - full job data is in PostgreSQL
 */
export interface JobMessage {
  /** CUID of job in database */
  jobId: string;
  /** For consumer filtering (future multi-tenancy) */
  tenantId: string;
  /** Task type (for routing/metrics) */
  task: string;
  /** Job priority (0 = default) */
  priority: number;
  /** ISO timestamp when published */
  enqueuedAt: string;
}

/**
 * Redis Stream configuration
 */
export interface StreamConfig {
  /** Stream key name */
  streamName: string;
  /** Consumer group name */
  consumerGroup: string;
  /** Max entries (MAXLEN ~) */
  maxStreamLength: number;
  /** Time before claim pending messages */
  consumerIdleTimeMs: number;
  /** Time before message retry */
  ackTimeoutMs: number;
}

/**
 * Queue publishing result
 */
export interface PublishResult {
  /** Whether publish succeeded */
  success: boolean;
  /** Redis stream entry ID (e.g., "1234567890-0") */
  messageId?: string;
  /** Error if publish failed */
  error?: Error;
  /** True if Redis failed but DB succeeded */
  degraded: boolean;
}

/**
 * Queue metrics for observability
 */
export interface QueueMetrics {
  /** Total jobs published successfully */
  publishedCount: number;
  /** Total failed publish attempts */
  failedPublishCount: number;
  /** Average publish latency in milliseconds */
  avgPublishLatencyMs: number;
  /** Last successful publish timestamp */
  lastPublishAt?: Date;
  /** Circuit breaker health status */
  redisHealthy: boolean;
}
