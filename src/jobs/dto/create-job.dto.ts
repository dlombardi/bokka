import { z } from 'zod';

/**
 * Policy Configuration Schema
 *
 * Defines the execution policy for a job, including cost limits,
 * retry behavior, fallback models, and latency constraints.
 */
export const PolicySchema = z.object({
  // Maximum cost in USD for this job (optional)
  // Must be positive decimal value
  maxCost: z.number().positive().optional(),

  // Maximum number of retry attempts (default: 3)
  // Range: 0-10 retries
  maxRetries: z.number().int().min(0).max(10).optional().default(3),

  // Fallback AI models to use if primary fails
  // Array of model names (e.g., ['gpt-4o', 'gpt-3.5-turbo'])
  fallbacks: z.array(z.string()).optional(),

  // Maximum latency in milliseconds (optional)
  // Must be positive integer
  maxLatencyMs: z.number().int().positive().optional(),
});

/**
 * Create Job Request Schema
 *
 * Validates the incoming request body for job creation.
 * Ensures all required fields are present and properly formatted.
 */
export const CreateJobSchema = z.object({
  // Task description (1-500 characters)
  // Human-readable description of what the job should do
  task: z.string().min(1, 'Task cannot be empty').max(500, 'Task must be 500 characters or less'),

  // Job payload - arbitrary JSON data
  // Contains inputs, configuration, and any data needed for job execution
  payload: z.record(z.string(), z.unknown()),

  // Optional execution policy
  policy: PolicySchema.optional(),

  // Optional idempotency key (1-255 characters)
  // Same tenant + same key will return existing job instead of creating duplicate
  idempotency_key: z.string().min(1).max(255).optional(),
});

/**
 * TypeScript types inferred from Zod schemas
 * These provide type safety throughout the application
 */
export type CreateJobDto = z.infer<typeof CreateJobSchema>;
export type PolicyDto = z.infer<typeof PolicySchema>;
