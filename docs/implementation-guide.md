# Implementation Guide - Bokka Job Processing System

## Overview

This guide provides practical implementation patterns for the Bokka job processing system using Prisma, Bun, and PostgreSQL.

---

## Setup and Configuration

### 1. Install Dependencies

```bash
bun install prisma @prisma/client
bun install --dev @types/node
```

### 2. Environment Configuration

```bash
# .env
DATABASE_URL="postgresql://user:password@host.neon.tech/bokka?sslmode=require&pgbouncer=true"
DIRECT_URL="postgresql://user:password@host.neon.tech/bokka?sslmode=require"
```

### 3. Initialize Prisma

```bash
bunx prisma generate
bunx prisma migrate dev --name init
```

### 4. Prisma Client Initialization

```typescript
// src/db/client.ts
import { PrismaClient } from '@prisma/client';

// Singleton pattern for Prisma client
const globalForPrisma = global as unknown as { prisma: PrismaClient };

export const prisma =
  globalForPrisma.prisma ||
  new PrismaClient({
    log: process.env.NODE_ENV === 'development'
      ? ['query', 'error', 'warn']
      : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

// Graceful shutdown
process.on('beforeExit', async () => {
  await prisma.$disconnect();
});
```

---

## Core Operations

### 1. Tenant Management

#### Create Tenant

```typescript
// src/services/tenant.service.ts
import { prisma } from '../db/client';
import { Prisma } from '@prisma/client';

export interface CreateTenantInput {
  name: string;
  dailyBudgetUsd: number;
  maxConcurrentJobs?: number;
}

export async function createTenant(input: CreateTenantInput) {
  // Calculate next reset time (midnight UTC)
  const spendResetAt = new Date();
  spendResetAt.setUTCHours(24, 0, 0, 0);

  return prisma.tenant.create({
    data: {
      name: input.name,
      dailyBudgetUsd: new Prisma.Decimal(input.dailyBudgetUsd),
      currentSpendUsd: new Prisma.Decimal(0),
      spendResetAt,
      maxConcurrentJobs: input.maxConcurrentJobs ?? 10,
    },
  });
}
```

#### Get Tenant with Budget Check

```typescript
export async function getTenantWithBudget(tenantId: string) {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
  });

  if (!tenant) {
    throw new Error(`Tenant ${tenantId} not found`);
  }

  // Check if spend needs to be reset
  if (tenant.spendResetAt <= new Date()) {
    await resetTenantSpend(tenantId);
    tenant.currentSpendUsd = new Prisma.Decimal(0);
  }

  return {
    ...tenant,
    remainingBudget: tenant.dailyBudgetUsd.minus(tenant.currentSpendUsd),
    budgetExceeded: tenant.currentSpendUsd.gte(tenant.dailyBudgetUsd),
  };
}

async function resetTenantSpend(tenantId: string) {
  const nextReset = new Date();
  nextReset.setUTCHours(24, 0, 0, 0);

  await prisma.tenant.update({
    where: { id: tenantId },
    data: {
      currentSpendUsd: 0,
      spendResetAt: nextReset,
    },
  });
}
```

---

### 2. Job Creation and Management

#### Create Job with Idempotency

