/**
 * Worker Configuration
 *
 * Configuration for Redis Streams worker process
 */

export interface WorkerConfig {
  // Redis Streams
  streamName: string;
  consumerGroup: string;
  consumerId: string;

  // Concurrency
  maxConcurrentJobs: number;
  batchSize: number;

  // Timing (milliseconds)
  blockTimeMs: number;
  processingTimeoutMs: number;
  claimIdleTimeMs: number;

  // Shutdown
  gracefulShutdownTimeoutMs: number;
  drainTimeMs: number;

  // Retry & Error Handling
  maxRetries: number;
  retryBackoffMs: number;
}

export const workerConfig: WorkerConfig = {
  // Redis Streams
  streamName: process.env.STREAM_NAME || 'stream:jobs',
  consumerGroup: process.env.CONSUMER_GROUP || 'job-processors',
  consumerId:
    process.env.CONSUMER_ID ||
    `worker-${process.env.HOSTNAME || 'local'}-${process.pid}`,

  // Concurrency
  maxConcurrentJobs: parseInt(process.env.MAX_CONCURRENT_JOBS || '10', 10),
  batchSize: parseInt(process.env.BATCH_SIZE || '5', 10),

  // Timing
  blockTimeMs: parseInt(process.env.BLOCK_TIME_MS || '5000', 10),
  processingTimeoutMs: parseInt(
    process.env.PROCESSING_TIMEOUT_MS || '300000',
    10,
  ), // 5 min
  claimIdleTimeMs: parseInt(process.env.CLAIM_IDLE_TIME_MS || '60000', 10), // 1 min

  // Shutdown
  gracefulShutdownTimeoutMs: parseInt(
    process.env.SHUTDOWN_TIMEOUT_MS || '30000',
    10,
  ),
  drainTimeMs: parseInt(process.env.DRAIN_TIME_MS || '60000', 10), // 1 min

  // Retry & Error Handling
  maxRetries: parseInt(process.env.MAX_RETRIES || '3', 10),
  retryBackoffMs: parseInt(process.env.RETRY_BACKOFF_MS || '5000', 10),
};
