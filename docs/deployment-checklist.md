# Deployment Checklist - Bokka Job Processing System

## Pre-Deployment Preparation

### 1. Database Configuration

#### Neon Database Setup

```bash
# Create Neon project
# Visit: https://console.neon.tech

# Get connection strings
# - DATABASE_URL: Pooled connection (for application)
# - DIRECT_URL: Direct connection (for migrations)

# Set environment variables
export DATABASE_URL="postgresql://user:password@ep-xxx.us-west-2.aws.neon.tech/bokka?sslmode=require&pgbouncer=true"
export DIRECT_URL="postgresql://user:password@ep-xxx.us-west-2.aws.neon.tech/bokka?sslmode=require"
```

#### Connection Pool Tuning

```javascript
// For serverless (Neon + PgBouncer)
// Max connections: 100 (Neon default)
// Pool mode: Transaction
// Connection timeout: 30s

// For long-running workers
// Pool mode: Session
// Max pool size: 10-20 per worker
```

---

### 2. Prisma Migration

#### Development Migration

```bash
# Generate Prisma client
bunx prisma generate

# Create migration
bunx prisma migrate dev --name init

# Verify migration
bunx prisma migrate status
```

#### Production Migration

```bash
# Review migration SQL
bunx prisma migrate diff \
  --from-empty \
  --to-schema-datamodel ./schema.prisma \
  --script > migration.sql

# Review migration.sql manually

# Apply migration to production
bunx prisma migrate deploy
```

#### Migration Rollback Plan

```sql
-- Rollback script (manual)
DROP TABLE IF EXISTS job_attempts CASCADE;
DROP TABLE IF EXISTS jobs CASCADE;
DROP TABLE IF EXISTS price_book_entries CASCADE;
DROP TABLE IF EXISTS tenants CASCADE;

-- Drop enums
DROP TYPE IF EXISTS JobStatus CASCADE;
DROP TYPE IF EXISTS PolicyType CASCADE;
DROP TYPE IF EXISTS AttemptOutcome CASCADE;
DROP TYPE IF EXISTS ModelProvider CASCADE;
```

---

### 3. Index Creation

#### Create Indexes Concurrently (No Downtime)

```sql
-- On production, create indexes concurrently to avoid table locking
-- This is done automatically by Prisma migrations, but verify:

-- Critical indexes for jobs table
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_job_tenant_status_schedule
  ON jobs (tenant_id, status, scheduled_for);

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx_job_idempotency
  ON jobs (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_job_priority_queue
  ON jobs (status, priority DESC, created_at ASC);

-- Critical indexes for job_attempts table
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_attempt_job_number
  ON job_attempts (job_id, attempt_number ASC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_attempt_created
  ON job_attempts (created_at DESC);

-- Monitor index creation progress
SELECT
  now()::time,
  query_start::time,
  state,
  query
FROM pg_stat_activity
WHERE query LIKE 'CREATE INDEX%';
```

#### Verify Index Usage

```sql
-- Check index usage after deployment
SELECT
  schemaname,
  tablename,
  indexname,
  idx_scan,
  idx_tup_read,
  idx_tup_fetch,
  pg_size_pretty(pg_relation_size(indexrelid)) AS index_size
FROM pg_stat_user_indexes
WHERE schemaname = 'public'
ORDER BY idx_scan DESC;

-- Identify unused indexes (after 1 week)
SELECT
  indexname,
  pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes
WHERE schemaname = 'public'
  AND idx_scan = 0
  AND indexrelid NOT IN (
    SELECT indexrelid FROM pg_index WHERE indisunique OR indisprimary
  );
```

---

### 4. Seed Initial Data

#### Price Book Seeding

