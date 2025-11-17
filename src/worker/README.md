# Worker Service - Redis Streams Job Processor

## Overview

The Worker Service is a Redis Streams-based job consumer that processes jobs from the `stream:jobs` queue. It implements:

- **Consumer Group Subscription**: Uses XREADGROUP for competing consumers pattern
- **Concurrent Processing**: Configurable parallelism (default: 10 concurrent jobs)
- **Graceful Shutdown**: Drains in-flight jobs before exit
- **Structured Logging**: JSON logs with Pino for observability
- **Error Handling**: Graceful degradation and retry logic

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                  API Application                             │
│  POST /v1/jobs → JobsService → QueueService                 │
│                        ↓ XADD                                │
└────────────────────────┼────────────────────────────────────┘
                         │
                         ▼
              ┌──────────────────────┐
              │   Redis Streams      │
              │   stream:jobs        │
              │   Consumer Group:    │
              │   job-processors     │
              └──────────┬───────────┘
                         │
                         │ XREADGROUP
                         │
                         ▼
              ┌──────────────────────┐
              │   Worker Service     │
              │  (This Application)  │
              │                      │
              │  ┌────────────────┐  │
              │  │WorkerService   │  │
              │  └───────┬────────┘  │
              │          │           │
              │  ┌───────▼────────┐  │
              │  │ConsumerService │  │
              │  │ (XREADGROUP,   │  │
              │  │  XACK, XCLAIM) │  │
              │  └───────┬────────┘  │
              │          │           │
              │  ┌───────▼────────┐  │
              │  │JobProcessor    │  │
              │  └───────┬────────┘  │
              │          │           │
              │  ┌───────▼────────┐  │
              │  │StatusManager   │  │
              │  └────────────────┘  │
              └──────────┬───────────┘
                         │
                         ▼
              ┌──────────────────────┐
              │     PostgreSQL       │
              │  (Job Storage &      │
              │   Status Updates)    │
              └──────────────────────┘
```

## Services

### WorkerService
Main orchestrator that:
- Starts the processing loop
- Claims messages from Redis Streams
- Manages concurrency (max 10 jobs in parallel)
- Handles graceful shutdown
- Tracks in-flight jobs

### ConsumerService
Handles Redis Streams operations:
- `XREADGROUP`: Claim new messages
- `XCLAIM`: Claim pending messages from failed consumers
- `XACK`: Acknowledge processed messages
- Supports both ioredis (local) and Upstash (production)

### JobProcessorService
Orchestrates job processing:
1. Load job from PostgreSQL
2. Update status to `RUNNING`
3. Log job payload (main processing for now)
4. Update status to `COMPLETED` or `FAILED`

### StatusManagerService
Manages job status transitions in PostgreSQL:
- `markRunning()`: Set status to RUNNING
- `markCompleted()`: Set status to COMPLETED
- `markFailed()`: Set status to FAILED

### JobLoaderService
Loads full job details from PostgreSQL by job ID

### WorkerLoggerService
Pino-based structured JSON logger with:
- Correlation IDs for distributed tracing
- Contextual logging (jobId, tenantId, etc.)
- JSON formatting for log aggregation

## Configuration

Configure via environment variables:

```bash
# Redis Streams
STREAM_NAME=stream:jobs
CONSUMER_GROUP=job-processors
CONSUMER_ID=worker-1

# Concurrency
MAX_CONCURRENT_JOBS=10
BATCH_SIZE=5

# Timing (milliseconds)
BLOCK_TIME_MS=5000          # XREADGROUP block time
PROCESSING_TIMEOUT_MS=300000 # 5 minutes
CLAIM_IDLE_TIME_MS=60000     # 1 minute

# Shutdown
SHUTDOWN_TIMEOUT_MS=30000    # 30 seconds
DRAIN_TIME_MS=60000          # 1 minute

# Retry & Error Handling
MAX_RETRIES=3
RETRY_BACKOFF_MS=5000        # 5 seconds

# Logging
LOG_LEVEL=info
```

## Running the Worker

### Development Mode
```bash
# Start worker with hot reload
pnpm dev:worker
```

### Production Mode
```bash
# Build worker
pnpm build:worker

# Start worker
pnpm start:worker
```

### Running Multiple Workers
For horizontal scaling, run multiple instances with unique consumer IDs:

```bash
# Terminal 1
CONSUMER_ID=worker-1 pnpm dev:worker

