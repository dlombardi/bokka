import { PrismaClient, ModelProvider } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';

const prisma = new PrismaClient();

/**
 * Generate an API key for seeding
 * This is a simplified version of the ApiKeyService logic
 */
function generateApiKey(): { plainKey: string; keyHash: string } {
  const KEY_PREFIX = 'bokka_';
  const KEY_BYTES_LENGTH = 32;

  // Generate cryptographically secure random bytes
  const randomBuffer = randomBytes(KEY_BYTES_LENGTH);

  // Convert to base64url (URL-safe, no padding)
  const base64url = randomBuffer
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');

  // Create the full API key with prefix
  const plainKey = `${KEY_PREFIX}${base64url}`;

  // Generate SHA-256 hash of the plaintext key
  const keyHash = createHash('sha256').update(plainKey).digest('hex');

  return { plainKey, keyHash };
}

/**
 * Seed script for Bokka job processing system
 * Creates:
 * - One test tenant with budget configuration
 * - Test API key for the tenant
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
  // 2. Create Test API Key
  // ============================================================================
  console.log('\n🔑 Creating test API key...');

  const { plainKey, keyHash } = generateApiKey();

  const apiKey = await prisma.apiKey.upsert({
    where: { keyHash },
    update: {},
    create: {
      tenantId: tenant.id,
      keyHash,
      name: 'Test Development Key',
      description: 'Auto-generated key for local development and testing',
      isActive: true,
    },
  });

  console.log(`✅ Created API key: ${apiKey.name} (${apiKey.id})`);
  console.log(`   Tenant: ${tenant.name}`);
  console.log(`   Created: ${apiKey.createdAt.toISOString()}`);
  console.log(`   Status: ${apiKey.isActive ? 'Active ✅' : 'Inactive ❌'}`);

  // ============================================================================
  // 3. Create OpenAI Price Book Entries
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
  // 4. Summary
  // ============================================================================
  console.log('\n📊 Database Summary:');
  const tenantCount = await prisma.tenant.count();
  const apiKeyCount = await prisma.apiKey.count();
  const priceBookCount = await prisma.priceBookEntry.count();

  console.log(`   Tenants: ${tenantCount}`);
  console.log(`   API Keys: ${apiKeyCount}`);
  console.log(`   Price Book Entries: ${priceBookCount}`);
  console.log(`   Jobs: 0 (ready to create)`);
  console.log(`   Job Attempts: 0 (ready to track)`);

  // ============================================================================
  // 5. Display API Key (IMPORTANT!)
  // ============================================================================
  console.log('\n═══════════════════════════════════════════════════════════════');
  console.log('🔑 TEST API KEY - SAVE THIS FOR DEVELOPMENT');
  console.log('═══════════════════════════════════════════════════════════════\n');
  console.log(`API Key: ${plainKey}`);
  console.log(`Tenant:  ${tenant.name} (${tenant.id})\n`);
  console.log('Add this header to all API requests:');
  console.log(`  Authorization: Bearer ${plainKey}\n`);
  console.log('Example:');
  console.log(`  curl -H "Authorization: Bearer ${plainKey}" \\`);
  console.log('       http://localhost:3000/jobs\n');
  console.log('═══════════════════════════════════════════════════════════════\n');

  console.log('🎉 Seed script finished successfully!');
  console.log('\nNext steps:');
  console.log('  1. Start the server: bun run dev');
  console.log('  2. Test health check: curl http://localhost:3000/health');
  console.log('  3. Create a job: POST /jobs with the API key above');
  console.log('  4. Start workers: bun run src/workers/workers.service.ts');
  console.log('  5. Monitor costs: Query job_attempts for cost tracking');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
