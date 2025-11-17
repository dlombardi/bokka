import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../config/prisma.service';
import { ModelProvider } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';

export interface CostCalculation {
  costUsd: Decimal;
  inputCost: Decimal;
  outputCost: Decimal;
  priceBookEntryId: string;
}

/**
 * Pricing Service
 *
 * Calculates costs for AI model usage based on token consumption
 * and temporal pricing data from the price_book_entries table.
 */
@Injectable()
export class PricingService {
  private readonly logger = new Logger(PricingService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Calculate cost for a model execution
   *
   * @param model - Model name (e.g., "gpt-4-turbo-2024-04-09")
   * @param provider - Model provider (e.g., OPENAI)
   * @param tokensPrompt - Number of input tokens
   * @param tokensCompletion - Number of output tokens
   * @param executionTime - When the execution occurred (for temporal pricing)
   * @returns Cost calculation with breakdown
   */
  async calculateCost(
    model: string,
    provider: ModelProvider,
    tokensPrompt: number,
    tokensCompletion: number,
    executionTime: Date = new Date(),
  ): Promise<CostCalculation> {
    this.logger.debug('Calculating cost', {
      model,
      provider,
      tokensPrompt,
      tokensCompletion,
      executionTime,
    });

    // Find the active price book entry for this model at the execution time
    const priceEntry = await this.prisma.priceBookEntry.findFirst({
      where: {
        modelName: model,
        provider,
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

    if (!priceEntry) {
      this.logger.warn('No price book entry found for model', {
        model,
        provider,
        executionTime,
      });

      // Return zero cost if no pricing found
      return {
        costUsd: new Decimal(0),
        inputCost: new Decimal(0),
        outputCost: new Decimal(0),
        priceBookEntryId: 'UNKNOWN',
      };
    }

    // Calculate costs based on per-1k-token pricing
    // Cost = (tokens / 1000) * price_per_1k
    const inputCost = new Decimal(tokensPrompt)
      .dividedBy(1000)
      .times(priceEntry.inputCostPer1k);

    const outputCost = new Decimal(tokensCompletion)
      .dividedBy(1000)
      .times(priceEntry.outputCostPer1k);

    const totalCost = inputCost.plus(outputCost);

    this.logger.debug('Cost calculation complete', {
      model,
      provider,
      tokensPrompt,
      tokensCompletion,
      inputCostPer1k: priceEntry.inputCostPer1k.toString(),
      outputCostPer1k: priceEntry.outputCostPer1k.toString(),
      inputCost: inputCost.toString(),
      outputCost: outputCost.toString(),
      totalCost: totalCost.toString(),
      priceBookEntryId: priceEntry.id,
    });

    return {
      costUsd: totalCost,
      inputCost,
      outputCost,
      priceBookEntryId: priceEntry.id,
    };
  }
}
