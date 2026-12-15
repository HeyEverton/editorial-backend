import { PrismaClient } from '@prisma/client';
import { recordQuery } from '../domains/observability/telescope.service.js';

function createPrismaClient() {
  const base = new PrismaClient({ log: ['error', 'warn'] });
  return base.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (model === 'TelescopeEntry') {
            return query(args);
          }
          const start = process.hrtime.bigint();
          try {
            const result = await query(args);
            const durationMs = Math.round(Number(process.hrtime.bigint() - start) / 1_000_000);
            recordQuery({
              model: model || 'raw',
              action: operation,
              durationMs,
              status: 'ok',
            });
            return result;
          } catch (err: any) {
            const durationMs = Math.round(Number(process.hrtime.bigint() - start) / 1_000_000);
            recordQuery({
              model: model || 'raw',
              action: operation,
              durationMs,
              status: 'error',
              error: err?.message || String(err),
            });
            throw err;
          }
        },
      },
    },
  });
}

type ExtendedPrismaClient = ReturnType<typeof createPrismaClient>;

const globalForPrisma = globalThis as unknown as { prisma?: ExtendedPrismaClient };

export const prisma: ExtendedPrismaClient = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}
