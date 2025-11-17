---
description: Use Bun instead of Node.js, npm, pnpm, or vite.
globs: "*.ts, *.tsx, *.html, *.css, *.js, *.jsx, package.json"
alwaysApply: false
---

Default to using pnpm as the package manager with Node.js/NestJS.

- Use `pnpm install` instead of `npm install`, `yarn install`, or `bun install`
- Use `pnpm run <script>` or `pnpm <script>` instead of `npm run <script>`
- Use `pnpm add <package>` to add dependencies
- Use `pnpm add -D <package>` to add dev dependencies
- Use `nest start --watch` for development with hot reload
- Use `jest` for testing (configured via NestJS)

## APIs

- Using NestJS framework with Express platform
- Prisma for PostgreSQL database access
- ioredis for Redis (local) / @upstash/redis for production
- OpenAI SDK for AI features
- Zod for request validation

## Testing

Use Jest for testing (via NestJS).

```bash
pnpm test          # Run all tests
pnpm test:watch    # Run tests in watch mode
pnpm test:cov      # Run tests with coverage
```

```ts#example.spec.ts
import { Test, TestingModule } from '@nestjs/testing';

describe('ExampleService', () => {
  it('should be defined', () => {
    expect(true).toBe(true);
  });
});
```

## Development

```bash
pnpm dev           # Start development server with hot reload
pnpm build         # Build for production
pnpm start         # Start production server
pnpm prisma:studio # Open Prisma Studio
```
