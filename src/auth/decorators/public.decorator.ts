import { SetMetadata } from '@nestjs/common';
import { IS_PUBLIC_KEY } from '../api-key.guard';

/**
 * Public Route Decorator
 *
 * Mark a controller or route handler as public, bypassing API key authentication.
 *
 * Usage:
 * @Public()
 * @Get('health')
 * healthCheck() {
 *   return { status: 'ok' };
 * }
 *
 * Can be applied at:
 * - Method level (specific route)
 * - Class level (entire controller)
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
