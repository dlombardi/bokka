/**
 * Queue Metrics Collector
 *
 * Simple in-memory metrics collection for queue operations
 * In production, integrate with Prometheus/DataDog/etc.
 */
export class QueueMetricsCollector {
  private publishedCount: number = 0;
  private failedPublishCount: number = 0;
  private totalLatencyMs: number = 0;
  private lastPublishAt?: Date;

  /**
   * Record successful publish with latency
   */
  recordSuccess(latencyMs: number): void {
    this.publishedCount++;
    this.totalLatencyMs += latencyMs;
    this.lastPublishAt = new Date();
  }

  /**
   * Record failed publish attempt
   */
  recordFailure(): void {
    this.failedPublishCount++;
  }

  /**
   * Get current statistics
   */
  getStats() {
    const avgLatency =
      this.publishedCount > 0 ? this.totalLatencyMs / this.publishedCount : 0;

    return {
      publishedCount: this.publishedCount,
      failedPublishCount: this.failedPublishCount,
      avgPublishLatencyMs: Math.round(avgLatency * 100) / 100,
      lastPublishAt: this.lastPublishAt,
    };
  }

  /**
   * Reset all metrics (useful for testing)
   */
  reset(): void {
    this.publishedCount = 0;
    this.failedPublishCount = 0;
    this.totalLatencyMs = 0;
    this.lastPublishAt = undefined;
  }
}
