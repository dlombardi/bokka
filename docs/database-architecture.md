# Database Architecture - Bokka Job Processing System

## Overview

This document outlines the database architecture for Bokka's job processing system. The schema is designed for high-throughput job processing with AI integration, multi-tenancy, cost tracking, and comprehensive observability.

## Architecture Principles

### 1. Multi-Tenancy Isolation
- **Pattern**: Shared database, separate rows with tenant_id filtering
- **Rationale**: Cost-effective for SaaS, leverages Postgres row-level security
- **Scaling Path**: Can migrate to schema-per-tenant or database-per-tenant later

### 2. Time-Series Data Optimization
- Job attempts form a time-series pattern (append-only, time-ordered queries)
- Indexes optimized for time-range queries and aggregations
- Consider partitioning `job_attempts` by `created_at` when exceeding 10M rows

### 3. Idempotency Guarantees
- Unique constraint on `(tenant_id, idempotency_key)` prevents duplicate job creation
- Application-level checks before database insertion for performance
- NULL idempotency keys allowed for non-idempotent jobs

### 4. Cost Attribution
- Every attempt tracks cost at execution time using historical price book
- Tenant-level budget enforcement in application layer
- Daily spend reset mechanism with `spend_reset_at`

### 5. Observability First
- Comprehensive audit trails (created_at, updated_at on all tables)
- Error tracking with stack traces
- Performance metrics (latency_ms) on every attempt

---

## Entity Relationship Diagram

```
┌─────────────┐
│   Tenant    │
│─────────────│
│ id          │◄────┐
│ name        │     │
│ daily_budget│     │
│ current_spend│    │
└─────────────┘     │
                    │
                    │ 1:N
                    │
              ┌─────┴──────┐
              │    Job     │
              │────────────│
              │ id         │◄────┐
              │ tenant_id  │     │
              │ task       │     │
              │ payload    │     │
              │ status     │     │
              │ idempotency│     │
              └────────────┘     │
                                 │ 1:N
                                 │
                        ┌────────┴────────┐
                        │  JobAttempt     │
                        │─────────────────│
                        │ id              │
                        │ job_id          │
                        │ attempt_number  │
                        │ model           │
                        │ tokens_*        │
                        │ cost_usd        │
                        │ outcome         │
                        └─────────────────┘

┌──────────────────┐
│ PriceBookEntry   │ (Referenced by application logic)
│──────────────────│
│ model_name       │
│ provider         │
│ input_cost_per_1k│
│ output_cost_per_1k│
│ effective_from   │
│ effective_until  │
└──────────────────┘
```

---

## Table Specifications

### Tenants Table

**Purpose**: Multi-tenant isolation and cost management root entity.

**Key Fields**:
- `daily_budget_usd`: DECIMAL(10,4) - Supports up to $999,999.9999/day
- `current_spend_usd`: DECIMAL(10,4) - Accumulated spend, reset daily
- `spend_reset_at`: Timestamp for next spend reset (typically midnight UTC)
- `max_concurrent_jobs`: Application-level concurrency control

**Indexes**:
1. `is_active` (B-tree) - Filter active tenants efficiently

**Scaling Considerations**:
- Expected rows: 1K-100K tenants
- Update frequency: High (spend tracking on every job completion)
- Consider caching tenant data in Redis with write-through pattern

---

### Jobs Table

**Purpose**: Core job entity with lifecycle management.

**Key Fields**:
- `task`: String description (human-readable, for debugging)
- `payload`: JSONB - Arbitrary job data, supports GIN indexing if needed
- `policy_type`: ENUM - Defines execution strategy
- `policy_config`: JSONB - Policy-specific configuration (e.g., schedule, rate limits)
- `max_attempts`: Retry limit (default: 3)
- `retry_backoff_ms`: Base backoff for exponential retry (default: 1000ms)
- `status`: ENUM - Current lifecycle state
- `idempotency_key`: Optional unique constraint per tenant

