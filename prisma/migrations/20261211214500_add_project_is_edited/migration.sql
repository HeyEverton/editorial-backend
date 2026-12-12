-- AlterTable
ALTER TABLE `Project`
  ADD COLUMN `isEdited` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `editedAt` DATETIME(3) NULL;
