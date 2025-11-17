import { Module } from '@nestjs/common';
import { WorkerService } from './worker.service';
import { ConsumerService } from './consumer.service';
import { JobProcessorService } from './job-processor.service';
import { JobLoaderService } from './job-loader.service';
import { StatusManagerService } from './status-manager.service';
import { WorkerLoggerService } from './worker-logger.service';
import { DatabaseModule } from '../config/database.module';
import { RedisModule } from '../config/redis.module';
import { ProvidersModule } from '../providers/providers.module';

/**
 * Worker Module
 *
 * Redis Streams job worker that processes jobs from the queue
 */
@Module({
  imports: [DatabaseModule, RedisModule, ProvidersModule],
  providers: [
    WorkerService,
    ConsumerService,
    JobProcessorService,
    JobLoaderService,
    StatusManagerService,
    WorkerLoggerService,
  ],
  exports: [WorkerService],
})
export class WorkerModule {}
