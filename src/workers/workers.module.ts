import { Module } from '@nestjs/common';
import { WorkersService } from './workers.service';

/**
 * Workers Module
 * Handles background worker processes for job execution
 */
@Module({
  providers: [WorkersService],
  exports: [WorkersService],
})
export class WorkersModule {}
