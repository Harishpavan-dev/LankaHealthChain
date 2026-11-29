import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/client/client';
export { PrismaClient };
export type { Prisma } from '../generated/client/client';
export function createPrismaClient(databaseUrl: string): PrismaClient {
  if (!databaseUrl) throw new Error('DATABASE_URL required');
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
}
