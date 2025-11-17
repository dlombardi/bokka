# Bokka Technical Plan — MVP Build

## Architecture Overview

### System Model

Bokka operates as a **3-layer architecture**:

1. **API Layer** — Ingests jobs, enforces auth, returns job handles
2. **Execution Layer** — Workers claim jobs, execute attempts, apply policy
3. **State Layer** — Postgres (durable state) + Redis (queue transport)

**Mental Model:** Think of it like a specialized CDN for AI execution — requests come in (jobs), get distributed to workers based on availability, and policies act as edge rules that shape execution behavior without custom code.

---

## Technology Stack Decisions

### Backend API

**Recommendation: NestJS (TypeScript)**

- Matches your expertise and team velocity needs
- Mature ecosystem for auth, validation, OpenAPI
- Easy to add background services for budget monitoring
- Strong typing reduces policy engine bugs

**Alternative:** FastAPI (Python) if ML/AI library integration is critical early

### Queue Transport

**Phase 1: Redis Streams**

- Lightweight, proven at scale
- Consumer groups provide competing consumers
- Low ops overhead for MVP
- Built-in dead letter via separate stream

**Migration Path:** Keep interface abstract — swap to SQS/Kafka in v2 without worker changes

### Database

**Postgres (Neon/Supabase for managed MVP)**

- Single source of truth for jobs, attempts, policies
- JSONB for flexible policy storage
- Row-level security for multi-tenancy
- Time-series queries performant enough for 180-day retention

**Schema Philosophy:** Optimize for writes (job creation) and targeted reads (job status by ID). Reporting is secondary and can use materialized views.

### Workers

**Node.js (TypeScript) initially**

- Share type definitions with API
- Single deployment artifact simplifies operations
- Later: Add Python workers for customers who want to BYO inference code

---

## Core Component Design

### 1. Policy Engine (The Brain)

**Responsibilities:**

- Parse policy from job definition
- Evaluate attempt results against SLOs
- Decide: retry, fallback, or terminate
- Calculate cost from provider response or tokenizer estimate

**Design Pattern:** Strategy pattern with pluggable evaluators

- `CostEvaluator` → checks maxCost
- `LatencyEvaluator` → checks maxLatencyMs
- `ErrorClassifier` → determines retry vs. fatal
- `FallbackSelector` → picks next model from chain

**Key Consideration:** Make this **deterministic and auditable**. Every decision gets logged to attempt metadata. No hidden heuristics.

### 2. Worker Runtime

**Architecture:** Long-running processes that:

1. Claim messages from Redis Stream via consumer group
2. Load job + policy from Postgres
3. Execute attempt loop with provider SDK
4. Record attempt result (tokens, cost, latency, error)
5. Apply policy evaluators
6. ACK message or move to DLQ stream

**Heartbeat Mechanism:**

- Worker registers with Redis (SET worker:{id} {timestamp} EX 30)
- Every 5s, update TTL
- Separate reaper process scans for expired workers and reclaims jobs

**Horizontal Scaling:** Workers are stateless. Scale by adding more consumer group members. Redis handles distribution.

### 3. Price Book Service

**Data Model:**

```
price_book_entries:
  - model_name (indexed)
  - provider
  - input_cost_per_1k
  - output_cost_per_1k
  - effective_from (timestamp)
  - effective_until (nullable)

```

**Update Strategy:**

- Weekly sync from public model pricing repos (GitHub/APIs)
- Manual override for custom/enterprise models
- Immutable records — never update, only insert with new effective_from

**Cost Calculation Logic:**

1. Find price record valid at attempt timestamp
2. If provider returns usage → use that
3. If not → tokenize prompt/completion with tiktoken/tokenizers
4. Flag as `estimated: true` in attempt record

### 4. Budget Enforcement

**Two-level budgets:**

- **Job-level:** maxCost per job (hard stop)
- **Tenant-level:** daily spend cap (alert + optional hard stop)

**Implementation:**

- Increment running totals in Postgres with row locks
- Daily job resets tenant spend counters
- Alert dispatcher checks thresholds every 60s
- Webhooks fire asynchronously (non-blocking)

**Race Condition Mitigation:** Use SELECT FOR UPDATE on tenant budget row. Small perf hit acceptable for correctness.

---

## Data Model Strategy

### Core Tables

**jobs**

