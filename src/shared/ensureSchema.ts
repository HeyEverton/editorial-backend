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
      \`whatsapp\` VARCHAR(191) NULL,
      \`brandVoiceSamples\` LONGTEXT NULL,
      \`brandVoiceForbidden\` TEXT NULL,
      \`brandVoiceDna\` TEXT NULL,
      \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
      PRIMARY KEY (\`id\`),
      INDEX \`ClientBrandKit_userId_idx\` (\`userId\`)
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  `);

  // 2. Criar tabela ProjectSessionFeedback (Aprovação e Produção por Sessão) se não existir
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS \`ProjectSessionFeedback\` (
      \`id\` VARCHAR(191) NOT NULL,
      \`projectId\` VARCHAR(191) NOT NULL,
      \`sessionIndex\` INTEGER NOT NULL,
      \`status\` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
      \`comment\` TEXT NULL,
      \`reviewerName\` VARCHAR(191) NULL,
      \`productionStatus\` VARCHAR(191) NOT NULL DEFAULT 'TODO',
      \`rawAssetUrl\` TEXT NULL,
      \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
      UNIQUE INDEX \`ProjectSessionFeedback_projectId_sessionIndex_key\` (\`projectId\`, \`sessionIndex\`),
      PRIMARY KEY (\`id\`)
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  `);

  // 3. Criar tabela ClientBriefing (Portal de Briefing & Check-in Mensal) se não existir
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS \`ClientBriefing\` (
      \`id\` VARCHAR(191) NOT NULL,
      \`userId\` VARCHAR(191) NOT NULL,
      \`clientId\` VARCHAR(191) NULL,
      \`token\` VARCHAR(191) NOT NULL,
      \`type\` VARCHAR(191) NOT NULL DEFAULT 'ONBOARDING',
      \`status\` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
      \`title\` VARCHAR(191) NOT NULL,
      \`responses\` JSON NULL,
      \`audioTranscript\` LONGTEXT NULL,
      \`submittedByName\` VARCHAR(191) NULL,
      \`submittedAt\` DATETIME(3) NULL,
      \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
      UNIQUE INDEX \`ClientBriefing_token_key\` (\`token\`),
      INDEX \`ClientBriefing_userId_idx\` (\`userId\`),
      INDEX \`ClientBriefing_clientId_idx\` (\`clientId\`),
      PRIMARY KEY (\`id\`)
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  `);

  // 4. Adicionar novas colunas em tabelas existentes de forma idempotente (sem DROP)
  const additiveColumns: Array<{ table: string; name: string; definition: string }> = [
    // User (WhatsApp Evolution API)
    { table: 'User', name: 'whatsappApiUrl', definition: 'VARCHAR(191) NULL' },
    { table: 'User', name: 'whatsappApiKey', definition: 'VARCHAR(191) NULL' },
    { table: 'User', name: 'whatsappInstance', definition: 'VARCHAR(191) NULL' },
    { table: 'User', name: 'whatsappNotifyPhone', definition: 'VARCHAR(191) NULL' },

    // ClientBrandKit (WhatsApp + Brand Voice DNA)
    { table: 'ClientBrandKit', name: 'whatsapp', definition: 'VARCHAR(191) NULL' },
    { table: 'ClientBrandKit', name: 'brandVoiceSamples', definition: 'LONGTEXT NULL' },
    { table: 'ClientBrandKit', name: 'brandVoiceForbidden', definition: 'TEXT NULL' },
    { table: 'ClientBrandKit', name: 'brandVoiceDna', definition: 'TEXT NULL' },

    // Project (Cofre, Aprovação, Proposta Interativa e Handoff de Produção)
    { table: 'Project', name: 'clientId', definition: 'VARCHAR(191) NULL' },
    { table: 'Project', name: 'shareToken', definition: 'VARCHAR(191) NULL' },
    { table: 'Project', name: 'shareEnabled', definition: 'BOOLEAN NOT NULL DEFAULT false' },
    { table: 'Project', name: 'approvalStatus', definition: "VARCHAR(191) NOT NULL DEFAULT 'DRAFT'" },
    { table: 'Project', name: 'approvalUpdatedAt', definition: 'DATETIME(3) NULL' },
    { table: 'Project', name: 'proposalToken', definition: 'VARCHAR(191) NULL' },
    { table: 'Project', name: 'proposalEnabled', definition: 'BOOLEAN NOT NULL DEFAULT false' },
    { table: 'Project', name: 'proposalStatus', definition: "VARCHAR(191) NOT NULL DEFAULT 'DRAFT'" },
    { table: 'Project', name: 'proposalPackages', definition: 'JSON NULL' },
    { table: 'Project', name: 'proposalAcceptedPackage', definition: 'VARCHAR(191) NULL' },
    { table: 'Project', name: 'proposalAcceptedBy', definition: 'VARCHAR(191) NULL' },
    { table: 'Project', name: 'proposalAcceptedAt', definition: 'DATETIME(3) NULL' },
    { table: 'Project', name: 'proposalViewsCount', definition: 'INTEGER NOT NULL DEFAULT 0' },
    { table: 'Project', name: 'proposalTotalSeconds', definition: 'INTEGER NOT NULL DEFAULT 0' },
    { table: 'Project', name: 'proposalLastViewedAt', definition: 'DATETIME(3) NULL' },
    { table: 'Project', name: 'productionToken', definition: 'VARCHAR(191) NULL' },
    { table: 'Project', name: 'productionEnabled', definition: 'BOOLEAN NOT NULL DEFAULT false' },
    { table: 'Project', name: 'isEdited', definition: 'BOOLEAN NOT NULL DEFAULT false' },
    { table: 'Project', name: 'editedAt', definition: 'DATETIME(3) NULL' },

    // ProjectSessionFeedback (Status de Produção & Link de Brutos)
    { table: 'ProjectSessionFeedback', name: 'productionStatus', definition: "VARCHAR(191) NOT NULL DEFAULT 'TODO'" },
    { table: 'ProjectSessionFeedback', name: 'rawAssetUrl', definition: 'TEXT NULL' },
  ];

  for (const col of additiveColumns) {
    if (!(await columnExists(col.table, col.name))) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE \`${col.table}\` ADD COLUMN \`${col.name}\` ${col.definition}`
      );
      console.log(`[SCHEMA] Coluna ${col.table}.${col.name} adicionada.`);
    }
  }

  // Garantir que Project.isEdited nunca tenha NULL em registros antigos (ex: se criada manualmente como nullable)
  try {
    if (await columnExists('Project', 'isEdited')) {
      await prisma.$executeRawUnsafe(`UPDATE \`Project\` SET \`isEdited\` = 0 WHERE \`isEdited\` IS NULL`);
      await prisma.$executeRawUnsafe(
        `ALTER TABLE \`Project\` MODIFY COLUMN \`isEdited\` BOOLEAN NOT NULL DEFAULT false`
      );
    }
  } catch (err: any) {
    console.warn('[SCHEMA] Aviso ao normalizar Project.isEdited:', err?.message || err);
  }

  // 5. Garantir índices únicos de forma idempotente
  const uniqueIndexes: Array<{ table: string; name: string; column: string }> = [
    { table: 'Project', name: 'Project_shareToken_key', column: 'shareToken' },
    { table: 'Project', name: 'Project_proposalToken_key', column: 'proposalToken' },
    { table: 'Project', name: 'Project_productionToken_key', column: 'productionToken' },
    { table: 'ClientBriefing', name: 'ClientBriefing_token_key', column: 'token' },
  ];

  for (const idx of uniqueIndexes) {
    if (!(await indexExists(idx.table, idx.name))) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE \`${idx.table}\` ADD UNIQUE INDEX \`${idx.name}\` (\`${idx.column}\`)`
      );
      console.log(`[SCHEMA] Índice ${idx.name} criado.`);
    }
  }

  // 6. Garantir FKs das novas tabelas/colunas de forma idempotente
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
    {
      table: 'ClientBriefing',
      name: 'ClientBriefing_userId_fkey',
      sql: 'ALTER TABLE `ClientBriefing` ADD CONSTRAINT `ClientBriefing_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE',
    },
    {
      table: 'ClientBriefing',
      name: 'ClientBriefing_clientId_fkey',
      sql: 'ALTER TABLE `ClientBriefing` ADD CONSTRAINT `ClientBriefing_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `ClientBrandKit`(`id`) ON DELETE SET NULL ON UPDATE CASCADE',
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

  // 6. Criar tabela TelescopeEntry (Persistência do Runa Telescope entre deploys)
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS \`TelescopeEntry\` (
      \`id\` VARCHAR(64) NOT NULL,
      \`type\` VARCHAR(32) NOT NULL,
      \`payload\` JSON NOT NULL,
      \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      PRIMARY KEY (\`id\`),
      INDEX \`TelescopeEntry_type_createdAt_idx\` (\`type\`, \`createdAt\`),
      INDEX \`TelescopeEntry_createdAt_idx\` (\`createdAt\`)
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  `);
}