**Status Transitions**:
```
PENDING → RUNNING → COMPLETED
                 → FAILED
                 → RETRYING → RUNNING
                 → CANCELLED

SCHEDULED → PENDING (when scheduled_for is reached)
RUNNING → PAUSED (manual intervention)
```

**Critical Indexes**:

1. **`idx_job_tenant_status_schedule`**: `(tenant_id, status, scheduled_for ASC)`
   - **Query**: "Find next pending jobs for tenant"
   - **Usage**: Job worker polling (most frequent query)
   - **Selectivity**: High (tenant_id filters significantly)

2. **`idx_job_idempotency`**: UNIQUE `(tenant_id, idempotency_key)`
   - **Query**: "Check if job with idempotency_key exists"
   - **Usage**: Duplicate prevention on job creation
   - **Performance**: <1ms lookup with unique constraint

3. **`idx_job_priority_queue`**: `(status, priority DESC, created_at ASC)`
   - **Query**: "Get highest priority pending jobs"
   - **Usage**: Priority-based job scheduling
   - **Note**: Partial index possible (`WHERE status = 'PENDING'`)

4. **`idx_job_status_created`**: `(status, created_at DESC)`
   - **Query**: "Recent failed/completed jobs"
   - **Usage**: Monitoring dashboards, admin UI

5. **`idx_job_tags`**: GIN index on `tags[]`
   - **Query**: "Find jobs by category/tag"
   - **Usage**: Job filtering, analytics
   - **Cost**: Higher write cost, enable only if tag queries are common

6. **`idx_job_scheduled`**: `(scheduled_for ASC) WHERE scheduled_for IS NOT NULL`
   - **Query**: "Find jobs scheduled to run soon"
   - **Usage**: Scheduled job polling
   - **Optimization**: Partial index (only ~10% of jobs are scheduled)

**Data Volume Estimates**:
- Expected rows: 1M-100M jobs (depends on retention policy)
- Write rate: 100-10,000 jobs/second (peak)
- Read rate: 1,000-100,000 queries/second (worker polling)

**Partitioning Strategy** (when exceeding 50M rows):
```sql
-- Partition by created_at (monthly partitions)
CREATE TABLE jobs (
  ...
) PARTITION BY RANGE (created_at);

CREATE TABLE jobs_2025_01 PARTITION OF jobs
  FOR VALUES FROM ('2025-01-01') TO ('2025-02-01');
```

**Archival Strategy**:
- Move completed jobs older than 90 days to `jobs_archive` table
- Keep only `PENDING`, `RUNNING`, `RETRYING`, `PAUSED` in hot table
- Reduces index size and improves query performance

---

### JobAttempts Table

**Purpose**: Audit trail and cost tracking for individual execution attempts.

**Key Fields**:
- `attempt_number`: Sequential counter (1, 2, 3...)
- `model`: String (e.g., "gpt-4-turbo-2024-04-09") - exact model version
- `provider`: ENUM - Model provider for cost calculation
- `tokens_prompt`, `tokens_completion`: Token consumption
- `total_tokens`: Denormalized sum for faster aggregation
- `cost_usd`: DECIMAL(10,6) - Calculated cost for this attempt
- `latency_ms`: Execution time for performance monitoring
- `outcome`: ENUM - Granular result status
- `worker_id`, `region`: Execution context for debugging

**Cost Calculation** (application logic):
```typescript
const priceEntry = await getPriceForModel(model, provider, timestamp);
const costUsd =
  (tokensPrompt / 1000 * priceEntry.inputCostPer1k) +
  (tokensCompletion / 1000 * priceEntry.outputCostPer1k);
```

**Critical Indexes**:

1. **`idx_attempt_job_number`**: `(job_id, attempt_number ASC)`
   - **Query**: "Get all attempts for job, ordered by attempt"
   - **Usage**: Job detail views, debugging
   - **Note**: UNIQUE constraint enforces one attempt per number

