import { prisma } from './prisma.js';

async function columnExists(tableName: string, columnName: string): Promise<boolean> {
  const rows = await prisma.$queryRawUnsafe<Array<{ cnt: bigint | number }>>(
    `SELECT COUNT(*) AS cnt
       FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND COLUMN_NAME = ?`,
    tableName,
    columnName
  );
  return Number(rows?.[0]?.cnt || 0) > 0;
}

async function indexExists(tableName: string, indexName: string): Promise<boolean> {
  const rows = await prisma.$queryRawUnsafe<Array<{ cnt: bigint | number }>>(
    `SELECT COUNT(*) AS cnt
       FROM INFORMATION_SCHEMA.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND INDEX_NAME = ?`,
    tableName,
    indexName
  );
  return Number(rows?.[0]?.cnt || 0) > 0;
}

async function constraintExists(tableName: string, constraintName: string): Promise<boolean> {
  const rows = await prisma.$queryRawUnsafe<Array<{ cnt: bigint | number }>>(
    `SELECT COUNT(*) AS cnt
       FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND CONSTRAINT_NAME = ?`,
    tableName,
    constraintName
  );
  return Number(rows?.[0]?.cnt || 0) > 0;
}

/**
 * Sincronização estritamente ADITIVA das tabelas do RUNA no MySQL.
 *
 * Por segurança (especialmente em bancos compartilhados no Railway que hospedam
 * tabelas de outros sistemas), esta rotina NUNCA executa DROP TABLE nem DROP COLUMN
 * e atua exclusivamente sobre as tabelas do RUNA.
 */
export async function ensureRunaSchema(): Promise<void> {
  // 1. Criar tabela ClientBrandKit (Cofre de Clientes) se não existir
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS \`ClientBrandKit\` (
      \`id\` VARCHAR(191) NOT NULL,
      \`userId\` VARCHAR(191) NOT NULL,
      \`name\` VARCHAR(191) NOT NULL,
      \`niche\` VARCHAR(191) NOT NULL DEFAULT '',
      \`targetAudience\` TEXT NOT NULL,
      \`pains\` TEXT NOT NULL,
      \`desires\` TEXT NOT NULL,
      \`toneOfVoice\` VARCHAR(191) NOT NULL DEFAULT '',
      \`differential\` TEXT NOT NULL,
      \`preset\` VARCHAR(191) NOT NULL DEFAULT 'classic_gold',
      \`colorBackground\` VARCHAR(191) NOT NULL DEFAULT '#fffaf0',
      \`colorTitle\` VARCHAR(191) NOT NULL DEFAULT '#8a6d3b',
      \`colorText\` VARCHAR(191) NOT NULL DEFAULT '#1a1a1a',
      \`colorCard\` VARCHAR(191) NOT NULL DEFAULT '#ffffff',
      \`colorCardText\` VARCHAR(191) NOT NULL DEFAULT '#1a1a1a',
      \`colorCardAccent\` VARCHAR(191) NOT NULL DEFAULT '#8a6d3b',
      \`fontStyle\` VARCHAR(191) NOT NULL DEFAULT 'classic',
      \`fontTitle\` VARCHAR(191) NOT NULL DEFAULT 'playfair',
      \`fontBody\` VARCHAR(191) NOT NULL DEFAULT 'inter',
      \`backgroundPattern\` VARCHAR(191) NOT NULL DEFAULT 'pontinhos',
      \`watermarkImage\` LONGTEXT NULL,
      \`watermarkOpacity\` DOUBLE NOT NULL DEFAULT 0.12,
      \`watermarkGrayscale\` BOOLEAN NOT NULL DEFAULT true,
      \`socialMediaSignature\` VARCHAR(191) NULL,
      \`designerSignature\` VARCHAR(191) NULL,
      \`agencySignature\` VARCHAR(191) NULL,
      \`companyName\` VARCHAR(191) NULL,
      \`notes\` TEXT NULL,
      \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
      PRIMARY KEY (\`id\`),
      INDEX \`ClientBrandKit_userId_idx\` (\`userId\`)
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  `);

  // 2. Criar tabela ProjectSessionFeedback (Aprovação por Sessão) se não existir
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS \`ProjectSessionFeedback\` (
      \`id\` VARCHAR(191) NOT NULL,
      \`projectId\` VARCHAR(191) NOT NULL,
      \`sessionIndex\` INTEGER NOT NULL,
      \`status\` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
      \`comment\` TEXT NULL,
      \`reviewerName\` VARCHAR(191) NULL,
      \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
      UNIQUE INDEX \`ProjectSessionFeedback_projectId_sessionIndex_key\` (\`projectId\`, \`sessionIndex\`),
      PRIMARY KEY (\`id\`)
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  `);

  // 3. Adicionar novas colunas em Project de forma idempotente (sem DROP)
  const projectColumns: Array<{ name: string; definition: string }> = [
    { name: 'clientId', definition: 'VARCHAR(191) NULL' },
    { name: 'shareToken', definition: 'VARCHAR(191) NULL' },
    { name: 'shareEnabled', definition: 'BOOLEAN NOT NULL DEFAULT false' },
    { name: 'approvalStatus', definition: "VARCHAR(191) NOT NULL DEFAULT 'DRAFT'" },
    { name: 'approvalUpdatedAt', definition: 'DATETIME(3) NULL' },
  ];

  for (const col of projectColumns) {
    if (!(await columnExists('Project', col.name))) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE \`Project\` ADD COLUMN \`${col.name}\` ${col.definition}`
      );
      console.log(`[SCHEMA] Coluna Project.${col.name} adicionada.`);
    }
  }

  // 4. Garantir índice único Project_shareToken_key
  if (!(await indexExists('Project', 'Project_shareToken_key'))) {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE \`Project\` ADD UNIQUE INDEX \`Project_shareToken_key\` (\`shareToken\`)`
    );
    console.log('[SCHEMA] Índice Project_shareToken_key criado.');
  }

  // 5. Garantir FKs das novas tabelas/colunas de forma idempotente
  const foreignKeys: Array<{ table: string; name: string; sql: string }> = [
    {
      table: 'ClientBrandKit',
      name: 'ClientBrandKit_userId_fkey',
      sql: 'ALTER TABLE `ClientBrandKit` ADD CONSTRAINT `ClientBrandKit_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE',
    },
    {
      table: 'Project',
      name: 'Project_clientId_fkey',
      sql: 'ALTER TABLE `Project` ADD CONSTRAINT `Project_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `ClientBrandKit`(`id`) ON DELETE SET NULL ON UPDATE CASCADE',
    },
    {
      table: 'ProjectSessionFeedback',
      name: 'ProjectSessionFeedback_projectId_fkey',
      sql: 'ALTER TABLE `ProjectSessionFeedback` ADD CONSTRAINT `ProjectSessionFeedback_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE CASCADE ON UPDATE CASCADE',
    },
  ];

  for (const fk of foreignKeys) {
    if (!(await constraintExists(fk.table, fk.name))) {
      try {
        await prisma.$executeRawUnsafe(fk.sql);
        console.log(`[SCHEMA] Foreign key ${fk.name} criada.`);
      } catch (err: any) {
        console.warn(`[SCHEMA] Aviso ao criar FK ${fk.name}:`, err?.message || err);
      }
    }
  }
}
