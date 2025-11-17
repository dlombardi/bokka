import { PipeTransform, BadRequestException } from '@nestjs/common';
import { ZodSchema, ZodError } from 'zod';

/**
 * Zod Validation Pipe
 *
 * Validates incoming request data using Zod schemas.
 * Provides detailed error messages on validation failures.
 *
 * Usage:
 * @Post()
 * create(@Body(new ZodValidationPipe(CreateJobSchema)) dto: CreateJobDto) {
 *   return this.service.create(dto);
 * }
 */
export class ZodValidationPipe implements PipeTransform {
  constructor(private schema: ZodSchema) {}

  /**
   * Transform and validate the input value
   *
   * @param value - The value to validate
   * @returns Validated and typed value
   * @throws BadRequestException if validation fails
   */
  transform(value: unknown) {
    try {
      // Parse and validate the value against the schema
      return this.schema.parse(value);
    } catch (error) {
      // If it's a Zod validation error, format it nicely
      if (error instanceof ZodError) {
        // Format Zod errors into a readable structure
        const formattedErrors = error.issues.map((err) => ({
          field: err.path.join('.'),
          message: err.message,
          code: err.code,
        }));

        throw new BadRequestException({
          statusCode: 400,
          message: 'Validation failed',
          errors: formattedErrors,
        });
      }

      // Re-throw unexpected errors
      throw error;
    }
  }
}