2. **`idx_attempt_created`**: `(created_at DESC)`
   - **Query**: "Recent attempts for cost analysis"
   - **Usage**: Tenant cost dashboards, billing

3. **`idx_attempt_model_analytics`**: `(model, provider, created_at DESC)`
   - **Query**: "Model usage and cost over time"
   - **Usage**: Model performance comparison, cost optimization

4. **`idx_attempt_outcome`**: `(outcome, created_at DESC)`
   - **Query**: "Success rate, error patterns"
   - **Usage**: Reliability monitoring, alerting

5. **`idx_attempt_latency`**: `(latency_ms DESC)`
   - **Query**: "Slowest attempts for performance debugging"
   - **Usage**: P95/P99 latency monitoring

**Data Volume Estimates**:
- Expected rows: 3M-300M attempts (3x jobs on average with retries)
- Write rate: 100-30,000 inserts/second (including retries)
- Growth: Append-only table, consider partitioning

**Partitioning Strategy** (recommended at 100M rows):
```sql
-- Partition by created_at (weekly partitions for faster queries)
CREATE TABLE job_attempts (
  ...
) PARTITION BY RANGE (created_at);

-- Automatic partition management with pg_partman extension
```

**Retention Policy**:
- Keep raw attempts for 90 days
- Aggregate to daily summaries after 90 days
- Archive detailed data to S3/object storage for compliance

---

### PriceBookEntries Table

**Purpose**: Temporal pricing data for accurate cost attribution.

**Key Fields**:
- `model_name`: Model identifier (e.g., "gpt-4-turbo")
- `provider`: ENUM - Model provider
- `input_cost_per_1k`, `output_cost_per_1k`: DECIMAL(10,6) per 1000 tokens
- `effective_from`, `effective_until`: Temporal validity range
- `notes`: Pricing tier, special offers, etc.

**Temporal Query Pattern**:
```sql
-- Get current price for model
SELECT * FROM price_book_entries
WHERE model_name = 'gpt-4-turbo'
  AND provider = 'OPENAI'
  AND effective_from <= NOW()
  AND (effective_until IS NULL OR effective_until > NOW())
ORDER BY effective_from DESC
LIMIT 1;
```

**Critical Indexes**:

1. **`idx_price_temporal_lookup`**: `(model_name, provider, effective_from DESC)`
   - **Query**: "Find current or historical price"
   - **Usage**: Cost calculation on every job attempt
   - **Optimization**: Cache in Redis with 1-hour TTL

2. **`idx_price_active`**: `(model_name, provider, effective_until)`
   - **Query**: "Validate only one active price per model"
   - **Usage**: Pricing update validation

**Data Management**:
- Insert new row when price changes (DO NOT update existing rows)
- Set `effective_until` on old row to new `effective_from` timestamp
- Never delete price entries (historical cost accuracy)

**Example Price Update**:
```typescript
// OpenAI increases GPT-4 price on 2025-02-01
await prisma.$transaction([
  // Close old pricing
  prisma.priceBookEntry.updateMany({
    where: {
      modelName: 'gpt-4-turbo',
      provider: 'OPENAI',
      effectiveUntil: null,
    },
    data: {
      effectiveUntil: new Date('2025-02-01T00:00:00Z'),
    },
  }),
  // Insert new pricing
  prisma.priceBookEntry.create({
    data: {
      modelName: 'gpt-4-turbo',
      provider: 'OPENAI',
      inputCostPer1k: 0.012, // New price
      outputCostPer1k: 0.036,
      effectiveFrom: new Date('2025-02-01T00:00:00Z'),
      effectiveUntil: null,
    },
  }),
]);
```

---

## Performance Optimization Strategies

### 1. Connection Pooling (Neon)

```typescript
// Use Neon's connection pooling for serverless
const connectionString = process.env.DATABASE_URL; // Pooled connection
const directUrl = process.env.DIRECT_URL; // Direct connection for migrations

// PgBouncer pooling configuration
// - Pool mode: Transaction (best for serverless)
// - Max connections: 100 (adjust based on Neon plan)
// - Connection timeout: 30s
```

