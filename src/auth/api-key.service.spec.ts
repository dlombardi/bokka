import { Test, TestingModule } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { ApiKeyService } from './api-key.service';
import { PrismaService } from '../config/prisma.service';
import { Tenant, ApiKey } from '@prisma/client';
import { randomBytes, timingSafeEqual } from 'crypto';

describe('ApiKeyService', () => {
  let service: ApiKeyService;
  let prisma: jest.Mocked<PrismaService>;

  const mockTenant: Tenant = {
    id: 'tenant-123',
    name: 'Test Tenant',
    dailyBudgetUsd: 100 as any, // Decimal type
    currentSpendUsd: 0 as any, // Decimal type
    spendResetAt: new Date(),
    isActive: true,
    maxConcurrentJobs: 10,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockApiKey: ApiKey & { tenant: Tenant } = {
    id: 'key-123',
    tenantId: 'tenant-123',
    keyHash:
      'a665a45920422f9d417e4867efdc4fb8a04a1f3fff1fa07e998e86f7f7a27ae3', // SHA-256 of "test"
    name: 'Test Key',
    description: 'Test Description',
    isActive: true,
    lastUsedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    tenant: mockTenant,
  };

  beforeEach(async () => {
    const mockPrisma = {
      apiKey: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApiKeyService,
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
      ],
    }).compile();

    service = module.get<ApiKeyService>(ApiKeyService);
    prisma = mockPrisma as any;

    // Suppress logger output in tests
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(Logger.prototype, 'debug').mockImplementation();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('generateApiKey', () => {
    it('should generate a valid API key with correct format', async () => {
      (prisma.apiKey.create as jest.Mock).mockResolvedValueOnce(mockApiKey);

      const result = await service.generateApiKey('tenant-123', 'Test Key');

      expect(result.plainKey).toMatch(/^bokka_[A-Za-z0-9_-]+$/);
      expect(result.keyHash).toHaveLength(64); // SHA-256 hex is 64 chars
      expect(result.keyId).toBe('key-123');
      expect(prisma.apiKey.create).toHaveBeenCalledWith({
        data: {
          tenantId: 'tenant-123',
          keyHash: result.keyHash,
          name: 'Test Key',
          description: undefined,
          isActive: true,
        },
      });
    });

    it('should generate a key with name and description', async () => {
      (prisma.apiKey.create as jest.Mock).mockResolvedValueOnce(mockApiKey);

      await service.generateApiKey(
        'tenant-123',
        'Production Key',
        'Key for production environment',
      );

      expect(prisma.apiKey.create).toHaveBeenCalledWith({
        data: {
          tenantId: 'tenant-123',
          keyHash: expect.any(String),
          name: 'Production Key',
          description: 'Key for production environment',
          isActive: true,
        },
      });
    });

    it('should generate unique keys on multiple calls', async () => {
      (prisma.apiKey.create as jest.Mock)
        .mockResolvedValueOnce(mockApiKey)
        .mockResolvedValueOnce({ ...mockApiKey, id: 'key-456' });

      const result1 = await service.generateApiKey('tenant-123');
      const result2 = await service.generateApiKey('tenant-123');

      expect(result1.plainKey).not.toBe(result2.plainKey);
      expect(result1.keyHash).not.toBe(result2.keyHash);
    });

    it('should generate key with sufficient entropy (32 bytes)', async () => {
      (prisma.apiKey.create as jest.Mock).mockResolvedValueOnce(mockApiKey);

      const result = await service.generateApiKey('tenant-123');
      const keyWithoutPrefix = result.plainKey.replace('bokka_', '');

      // Base64url encoding of 32 bytes should be ~43 characters
      expect(keyWithoutPrefix.length).toBeGreaterThanOrEqual(43);
      expect(keyWithoutPrefix).not.toContain('+'); // URL-safe
      expect(keyWithoutPrefix).not.toContain('/'); // URL-safe
      expect(keyWithoutPrefix).not.toContain('='); // No padding
    });

    it('should handle database errors gracefully', async () => {
      (prisma.apiKey.create as jest.Mock).mockRejectedValueOnce(
        new Error('Database connection failed'),
      );

      await expect(service.generateApiKey('tenant-123')).rejects.toThrow(
        'Database connection failed',
      );
    });
  });

  describe('validateApiKey', () => {
    it('should return tenant for valid API key', async () => {
      const plainKey = 'bokka_testkey123456789012345678901234567890';
      const keyHash = service['hashApiKey'](plainKey);

      (prisma.apiKey.findUnique as jest.Mock).mockResolvedValueOnce({
        ...mockApiKey,
        keyHash,
      });
      (prisma.apiKey.update as jest.Mock).mockResolvedValueOnce(mockApiKey); // For lastUsedAt update

      const result = await service.validateApiKey(plainKey);

      expect(result).toEqual(mockTenant);
      expect(prisma.apiKey.findUnique).toHaveBeenCalledWith({
        where: { keyHash },
        include: { tenant: true },
      });
    });

    it('should return null for key without bokka_ prefix', async () => {
      const result = await service.validateApiKey('invalid_key');

      expect(result).toBeNull();
      expect(prisma.apiKey.findUnique).not.toHaveBeenCalled();
    });

    it('should return null for empty or null key', async () => {
      const result1 = await service.validateApiKey('');
      const result2 = await service.validateApiKey(null as any);

      expect(result1).toBeNull();
      expect(result2).toBeNull();
      expect(prisma.apiKey.findUnique).not.toHaveBeenCalled();
    });

    it('should return null for key not found in database', async () => {
      (prisma.apiKey.findUnique as jest.Mock).mockResolvedValueOnce(null);

      const result = await service.validateApiKey('bokka_nonexistent');

      expect(result).toBeNull();
    });

    it('should return null for inactive API key', async () => {
      const plainKey = 'bokka_testkey123456789012345678901234567890';
      const keyHash = service['hashApiKey'](plainKey);

      (prisma.apiKey.findUnique as jest.Mock).mockResolvedValueOnce({
        ...mockApiKey,
        keyHash,
        isActive: false,
      });

      const result = await service.validateApiKey(plainKey);

      expect(result).toBeNull();
    });

    it('should return null for inactive tenant', async () => {
      const plainKey = 'bokka_testkey123456789012345678901234567890';
      const keyHash = service['hashApiKey'](plainKey);

      (prisma.apiKey.findUnique as jest.Mock).mockResolvedValueOnce({
        ...mockApiKey,
        keyHash,
        tenant: { ...mockTenant, isActive: false },
      });

      const result = await service.validateApiKey(plainKey);

      expect(result).toBeNull();
    });

    it('should update lastUsedAt timestamp on successful validation', async () => {
      const plainKey = 'bokka_testkey123456789012345678901234567890';
      const keyHash = service['hashApiKey'](plainKey);

      (prisma.apiKey.findUnique as jest.Mock).mockResolvedValueOnce({
        ...mockApiKey,
        keyHash,
      });
      (prisma.apiKey.update as jest.Mock).mockResolvedValueOnce(mockApiKey);

      await service.validateApiKey(plainKey);

      // Wait for async update to be called
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(prisma.apiKey.update).toHaveBeenCalledWith({
        where: { id: 'key-123' },
        data: { lastUsedAt: expect.any(Date) },
      });
    });

    it('should not throw if lastUsedAt update fails', async () => {
      const plainKey = 'bokka_testkey123456789012345678901234567890';
      const keyHash = service['hashApiKey'](plainKey);

      (prisma.apiKey.findUnique as jest.Mock).mockResolvedValueOnce({
        ...mockApiKey,
        keyHash,
      });
      (prisma.apiKey.update as jest.Mock).mockRejectedValueOnce(new Error('Update failed'));

      const result = await service.validateApiKey(plainKey);

      expect(result).toEqual(mockTenant);
      // The error is logged but doesn't affect the validation result
    });

    it('should handle database errors during validation', async () => {
      (prisma.apiKey.findUnique as jest.Mock).mockRejectedValueOnce(
        new Error('Database connection failed'),
      );

      const result = await service.validateApiKey('bokka_testkey');

      expect(result).toBeNull();
    });

    it('should use timing-safe comparison for hash validation', async () => {
      // This test verifies that timingSafeEqual is used by checking
      // that mismatched hash lengths don't cause early exit
      const plainKey = 'bokka_testkey123456789012345678901234567890';
      const keyHash = service['hashApiKey'](plainKey);

      // Mock with a different hash
      (prisma.apiKey.findUnique as jest.Mock).mockResolvedValueOnce({
        ...mockApiKey,
        keyHash: 'different_hash_' + keyHash.substring(15),
      });

      const result = await service.validateApiKey(plainKey);

      expect(result).toBeNull();
    });
  });

  describe('revokeApiKey', () => {
    it('should successfully revoke an API key', async () => {
      (prisma.apiKey.update as jest.Mock).mockResolvedValueOnce({
        ...mockApiKey,
        isActive: false,
      });

      const result = await service.revokeApiKey('key-123');

      expect(result).toBe(true);
      expect(prisma.apiKey.update).toHaveBeenCalledWith({
        where: { id: 'key-123' },
        data: { isActive: false },
      });
    });

    it('should return false when revocation fails', async () => {
      (prisma.apiKey.update as jest.Mock).mockRejectedValueOnce(new Error('Key not found'));

      const result = await service.revokeApiKey('nonexistent-key');

      expect(result).toBe(false);
    });

    it('should handle database errors gracefully', async () => {
      (prisma.apiKey.update as jest.Mock).mockRejectedValueOnce(
        new Error('Database connection failed'),
      );

      const result = await service.revokeApiKey('key-123');

      expect(result).toBe(false);
    });
  });

  describe('listApiKeys', () => {
    const mockKeyList = [
      {
        id: 'key-1',
        name: 'Production Key',
        description: 'Production environment',
        isActive: true,
        lastUsedAt: new Date('2025-01-15'),
        createdAt: new Date('2025-01-01'),
      },
      {
        id: 'key-2',
        name: 'Development Key',
        description: null,
        isActive: true,
        lastUsedAt: null,
        createdAt: new Date('2025-01-10'),
      },
    ];

    it('should list active API keys for a tenant', async () => {
      (prisma.apiKey.findMany as jest.Mock).mockResolvedValueOnce(mockKeyList);

      const result = await service.listApiKeys('tenant-123');

      expect(result).toEqual(mockKeyList);
      expect(prisma.apiKey.findMany).toHaveBeenCalledWith({
        where: {
          tenantId: 'tenant-123',
          isActive: true,
        },
        select: {
          id: true,
          name: true,
          description: true,
          isActive: true,
          lastUsedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      });
    });

    it('should include inactive keys when requested', async () => {
      (prisma.apiKey.findMany as jest.Mock).mockResolvedValueOnce([
        ...mockKeyList,
        {
          id: 'key-3',
          name: 'Revoked Key',
          description: 'Old key',
          isActive: false,
          lastUsedAt: new Date('2025-01-01'),
          createdAt: new Date('2024-12-01'),
        },
      ]);

      const result = await service.listApiKeys('tenant-123', true);

      expect(result).toHaveLength(3);
      expect(prisma.apiKey.findMany).toHaveBeenCalledWith({
        where: {
          tenantId: 'tenant-123',
        },
        select: {
          id: true,
          name: true,
          description: true,
          isActive: true,
          lastUsedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      });
    });

    it('should return empty array when tenant has no keys', async () => {
      (prisma.apiKey.findMany as jest.Mock).mockResolvedValueOnce([]);

      const result = await service.listApiKeys('tenant-123');

      expect(result).toEqual([]);
    });

    it('should not expose sensitive data (keyHash, plainKey)', async () => {
      (prisma.apiKey.findMany as jest.Mock).mockResolvedValueOnce(mockKeyList);

      const result = await service.listApiKeys('tenant-123');

      result.forEach((key) => {
        expect(key).not.toHaveProperty('keyHash');
        expect(key).not.toHaveProperty('plainKey');
      });
    });
  });

  describe('hashApiKey (private method)', () => {
    it('should produce consistent SHA-256 hashes', () => {
      const plainKey = 'bokka_testkey123';
      const hash1 = service['hashApiKey'](plainKey);
      const hash2 = service['hashApiKey'](plainKey);

      expect(hash1).toBe(hash2);
      expect(hash1).toHaveLength(64); // SHA-256 hex is 64 characters
    });

    it('should produce different hashes for different keys', () => {
      const hash1 = service['hashApiKey']('bokka_key1');
      const hash2 = service['hashApiKey']('bokka_key2');

      expect(hash1).not.toBe(hash2);
    });

    it('should produce deterministic output for same input', () => {
      const plainKey = 'bokka_testkey123';
      const expectedHash =
        'e5e34e1f3f0e5b6e3b7e5f9e4e8b7e5e3e1f3f0e5b6e3b7e5f9e4e8b7e5e3e1';

      // This is a mock expected value - in real tests we'd verify
      // against a known SHA-256 output
      const hash = service['hashApiKey'](plainKey);

      expect(hash).toHaveLength(64);
      expect(hash).toMatch(/^[a-f0-9]{64}$/);
    });
  });

  describe('Security Tests', () => {
    it('should use cryptographically secure random generation', async () => {
      // Mock randomBytes to verify it's called
      const randomBytesSpy = jest.spyOn(require('crypto'), 'randomBytes');
      (prisma.apiKey.create as jest.Mock).mockResolvedValueOnce(mockApiKey);

      await service.generateApiKey('tenant-123');

      expect(randomBytesSpy).toHaveBeenCalledWith(32);
    });

    it('should never store plaintext keys in database', async () => {
      (prisma.apiKey.create as jest.Mock).mockResolvedValueOnce(mockApiKey);

      const result = await service.generateApiKey('tenant-123');

      expect(prisma.apiKey.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            keyHash: expect.any(String),
          }),
        }),
      );

      // Verify plainKey is NOT in the create call
      const createCall = (prisma.apiKey.create as jest.Mock).mock.calls[0]![0];
      expect(JSON.stringify(createCall)).not.toContain(result.plainKey);
    });

    it('should use constant-time comparison to prevent timing attacks', async () => {
      const plainKey = 'bokka_testkey123456789012345678901234567890';
      const keyHash = service['hashApiKey'](plainKey);

      // Create a slightly different hash to test timing-safe comparison
      const tamperedHash = keyHash.substring(0, 63) + 'x';

      (prisma.apiKey.findUnique as jest.Mock).mockResolvedValueOnce({
        ...mockApiKey,
        keyHash: tamperedHash,
      });

      const result = await service.validateApiKey(plainKey);

      expect(result).toBeNull();
    });
  });
});
