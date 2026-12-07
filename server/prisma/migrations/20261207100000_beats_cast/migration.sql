-- AlterTable
ALTER TABLE "Character" ADD COLUMN     "contactId" TEXT;

-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "category" TEXT NOT NULL DEFAULT 'CREW',
ADD COLUMN     "notes" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "actsJson" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "Beat" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "color" TEXT NOT NULL DEFAULT 'copper',
    "page" INTEGER,
    "span" INTEGER NOT NULL DEFAULT 1,
    "order" INTEGER NOT NULL,
    "documentId" TEXT,
    "blockId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Beat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Beat_projectId_order_idx" ON "Beat"("projectId", "order");

-- AddForeignKey
ALTER TABLE "Character" ADD CONSTRAINT "Character_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Beat" ADD CONSTRAINT "Beat_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- People already written on characters become Cast entries, so nothing has to be typed again.
INSERT INTO "Contact" ("id", "projectId", "userId", "name", "department", "role", "phone", "email", "category", "notes")
SELECT 'cast_' || md5(c."projectId" || '|' || c."actorName"), c."projectId", max(c."actorUserId"), c."actorName", 'Actor', '', max(c."phone"), max(c."email"), 'CAST', ''
FROM "Character" c
WHERE c."actorName" <> ''
GROUP BY c."projectId", c."actorName";

UPDATE "Character" SET "contactId" = 'cast_' || md5("projectId" || '|' || "actorName") WHERE "actorName" <> '';