```typescript
// src/services/job.service.ts
import { JobStatus, PolicyType, Prisma } from '@prisma/client';

export interface CreateJobInput {
  tenantId: string;
  task: string;
  payload: Record<string, any>;
  policyType?: PolicyType;
  policyConfig?: Record<string, any>;
  maxAttempts?: number;
  retryBackoffMs?: number;
  scheduledFor?: Date;
  idempotencyKey?: string;
  tags?: string[];
  priority?: number;
}

export async function createJob(input: CreateJobInput) {
  // Check tenant budget
  const tenant = await getTenantWithBudget(input.tenantId);
  if (tenant.budgetExceeded) {
    throw new Error(`Tenant ${input.tenantId} has exceeded daily budget`);
  }

  try {
    const job = await prisma.job.create({
      data: {
        tenantId: input.tenantId,
        task: input.task,
        payload: input.payload,
        policyType: input.policyType ?? PolicyType.IMMEDIATE,
        policyConfig: input.policyConfig ?? null,
        maxAttempts: input.maxAttempts ?? 3,
        retryBackoffMs: input.retryBackoffMs ?? 1000,
        scheduledFor: input.scheduledFor ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
        tags: input.tags ?? [],
        priority: input.priority ?? 0,
        status: input.scheduledFor ? JobStatus.PENDING : JobStatus.PENDING,
      },
    });

    console.log(`Created job ${job.id} for tenant ${input.tenantId}`);
    return job;
  } catch (error) {
    // Handle unique constraint violation (idempotency key)
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        // Find and return existing job
        const existingJob = await prisma.job.findUnique({
          where: {
            tenantId_idempotencyKey: {
              tenantId: input.tenantId,
              idempotencyKey: input.idempotencyKey!,
            },
          },
        });

        console.log(`Job with idempotency key ${input.idempotencyKey} already exists`);
        return existingJob!;
      }
    }

    throw error;
  }
}
```

#### Get Next Pending Job (Worker Polling)

```typescript
export async function getNextPendingJob(tenantId: string) {
  // Use transaction to atomically claim job
  return prisma.$transaction(async (tx) => {
    // Find highest priority pending job
    const job = await tx.job.findFirst({
      where: {
        tenantId,
        status: JobStatus.PENDING,
        OR: [
          { scheduledFor: null },
          { scheduledFor: { lte: new Date() } },
        ],
      },
      orderBy: [
        { priority: 'desc' },
        { createdAt: 'asc' },
      ],
    });

    if (!job) {
      return null;
    }

    // Mark as running
    const updatedJob = await tx.job.update({
      where: { id: job.id },
      data: {
        status: JobStatus.RUNNING,
        startedAt: new Date(),
      },
    });

    return updatedJob;
  });
}
```

#### Update Job Status

```typescript
export async function updateJobStatus(
  jobId: string,
  status: JobStatus,
  result?: Record<string, any>,
  error?: string
) {
  return prisma.job.update({
    where: { id: jobId },
    data: {
      status,
      result: result ?? undefined,
      finalError: error ?? undefined,
      completedAt: status === JobStatus.COMPLETED || status === JobStatus.FAILED
        ? new Date()
        : undefined,
    },
  });
}
```

---

### 3. Job Attempt Tracking

#### Record Job Attempt

```typescript
// src/services/attempt.service.ts
import { AttemptOutcome, ModelProvider, Prisma } from '@prisma/client';

export interface RecordAttemptInput {
  jobId: string;
  attemptNumber: number;
  model: string;
  provider: ModelProvider;
  tokensPrompt: number;
  tokensCompletion: number;
  latencyMs: number;
  outcome: AttemptOutcome;
  error?: string;
  stackTrace?: string;
  response?: Record<string, any>;
  workerId?: string;
  region?: string;
}

export async function recordJobAttempt(input: RecordAttemptInput) {
  const startedAt = new Date(Date.now() - input.latencyMs);
  const completedAt = new Date();

  // Calculate cost using price book
  const costUsd = await calculateCost(
    input.model,
    input.provider,
    input.tokensPrompt,
    input.tokensCompletion,
    startedAt
  );

  // Create attempt record
  const attempt = await prisma.jobAttempt.create({
    data: {
      jobId: input.jobId,
      attemptNumber: input.attemptNumber,
      model: input.model,
      provider: input.provider,
      tokensPrompt: input.tokensPrompt,
      tokensCompletion: input.tokensCompletion,
      totalTokens: input.tokensPrompt + input.tokensCompletion,
      costUsd,
      latencyMs: input.latencyMs,
      outcome: input.outcome,
      error: input.error ?? null,
      stackTrace: input.stackTrace ?? null,
      response: input.response ?? null,
      workerId: input.workerId ?? null,
      region: input.region ?? null,
      startedAt,
      completedAt,
    },
  });

  // Update tenant spend
  await updateTenantSpend(input.jobId, costUsd);

  return attempt;
}

async function updateTenantSpend(jobId: string, costUsd: Prisma.Decimal) {
  // Get tenant ID from job
  const job = await prisma.job.findUnique({
    where: { id: jobId },
    select: { tenantId: true },
  });

  if (!job) {
    throw new Error(`Job ${jobId} not found`);
  }

  // Increment tenant spend
  await prisma.tenant.update({
    where: { id: job.tenantId },
    data: {
      currentSpendUsd: {
        increment: costUsd,
      },
    },
  });
}
```

