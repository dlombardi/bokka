# Database Setup Guide

## Local Development Setup

### Important: PostgreSQL Port Conflict

If you have PostgreSQL installed locally via Homebrew (or other package managers), it may conflict with the Docker PostgreSQL container on port 5432.

**Solution:**

Temporarily stop your local PostgreSQL when working with this project:

```bash
# Stop local PostgreSQL
brew services stop postgresql@18  # or postgresql@14, postgresql@16, etc.

# Run Prisma commands
bun run prisma:migrate
bun run prisma:seed

# Restart local PostgreSQL (optional)
brew services start postgresql@18
```

**Alternative Solution:**

Change the Docker PostgreSQL port mapping in `docker-compose.yml`:

```yaml
ports:
  - '5433:5432'  # Use port 5433 on host instead of 5432
```

Then update your `.env` file:

```env
DATABASE_URL="postgresql://bokka:bokka_dev_password@localhost:5433/bokka?schema=public"
DIRECT_DATABASE_URL="postgresql://bokka:bokka_dev_password@localhost:5433/bokka?schema=public"
```

## Database Schema

The database consists of four main tables:

1. **tenants** - Multi-tenant isolation and budget management
2. **jobs** - Job definitions and execution state
3. **job_attempts** - Individual execution attempts with cost tracking
4. **price_book_entries** - Temporal pricing data for AI models

### Running Migrations

```bash
# Generate Prisma client
bun run prisma:generate

# Create a new migration
bun run prisma:migrate

# Apply migrations in production
bun run prisma:migrate:prod
```

### Seeding the Database

The seed script creates:
- 1 test tenant with $100/day budget
- 9 OpenAI price book entries with current pricing

```bash
bun run prisma:seed
```

### Viewing the Database

Use Prisma Studio for a visual interface:

```bash
bun run prisma:studio
```

Or connect directly with psql:

```bash
docker compose exec -T postgres psql -U bokka -d bokka
```

## Schema Overview

### Tenants Table
```sql
- id (CUID)
- name
- daily_budget_usd (Decimal)
- current_spend_usd (Decimal)
- spend_reset_at (DateTime)
- is_active (Boolean)
- max_concurrent_jobs (Integer)
```

### Jobs Table
```sql
- id (CUID)
- tenant_id (FK to tenants)
- task (String)
- payload (JSON)
- policy_type (Enum: IMMEDIATE, SCHEDULED, RATE_LIMITED, BATCH)
- policy_config (JSON)
- status (Enum: PENDING, RUNNING, COMPLETED, FAILED, CANCELLED, RETRYING, PAUSED)
- idempotency_key (String, unique per tenant)
- max_attempts (Integer)
- current_attempt (Integer)
- scheduled_for (DateTime)
- result (JSON)
- tags (String[])
- priority (Integer)
```

### Job Attempts Table
```sql
- id (CUID)
- job_id (FK to jobs)
- attempt_number (Integer, unique per job)
- model (String, e.g., "gpt-4-turbo")
- provider (Enum: OPENAI, ANTHROPIC, GOOGLE, etc.)
- tokens_prompt (Integer)
- tokens_completion (Integer)
- total_tokens (Integer)
- cost_usd (Decimal)
- latency_ms (Integer)
- outcome (Enum: SUCCESS, FAILURE_TRANSIENT, FAILURE_PERMANENT, TIMEOUT, etc.)
- error (Text)
- response (JSON)
- worker_id (String)
```

### Price Book Entries Table
```sql
- id (CUID)
- model_name (String)
- provider (Enum)
- input_cost_per_1k (Decimal)
- output_cost_per_1k (Decimal)
- effective_from (DateTime)
- effective_until (DateTime, nullable)
- notes (Text)
```

## Indexes

The schema includes 13 strategic indexes optimized for:
- Fast job lookups by tenant and status
- Idempotency checks (sub-millisecond)
- Priority queue scheduling
- Cost analytics and reporting
- Temporal pricing lookups

See `prisma/schema.prisma` for complete index definitions.

## Common Operations

### Create a Job

```typescript
const job = await prisma.job.create({
  data: {
    tenantId: 'test-tenant-1',
    task: 'Summarize this document',
    payload: { document: 'Lorem ipsum...' },
    policyType: 'IMMEDIATE',
    idempotencyKey: 'unique-key-123',
  },
});
```

### Track a Job Attempt

```typescript
const attempt = await prisma.jobAttempt.create({
  data: {
    jobId: job.id,
    attemptNumber: 1,
    model: 'gpt-4-turbo',
    provider: 'OPENAI',
    tokensPrompt: 100,
    tokensCompletion: 200,
    totalTokens: 300,
    costUsd: 0.009, // Calculate from price book
    latencyMs: 1250,
    outcome: 'SUCCESS',
    startedAt: new Date(),
    completedAt: new Date(),
  },
});
```

### Get Current Price for Model

```typescript
const price = await prisma.priceBookEntry.findFirst({
  where: {
    modelName: 'gpt-4-turbo',
    provider: 'OPENAI',
    effectiveFrom: { lte: new Date() },
    OR: [
      { effectiveUntil: null },
      { effectiveUntil: { gt: new Date() } },
    ],
  },
  orderBy: { effectiveFrom: 'desc' },
});
```

## Troubleshooting

### Migration Fails

1. Ensure Docker PostgreSQL is running: `docker compose ps`
2. Check for port conflicts: `lsof -i :5432`
3. Stop local PostgreSQL: `brew services stop postgresql@18`
4. Try migration again: `bun run prisma:migrate`

### Seed Script Fails

1. Ensure migrations are up to date: `bun run prisma:migrate`
2. Generate Prisma client: `bun run prisma:generate`
3. Check database connection: `docker compose logs postgres`

### Can't Connect to Database

1. Verify Docker is running: `docker compose ps`
2. Check environment variables: `cat .env`
3. Test connection: `docker compose exec -T postgres psql -U bokka -d bokka -c "SELECT 1;"`
