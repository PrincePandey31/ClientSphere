import { prisma } from "../src/config/database.js";
import { hashPassword } from "../src/modules/auth/password.js";
import { randomBytes } from "node:crypto";
import type { UserRole } from "../src/generated/prisma/client.js";

const roles: [string, UserRole][] = [["admin", "CRM_ADMIN"], ["manager", "SALES_MANAGER"], ["sales", "SALES_REP"], ["marketing", "MARKETING"], ["support", "SUPPORT"]];
async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1"].includes(url.hostname) || url.port !== "55440" || url.pathname !== "/clientsphere") throw new Error("Demo seed only supports the local Phase 2 database.");
  const password = process.env.CLIENTSPHERE_DEMO_PASSWORD || randomBytes(18).toString("base64url");
  if (password.length < 12 || password.length > 128) throw new Error("Demo password must contain 12 to 128 characters.");
  const passwordHash = await hashPassword(password);
  await prisma.$transaction(async tx => {
    const org = await tx.organization.upsert({ where: { slug: "clientsphere-demo" }, create: { name: "ClientSphere Demo", slug: "clientsphere-demo" }, update: {} });
    const team = await tx.team.upsert({ where: { organizationId_name: { organizationId: org.id, name: "Sales" } }, create: { organizationId: org.id, name: "Sales" }, update: {} });
    for (const [label, role] of roles) {
      const email = `${label}@clientsphere.example`;
      const user = await tx.user.upsert({ where: { organizationId_emailNormalized: { organizationId: org.id, emailNormalized: email } }, create: { organizationId: org.id, email, emailNormalized: email, name: `Demo ${label}`, role, passwordHash }, update: { passwordHash, role, isActive: true } });
      await tx.authSession.updateMany({ where: { organizationId: org.id, userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      if (label === "manager" || label === "sales") await tx.teamMember.upsert({ where: { organizationId_teamId_userId: { organizationId: org.id, teamId: team.id, userId: user.id } }, create: { organizationId: org.id, teamId: team.id, userId: user.id }, update: {} });
    }
  });
  console.log("Organization: clientsphere-demo");
  for (const [label, role] of roles) console.log(`${label}@clientsphere.example - ${role}`);
  console.log(`Local demo password: ${password}`);
}
main().catch(err => { console.error("Demo seed failed", err instanceof Error ? err.message : "Unknown error"); process.exitCode = 1; }).finally(() => prisma.$disconnect());