#### Calculate Cost from Price Book

```typescript
// src/services/pricing.service.ts
import { ModelProvider, Prisma } from '@prisma/client';

export async function calculateCost(
  modelName: string,
  provider: ModelProvider,
  tokensPrompt: number,
  tokensCompletion: number,
  timestamp: Date = new Date()
): Promise<Prisma.Decimal> {
  // Find current or historical price
  const priceEntry = await prisma.priceBookEntry.findFirst({
    where: {
      modelName,
      provider,
      effectiveFrom: { lte: timestamp },
      OR: [
        { effectiveUntil: null },
        { effectiveUntil: { gt: timestamp } },
      ],
    },
    orderBy: {
      effectiveFrom: 'desc',
    },
  });

  if (!priceEntry) {
    throw new Error(`No price found for ${modelName} (${provider}) at ${timestamp}`);
  }

  // Calculate cost: (tokens / 1000) * cost_per_1k
  const inputCost = new Prisma.Decimal(tokensPrompt)
    .dividedBy(1000)
    .times(priceEntry.inputCostPer1k);

  const outputCost = new Prisma.Decimal(tokensCompletion)
    .dividedBy(1000)
    .times(priceEntry.outputCostPer1k);

  return inputCost.plus(outputCost);
}

export async function getCurrentPrice(modelName: string, provider: ModelProvider) {
  return prisma.priceBookEntry.findFirst({
    where: {
      modelName,
      provider,
      effectiveFrom: { lte: new Date() },
      effectiveUntil: null,
    },
    orderBy: {
      effectiveFrom: 'desc',
    },
  });
}
```

---

### 4. Price Book Management

#### Add New Price

```typescript
export interface AddPriceInput {
  modelName: string;
  provider: ModelProvider;
  inputCostPer1k: number;
  outputCostPer1k: number;
  effectiveFrom: Date;
  notes?: string;
}

export async function addPrice(input: AddPriceInput) {
  return prisma.priceBookEntry.create({
    data: {
      modelName: input.modelName,
      provider: input.provider,
      inputCostPer1k: new Prisma.Decimal(input.inputCostPer1k),
      outputCostPer1k: new Prisma.Decimal(input.outputCostPer1k),
      effectiveFrom: input.effectiveFrom,
      effectiveUntil: null,
      notes: input.notes ?? null,
    },
  });
}
```

#### Update Price (Close Old, Add New)

```typescript
export async function updatePrice(
  modelName: string,
  provider: ModelProvider,
  newInputCost: number,
  newOutputCost: number,
  effectiveFrom: Date
) {
  return prisma.$transaction(async (tx) => {
    // Close current pricing
    await tx.priceBookEntry.updateMany({
      where: {
        modelName,
        provider,
        effectiveUntil: null,
      },
      data: {
        effectiveUntil: effectiveFrom,
      },
    });

    // Insert new pricing
    return tx.priceBookEntry.create({
      data: {
        modelName,
        provider,
        inputCostPer1k: new Prisma.Decimal(newInputCost),
        outputCostPer1k: new Prisma.Decimal(newOutputCost),
        effectiveFrom,
        effectiveUntil: null,
      },
    });
  });
}
```

---

## Job Processing Worker

### Worker Implementation

