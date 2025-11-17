import { Module } from '@nestjs/common';
import { JobsService } from './jobs.service';
import { JobsController } from './jobs.controller';
import { DatabaseModule } from '../config/database.module';
import { QueueModule } from '../queue/queue.module';

/**
 * Jobs Module
 * Handles job creation, management, and lifecycle
 */
@Module({
  imports: [DatabaseModule, QueueModule],
  controllers: [JobsController],
  providers: [JobsService],
  exports: [JobsService],
})
export class JobsModule {}