### 2. Read Replicas

For high read volume (>10,000 QPS):

```typescript
// Primary for writes
const primary = new PrismaClient({ datasourceUrl: env.PRIMARY_URL });

// Replica for reads (status queries, analytics)
const replica = new PrismaClient({ datasourceUrl: env.REPLICA_URL });

// Route queries appropriately
const jobs = await replica.job.findMany({ where: { status: 'PENDING' } });
await primary.job.update({ where: { id }, data: { status: 'RUNNING' } });
```

### 3. Caching Strategy

**Tenant Data** (high read, low write):
```typescript
// Cache tenant config for 5 minutes
const tenant = await cache.wrap(
  `tenant:${tenantId}`,
  () => prisma.tenant.findUnique({ where: { id: tenantId } }),
  { ttl: 300 }
);
```

**Price Book** (high read, rare write):
```typescript
// Cache current prices for 1 hour
const price = await cache.wrap(
  `price:${model}:${provider}`,
  () => getCurrentPrice(model, provider),
  { ttl: 3600 }
);
```

**Job Status** (real-time, no caching):
```typescript
// Always read from database (or use Postgres LISTEN/NOTIFY)
const job = await prisma.job.findUnique({ where: { id } });
```

### 4. Batch Operations

**Job Creation**:
```typescript
// Create multiple jobs in single transaction
await prisma.job.createMany({
  data: jobs,
  skipDuplicates: true, // Respect idempotency_key unique constraint
});
```

**Cost Aggregation**:
```typescript
// Use database aggregation instead of application-level
const costs = await prisma.jobAttempt.groupBy({
  by: ['job_id'],
  _sum: { costUsd: true },
  _avg: { latencyMs: true },
  where: {
    createdAt: { gte: startDate },
  },
});
```

### 5. Query Optimization

**Avoid N+1 Queries**:
```typescript
// BAD: N+1 queries
const jobs = await prisma.job.findMany();
for (const job of jobs) {
  const attempts = await prisma.jobAttempt.findMany({ where: { jobId: job.id } });
}

// GOOD: Single query with include
const jobs = await prisma.job.findMany({
  include: {
    attempts: true,
  },
});
```

**Use Cursor-Based Pagination**:
```typescript
// BAD: OFFSET pagination (slow on large datasets)
const jobs = await prisma.job.findMany({
  skip: page * pageSize,
  take: pageSize,
});

// GOOD: Cursor-based pagination
const jobs = await prisma.job.findMany({
  take: pageSize,
  cursor: lastJobId ? { id: lastJobId } : undefined,
  orderBy: { createdAt: 'desc' },
});
```

---

## Data Integrity and Constraints

### 1. Cascading Deletes

```prisma
// When tenant is deleted, all jobs are deleted
tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade)

// When job is deleted, all attempts are deleted
job Job @relation(fields: [jobId], references: [id], onDelete: Cascade)
```

**Rationale**: Maintains referential integrity and prevents orphaned records.

**Alternative**: Soft deletes with `deleted_at` timestamp if audit trail is required.

### 2. Unique Constraints

```prisma
// Prevent duplicate jobs per tenant
@@unique([tenantId, idempotencyKey])

// Ensure sequential attempt numbers per job
@@unique([jobId, attemptNumber])
```

### 3. Check Constraints (via Prisma migrations)

```sql
-- Ensure positive values
ALTER TABLE tenants ADD CONSTRAINT check_positive_budget
  CHECK (daily_budget_usd >= 0);

ALTER TABLE job_attempts ADD CONSTRAINT check_positive_tokens
  CHECK (tokens_prompt >= 0 AND tokens_completion >= 0);

-- Ensure valid date ranges
ALTER TABLE price_book_entries ADD CONSTRAINT check_valid_dates
  CHECK (effective_from < effective_until OR effective_until IS NULL);
```