- id (PK, UUID)
- tenant_id (FK, indexed)
- task (string, for grouping/metrics)
- payload (JSONB)
- policy (JSONB) ← stores entire policy
- status (enum: queued, running, succeeded, dead)
- created_at, updated_at
- idempotency_key (unique where not null)

**job_attempts**

- id (PK, UUID)
- job_id (FK, indexed)
- attempt_number (int)
- model (string)
- tokens_prompt, tokens_completion (int)
- cost_usd (decimal)
- latency_ms (int)
- error (JSONB, nullable)
- outcome (enum: success, retry, fatal, policy_violation)
- created_at

**tenants**

- id (PK)
- daily_budget_usd (decimal)
- current_spend_usd (decimal)
- spend_reset_at (timestamp)

**price_book_entries** (as above)

### Indexing Strategy

- Jobs: (tenant_id, status, created_at) for dashboard queries
- Attempts: (job_id, attempt_number) for detail view
- Jobs: (idempotency_key) unique partial index for deduplication

---

## Implementation Phases

### Phase 1: Core Loop (Weeks 1-3)

**Goal:** Jobs can be enqueued, executed, and succeed/fail

- NestJS API with POST /v1/jobs endpoint
- Basic auth (API keys, hashed)
- Worker claims from Redis Stream
- Execute single model (hardcoded OpenAI)
- Record attempt with cost
- Postgres schema + migrations
- Manual testing via Postman

**Deliverable:** Can enqueue a job, see it run, get result

### Phase 2: Policy Engine (Weeks 4-5)

**Goal:** Policies control execution

- Parse policy JSONB into evaluator chain
- Implement retry logic with exponential backoff
- Add fallback selection (iterate through models array)
- Error classification (retryable vs. fatal)
- Cost enforcement (stop if exceeded)
- DLQ stream for terminal failures

**Deliverable:** Jobs respect maxCost, maxRetries, fallbacks

### Phase 3: Observability & Dashboard (Weeks 6-7)

**Goal:** Users can see what's happening

- Next.js dashboard with Supabase Auth
- Jobs list (paginated, filterable)
- Job detail with attempt timeline
- Cost charts (daily, by model)
- DLQ table with requeue button
- OpenTelemetry instrumentation in workers

**Deliverable:** Dashboard shows job history, spend

### Phase 4: Production Hardening (Weeks 8-9)

**Goal:** Ready for design partners

- Webhook system for job completion
- Budget alerts (email + webhook)
- Worker heartbeat + reaper process
- Private worker support (mTLS scaffold)
- RBAC (Owner/Maintainer/Viewer)
- Load testing (500 jobs/sec target)

**Deliverable:** Beta-ready with monitoring

### Phase 5: Polish & Launch Prep (Weeks 10-12)

**Goal:** Public early access

- Documentation site (Mintlify/Docusaurus)
- SDK examples (TS + Python)
- Pricing page + Stripe integration
- Onboarding flow (time-to-first-job < 10 min)
- DR testing + incident runbooks
- Design partner feedback loop

**Deliverable:** Public launch

---

## Infrastructure & Deployment

### MVP Hosting Strategy

**Option A: Fly.io (Recommended for speed)**

- Single region (us-east)
- API + workers in same deployment
- Managed Postgres (Neon)
- Managed Redis (Upstash)
- ~$200/month at low scale

**Option B: AWS (More control, higher complexity)**

- ECS Fargate for API + workers
- RDS Postgres
- ElastiCache Redis
- ALB for API
- ~$500/month base + usage

**Recommendation:** Start with Fly.io for velocity. Migrate to AWS when enterprise customers demand VPC peering.

### Deployment Pipeline

- GitHub Actions for CI/CD
- Automated migrations (Flyway/Knex)
- Blue-green deploys for API
- Rolling deploys for workers (drain in-flight jobs)

### Secrets Management

- Fly.io secrets or AWS Secrets Manager
- Provider API keys encrypted at rest
- mTLS certs rotated via automation

---

## Testing Strategy

### Unit Tests

- Policy evaluators (cost, latency, error classification)
- Price book lookups (historical queries)
- Budget increment logic

### Integration Tests

- Full enqueue → worker → completion flow
- Idempotency key deduplication
- Fallback chain execution
- DLQ entry on exhaustion

### Chaos Testing

- Kill worker mid-attempt → verify reclaim
- Simulate provider 429 → verify retry
- Exceed budget → verify hard stop

### Load Testing

