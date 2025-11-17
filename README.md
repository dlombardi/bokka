# Bokka

Background job processing system with AI-powered features built with NestJS, Prisma, and Redis.

## Features

- **Dual Environment Support**: Seamlessly switch between local development (Docker) and production (managed services)
- **TypeScript with Strict Mode**: Full type safety and modern TypeScript features
- **Modular Architecture**: Clean separation of concerns with dedicated modules for jobs, workers, policies, and providers
- **Environment-Aware Redis**: Automatically uses ioredis (local) or Upstash REST client (production)
- **Database Connection Pooling**: Optimized Prisma configuration for Neon Postgres
- **AI Integration**: OpenAI SDK integration for AI-powered features

## Tech Stack

- **Runtime**: Bun
- **Framework**: NestJS 11
- **Database**: PostgreSQL with Prisma ORM
- **Cache/Queue**: Redis (ioredis / Upstash)
- **AI**: OpenAI SDK
- **TypeScript**: Strict mode enabled

## Project Structure

```
bokka/
├── src/
│   ├── config/           # Infrastructure configuration
│   │   ├── database.module.ts
│   │   ├── prisma.service.ts
│   │   ├── redis.module.ts
│   │   └── redis.service.ts
│   ├── jobs/             # Job management module
│   │   ├── jobs.module.ts
│   │   ├── jobs.service.ts
│   │   └── jobs.controller.ts
│   ├── workers/          # Background worker processes
│   │   ├── workers.module.ts
│   │   └── workers.service.ts
│   ├── policies/         # Job execution policies
│   │   ├── policies.module.ts
│   │   └── policies.service.ts
│   ├── providers/        # External service providers
│   │   ├── providers.module.ts
│   │   └── providers.service.ts
│   ├── app.module.ts     # Root application module
│   └── main.ts           # Application entry point
├── prisma/
│   └── schema.prisma     # Database schema
├── docker-compose.yml    # Local development services
├── .env.development      # Local development environment
└── .env.production.example  # Production environment template
```

## Prerequisites

- [Bun](https://bun.sh/) >= 1.0
- [Docker](https://www.docker.com/) and Docker Compose (for local development)

## Local Development Setup

### 1. Install Dependencies

```bash
bun install
```

### 2. Start Docker Services

Start PostgreSQL and Redis containers:

```bash
bun run docker:up
```

Check service logs:

```bash
bun run docker:logs
```

### 3. Configure Environment

The `.env.development` file is already configured for local development:

```env
DATABASE_URL="postgresql://bokka:bokka_dev_password@localhost:5432/bokka?schema=public"
REDIS_URL="redis://localhost:6379"
```

### 4. Initialize Database

Generate Prisma client:

```bash
bun run prisma:generate
```

Run database migrations:

```bash
bun run prisma:migrate
```

### 5. Start Development Server

```bash
bun run dev
```

The API will be available at `http://localhost:3000`

### 6. View Database (Optional)

Open Prisma Studio to view and edit data:

```bash
bun run prisma:studio
```

## Production Setup

### 1. Set Up Managed Services

#### Neon Postgres

1. Create a Neon project at [neon.tech](https://neon.tech)
2. Get your connection strings:
   - **Pooled connection** (for application): `postgresql://...?pgbouncer=true`
   - **Direct connection** (for migrations): `postgresql://...` (without pgbouncer)

#### Upstash Redis

1. Create a Redis database at [upstash.com](https://upstash.com)
2. Get your REST credentials:
   - **REST URL**: `https://xxx-xxx-xxx.upstash.io`
   - **REST Token**: Your authentication token

### 2. Configure Environment

Copy the production template:

```bash
cp .env.production.example .env.production
```

Update `.env.production` with your credentials:

```env
NODE_ENV=production

# Neon Database
DATABASE_URL="postgresql://user:password@ep-xxx.region.aws.neon.tech:5432/dbname?sslmode=require&pgbouncer=true"
DIRECT_DATABASE_URL="postgresql://user:password@ep-xxx.region.aws.neon.tech:5432/dbname?sslmode=require"

# Upstash Redis
UPSTASH_REDIS_REST_URL="https://xxx-xxx-xxx.upstash.io"
UPSTASH_REDIS_REST_TOKEN="your-token-here"

# OpenAI
OPENAI_API_KEY="sk-..."
```

### 3. Run Migrations

```bash
NODE_ENV=production bun run prisma:migrate:prod
```

### 4. Start Production Server

```bash
bun run start
```

## Environment Detection

The application automatically detects which environment it's running in:

- **Local Development**: When `REDIS_URL` is set → uses `ioredis` client
- **Production/Staging**: When `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are set → uses Upstash REST client

This allows the same codebase to work seamlessly in both environments without code changes.

## Available Scripts

### Development

- `bun run dev` - Start development server with hot reload
- `bun run docker:up` - Start Docker services (Postgres + Redis)
- `bun run docker:down` - Stop Docker services
- `bun run docker:logs` - View Docker service logs

### Database

- `bun run prisma:generate` - Generate Prisma client
- `bun run prisma:migrate` - Run migrations (development)
- `bun run prisma:migrate:prod` - Run migrations (production)
- `bun run prisma:studio` - Open Prisma Studio

### Production

- `bun run start` - Start production server
- `bun run build` - Build application

## API Endpoints

### Jobs

- `POST /jobs` - Create a new job
- `GET /jobs/:id` - Get job by ID

## Module Overview

### Jobs Module
Handles job creation, management, and lifecycle. Provides REST API endpoints for job operations.

### Workers Module
Manages background worker processes for asynchronous job execution.

### Policies Module
Implements job execution policies including retry strategies, rate limiting, and execution constraints.

### Providers Module
Manages integrations with external service providers (OpenAI, etc.).

### Config Modules

#### Database Module
Provides Prisma client with optimized connection pooling for Neon Postgres.

#### Redis Module
Provides environment-aware Redis client that automatically switches between:
- `ioredis` for local Docker Redis
- Upstash REST client for production managed Redis

## Connection Pooling

The application is configured for optimal performance with managed Postgres:

- **Pooled connections** (`DATABASE_URL`) for application queries
- **Direct connections** (`DIRECT_DATABASE_URL`) for migrations
- Automatic connection management via Prisma

## Security Best Practices

- Environment variables are never committed (`.env` files in `.gitignore`)
- TypeScript strict mode enabled for type safety
- Separate development and production configurations
- Secure defaults for production deployments

## Contributing

1. Create a feature branch
2. Make your changes
3. Ensure tests pass
4. Submit a pull request

## License

MIT
