import { PrismaClient, ModelProvider } from '@prisma/client';

const prisma = new PrismaClient();

/**
 * Seed script for Bokka job processing system
 * Creates:
 * - One test tenant with budget configuration
 * - OpenAI price book entries with current pricing (as of 2024)
 */
async function main() {
  console.log('🌱 Starting database seed...');

  // ============================================================================
  // 1. Create Test Tenant
  // ============================================================================
  console.log('\n📦 Creating test tenant...');

  const tenant = await prisma.tenant.upsert({
    where: { id: 'test-tenant-1' },
    update: {},
    create: {
      id: 'test-tenant-1',
      name: 'Test Organization',
      dailyBudgetUsd: 100.00, // $100/day budget
      currentSpendUsd: 0.00,
      spendResetAt: new Date(new Date().setHours(0, 0, 0, 0) + 24 * 60 * 60 * 1000), // Reset tomorrow at midnight
      isActive: true,
      maxConcurrentJobs: 10,
    },
  });

  console.log(`✅ Created tenant: ${tenant.name} (${tenant.id})`);
  console.log(`   Daily budget: $${tenant.dailyBudgetUsd}`);
  console.log(`   Current spend: $${tenant.currentSpendUsd}`);
  console.log(`   Reset at: ${tenant.spendResetAt.toISOString()}`);

  // ============================================================================
  // 2. Create OpenAI Price Book Entries
  // ============================================================================
  console.log('\n💰 Creating OpenAI price book entries...');

  const effectiveFrom = new Date('2024-01-01T00:00:00Z');

  const priceEntries = [
    // GPT-4 Turbo
    {
      modelName: 'gpt-4-turbo',
      provider: ModelProvider.OPENAI,
      inputCostPer1k: 0.01,    // $0.01 per 1K input tokens
      outputCostPer1k: 0.03,   // $0.03 per 1K output tokens
      effectiveFrom,
      effectiveUntil: null,    // Current pricing
      notes: 'GPT-4 Turbo - 128K context window, optimized for speed and cost',
    },
    {
      modelName: 'gpt-4-turbo-2024-04-09',
      provider: ModelProvider.OPENAI,
      inputCostPer1k: 0.01,
      outputCostPer1k: 0.03,
      effectiveFrom,
      effectiveUntil: null,
      notes: 'GPT-4 Turbo (April 2024 snapshot)',
    },

    // GPT-4
    {
      modelName: 'gpt-4',
      provider: ModelProvider.OPENAI,
      inputCostPer1k: 0.03,    // $0.03 per 1K input tokens
      outputCostPer1k: 0.06,   // $0.06 per 1K output tokens
      effectiveFrom,
      effectiveUntil: null,
      notes: 'GPT-4 - 8K context window, highest quality',
    },
    {
      modelName: 'gpt-4-32k',
      provider: ModelProvider.OPENAI,
      inputCostPer1k: 0.06,    // $0.06 per 1K input tokens
      outputCostPer1k: 0.12,   // $0.12 per 1K output tokens
      effectiveFrom,
      effectiveUntil: null,
      notes: 'GPT-4 32K - Extended context window',
    },

    // GPT-3.5 Turbo
    {
      modelName: 'gpt-3.5-turbo',
      provider: ModelProvider.OPENAI,
      inputCostPer1k: 0.0005,  // $0.0005 per 1K input tokens
      outputCostPer1k: 0.0015, // $0.0015 per 1K output tokens
      effectiveFrom,
      effectiveUntil: null,
      notes: 'GPT-3.5 Turbo - Fast and efficient, 16K context',
    },
    {
      modelName: 'gpt-3.5-turbo-16k',
      provider: ModelProvider.OPENAI,
      inputCostPer1k: 0.001,   // $0.001 per 1K input tokens
      outputCostPer1k: 0.002,  // $0.002 per 1K output tokens
      effectiveFrom,
      effectiveUntil: null,
      notes: 'GPT-3.5 Turbo 16K - Extended context window',
    },

    // GPT-4o (Omni)
    {
      modelName: 'gpt-4o',
      provider: ModelProvider.OPENAI,
      inputCostPer1k: 0.005,   // $0.005 per 1K input tokens
      outputCostPer1k: 0.015,  // $0.015 per 1K output tokens
      effectiveFrom,
      effectiveUntil: null,
      notes: 'GPT-4o - Multimodal, high performance',
    },

    // GPT-4o Mini
    {
      modelName: 'gpt-4o-mini',
      provider: ModelProvider.OPENAI,
      inputCostPer1k: 0.00015, // $0.00015 per 1K input tokens
      outputCostPer1k: 0.0006, // $0.0006 per 1K output tokens
      effectiveFrom,
      effectiveUntil: null,
      notes: 'GPT-4o Mini - Cost-efficient, fast',
    },

    // Legacy GPT-3.5 (for historical data)
    {
      modelName: 'gpt-3.5-turbo-0613',
      provider: ModelProvider.OPENAI,
      inputCostPer1k: 0.0015,
      outputCostPer1k: 0.002,
      effectiveFrom: new Date('2023-06-13T00:00:00Z'),
      effectiveUntil: new Date('2024-01-01T00:00:00Z'), // Superseded by newer pricing
      notes: 'GPT-3.5 Turbo (June 2023) - Legacy pricing',
    },
  ];

  let createdCount = 0;
  for (const entry of priceEntries) {
    await prisma.priceBookEntry.upsert({
      where: {
        // Composite unique key: model + provider + effective date
        id: `${entry.modelName}-${entry.provider}-${entry.effectiveFrom.toISOString()}`,
      },
      update: {
        inputCostPer1k: entry.inputCostPer1k,
        outputCostPer1k: entry.outputCostPer1k,
        effectiveUntil: entry.effectiveUntil,
        notes: entry.notes,
      },
      create: {
        id: `${entry.modelName}-${entry.provider}-${entry.effectiveFrom.toISOString()}`,
        ...entry,
      },
    });
    createdCount++;
    console.log(`✅ ${entry.modelName} (${entry.provider}): $${entry.inputCostPer1k}/1K in, $${entry.outputCostPer1k}/1K out`);
  }

  console.log(`\n✨ Seed completed! Created ${createdCount} price book entries.`);

  // ============================================================================
  // 3. Summary
  // ============================================================================
  console.log('\n📊 Database Summary:');
  const tenantCount = await prisma.tenant.count();
  const priceBookCount = await prisma.priceBookEntry.count();

  console.log(`   Tenants: ${tenantCount}`);
  console.log(`   Price Book Entries: ${priceBookCount}`);
  console.log(`   Jobs: 0 (ready to create)`);
  console.log(`   Job Attempts: 0 (ready to track)`);

  console.log('\n🎉 Seed script finished successfully!');
  console.log('\nNext steps:');
  console.log('  1. Create a job: POST /jobs with tenant_id="test-tenant-1"');
  console.log('  2. Start workers: bun run src/workers/workers.service.ts');
  console.log('  3. Monitor costs: Query job_attempts for cost tracking');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