```typescript
// src/worker/job-worker.ts
import { JobStatus, AttemptOutcome } from '@prisma/client';

export class JobWorker {
  private tenantId: string;
  private workerId: string;
  private isRunning: boolean = false;

  constructor(tenantId: string, workerId: string) {
    this.tenantId = tenantId;
    this.workerId = workerId;
  }

  async start() {
    this.isRunning = true;
    console.log(`Worker ${this.workerId} started for tenant ${this.tenantId}`);

    while (this.isRunning) {
      try {
        await this.processNextJob();
      } catch (error) {
        console.error('Worker error:', error);
        await Bun.sleep(1000); // Wait before retrying
      }
    }
  }

  async stop() {
    this.isRunning = false;
    console.log(`Worker ${this.workerId} stopped`);
  }

  private async processNextJob() {
    // Get next pending job
    const job = await getNextPendingJob(this.tenantId);

    if (!job) {
      // No jobs available, wait before polling again
      await Bun.sleep(1000);
      return;
    }

    console.log(`Processing job ${job.id}: ${job.task}`);

    const startTime = Date.now();
    let outcome: AttemptOutcome;
    let error: string | undefined;
    let stackTrace: string | undefined;
    let response: Record<string, any> | undefined;

    try {
      // Execute job
      response = await this.executeJob(job);
      outcome = AttemptOutcome.SUCCESS;

      // Mark job as completed
      await updateJobStatus(job.id, JobStatus.COMPLETED, response);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      stackTrace = err instanceof Error ? err.stack : undefined;

      // Determine if error is transient or permanent
      const isTransient = this.isTransientError(err);
      outcome = isTransient
        ? AttemptOutcome.FAILURE_TRANSIENT
        : AttemptOutcome.FAILURE_PERMANENT;

      // Check if should retry
      const shouldRetry = isTransient && job.currentAttempt < job.maxAttempts;

      if (shouldRetry) {
        // Schedule retry with exponential backoff
        const backoffMs = this.calculateBackoff(
          job.currentAttempt,
          job.retryBackoffMs
        );

        await updateJobStatus(job.id, JobStatus.RETRYING);
        await Bun.sleep(backoffMs);

        // Reset to pending for next attempt
        await updateJobStatus(job.id, JobStatus.PENDING);
      } else {
        // Mark as failed
        await updateJobStatus(job.id, JobStatus.FAILED, undefined, error);
      }
    } finally {
      const latencyMs = Date.now() - startTime;

      // Record attempt (mock AI usage for now)
      await recordJobAttempt({
        jobId: job.id,
        attemptNumber: job.currentAttempt + 1,
        model: 'gpt-4-turbo',
        provider: 'OPENAI',
        tokensPrompt: 100,
        tokensCompletion: 50,
        latencyMs,
        outcome,
        error,
        stackTrace,
        response,
        workerId: this.workerId,
        region: 'us-west-2',
      });

      // Increment attempt counter
      await prisma.job.update({
        where: { id: job.id },
        data: { currentAttempt: { increment: 1 } },
      });
    }
  }

  private async executeJob(job: any): Promise<Record<string, any>> {
    // This is where you'd integrate with AI models
    // For now, just simulate processing
    await Bun.sleep(Math.random() * 1000);

    if (Math.random() < 0.1) {
      throw new Error('Simulated transient error');
    }

    return {
      message: `Completed task: ${job.task}`,
      timestamp: new Date().toISOString(),
    };
  }

  private isTransientError(error: any): boolean {
    // Check if error is retryable
    const transientErrors = [
      'ECONNRESET',
      'ETIMEDOUT',
      'RATE_LIMITED',
      'SERVICE_UNAVAILABLE',
    ];

    const errorString = String(error);
    return transientErrors.some((msg) => errorString.includes(msg));
  }

  private calculateBackoff(attemptNumber: number, baseBackoffMs: number): number {
    // Exponential backoff with jitter
    const exponentialBackoff = baseBackoffMs * Math.pow(2, attemptNumber);
    const jitter = Math.random() * 0.3 * exponentialBackoff;
    return Math.min(exponentialBackoff + jitter, 60000); // Max 60 seconds
  }
}
```

### Worker Orchestration

