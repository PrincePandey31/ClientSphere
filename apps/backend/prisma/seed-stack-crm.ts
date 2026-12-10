import { prisma } from "../src/config/database.js";

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (process.env.CLIENTSPHERE_STACK_DEMO !== "1" || url.hostname !== "postgres" || url.port !== "5432" || url.pathname !== "/clientsphere_stack") throw new Error("Explicit isolated stack demo opt-in required.");
  await prisma.$transaction(async tx => {
    const org = await tx.organization.findUnique({ where: { slug: "clientsphere-demo" } });
    if (!org) throw new Error("Run Phase 4 demo seed first");
    const pipeline = await tx.pipeline.upsert({ where: { organizationId_name: { organizationId: org.id, name: "Demo Sales" } }, create: { organizationId: org.id, name: "Demo Sales" }, update: {} });
    if (await tx.pipelineStage.count({ where: { organizationId: org.id, pipelineId: pipeline.id } })) return;
    await tx.pipelineStage.createMany({ data: [
      { organizationId: org.id, pipelineId: pipeline.id, name: "New", position: 0, probability: 10, kind: "OPEN" },
      { organizationId: org.id, pipelineId: pipeline.id, name: "Qualified", position: 1, probability: 40, kind: "OPEN" },
      { organizationId: org.id, pipelineId: pipeline.id, name: "Proposal", position: 2, probability: 70, kind: "OPEN" },
      { organizationId: org.id, pipelineId: pipeline.id, name: "Won", position: 3, probability: 100, kind: "WON" },
      { organizationId: org.id, pipelineId: pipeline.id, name: "Lost", position: 4, probability: 0, kind: "LOST" }
    ] });
  }, { isolationLevel: "Serializable" });
  console.log("Demo Sales pipeline available");
}
main().catch(() => { console.error("Demo pipeline seed failed. Check local configuration and Phase 4 demo organization."); process.exitCode = 1; }).finally(() => prisma.$disconnect());
