import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { ApiKeyService } from './api-key.service';
import { Tenant } from '@prisma/client';

// Custom metadata key for marking routes as public (skip authentication)
export const IS_PUBLIC_KEY = 'isPublic';

// Extend Express Request to include tenant
declare global {
  namespace Express {
    interface Request {
      tenant?: Tenant;
    }
  }
}

/**
 * API Key Authentication Guard
 *
 * Validates API keys from the Authorization header on every request.
 * Attaches the authenticated tenant to the request object.
 *
 * Usage:
 * - Applied globally in AppModule
 * - Can be bypassed on specific routes using @Public() decorator
 * - API keys must be sent as: Authorization: Bearer bokka_<key>
 *
 * Security Features:
 * - Validates Authorization header format
 * - Calls ApiKeyService for secure key validation
 * - Throws UnauthorizedException for invalid/missing keys
 * - Supports public routes via @Public() decorator
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  private readonly logger = new Logger(ApiKeyGuard.name);

  constructor(
    private readonly apiKeyService: ApiKeyService,
    private readonly reflector: Reflector,
  ) {}

  /**
   * Determine if the request can proceed
   *
   * @param context - Execution context containing the request
   * @returns True if authenticated, throws UnauthorizedException if not
   */
  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Check if route is marked as public
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      this.logger.debug('Public route, skipping authentication');
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();

    // Extract API key from Authorization header
    const apiKey = this.extractApiKeyFromHeader(request);

    if (!apiKey) {
      this.logger.warn('Missing or malformed Authorization header');
      throw new UnauthorizedException(
        'Missing or malformed Authorization header. Expected: Authorization: Bearer bokka_<key>',
      );
    }

    // Validate the API key
    const tenant = await this.apiKeyService.validateApiKey(apiKey);

    if (!tenant) {
      this.logger.warn('Invalid or inactive API key');
      throw new UnauthorizedException(
        'Invalid or inactive API key. Please check your API key and try again.',
      );
    }

    // Attach tenant to request for use in controllers
    request.tenant = tenant;

    this.logger.debug(
      `Request authenticated for tenant: ${tenant.id} (${tenant.name})`,
    );

    return true;
  }

  /**
   * Extract API key from Authorization header
   *
   * Expected format: Authorization: Bearer bokka_<key>
   *
   * @param request - Express request object
   * @returns API key string or null if not found/malformed
   */
  private extractApiKeyFromHeader(request: Request): string | null {
    const authHeader = request.headers.authorization;

    if (!authHeader) {
      return null;
    }

    // Check for Bearer token format
    const parts = authHeader.split(' ');

    if (parts.length !== 2 || parts[0] !== 'Bearer') {
      this.logger.warn(
        `Invalid Authorization header format: ${authHeader.substring(0, 20)}...`,
      );
      return null;
    }

    const apiKey = parts[1]!; // Non-null assertion: we know parts.length === 2

    // Basic validation (should start with bokka_)
    if (!apiKey.startsWith('bokka_')) {
      this.logger.warn('API key does not start with expected prefix');
      return null;
    }

    return apiKey;
  }
}