```typescript
// src/worker/index.ts
const workers = new Map<string, JobWorker>();

export async function startWorker(tenantId: string) {
  const workerId = `worker-${tenantId}-${Date.now()}`;
  const worker = new JobWorker(tenantId, workerId);

  workers.set(workerId, worker);
  worker.start();

  return workerId;
}

export async function stopWorker(workerId: string) {
  const worker = workers.get(workerId);
  if (worker) {
    await worker.stop();
    workers.delete(workerId);
  }
}

export async function stopAllWorkers() {
  for (const [workerId, worker] of workers.entries()) {
    await worker.stop();
    workers.delete(workerId);
  }
}

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, shutting down workers...');
  await stopAllWorkers();
  process.exit(0);
});
```

---

## Analytics and Reporting

### Tenant Cost Summary

```typescript
// src/services/analytics.service.ts
export async function getTenantCostSummary(
  tenantId: string,
  startDate: Date,
  endDate: Date
) {
  const attempts = await prisma.jobAttempt.findMany({
    where: {
      job: { tenantId },
      createdAt: {
        gte: startDate,
        lte: endDate,
      },
    },
    include: {
      job: {
        select: { task: true },
      },
    },
  });

  // Aggregate data
  const totalCost = attempts.reduce(
    (sum, attempt) => sum.plus(attempt.costUsd),
    new Prisma.Decimal(0)
  );

  const totalTokens = attempts.reduce(
    (sum, attempt) => sum + attempt.totalTokens,
    0
  );

  const avgLatency = attempts.length > 0
    ? attempts.reduce((sum, attempt) => sum + attempt.latencyMs, 0) / attempts.length
    : 0;

  const successRate = attempts.length > 0
    ? attempts.filter((a) => a.outcome === AttemptOutcome.SUCCESS).length / attempts.length
    : 0;

  // Group by model
  const costByModel = attempts.reduce((acc, attempt) => {
    const key = `${attempt.provider}:${attempt.model}`;
    if (!acc[key]) {
      acc[key] = new Prisma.Decimal(0);
    }
    acc[key] = acc[key].plus(attempt.costUsd);
    return acc;
  }, {} as Record<string, Prisma.Decimal>);

  return {
    totalCost: totalCost.toNumber(),
    totalAttempts: attempts.length,
    totalTokens,
    avgLatencyMs: avgLatency,
    successRate,
    costByModel: Object.fromEntries(
      Object.entries(costByModel).map(([k, v]) => [k, v.toNumber()])
    ),
  };
}
```

### Job Success Rate

```typescript
export async function getJobSuccessRate(tenantId: string, days: number = 7) {
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);

  const jobs = await prisma.job.findMany({
    where: {
      tenantId,
      createdAt: { gte: startDate },
    },
    include: {
      attempts: {
        select: { outcome: true },
      },
    },
  });

  const stats = jobs.map((job) => {
    const totalAttempts = job.attempts.length;
    const successfulAttempts = job.attempts.filter(
      (a) => a.outcome === AttemptOutcome.SUCCESS
    ).length;

    return {
      jobId: job.id,
      task: job.task,
      status: job.status,
      totalAttempts,
      successfulAttempts,
      successRate: totalAttempts > 0 ? successfulAttempts / totalAttempts : 0,
    };
  });

  return stats;
}
```

### Model Performance Comparison

```typescript
export async function getModelPerformance(startDate: Date, endDate: Date) {
  const attempts = await prisma.jobAttempt.groupBy({
    by: ['model', 'provider'],
    where: {
      createdAt: {
        gte: startDate,
        lte: endDate,
      },
    },
    _count: { id: true },
    _avg: {
      latencyMs: true,
      costUsd: true,
    },
    _sum: {
      costUsd: true,
      totalTokens: true,
    },
  });

  // Calculate success rate per model
  const successRates = await prisma.jobAttempt.groupBy({
    by: ['model', 'provider', 'outcome'],
    where: {
      createdAt: {
        gte: startDate,
        lte: endDate,
      },
    },
    _count: { id: true },
  });

  return attempts.map((attempt) => {
    const successCount =
      successRates.find(
        (s) =>
          s.model === attempt.model &&
          s.provider === attempt.provider &&
          s.outcome === AttemptOutcome.SUCCESS
      )?._count.id ?? 0;

    return {
      model: attempt.model,
      provider: attempt.provider,
      totalAttempts: attempt._count.id,
      avgLatencyMs: attempt._avg.latencyMs,
      avgCostUsd: attempt._avg.costUsd,
      totalCostUsd: attempt._sum.costUsd,
      totalTokens: attempt._sum.totalTokens,
      successRate: successCount / attempt._count.id,
    };
  });
}
```