```typescript
// scripts/seed-prices.ts
import { prisma } from '../src/db/client';
import { ModelProvider, Prisma } from '@prisma/client';

async function seedPrices() {
  const prices = [
    // OpenAI pricing (January 2025)
    {
      modelName: 'gpt-4-turbo',
      provider: ModelProvider.OPENAI,
      inputCostPer1k: 0.01,
      outputCostPer1k: 0.03,
    },
    {
      modelName: 'gpt-4',
      provider: ModelProvider.OPENAI,
      inputCostPer1k: 0.03,
      outputCostPer1k: 0.06,
    },
    {
      modelName: 'gpt-3.5-turbo',
      provider: ModelProvider.OPENAI,
      inputCostPer1k: 0.0015,
      outputCostPer1k: 0.002,
    },
    // Anthropic pricing
    {
      modelName: 'claude-3-opus',
      provider: ModelProvider.ANTHROPIC,
      inputCostPer1k: 0.015,
      outputCostPer1k: 0.075,
    },
    {
      modelName: 'claude-3-sonnet',
      provider: ModelProvider.ANTHROPIC,
      inputCostPer1k: 0.003,
      outputCostPer1k: 0.015,
    },
  ];

  for (const price of prices) {
    await prisma.priceBookEntry.create({
      data: {
        ...price,
        inputCostPer1k: new Prisma.Decimal(price.inputCostPer1k),
        outputCostPer1k: new Prisma.Decimal(price.outputCostPer1k),
        effectiveFrom: new Date('2025-01-01'),
        effectiveUntil: null,
      },
    });
  }

  console.log(`Seeded ${prices.length} price entries`);
}

seedPrices()
  .then(() => prisma.$disconnect())
  .catch((e) => {
    console.error(e);
    prisma.$disconnect();
    process.exit(1);
  });
```

```bash
# Run seeding script
bun run scripts/seed-prices.ts
```

---

### 5. PostgreSQL Configuration

#### Autovacuum Tuning

```sql
-- For high-write tables (jobs, job_attempts), tune autovacuum
ALTER TABLE jobs SET (
  autovacuum_vacuum_scale_factor = 0.05,
  autovacuum_analyze_scale_factor = 0.02,
  autovacuum_vacuum_cost_delay = 10
);

ALTER TABLE job_attempts SET (
  autovacuum_vacuum_scale_factor = 0.05,
  autovacuum_analyze_scale_factor = 0.02,
  autovacuum_vacuum_cost_delay = 10
);

-- Check autovacuum status
SELECT
  schemaname,
  relname,
  last_vacuum,
  last_autovacuum,
  last_analyze,
  last_autoanalyze,
  n_live_tup,
  n_dead_tup
FROM pg_stat_user_tables
WHERE schemaname = 'public';
```

#### Table Statistics

```sql
-- Update statistics after initial data load
ANALYZE jobs;
ANALYZE job_attempts;
ANALYZE tenants;
ANALYZE price_book_entries;

-- Set statistics target for frequently queried columns
ALTER TABLE jobs ALTER COLUMN status SET STATISTICS 1000;
ALTER TABLE jobs ALTER COLUMN tenant_id SET STATISTICS 1000;
ALTER TABLE job_attempts ALTER COLUMN outcome SET STATISTICS 1000;
```

---

## Performance Monitoring

### 1. Query Performance

#### Slow Query Logging

```sql
-- Enable slow query logging (on Neon)
-- Go to Neon Console > Settings > Monitoring

-- Or set via SQL (if available)
ALTER DATABASE bokka SET log_min_duration_statement = 1000; -- Log queries >1s
```

#### Identify Slow Queries

```sql
-- Install pg_stat_statements extension
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

-- Find slowest queries
SELECT
  query,
  calls,
  total_exec_time,
  mean_exec_time,
  max_exec_time,
  stddev_exec_time
FROM pg_stat_statements
WHERE query NOT LIKE '%pg_stat_statements%'
ORDER BY mean_exec_time DESC
LIMIT 20;

-- Reset statistics
SELECT pg_stat_statements_reset();
```

### 2. Connection Monitoring

```sql
-- Monitor active connections
SELECT
  count(*),
  state,
  wait_event_type
FROM pg_stat_activity
WHERE datname = 'bokka'
GROUP BY state, wait_event_type;

-- Identify long-running queries
SELECT
  pid,
  now() - query_start AS duration,
  state,
  query
FROM pg_stat_activity
WHERE state != 'idle'
  AND query_start < now() - interval '5 minutes'
ORDER BY query_start;

-- Kill long-running query (if needed)
SELECT pg_terminate_backend(PID);
```

### 3. Lock Monitoring

```sql
-- Check for lock contention
SELECT
  l.locktype,
  l.database,
  l.relation::regclass,
  l.mode,
  l.granted,
  a.query,
  a.state
FROM pg_locks l
JOIN pg_stat_activity a ON l.pid = a.pid
WHERE NOT l.granted;
```

---

## Application Monitoring

### 1. Health Check Endpoint

```typescript
// src/api/health.ts
export async function healthCheck() {
  const checks = {
    database: false,
    prisma: false,
    timestamp: new Date().toISOString(),
  };

  try {
    // Test database connectivity
    await prisma.$queryRaw`SELECT 1`;
    checks.database = true;

    // Test Prisma client
    await prisma.tenant.count();
    checks.prisma = true;

    return {
      status: 'healthy',
      checks,
    };
  } catch (error) {
    return {
      status: 'unhealthy',
      checks,
      error: error.message,
    };
  }
}
```

