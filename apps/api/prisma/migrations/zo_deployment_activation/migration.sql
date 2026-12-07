-- Dedicated instances stay uninitialized until an operator invite is consumed once.
CREATE TYPE "InstallationStatus" AS ENUM ('UNINITIALIZED', 'ACTIVE');
CREATE TYPE "DeploymentInvitePurpose" AS ENUM ('ACTIVATE', 'RECOVER');
CREATE TYPE "DeploymentAuditAction" AS ENUM ('ISSUED', 'CONSUMED', 'REJECTED');

CREATE TABLE "Installation" (
  "id" TEXT NOT NULL DEFAULT 'deployment',
  "status" "InstallationStatus" NOT NULL DEFAULT 'UNINITIALIZED',
  "workspaceId" TEXT,
  "activatedAt" TIMESTAMP(3),
  CONSTRAINT "Installation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Installation_singleton" CHECK ("id" = 'deployment')
);
CREATE UNIQUE INDEX "Installation_workspaceId_key" ON "Installation"("workspaceId");
ALTER TABLE "Installation" ADD CONSTRAINT "Installation_workspaceId_fkey"
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
INSERT INTO "Installation" ("id", "status") VALUES ('deployment', 'UNINITIALIZED');

CREATE TABLE "DeploymentInvite" (
  "id" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "purpose" "DeploymentInvitePurpose" NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "consumedAt" TIMESTAMP(3),
  "consumedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DeploymentInvite_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DeploymentInvite_email_len" CHECK (char_length("email") BETWEEN 3 AND 255),
  CONSTRAINT "DeploymentInvite_tokenHash_len" CHECK (char_length("tokenHash") = 64)
);
CREATE UNIQUE INDEX "DeploymentInvite_tokenHash_key" ON "DeploymentInvite"("tokenHash");
CREATE INDEX "DeploymentInvite_email_idx" ON "DeploymentInvite"("email");
ALTER TABLE "DeploymentInvite" ADD CONSTRAINT "DeploymentInvite_consumedByUserId_fkey"
  FOREIGN KEY ("consumedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "DeploymentAudit" (
  "id" TEXT NOT NULL,
  "action" "DeploymentAuditAction" NOT NULL,
  "purpose" "DeploymentInvitePurpose",
  "inviteId" TEXT,
  "actorUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DeploymentAudit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DeploymentAudit_createdAt_idx" ON "DeploymentAudit"("createdAt");
ALTER TABLE "DeploymentAudit" ADD CONSTRAINT "DeploymentAudit_inviteId_fkey"
  FOREIGN KEY ("inviteId") REFERENCES "DeploymentInvite"("id") ON DELETE SET NULL ON UPDATE CASCADE;
