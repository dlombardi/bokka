import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { Tenant } from '@prisma/client';

/**
 * Tenant Parameter Decorator
 *
 * Extract the authenticated tenant from the request object.
 * The tenant is added to the request by the ApiKeyGuard after successful authentication.
 *
 * Usage:
 * @Get('jobs')
 * getJobs(@Tenant() tenant: Tenant) {
 *   return this.jobsService.findByTenant(tenant.id);
 * }
 *
 * @returns Tenant object from the authenticated request
 */
export const CurrentTenant = createParamDecorator(
  (data: unknown, ctx: ExecutionContext): Tenant => {
    const request = ctx.switchToHttp().getRequest();
    return request.tenant;
  },
);