### 2. Metrics Collection

```typescript
// src/monitoring/metrics.ts
import { prisma } from '../db/client';

export async function collectMetrics() {
  const [
    totalJobs,
    pendingJobs,
    runningJobs,
    completedJobs,
    failedJobs,
    totalAttempts,
    todaySpend,
  ] = await Promise.all([
    prisma.job.count(),
    prisma.job.count({ where: { status: 'PENDING' } }),
    prisma.job.count({ where: { status: 'RUNNING' } }),
    prisma.job.count({ where: { status: 'COMPLETED' } }),
    prisma.job.count({ where: { status: 'FAILED' } }),
    prisma.jobAttempt.count(),
    prisma.jobAttempt.aggregate({
      where: {
        createdAt: { gte: new Date(new Date().setHours(0, 0, 0, 0)) },
      },
      _sum: { costUsd: true },
    }),
  ]);

  return {
    jobs: {
      total: totalJobs,
      pending: pendingJobs,
      running: runningJobs,
      completed: completedJobs,
      failed: failedJobs,
    },
    attempts: {
      total: totalAttempts,
    },
    spend: {
      today: todaySpend._sum.costUsd?.toNumber() ?? 0,
    },
  };
}
```

### 3. Alerting Rules

```typescript
// src/monitoring/alerts.ts
export async function checkAlerts() {
  const alerts = [];

  // Alert: High failure rate
  const recentAttempts = await prisma.jobAttempt.count({
    where: {
      createdAt: { gte: new Date(Date.now() - 3600000) }, // Last hour
    },
  });

  const failedAttempts = await prisma.jobAttempt.count({
    where: {
      createdAt: { gte: new Date(Date.now() - 3600000) },
      outcome: { in: ['FAILURE_PERMANENT', 'FAILURE_TRANSIENT'] },
    },
  });

  const failureRate = recentAttempts > 0 ? failedAttempts / recentAttempts : 0;

  if (failureRate > 0.3) {
    alerts.push({
      severity: 'warning',
      message: `High failure rate: ${(failureRate * 100).toFixed(1)}%`,
    });
  }

  // Alert: Budget near limit
  const tenants = await prisma.tenant.findMany({
    where: {
      currentSpendUsd: { gte: prisma.raw('daily_budget_usd * 0.9') },
    },
  });

  if (tenants.length > 0) {
    alerts.push({
      severity: 'warning',
      message: `${tenants.length} tenant(s) near budget limit`,
    });
  }

  return alerts;
}
```

---

## Scaling Strategies

### 1. Horizontal Scaling (Workers)

```typescript
// Deploy multiple worker instances
// Each worker polls for jobs for specific tenants

// Worker 1: Tenants A, B, C
const worker1 = new JobWorker(['tenant-a', 'tenant-b', 'tenant-c']);

// Worker 2: Tenants D, E, F
const worker2 = new JobWorker(['tenant-d', 'tenant-e', 'tenant-f']);

// Use load balancing based on tenant workload
```

### 2. Read Replica Setup

```typescript
// src/db/replicas.ts
import { PrismaClient } from '@prisma/client';

// Primary database (writes)
export const primary = new PrismaClient({
  datasourceUrl: process.env.DATABASE_URL,
});

// Read replica (analytics, reporting)
export const replica = new PrismaClient({
  datasourceUrl: process.env.REPLICA_URL,
});

// Usage
export async function getJobStats(tenantId: string) {
  // Use replica for read-heavy queries
  return replica.job.groupBy({
    by: ['status'],
    where: { tenantId },
    _count: { id: true },
  });
}

export async function createJob(data: any) {
  // Use primary for writes
  return primary.job.create({ data });
}
```

### 3. Caching Layer

```typescript
// src/cache/redis.ts
import { Redis } from 'bun:redis';

const redis = new Redis({
  url: process.env.REDIS_URL,
});

export async function getCachedTenant(tenantId: string) {
  const cached = await redis.get(`tenant:${tenantId}`);

  if (cached) {
    return JSON.parse(cached);
  }

  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
  });

  if (tenant) {
    await redis.set(
      `tenant:${tenantId}`,
      JSON.stringify(tenant),
      { ex: 300 } // 5 minute TTL
    );
  }

  return tenant;
}
```

### 4. Table Partitioning