### 4. Application-Level Validations

```typescript
// Validate before database insertion
const createJob = async (data: JobInput) => {
  // Check tenant budget before creating job
  const tenant = await prisma.tenant.findUnique({ where: { id: data.tenantId } });
  if (tenant.currentSpendUsd >= tenant.dailyBudgetUsd) {
    throw new Error('Daily budget exceeded');
  }

  // Validate max_attempts range
  if (data.maxAttempts < 1 || data.maxAttempts > 10) {
    throw new Error('max_attempts must be between 1 and 10');
  }

  return prisma.job.create({ data });
};
```

---

## Observability and Monitoring

### 1. Query Performance Monitoring

```typescript
// Prisma query logging
const prisma = new PrismaClient({
  log: [
    { emit: 'event', level: 'query' },
    { emit: 'event', level: 'error' },
  ],
});

prisma.$on('query', (e) => {
  if (e.duration > 1000) {
    logger.warn('Slow query detected', {
      query: e.query,
      duration: e.duration,
    });
  }
});
```

### 2. Index Usage Analysis

```sql
-- Check index usage (run monthly)
SELECT
  schemaname,
  tablename,
  indexname,
  idx_scan,
  idx_tup_read,
  idx_tup_fetch
FROM pg_stat_user_indexes
WHERE schemaname = 'public'
ORDER BY idx_scan ASC;

-- Identify unused indexes (idx_scan = 0)
-- Drop or investigate why they're not being used
```

### 3. Table Bloat Monitoring

```sql
-- Monitor table bloat (autovacuum effectiveness)
SELECT
  schemaname,
  tablename,
  pg_size_pretty(pg_total_relation_size(schemaname||'.'||tablename)) AS size,
  n_live_tup,
  n_dead_tup,
  round(n_dead_tup * 100.0 / NULLIF(n_live_tup + n_dead_tup, 0), 2) AS dead_pct
FROM pg_stat_user_tables
WHERE schemaname = 'public'
ORDER BY n_dead_tup DESC;
```

### 4. Application Metrics

```typescript
// Track job lifecycle metrics
metrics.counter('jobs.created', { tenant: tenantId });
metrics.counter('jobs.completed', { tenant: tenantId, status: 'success' });
metrics.histogram('job.duration_ms', duration, { tenant: tenantId });
metrics.gauge('jobs.pending', pendingCount, { tenant: tenantId });

// Track cost metrics
metrics.counter('cost.total_usd', costUsd, { tenant: tenantId, model });
metrics.gauge('cost.daily_spend', currentSpendUsd, { tenant: tenantId });
```

---

## Migration Strategy

### Phase 1: Initial Schema

```bash
# Initialize Prisma
bun install prisma @prisma/client

# Generate Prisma client
bunx prisma generate

# Create initial migration
bunx prisma migrate dev --name init

# Apply to production
bunx prisma migrate deploy
```

### Phase 2: Seed Price Book

```typescript
// prisma/seed.ts
import { PrismaClient, ModelProvider } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  // OpenAI pricing (as of Jan 2025)
  await prisma.priceBookEntry.createMany({
    data: [
      {
        modelName: 'gpt-4-turbo',
        provider: ModelProvider.OPENAI,
        inputCostPer1k: 0.01,
        outputCostPer1k: 0.03,
        effectiveFrom: new Date('2024-01-01'),
        effectiveUntil: null,
      },
      {
        modelName: 'gpt-3.5-turbo',
        provider: ModelProvider.OPENAI,
        inputCostPer1k: 0.0015,
        outputCostPer1k: 0.002,
        effectiveFrom: new Date('2024-01-01'),
        effectiveUntil: null,
      },
    ],
  });

  // Create test tenant
  await prisma.tenant.create({
    data: {
      name: 'Test Tenant',
      dailyBudgetUsd: 100.0,
      currentSpendUsd: 0,
      spendResetAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });
}

main()
  .then(() => prisma.$disconnect())
  .catch((e) => {
    console.error(e);
    prisma.$disconnect();
    process.exit(1);
  });
```