---

## API Integration with Bun.serve()

### REST API Example

```typescript
// src/api/server.ts
import { createJob, getNextPendingJob } from './services/job.service';
import { getTenantCostSummary } from './services/analytics.service';

Bun.serve({
  port: 3000,
  routes: {
    // Create job
    'POST /api/jobs': async (req) => {
      const body = await req.json();

      try {
        const job = await createJob(body);
        return Response.json({ success: true, job }, { status: 201 });
      } catch (error) {
        return Response.json(
          { success: false, error: error.message },
          { status: 400 }
        );
      }
    },

    // Get job status
    'GET /api/jobs/:id': async (req) => {
      const job = await prisma.job.findUnique({
        where: { id: req.params.id },
        include: { attempts: true },
      });

      if (!job) {
        return Response.json({ error: 'Job not found' }, { status: 404 });
      }

      return Response.json({ success: true, job });
    },

    // Get tenant analytics
    'GET /api/tenants/:id/analytics': async (req) => {
      const { startDate, endDate } = req.query;

      const analytics = await getTenantCostSummary(
        req.params.id,
        new Date(startDate),
        new Date(endDate)
      );

      return Response.json({ success: true, analytics });
    },

    // Health check
    'GET /health': async () => {
      // Test database connection
      await prisma.$queryRaw`SELECT 1`;
      return Response.json({ status: 'healthy' });
    },
  },
  development: {
    hmr: true,
  },
});

console.log('API server listening on http://localhost:3000');
```

---

## Testing

### Unit Test Example

```typescript
// src/services/__tests__/job.service.test.ts
import { test, expect, beforeEach } from 'bun:test';
import { createJob } from '../job.service';
import { prisma } from '../../db/client';

beforeEach(async () => {
  // Clean database
  await prisma.jobAttempt.deleteMany();
  await prisma.job.deleteMany();
  await prisma.tenant.deleteMany();
});

test('createJob creates job with idempotency', async () => {
  const tenant = await prisma.tenant.create({
    data: {
      name: 'Test Tenant',
      dailyBudgetUsd: 100,
      currentSpendUsd: 0,
      spendResetAt: new Date(Date.now() + 86400000),
    },
  });

  const job1 = await createJob({
    tenantId: tenant.id,
    task: 'Test task',
    payload: { test: true },
    idempotencyKey: 'unique-key',
  });

  // Second call should return same job
  const job2 = await createJob({
    tenantId: tenant.id,
    task: 'Test task',
    payload: { test: true },
    idempotencyKey: 'unique-key',
  });

  expect(job1.id).toBe(job2.id);
});

test('createJob rejects when budget exceeded', async () => {
  const tenant = await prisma.tenant.create({
    data: {
      name: 'Test Tenant',
      dailyBudgetUsd: 10,
      currentSpendUsd: 15, // Over budget
      spendResetAt: new Date(Date.now() + 86400000),
    },
  });

  await expect(
    createJob({
      tenantId: tenant.id,
      task: 'Test task',
      payload: {},
    })
  ).rejects.toThrow('exceeded daily budget');
});
```

---

## Summary

This implementation guide provides:

1. **Service Layer**: Clean separation of business logic
2. **Worker Pattern**: Scalable job processing with retry logic
3. **Cost Tracking**: Accurate cost attribution using price book
4. **Analytics**: Comprehensive reporting and monitoring
5. **API Integration**: RESTful API with Bun.serve()
6. **Testing**: Unit test patterns with Bun test

Follow these patterns to build a robust, production-ready job processing system.
