import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * Default limits for every interactive transaction (`$transaction(async (tx) => ...)`).
 * Prisma's own default (5 s to run, 2 s to get a connection) is too short for the delivery and
 * return transactions on a busy or cold server: the delivery that creates the COD record was seen
 * to take just over 5 s, so the COD was not created and had to be retried by hand (FIN-0042 stored
 * the failure). A transaction can still pass its own, shorter or longer, options.
 */
export const TRANSACTION_DEFAULTS = { maxWait: 10_000, timeout: 20_000 } as const;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super({
      log: process.env.NODE_ENV === 'production' ? ['error'] : ['warn', 'error'],
      transactionOptions: TRANSACTION_DEFAULTS,
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
