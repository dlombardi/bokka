#!/usr/bin/env node

/**
 * API Key Generation Utility
 *
 * Command-line tool to generate API keys for tenants.
 *
 * Usage:
 *   ts-node src/auth/generate-key.ts <tenant-id> [name] [description]
 *
 * Examples:
 *   ts-node src/auth/generate-key.ts test-tenant-1
 *   ts-node src/auth/generate-key.ts test-tenant-1 "Production Key"
 *   ts-node src/auth/generate-key.ts test-tenant-1 "Dev Key" "For local development"
 *
 * Output:
 *   Displays the generated API key (SAVE THIS - it won't be shown again!)
 *   Shows the key ID and hash for verification
 */

import { PrismaClient } from '@prisma/client';
import { ApiKeyService } from './api-key.service';

// Parse command-line arguments
const args = process.argv.slice(2);

if (args.length < 1) {
  console.error('❌ Usage: ts-node src/auth/generate-key.ts <tenant-id> [name] [description]');
  console.error('\nExamples:');
  console.error('  ts-node src/auth/generate-key.ts test-tenant-1');
  console.error('  ts-node src/auth/generate-key.ts test-tenant-1 "Production Key"');
  console.error('  ts-node src/auth/generate-key.ts test-tenant-1 "Dev Key" "For local development"');
  process.exit(1);
}

const [tenantId, name, description] = args;

async function main() {
  console.log('🔑 Bokka API Key Generator\n');

  // Initialize Prisma and service
  const prisma = new PrismaClient();
  // Cast PrismaClient to any to satisfy ApiKeyService's PrismaService requirement
  // In a standalone script, we don't have access to NestJS's ConfigService
  const apiKeyService = new ApiKeyService(prisma as any);

  try {
    // Verify tenant exists
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
    });

    if (!tenant) {
      console.error(`❌ Tenant not found: ${tenantId}`);
      console.error('\nAvailable tenants:');
      const tenants = await prisma.tenant.findMany({
        select: { id: true, name: true, isActive: true },
      });
      tenants.forEach((t) => {
        console.error(`  - ${t.id} (${t.name}) ${t.isActive ? '✅' : '❌ inactive'}`);
      });
      process.exit(1);
    }

    console.log(`Tenant: ${tenant.name} (${tenant.id})`);
    if (!tenant.isActive) {
      console.warn('⚠️  Warning: This tenant is currently inactive!\n');
    }

    // Generate the API key
    console.log('\nGenerating API key...');
    const result = await apiKeyService.generateApiKey(tenantId!, name, description);

    // Display the results
    console.log('\n✅ API Key Generated Successfully!\n');
    console.log('═══════════════════════════════════════════════════════════════');
    console.log('⚠️  SAVE THIS KEY - IT WILL NOT BE SHOWN AGAIN!');
    console.log('═══════════════════════════════════════════════════════════════\n');
    console.log(`API Key:     ${result.plainKey}`);
    console.log(`Key ID:      ${result.keyId}`);
    console.log(`Key Hash:    ${result.keyHash}`);
    if (name) {
      console.log(`Name:        ${name}`);
    }
    if (description) {
      console.log(`Description: ${description}`);
    }
    console.log('\n═══════════════════════════════════════════════════════════════\n');

    console.log('Usage:');
    console.log('  Include this header in all API requests:');
    console.log(`  Authorization: Bearer ${result.plainKey}\n`);

    console.log('Example with curl:');
    console.log(`  curl -H "Authorization: Bearer ${result.plainKey}" \\`);
    console.log('       http://localhost:3000/jobs\n');

    console.log('Example with JavaScript fetch:');
    console.log('  fetch("http://localhost:3000/jobs", {');
    console.log('    headers: {');
    console.log(`      "Authorization": "Bearer ${result.plainKey}"`);
    console.log('    }');
    console.log('  });\n');

    console.log('🎉 Done!\n');
  } catch (error) {
    console.error('❌ Error generating API key:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
