import { defineConfig, env } from "prisma/config";

/**
 * Prisma configuration
 * Note: Bun automatically loads .env files, so we don't need dotenv/config
 */
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  engine: "classic",
  datasource: {
    url: env("DATABASE_URL"),
  },
});