### Phase 3: Add Indexes Incrementally

```sql
-- Create indexes concurrently (no table locking)
CREATE INDEX CONCURRENTLY idx_job_tenant_status_schedule
  ON jobs (tenant_id, status, scheduled_for);

-- Monitor index creation progress
SELECT
  now()::time,
  query_start::time,
  query,
  state
FROM pg_stat_activity
WHERE query LIKE 'CREATE INDEX%';
```

### Phase 4: Enable Partitioning (when needed)

```sql
-- Convert jobs table to partitioned table (requires downtime or complex migration)
-- Alternative: Create new partitioned table and migrate data

CREATE TABLE jobs_partitioned (
  -- Same schema as jobs
  ...
) PARTITION BY RANGE (created_at);

-- Create partitions
CREATE TABLE jobs_2025_01 PARTITION OF jobs_partitioned
  FOR VALUES FROM ('2025-01-01') TO ('2025-02-01');

-- Migrate data (batched)
INSERT INTO jobs_partitioned SELECT * FROM jobs WHERE created_at >= '2025-01-01';
```

---

## Security Considerations

### 1. Row-Level Security (RLS)

```sql
-- Enable RLS on jobs table
ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;

-- Create policy: users can only see their tenant's jobs
CREATE POLICY tenant_isolation ON jobs
  FOR ALL
  USING (tenant_id = current_setting('app.current_tenant_id')::uuid);

-- Set tenant context in application
await prisma.$executeRaw`SET app.current_tenant_id = ${tenantId}`;
```

### 2. Sensitive Data Protection

```typescript
// Encrypt sensitive payload data before storing
import { encrypt, decrypt } from './crypto';

const job = await prisma.job.create({
  data: {
    ...jobData,
    payload: encrypt(JSON.stringify(jobData.payload)), // Encrypt sensitive data
  },
});

// Decrypt on retrieval
const decryptedPayload = JSON.parse(decrypt(job.payload));
```

### 3. Audit Logging

```typescript
// Log all database mutations
prisma.$use(async (params, next) => {
  const before = Date.now();
  const result = await next(params);
  const after = Date.now();

  await auditLog.create({
    model: params.model,
    action: params.action,
    userId: getCurrentUser(),
    duration: after - before,
    timestamp: new Date(),
  });

  return result;
});
```

---

## Cost Optimization

### 1. Storage Optimization

- **Archive old data**: Move completed jobs older than 90 days to cold storage
- **TOAST compression**: Postgres automatically compresses large JSONB fields
- **Vacuum regularly**: Ensure autovacuum is tuned for high-write tables

### 2. Compute Optimization

- **Right-size Neon plan**: Monitor CPU and memory usage, scale as needed
- **Use read replicas**: Offload analytics and reporting queries
- **Connection pooling**: Reduce connection overhead with PgBouncer

### 3. Data Transfer Optimization

- **Minimize data retrieval**: Use Prisma `select` to fetch only needed fields
- **Compress responses**: Enable gzip compression for API responses
- **Batch operations**: Reduce round trips with `createMany`, `updateMany`

---

## Testing Strategy

### 1. Unit Tests (Business Logic)

```typescript
import { PrismaClient } from '@prisma/client';
import { mockDeep, mockReset, DeepMockProxy } from 'jest-mock-extended';

const prismaMock = mockDeep<PrismaClient>();

test('createJob respects daily budget', async () => {
  prismaMock.tenant.findUnique.mockResolvedValue({
    id: 'tenant-1',
    dailyBudgetUsd: 100,
    currentSpendUsd: 99,
  });

  await expect(createJob({ tenantId: 'tenant-1' }))
    .rejects.toThrow('Daily budget exceeded');
});
```

### 2. Integration Tests (Database)