# Terminal 2
CONSUMER_ID=worker-2 pnpm dev:worker

# Terminal 3
CONSUMER_ID=worker-3 pnpm dev:worker
```

Each worker will automatically claim messages from the stream. Redis Streams ensures no message duplication.

## Job Processing Flow

1. **Claim Message**: Worker reads from stream using XREADGROUP
2. **Load Job**: Fetch full job details from PostgreSQL
3. **Update Status**: Mark job as `RUNNING` in database
4. **Process Job**: Execute job logic (currently just logs payload)
5. **Update Status**: Mark job as `COMPLETED` or `FAILED`
6. **Acknowledge**: Send XACK to Redis to remove message from pending

## Graceful Shutdown

When receiving `SIGTERM` or `SIGINT`:

1. Stop claiming new messages
2. Wait for in-flight jobs to complete (up to `DRAIN_TIME_MS`)
3. If timeout reached, log remaining jobs and exit
4. Close connections and exit cleanly

This ensures no job processing is interrupted during deployments.

## Error Handling

### Processing Errors
- Job status updated to `FAILED` with error message
- Message is NOT acknowledged (remains in pending)
- Will be reclaimed after `CLAIM_IDLE_TIME_MS` by any worker

### Network Errors
- Logged with full context
- Processing loop continues
- Circuit breaker can be added for persistent failures

## Logging

All logs are structured JSON with Pino:

```json
{
  "level": "INFO",
  "timestamp": "2025-11-17T10:30:45.123Z",
  "pid": 12345,
  "hostname": "worker-pod-1",
  "service": "worker",
  "consumerId": "worker-1",
  "msg": "Processing job payload",
  "correlationId": "worker-1-1700219445123-xyz",
  "jobId": "cmi2j54lx0001itdjlg9dv9z8",
  "task": "generate-content",
  "payload": { "prompt": "Write a blog post" },
  "policyType": "content_policy"
}
```

## Monitoring

### Key Metrics to Track
- Jobs processed per second
- Average processing time
- In-flight job count
- Error rate
- Consumer lag (pending messages)

### Health Checks
- Redis connection status
- PostgreSQL connection status
- Consumer group membership
- In-flight job count

## Future Enhancements

### Phase 2: LLM Provider Integration
- Add LLM provider service (OpenAI, Anthropic, etc.)
- Implement actual job processing logic
- Add streaming response handling

### Phase 3: Advanced Error Handling
- Retry logic with exponential backoff
- Dead letter queue for failed jobs
- Circuit breaker for external services

### Phase 4: Observability
- Prometheus metrics endpoint
- Distributed tracing with OpenTelemetry
- Grafana dashboards

### Phase 5: Performance Optimization
- Connection pooling optimization
- Batch processing for similar jobs
- Priority queue support

## Testing

### Unit Tests
Test individual services in isolation:
```bash
pnpm test src/worker
```

### Integration Tests
Test with real Redis and PostgreSQL:
```bash
# Start dependencies
docker compose up -d

# Run integration tests
pnpm test:integration
```

### End-to-End Test
1. Start API server: `pnpm dev`
2. Start worker: `pnpm dev:worker`
3. Create a job via API:
```bash
curl -X POST http://localhost:3000/v1/jobs \
  -H "Authorization: Bearer bokka_your-api-key" \
  -H "Content-Type: application/json" \
  -d '{
    "task": "test-task",
    "payload": {"test": "data"}
  }'
```
4. Watch worker logs for processing
5. Verify job status in database

## Troubleshooting

### Worker not claiming messages
- Check Redis connection: `docker exec -it bokka-redis redis-cli`
- Verify stream exists: `XINFO STREAM stream:jobs`
- Check consumer group: `XINFO GROUPS stream:jobs`

### Jobs stuck in RUNNING
- Check worker logs for errors
- Verify worker is running: `ps aux | grep worker`
- Check pending messages: `XPENDING stream:jobs job-processors`

### High memory usage
- Reduce `MAX_CONCURRENT_JOBS`
- Check for memory leaks in job processing
- Monitor with: `docker stats bokka-worker`

## Contributing

When adding new features:
1. Update type definitions in `queue.types.ts`
2. Add comprehensive logging
3. Include error handling
4. Write unit tests
5. Update this README

## License

MIT
