import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';

/**
 * Health Check Controller
 *
 * Provides public health check endpoints for monitoring and load balancers.
 * These endpoints bypass API key authentication.
 */
@Controller('health')
export class HealthController {
  /**
   * Basic health check
   *
   * Returns a simple status response to indicate the service is running.
   * Used by load balancers, monitoring systems, and uptime checks.
   *
   * @returns Health status object
   */
  @Public()
  @Get()
  check(): { status: string; timestamp: string } {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Readiness check
   *
   * Indicates if the service is ready to accept traffic.
   * Can be extended to check database connectivity, etc.
   *
   * @returns Readiness status
   */
  @Public()
  @Get('ready')
  ready(): { ready: boolean; timestamp: string } {
    return {
      ready: true,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Liveness check
   *
   * Indicates if the service is alive (not deadlocked or frozen).
   *
   * @returns Liveness status
   */
  @Public()
  @Get('live')
  live(): { alive: boolean; timestamp: string } {
    return {
      alive: true,
      timestamp: new Date().toISOString(),
    };
  }
}
