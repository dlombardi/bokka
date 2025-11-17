import { Module, Global } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/**
 * Database Module
 * Global module that provides Prisma database client
 */
@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class DatabaseModule {}
