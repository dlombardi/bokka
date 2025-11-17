import { Module } from '@nestjs/common';
import { PoliciesService } from './policies.service';

/**
 * Policies Module
 * Handles job execution policies, retry logic, and constraints
 */
@Module({
  providers: [PoliciesService],
  exports: [PoliciesService],
})
export class PoliciesModule {}
