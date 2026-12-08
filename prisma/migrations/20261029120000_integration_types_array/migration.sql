-- AlterTable
ALTER TABLE "integrations" ADD COLUMN "types" TEXT[];

UPDATE "integrations" SET "types" = ARRAY["type"];

ALTER TABLE "integrations" DROP COLUMN "type";