- Artillery or k6 scripts
- Target: 500 jobs/sec sustained for 5 min
- Measure: API latency, job start latency, worker CPU

---

## Monitoring & Observability

### Metrics (Prometheus + Grafana)

- jobs_enqueued_total
- jobs_succeeded_total, jobs_dead_total
- attempts_by_outcome (success, retry, fatal, policy_violation)
- cost_usd_total (by tenant, model)
- queue_depth (Redis Stream length)
- worker_heartbeat_seconds

### Logging

- Structured JSON logs (Pino/Winston)
- Ship to centralized sink (Axiom/Better Stack)
- Include: tenant_id, job_id, attempt_number for correlation

### Tracing

- OpenTelemetry spans for:
    - Job enqueue
    - Worker claim
    - Attempt execution
    - Policy evaluation
- Export to Langfuse for LLM-specific insights

### Alerting

- Queue lag > 1000 for 5 min
- Worker heartbeat failure rate > 5%
- API error rate > 2% for 10 min
- Daily budget exceeded (customer-facing)

---

## Security Considerations

### API Keys

- SHA-256 hash stored in DB
- Rate limit per key (100 req/min default)
- Rotate API keys without downtime (overlap window)

### Multi-Tenancy Isolation

- Row-level security via tenant_id filter
- Separate Redis Streams per tenant (stream:tenant:{id}:{queue})
- Workers claim from tenant-specific streams only

### PII Redaction

- Regex-based scrubbing before persistence
- Email, phone, SSN patterns
- Opt-out for private worker deployments

### Compliance

- Audit logs for sensitive actions (requeue, budget changes)
- Data retention policies (auto-delete after 180 days)
- GDPR-ready export/delete endpoints

---

## Migration & Launch Strategy

### Design Partner Onboarding (Beta)

1. Schedule kickoff call → understand use case
2. Provision tenant + generate API key
3. Pair on first integration (SDK install + policy tuning)
4. Weekly check-in calls → gather feedback
5. Co-create case study upon success

### Metrics to Track Per Partner

- Time-to-first-job (target: < 10 min)
- Jobs per week (target: > 10k)
- Success rate (target: > 98.5%)
- Support tickets raised
- Feature requests logged

### Launch Checklist

- [ ]  10 design partners active
- [ ]  Public docs live
- [ ]  Pricing page + Stripe connected
- [ ]  Status page ([status.bokka.dev](http://status.bokka.dev))
- [ ]  Incident response runbook
- [ ]  99.9% uptime over 30 days
- [ ]  Blog post + HN launch post draft
- [ ]  Support email + Discord setup

---

## Risk Mitigation

### Technical Risks

**Risk:** Redis Stream message loss on crash
**Mitigation:** Consumer group persistence + explicit ACKs. Test with chaos.

**Risk:** Cost calculation drift from provider changes
**Mitigation:** Weekly price book sync. Alert on anomaly detection (z-score).

**Risk:** Worker reaper claims still-alive jobs (heartbeat race)
**Mitigation:** Grace period (30s) and idempotent attempt creation.

### Business Risks

**Risk:** Runaway customer costs on free tier
**Mitigation:** Hard daily caps. Alert at 80%. Auto-pause at 100%.

**Risk:** Model provider pricing spike
**Mitigation:** Price book versioning preserves historical accuracy. Customers see new costs prospectively.

---

## Success Criteria (6-Month View)

### Technical

- [ ]  API P95 latency < 200ms
- [ ]  99.9% queue plane uptime
- [ ]  < 2 cost overrun incidents per 1k jobs
- [ ]  98%+ trace coverage

### Product

- [ ]  50 paying teams
- [ ]  $20k MRR
- [ ]  NPS > 50 from design partners
- [ ]  40% reduction in LLM incident rate (self-reported)

### Team

- [ ]  < 5 hours/week operations overhead
- [ ]  Mean time to resolution < 2 hours
- [ ]  Incident postmortems published publicly

---

## Next Steps

1. **Week 0:** Finalize tech stack, set up repos, provision infra
2. **Week 1:** Phase 1 kickoff — build core job loop
3. **Week 4:** Internal demo with hardcoded policy
4. **Week 7:** Alpha with 2-3 friendly users
5. **Week 10:** Private beta launch to design partners
6. **Week 12:** Public early access + launch post

**Critical Path:** Policy engine → Dashboard → Private workers. Everything else can be parallelized.