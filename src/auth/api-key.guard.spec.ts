import { Test, TestingModule } from '@nestjs/testing';
import { ExecutionContext, Logger, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiKeyGuard, IS_PUBLIC_KEY } from './api-key.guard';
import { ApiKeyService } from './api-key.service';
import { Tenant } from '@prisma/client';

describe('ApiKeyGuard', () => {
  let guard: ApiKeyGuard;
  let apiKeyService: jest.Mocked<ApiKeyService>;
  let reflector: jest.Mocked<Reflector>;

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

  const createMockExecutionContext = (
    authHeader?: string,
    isPublic = false,
  ): ExecutionContext => {
    const mockRequest = {
      headers: authHeader ? { authorization: authHeader } : {},
      tenant: undefined,
    };

    return {
      switchToHttp: () => ({
        getRequest: () => mockRequest,
      }),
      getHandler: jest.fn(),
      getClass: jest.fn(),
    } as unknown as ExecutionContext;
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApiKeyGuard,
        {
          provide: ApiKeyService,
          useValue: {
            validateApiKey: jest.fn(),
          },
        },
        {
          provide: Reflector,
          useValue: {
            getAllAndOverride: jest.fn(),
          },
        },
      ],
    }).compile();

    guard = module.get<ApiKeyGuard>(ApiKeyGuard);
    apiKeyService = module.get(ApiKeyService) as jest.Mocked<ApiKeyService>;
    reflector = module.get(Reflector) as jest.Mocked<Reflector>;

    // Suppress logger output in tests
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(Logger.prototype, 'debug').mockImplementation();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('canActivate', () => {
    it('should allow access with valid API key', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);
      apiKeyService.validateApiKey.mockResolvedValue(mockTenant);

      const context = createMockExecutionContext(
        'Bearer bokka_validkey123456789012345678901234567890',
      );

      const result = await guard.canActivate(context);

      expect(result).toBe(true);
      expect(apiKeyService.validateApiKey).toHaveBeenCalledWith(
        'bokka_validkey123456789012345678901234567890',
      );

      const request = context.switchToHttp().getRequest();
      expect(request.tenant).toEqual(mockTenant);
    });

    it('should throw UnauthorizedException for missing Authorization header', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);

      const context = createMockExecutionContext();

      await expect(guard.canActivate(context)).rejects.toThrow(
        UnauthorizedException,
      );
      await expect(guard.canActivate(context)).rejects.toThrow(
        'Missing or malformed Authorization header',
      );
    });

    it('should throw UnauthorizedException for malformed Authorization header', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);

      const context = createMockExecutionContext('InvalidFormat');

      await expect(guard.canActivate(context)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should throw UnauthorizedException for missing Bearer prefix', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);

      const context = createMockExecutionContext(
        'bokka_key123456789012345678901234567890',
      );

      await expect(guard.canActivate(context)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should throw UnauthorizedException for wrong bearer type', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);

      const context = createMockExecutionContext(
        'Basic bokka_key123456789012345678901234567890',
      );

      await expect(guard.canActivate(context)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should throw UnauthorizedException for key without bokka_ prefix', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);

      const context = createMockExecutionContext(
        'Bearer invalid_key123456789012345678901234567890',
      );

      await expect(guard.canActivate(context)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should throw UnauthorizedException for invalid API key', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);
      apiKeyService.validateApiKey.mockResolvedValue(null);

      const context = createMockExecutionContext(
        'Bearer bokka_invalidkey123456789012345678901234567890',
      );

      await expect(guard.canActivate(context)).rejects.toThrow(
        UnauthorizedException,
      );
      await expect(guard.canActivate(context)).rejects.toThrow(
        'Invalid or inactive API key',
      );
    });

    it('should bypass authentication for public routes', async () => {
      reflector.getAllAndOverride.mockReturnValue(true);

      const context = createMockExecutionContext();

      const result = await guard.canActivate(context);

      expect(result).toBe(true);
      expect(apiKeyService.validateApiKey).not.toHaveBeenCalled();
    });

    it('should check @Public() decorator on handler and class', async () => {
      reflector.getAllAndOverride.mockReturnValue(true);

      const context = createMockExecutionContext();
      await guard.canActivate(context);

      expect(reflector.getAllAndOverride).toHaveBeenCalledWith(IS_PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);
    });

    it('should attach tenant to request object', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);
      apiKeyService.validateApiKey.mockResolvedValue(mockTenant);

      const context = createMockExecutionContext(
        'Bearer bokka_validkey123456789012345678901234567890',
      );

      await guard.canActivate(context);

      const request = context.switchToHttp().getRequest();
      expect(request.tenant).toEqual(mockTenant);
      expect(request.tenant?.id).toBe('tenant-123');
      expect(request.tenant?.name).toBe('Test Tenant');
    });

    it('should handle multiple Bearer tokens (use first)', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);

      const context = createMockExecutionContext(
        'Bearer bokka_key1 Bearer bokka_key2',
      );

      await expect(guard.canActivate(context)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should handle extra whitespace in Authorization header', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);
      apiKeyService.validateApiKey.mockResolvedValue(mockTenant);

      const context = createMockExecutionContext(
        '  Bearer   bokka_validkey123456789012345678901234567890  ',
      );

      // This should fail because of strict parsing
      await expect(guard.canActivate(context)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should handle case-sensitive Bearer token', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);

      const context = createMockExecutionContext(
        'bearer bokka_validkey123456789012345678901234567890',
      );

      await expect(guard.canActivate(context)).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('extractApiKeyFromHeader (private method)', () => {
    it('should extract API key from valid Authorization header', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);
      apiKeyService.validateApiKey.mockResolvedValue(mockTenant);

      const apiKey = 'bokka_testkey123456789012345678901234567890';
      const context = createMockExecutionContext(`Bearer ${apiKey}`);

      await guard.canActivate(context);

      expect(apiKeyService.validateApiKey).toHaveBeenCalledWith(apiKey);
    });

    it('should return null for missing Authorization header', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);

      const context = createMockExecutionContext();

      await expect(guard.canActivate(context)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(apiKeyService.validateApiKey).not.toHaveBeenCalled();
    });

    it('should return null for Authorization header with only Bearer', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);

      const context = createMockExecutionContext('Bearer');

      await expect(guard.canActivate(context)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should return null for empty Authorization header value', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);

      const context = createMockExecutionContext('');

      await expect(guard.canActivate(context)).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('Integration Scenarios', () => {
    it('should handle rapid successive requests', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);
      apiKeyService.validateApiKey.mockResolvedValue(mockTenant);

      const apiKey = 'bokka_testkey123456789012345678901234567890';

      const contexts = Array(100)
        .fill(null)
        .map(() => createMockExecutionContext(`Bearer ${apiKey}`));

      const results = await Promise.all(
        contexts.map((ctx) => guard.canActivate(ctx)),
      );

      expect(results).toHaveLength(100);
      expect(results.every((r) => r === true)).toBe(true);
      expect(apiKeyService.validateApiKey).toHaveBeenCalledTimes(100);
    });

    it('should handle alternating valid and invalid keys', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);
      apiKeyService.validateApiKey
        .mockResolvedValueOnce(mockTenant) // valid
        .mockResolvedValueOnce(null) // invalid
        .mockResolvedValueOnce(mockTenant) // valid
        .mockResolvedValueOnce(null); // invalid

      const validContext = createMockExecutionContext(
        'Bearer bokka_validkey123456789012345678901234567890',
      );
      const invalidContext = createMockExecutionContext(
        'Bearer bokka_invalidkey123456789012345678901234567890',
      );

      await expect(guard.canActivate(validContext)).resolves.toBe(true);
      await expect(guard.canActivate(invalidContext)).rejects.toThrow();
      await expect(guard.canActivate(validContext)).resolves.toBe(true);
      await expect(guard.canActivate(invalidContext)).rejects.toThrow();
    });

    it('should not leak tenant info between requests', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);

      const tenant1: Tenant = { ...mockTenant, id: 'tenant-1', name: 'Tenant 1' };
      const tenant2: Tenant = { ...mockTenant, id: 'tenant-2', name: 'Tenant 2' };

      apiKeyService.validateApiKey
        .mockResolvedValueOnce(tenant1)
        .mockResolvedValueOnce(tenant2);

      const context1 = createMockExecutionContext('Bearer bokka_key1');
      const context2 = createMockExecutionContext('Bearer bokka_key2');

      await guard.canActivate(context1);
      await guard.canActivate(context2);

      const request1 = context1.switchToHttp().getRequest();
      const request2 = context2.switchToHttp().getRequest();

      expect(request1.tenant?.id).toBe('tenant-1');
      expect(request2.tenant?.id).toBe('tenant-2');
    });
  });

  describe('Error Handling', () => {
    it('should handle API key service throwing an error', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);
      apiKeyService.validateApiKey.mockRejectedValue(
        new Error('Database connection failed'),
      );

      const context = createMockExecutionContext(
        'Bearer bokka_testkey123456789012345678901234567890',
      );

      // The guard should propagate the error or handle it gracefully
      await expect(guard.canActivate(context)).rejects.toThrow();
    });

    it('should provide clear error messages for common mistakes', async () => {
      reflector.getAllAndOverride.mockReturnValue(false);

      const testCases = [
        {
          header: undefined,
          expectedMessage: 'Missing or malformed Authorization header',
        },
        {
          header: 'bokka_key',
          expectedMessage: 'Missing or malformed Authorization header',
        },
        {
          header: 'Bearer invalid_key',
          expectedMessage: 'Missing or malformed Authorization header',
        },
      ];

      for (const { header, expectedMessage } of testCases) {
        const context = createMockExecutionContext(header!);
        await expect(guard.canActivate(context)).rejects.toThrow(expectedMessage);
      }
    });
  });

  describe('Public Routes', () => {
    it('should allow health check endpoints without authentication', async () => {
      reflector.getAllAndOverride.mockReturnValue(true);

      const context = createMockExecutionContext();

      const result = await guard.canActivate(context);

      expect(result).toBe(true);
      expect(apiKeyService.validateApiKey).not.toHaveBeenCalled();
    });

    it('should prioritize @Public() decorator over Authorization header', async () => {
      reflector.getAllAndOverride.mockReturnValue(true);

      const context = createMockExecutionContext('Bearer invalid_format');

      const result = await guard.canActivate(context);

      expect(result).toBe(true);
      expect(apiKeyService.validateApiKey).not.toHaveBeenCalled();
    });
  });
});
