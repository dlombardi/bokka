-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED', 'RETRYING', 'PAUSED');

-- CreateEnum
CREATE TYPE "PolicyType" AS ENUM ('IMMEDIATE', 'SCHEDULED', 'RATE_LIMITED', 'BATCH');

-- CreateEnum
CREATE TYPE "AttemptOutcome" AS ENUM ('SUCCESS', 'FAILURE_TRANSIENT', 'FAILURE_PERMANENT', 'TIMEOUT', 'CANCELLED', 'RATE_LIMITED');

-- CreateEnum
CREATE TYPE "ModelProvider" AS ENUM ('OPENAI', 'ANTHROPIC', 'GOOGLE', 'MISTRAL', 'COHERE', 'CUSTOM');

-- CreateTable
CREATE TABLE "tenants" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "daily_budget_usd" DECIMAL(10,4) NOT NULL,
    "current_spend_usd" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "spend_reset_at" TIMESTAMP(3) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "max_concurrent_jobs" INTEGER NOT NULL DEFAULT 10,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "task" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "policy_type" "PolicyType" NOT NULL DEFAULT 'IMMEDIATE',
    "policy_config" JSONB,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "retry_backoff_ms" INTEGER NOT NULL DEFAULT 1000,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "current_attempt" INTEGER NOT NULL DEFAULT 0,
    "scheduled_for" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "result" JSONB,
    "final_error" TEXT,
    "idempotency_key" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "priority" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_attempts" (
    "id" TEXT NOT NULL,
    "job_id" TEXT NOT NULL,
    "attempt_number" INTEGER NOT NULL,
    "model" TEXT NOT NULL,
    "provider" "ModelProvider" NOT NULL,
    "tokens_prompt" INTEGER NOT NULL DEFAULT 0,
    "tokens_completion" INTEGER NOT NULL DEFAULT 0,
    "total_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_usd" DECIMAL(10,6) NOT NULL,
    "latency_ms" INTEGER NOT NULL,
    "outcome" "AttemptOutcome" NOT NULL,
    "error" TEXT,
    "stack_trace" TEXT,
    "response" JSONB,
    "worker_id" TEXT,
    "region" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL,
    "completed_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_book_entries" (
    "id" TEXT NOT NULL,
    "model_name" TEXT NOT NULL,
    "provider" "ModelProvider" NOT NULL,
    "input_cost_per_1k" DECIMAL(10,6) NOT NULL,
    "output_cost_per_1k" DECIMAL(10,6) NOT NULL,
    "effective_from" TIMESTAMP(3) NOT NULL,
    "effective_until" TIMESTAMP(3),
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "price_book_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tenants_is_active_idx" ON "tenants"("is_active");

-- CreateIndex
CREATE INDEX "idx_job_tenant_status_schedule" ON "jobs"("tenant_id", "status", "scheduled_for" ASC);

-- CreateIndex
CREATE INDEX "idx_job_priority_queue" ON "jobs"("status", "priority" DESC, "created_at" ASC);

-- CreateIndex
CREATE INDEX "idx_job_status_created" ON "jobs"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_job_tags" ON "jobs" USING GIN ("tags");

-- CreateIndex
CREATE INDEX "idx_job_scheduled" ON "jobs"("scheduled_for" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "jobs_tenant_id_idempotency_key_key" ON "jobs"("tenant_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "idx_attempt_job_number" ON "job_attempts"("job_id", "attempt_number" ASC);

-- CreateIndex
CREATE INDEX "idx_attempt_created" ON "job_attempts"("created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_attempt_model_analytics" ON "job_attempts"("model", "provider", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_attempt_outcome" ON "job_attempts"("outcome", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_attempt_latency" ON "job_attempts"("latency_ms" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "job_attempts_job_id_attempt_number_key" ON "job_attempts"("job_id", "attempt_number");

-- CreateIndex
CREATE INDEX "idx_price_temporal_lookup" ON "price_book_entries"("model_name", "provider", "effective_from" DESC);

-- CreateIndex
CREATE INDEX "idx_price_active" ON "price_book_entries"("model_name", "provider", "effective_until");

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_attempts" ADD CONSTRAINT "job_attempts_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
