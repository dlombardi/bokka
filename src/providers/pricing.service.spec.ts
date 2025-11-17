import { Test, TestingModule } from '@nestjs/testing';
import { PricingService } from './pricing.service';
import { PrismaService } from '../config/prisma.service';
import { ModelProvider } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';

describe('PricingService', () => {
  let service: PricingService;
  let prisma: {
    priceBookEntry: {
      findFirst: jest.Mock;
    };
  };

  const mockPriceEntry = {
    id: 'price-123',
    modelName: 'gpt-4-turbo-2024-04-09',
    provider: ModelProvider.OPENAI,
    inputCostPer1k: new Decimal('0.01'),
    outputCostPer1k: new Decimal('0.03'),
    effectiveFrom: new Date('2024-04-01'),
    effectiveUntil: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(async () => {
    const mockPrisma = {
      priceBookEntry: {
        findFirst: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PricingService,
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
      ],
    }).compile();

    // Suppress logger output in tests
    module.useLogger(false);

    service = module.get<PricingService>(PricingService);
    prisma = mockPrisma;
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('calculateCost', () => {
    it('should calculate cost correctly for prompt and completion tokens', async () => {
      (prisma.priceBookEntry.findFirst as jest.Mock).mockResolvedValueOnce(mockPriceEntry);

      const result = await service.calculateCost(
        'gpt-4-turbo-2024-04-09',
        ModelProvider.OPENAI,
        1000, // 1000 prompt tokens
        2000, // 2000 completion tokens
        new Date('2024-05-01'),
      );

      // Input cost: (1000 / 1000) * 0.01 = 0.01
      // Output cost: (2000 / 1000) * 0.03 = 0.06
      // Total cost: 0.01 + 0.06 = 0.07
      expect(result.costUsd.toString()).toBe('0.07');
      expect(result.inputCost.toString()).toBe('0.01');
      expect(result.outputCost.toString()).toBe('0.06');
      expect(result.priceBookEntryId).toBe('price-123');
    });

    it('should query price book with correct temporal filters', async () => {
      const executionTime = new Date('2024-05-15T10:30:00Z');
      (prisma.priceBookEntry.findFirst as jest.Mock).mockResolvedValueOnce(mockPriceEntry);

      await service.calculateCost(
        'gpt-4-turbo-2024-04-09',
        ModelProvider.OPENAI,
        100,
        200,
        executionTime,
      );

      expect(prisma.priceBookEntry.findFirst).toHaveBeenCalledWith({
        where: {
          modelName: 'gpt-4-turbo-2024-04-09',
          provider: ModelProvider.OPENAI,
          effectiveFrom: {
            lte: executionTime,
          },
          OR: [
            { effectiveUntil: null },
            {
              effectiveUntil: {
                gt: executionTime,
              },
            },
          ],
        },
        orderBy: {
          effectiveFrom: 'desc',
        },
      });
    });

    it('should use current date as default execution time', async () => {
      (prisma.priceBookEntry.findFirst as jest.Mock).mockResolvedValueOnce(mockPriceEntry);

      const beforeCall = new Date();
      await service.calculateCost(
        'gpt-4-turbo-2024-04-09',
        ModelProvider.OPENAI,
        100,
        200,
      );
      const afterCall = new Date();

      const callArgs = (prisma.priceBookEntry.findFirst as jest.Mock).mock.calls[0][0];
      const executionTime = callArgs.where.effectiveFrom.lte as Date;

      expect(executionTime.getTime()).toBeGreaterThanOrEqual(beforeCall.getTime());
      expect(executionTime.getTime()).toBeLessThanOrEqual(afterCall.getTime());
    });

    it('should handle fractional token counts correctly', async () => {
      (prisma.priceBookEntry.findFirst as jest.Mock).mockResolvedValueOnce(mockPriceEntry);

      const result = await service.calculateCost(
        'gpt-4-turbo-2024-04-09',
        ModelProvider.OPENAI,
        500, // 500 prompt tokens
        1500, // 1500 completion tokens
        new Date('2024-05-01'),
      );

      // Input cost: (500 / 1000) * 0.01 = 0.005
      // Output cost: (1500 / 1000) * 0.03 = 0.045
      // Total cost: 0.005 + 0.045 = 0.05
      expect(result.costUsd.toString()).toBe('0.05');
      expect(result.inputCost.toString()).toBe('0.005');
      expect(result.outputCost.toString()).toBe('0.045');
    });

    it('should handle zero tokens', async () => {
      (prisma.priceBookEntry.findFirst as jest.Mock).mockResolvedValueOnce(mockPriceEntry);

      const result = await service.calculateCost(
        'gpt-4-turbo-2024-04-09',
        ModelProvider.OPENAI,
        0,
        0,
        new Date('2024-05-01'),
      );

      expect(result.costUsd.toString()).toBe('0');
      expect(result.inputCost.toString()).toBe('0');
      expect(result.outputCost.toString()).toBe('0');
      expect(result.priceBookEntryId).toBe('price-123');
    });

    it('should handle prompt tokens only', async () => {
      (prisma.priceBookEntry.findFirst as jest.Mock).mockResolvedValueOnce(mockPriceEntry);

      const result = await service.calculateCost(
        'gpt-4-turbo-2024-04-09',
        ModelProvider.OPENAI,
        1000,
        0,
        new Date('2024-05-01'),
      );

      expect(result.costUsd.toString()).toBe('0.01');
      expect(result.inputCost.toString()).toBe('0.01');
      expect(result.outputCost.toString()).toBe('0');
    });

    it('should handle completion tokens only', async () => {
      (prisma.priceBookEntry.findFirst as jest.Mock).mockResolvedValueOnce(mockPriceEntry);

      const result = await service.calculateCost(
        'gpt-4-turbo-2024-04-09',
        ModelProvider.OPENAI,
        0,
        1000,
        new Date('2024-05-01'),
      );

      expect(result.costUsd.toString()).toBe('0.03');
      expect(result.inputCost.toString()).toBe('0');
      expect(result.outputCost.toString()).toBe('0.03');
    });

    it('should return zero cost when no price entry found', async () => {
      (prisma.priceBookEntry.findFirst as jest.Mock).mockResolvedValueOnce(null);

      const result = await service.calculateCost(
        'unknown-model',
        ModelProvider.OPENAI,
        1000,
        2000,
        new Date('2024-05-01'),
      );

      expect(result.costUsd.toString()).toBe('0');
      expect(result.inputCost.toString()).toBe('0');
      expect(result.outputCost.toString()).toBe('0');
      expect(result.priceBookEntryId).toBe('UNKNOWN');
    });

    it('should handle temporal pricing with effectiveUntil boundary', async () => {
      const priceEntryWithEnd = {
        ...mockPriceEntry,
        effectiveFrom: new Date('2024-04-01'),
        effectiveUntil: new Date('2024-05-01'),
      };

      (prisma.priceBookEntry.findFirst as jest.Mock).mockResolvedValueOnce(priceEntryWithEnd);

      const result = await service.calculateCost(
        'gpt-4-turbo-2024-04-09',
        ModelProvider.OPENAI,
        1000,
        1000,
        new Date('2024-04-15'), // Within range
      );

      expect(result.priceBookEntryId).toBe('price-123');
    });

    it('should select most recent price when multiple entries match', async () => {
      // The orderBy: { effectiveFrom: 'desc' } should ensure the most recent is selected
      (prisma.priceBookEntry.findFirst as jest.Mock).mockResolvedValueOnce(mockPriceEntry);

      await service.calculateCost(
        'gpt-4-turbo-2024-04-09',
        ModelProvider.OPENAI,
        1000,
        1000,
        new Date('2024-05-01'),
      );

      expect(prisma.priceBookEntry.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: {
            effectiveFrom: 'desc',
          },
        }),
      );
    });

    it('should handle large token counts without overflow', async () => {
      (prisma.priceBookEntry.findFirst as jest.Mock).mockResolvedValueOnce(mockPriceEntry);

      const result = await service.calculateCost(
        'gpt-4-turbo-2024-04-09',
        ModelProvider.OPENAI,
        1000000, // 1 million prompt tokens
        2000000, // 2 million completion tokens
        new Date('2024-05-01'),
      );

      // Input cost: (1000000 / 1000) * 0.01 = 10.00
      // Output cost: (2000000 / 1000) * 0.03 = 60.00
      // Total cost: 10.00 + 60.00 = 70.00
      expect(result.costUsd.toString()).toBe('70');
      expect(result.inputCost.toString()).toBe('10');
      expect(result.outputCost.toString()).toBe('60');
    });

    it('should maintain precision with Decimal type', async () => {
      const precisePrice = {
        ...mockPriceEntry,
        inputCostPer1k: new Decimal('0.0015'),
        outputCostPer1k: new Decimal('0.002'),
      };

      (prisma.priceBookEntry.findFirst as jest.Mock).mockResolvedValueOnce(precisePrice);

      const result = await service.calculateCost(
        'gpt-4-turbo-2024-04-09',
        ModelProvider.OPENAI,
        100,
        200,
        new Date('2024-05-01'),
      );

      // Input cost: (100 / 1000) * 0.0015 = 0.00015
      // Output cost: (200 / 1000) * 0.002 = 0.0004
      // Total cost: 0.00015 + 0.0004 = 0.00055
      expect(result.costUsd.toString()).toBe('0.00055');
    });
  });
});