```sql
-- Partition job_attempts by created_at (monthly)
-- Do this when table exceeds 50M rows

CREATE TABLE job_attempts_partitioned (
  LIKE job_attempts INCLUDING ALL
) PARTITION BY RANGE (created_at);

-- Create partitions for each month
CREATE TABLE job_attempts_2025_01 PARTITION OF job_attempts_partitioned
  FOR VALUES FROM ('2025-01-01') TO ('2025-02-01');

CREATE TABLE job_attempts_2025_02 PARTITION OF job_attempts_partitioned
  FOR VALUES FROM ('2025-02-01') TO ('2025-03-01');

-- Use pg_partman for automatic partition management
CREATE EXTENSION IF NOT EXISTS pg_partman;

SELECT partman.create_parent(
  'public.job_attempts',
  'created_at',
  'native',
  'monthly'
);
```

---

## Backup and Recovery

### 1. Automated Backups (Neon)

```bash
# Neon provides automated daily backups
# Configure backup retention in Neon Console

# Manual backup (point-in-time)
# Use Neon branching feature to create backup branch
```

### 2. Export Data

```bash
# Export schema
bunx prisma db pull

# Export data (CSV)
psql $DATABASE_URL -c "COPY jobs TO '/tmp/jobs.csv' CSV HEADER"
psql $DATABASE_URL -c "COPY job_attempts TO '/tmp/job_attempts.csv' CSV HEADER"
```

### 3. Disaster Recovery

```typescript
// Restore from backup
// 1. Create new Neon branch from backup point
// 2. Update DATABASE_URL to new branch
// 3. Verify data integrity
// 4. Switch traffic to new branch
```

---

## Security Hardening

### 1. Row-Level Security (Optional)

```sql
-- Enable RLS on sensitive tables
ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON jobs
  FOR ALL
  USING (tenant_id = current_setting('app.current_tenant_id', true)::text);

-- Set tenant context in application
SET app.current_tenant_id = 'tenant-123';
```

### 2. Encrypted Connections

```typescript
// Ensure SSL is enabled (Neon default)
const connectionString = process.env.DATABASE_URL;
// Should include: ?sslmode=require
```

### 3. Secret Management

```bash
# Use environment variables or secret manager
# Never commit .env to version control

# .env.example (commit this)
DATABASE_URL=
DIRECT_URL=
REDIS_URL=

# .env (DO NOT commit)
DATABASE_URL=postgresql://...
DIRECT_URL=postgresql://...
REDIS_URL=redis://...
```

---

## Deployment Checklist

### Pre-Deployment

- [ ] Database provisioned (Neon)
- [ ] Connection strings configured
- [ ] Prisma schema validated
- [ ] Migration scripts reviewed
- [ ] Seed data prepared
- [ ] Indexes planned
- [ ] Backup strategy confirmed

### Deployment

- [ ] Apply migrations (`prisma migrate deploy`)
- [ ] Create indexes concurrently
- [ ] Seed price book data
- [ ] Verify database connectivity
- [ ] Run health checks
- [ ] Deploy application code
- [ ] Start worker processes
- [ ] Configure monitoring

### Post-Deployment

- [ ] Verify index usage (after 1 hour)
- [ ] Monitor query performance
- [ ] Check autovacuum effectiveness
- [ ] Review slow query log
- [ ] Test job creation and processing
- [ ] Verify cost tracking accuracy
- [ ] Set up alerting rules
- [ ] Document any issues

### Week 1 Review

- [ ] Analyze query performance trends
- [ ] Review index usage statistics
- [ ] Check for table bloat
- [ ] Verify backup completion
- [ ] Review error logs
- [ ] Tune autovacuum if needed
- [ ] Optimize slow queries
- [ ] Update monitoring dashboards

---

## Rollback Procedure

### Emergency Rollback

```bash
# 1. Stop all workers
killall -9 bun

# 2. Revert application code
git revert HEAD
bun install
bun run build

# 3. Rollback database (if needed)
bunx prisma migrate resolve --rolled-back MIGRATION_NAME

# 4. Restore from backup (last resort)
# Use Neon Console to restore from backup point
```

---

## Summary

This deployment checklist ensures a smooth, production-ready deployment of the Bokka job processing system with:

1. **Database Setup**: Proper configuration and tuning
2. **Performance Monitoring**: Query analysis and optimization
3. **Scaling Strategies**: Horizontal scaling, read replicas, caching
4. **Backup and Recovery**: Automated backups and disaster recovery
5. **Security**: Hardening and best practices
6. **Deployment Steps**: Pre, during, and post-deployment checks

Follow this checklist to ensure a reliable, performant production deployment.