```typescript
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient({ datasourceUrl: env.TEST_DATABASE_URL });

beforeEach(async () => {
  // Clean database before each test
  await prisma.jobAttempt.deleteMany();
  await prisma.job.deleteMany();
  await prisma.tenant.deleteMany();
});

test('job creation with idempotency', async () => {
  const tenant = await prisma.tenant.create({ data: { ... } });

  const job1 = await prisma.job.create({
    data: { tenantId: tenant.id, idempotencyKey: 'unique-key' },
  });

  // Second creation should fail (unique constraint)
  await expect(
    prisma.job.create({
      data: { tenantId: tenant.id, idempotencyKey: 'unique-key' },
    })
  ).rejects.toThrow();
});
```

### 3. Performance Tests

```typescript
import { performance } from 'perf_hooks';

test('job lookup by tenant is fast', async () => {
  // Insert 10,000 jobs
  await prisma.job.createMany({ data: generateJobs(10000) });

  const start = performance.now();
  const jobs = await prisma.job.findMany({
    where: { tenantId: 'tenant-1', status: 'PENDING' },
    take: 10,
  });
  const duration = performance.now() - start;

  expect(duration).toBeLessThan(50); // <50ms
  expect(jobs).toHaveLength(10);
});
```

---

## Future Enhancements

### 1. Distributed Job Queue (Redis)

For higher throughput, consider hybrid architecture:

```
┌─────────────┐       ┌─────────────┐       ┌──────────────┐
│  Postgres   │◄─────►│   Redis     │◄─────►│   Worker     │
│  (Source    │       │  (Job Queue)│       │   Pool       │
│   of Truth) │       └─────────────┘       └──────────────┘
└─────────────┘
```

- Postgres: Durable storage, cost tracking, audit trail
- Redis: Fast job queue, priority management, worker coordination

### 2. Event Sourcing

Store all job state transitions as events:

```typescript
model JobEvent {
  id        String   @id @default(cuid())
  jobId     String
  eventType String   // CREATED, STARTED, COMPLETED, FAILED
  data      Json
  createdAt DateTime @default(now())

  @@index([jobId, createdAt])
}
```

### 3. GraphQL API Layer

Expose schema via GraphQL for flexible querying:

```graphql
type Job {
  id: ID!
  task: String!
  status: JobStatus!
  attempts: [JobAttempt!]!
  totalCost: Float!
}

type Query {
  jobs(tenantId: ID!, status: JobStatus): [Job!]!
  jobStats(tenantId: ID!): JobStats!
}
```

### 4. Real-Time Updates (Postgres LISTEN/NOTIFY)

```sql
-- Create notification trigger
CREATE OR REPLACE FUNCTION notify_job_status_change()
RETURNS TRIGGER AS $$
BEGIN
  PERFORM pg_notify('job_status_changed',
    json_build_object('job_id', NEW.id, 'status', NEW.status)::text
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER job_status_trigger
  AFTER UPDATE OF status ON jobs
  FOR EACH ROW
  EXECUTE FUNCTION notify_job_status_change();
```

```typescript
// Listen for job status changes
prisma.$on('query', async (e) => {
  const client = await pool.connect();
  client.on('notification', (msg) => {
    const data = JSON.parse(msg.payload);
    websocket.broadcast({ event: 'job.status_changed', data });
  });
  await client.query('LISTEN job_status_changed');
});
```

---

## Summary

This database architecture provides a solid foundation for a high-throughput, multi-tenant job processing system with comprehensive cost tracking and observability. Key architectural decisions:

1. **Multi-tenancy**: Shared database with row-level isolation
2. **Idempotency**: Built-in duplicate prevention
3. **Cost Attribution**: Historical price tracking with temporal validity
4. **Performance**: Strategic indexes for common query patterns
5. **Scalability**: Clear path to partitioning and read replicas
6. **Observability**: Comprehensive audit trails and metrics

The schema balances immediate needs with future scalability, following clean architecture principles and database best practices.
