import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../config/prisma.service';
import { Tenant } from '@prisma/client';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';

/**
 * API Key Service
 *
 * Handles generation and validation of API keys for tenant authentication.
 *
 * Security Features:
 * - SHA-256 hashing for key storage
 * - Cryptographically secure random key generation
 * - Constant-time comparison for hash validation
 * - Never stores plaintext keys in database
 * - Tracks last usage for audit trail
 *
 * API Key Format: bokka_<base64url-encoded-32-bytes>
 * Example: bokka_dGVzdGluZ19rZXlfdGhpc19pc19yYW5kb20xMjM0NTY3ODkw
 */
@Injectable()
export class ApiKeyService {
  private readonly logger = new Logger(ApiKeyService.name);

  // API key format constants
  private readonly KEY_PREFIX = 'bokka_';
  private readonly KEY_BYTES_LENGTH = 32; // 32 bytes = 256 bits of entropy

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Generate a new API key
   *
   * Creates a cryptographically secure random API key and its SHA-256 hash.
   * The plaintext key is returned once and should be securely transmitted to the user.
   * Only the hash is stored in the database.
   *
   * @param tenantId - ID of the tenant this key belongs to
   * @param name - Optional human-readable name for the key
   * @param description - Optional description of the key's purpose
   * @returns Object containing the plaintext key (show once) and key hash (stored)
   */
  async generateApiKey(
    tenantId: string,
    name?: string,
    description?: string,
  ): Promise<{ plainKey: string; keyHash: string; keyId: string }> {
    // Generate cryptographically secure random bytes
    const randomBuffer = randomBytes(this.KEY_BYTES_LENGTH);

    // Convert to base64url (URL-safe, no padding)
    const base64url = randomBuffer
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=/g, '');

    // Create the full API key with prefix
    const plainKey = `${this.KEY_PREFIX}${base64url}`;

    // Generate SHA-256 hash of the plaintext key
    const keyHash = this.hashApiKey(plainKey);

    // Store the hashed key in the database
    const apiKey = await this.prisma.apiKey.create({
      data: {
        tenantId,
        keyHash,
        name,
        description,
        isActive: true,
      },
    });

    this.logger.log(
      `Generated new API key for tenant ${tenantId} (key ID: ${apiKey.id})`,
    );

    return {
      plainKey,
      keyHash,
      keyId: apiKey.id,
    };
  }

  /**
   * Validate an API key and return the associated tenant
   *
   * Security features:
   * - Uses constant-time comparison to prevent timing attacks
   * - Checks if key is active (not revoked)
   * - Checks if tenant is active
   * - Updates last_used_at timestamp for audit trail
   *
   * @param plainKey - The plaintext API key from the request
   * @returns Tenant object if valid, null if invalid
   */
  async validateApiKey(plainKey: string): Promise<Tenant | null> {
    try {
      // Validate key format
      if (!plainKey || !plainKey.startsWith(this.KEY_PREFIX)) {
        this.logger.warn('Invalid API key format (missing or wrong prefix)');
        return null;
      }

      // Hash the provided key
      const keyHash = this.hashApiKey(plainKey);

      // Look up the key in the database
      const apiKey = await this.prisma.apiKey.findUnique({
        where: { keyHash },
        include: { tenant: true },
      });

      // Key not found
      if (!apiKey) {
        this.logger.warn('API key not found in database');
        return null;
      }

      // Constant-time comparison of hashes (defense against timing attacks)
      const providedHashBuffer = Buffer.from(keyHash, 'hex');
      const storedHashBuffer = Buffer.from(apiKey.keyHash, 'hex');

      if (
        providedHashBuffer.length !== storedHashBuffer.length ||
        !timingSafeEqual(providedHashBuffer, storedHashBuffer)
      ) {
        this.logger.warn('API key hash mismatch');
        return null;
      }

      // Check if key is active
      if (!apiKey.isActive) {
        this.logger.warn(
          `API key ${apiKey.id} is inactive (revoked or disabled)`,
        );
        return null;
      }

      // Check if tenant is active
      if (!apiKey.tenant.isActive) {
        this.logger.warn(
          `Tenant ${apiKey.tenant.id} is inactive for API key ${apiKey.id}`,
        );
        return null;
      }

      // Update last used timestamp (async, don't wait for it)
      // This is a fire-and-forget operation to avoid slowing down the request
      this.updateLastUsedAt(apiKey.id).catch((error) => {
        this.logger.error(
          `Failed to update last_used_at for key ${apiKey.id}: ${error.message}`,
        );
      });

      this.logger.debug(
        `API key validated successfully for tenant: ${apiKey.tenant.id}`,
      );

      return apiKey.tenant;
    } catch (error) {
      const err = error as Error;
      this.logger.error(
        `Error validating API key: ${err.message}`,
        err.stack,
      );
      return null;
    }
  }

  /**
   * Revoke an API key (soft delete)
   *
   * Sets isActive to false rather than deleting the record.
   * This preserves the audit trail and prevents reuse of the key.
   *
   * @param keyId - The ID of the API key to revoke
   * @returns True if revoked successfully, false otherwise
   */
  async revokeApiKey(keyId: string): Promise<boolean> {
    try {
      await this.prisma.apiKey.update({
        where: { id: keyId },
        data: { isActive: false },
      });

      this.logger.log(`Revoked API key: ${keyId}`);
      return true;
    } catch (error) {
      const err = error as Error;
      this.logger.error(`Failed to revoke API key ${keyId}: ${err.message}`);
      return false;
    }
  }

  /**
   * List all API keys for a tenant
   *
   * Returns metadata about keys (never includes plaintext or hashes).
   * Useful for key management UIs.
   *
   * @param tenantId - The tenant ID
   * @param includeInactive - Whether to include revoked keys
   * @returns Array of API key metadata
   */
  async listApiKeys(
    tenantId: string,
    includeInactive = false,
  ): Promise<
    Array<{
      id: string;
      name: string | null;
      description: string | null;
      isActive: boolean;
      lastUsedAt: Date | null;
      createdAt: Date;
    }>
  > {
    const keys = await this.prisma.apiKey.findMany({
      where: {
        tenantId,
        ...(includeInactive ? {} : { isActive: true }),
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

    return keys;
  }

  /**
   * Hash an API key using SHA-256
   *
   * Returns a 64-character hex string (32 bytes * 2 hex chars per byte)
   *
   * @param plainKey - The plaintext API key
   * @returns SHA-256 hash as hex string
   */
  private hashApiKey(plainKey: string): string {
    return createHash('sha256').update(plainKey).digest('hex');
  }

  /**
   * Update the last_used_at timestamp for an API key
   *
   * This is called asynchronously after successful authentication
   * to avoid adding latency to the request.
   *
   * @param keyId - The API key ID
   */
  private async updateLastUsedAt(keyId: string): Promise<void> {
    await this.prisma.apiKey.update({
      where: { id: keyId },
      data: { lastUsedAt: new Date() },
    });
  }
}
