import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/config/database.js";

if (!/^\/clientsphere_p3_[a-f0-9]{12}$/.test(new URL(process.env.DATABASE_URL ?? "postgresql://localhost/invalid").pathname)) {
  throw new Error("Run relational tests through scripts/phase03/test-isolated.ps1.");
}

let a: string, b: string, u: string, v: string, outsider: string;
let contact: string, company: string, otherCompany: string, foreignCompany: string;
let pipeline: string, stage: string, alternateStage: string, deal: string;
let document: string, definition: string;

before(async () => {
  a = (await prisma.organization.create({ data: { name: "North", slug: "north" } })).id;
  b = (await prisma.organization.create({ data: { name: "South", slug: "south" } })).id;
  const makeUser = (organizationId: string, email: string) => prisma.user.create({ data: {
    organizationId, email, emailNormalized: email, name: email, role: "SALES_REP"
  } });
  u = (await makeUser(a, "rep@example.test")).id;
  v = (await makeUser(a, "second@example.test")).id;
  outsider = (await makeUser(b, "rep@example.test")).id;
  contact = (await prisma.contact.create({ data: { organizationId: a, ownerId: u, name: "Casey", email: "Casey@example.test", emailNormalized: "casey@example.test" } })).id;
  company = (await prisma.company.create({ data: { organizationId: a, ownerId: u, name: "Acme" } })).id;
  otherCompany = (await prisma.company.create({ data: { organizationId: a, ownerId: u, name: "Bravo" } })).id;
  foreignCompany = (await prisma.company.create({ data: { organizationId: b, ownerId: outsider, name: "Foreign" } })).id;
  pipeline = (await prisma.pipeline.create({ data: { organizationId: a, name: "Inbound" } })).id;
  const alternate = (await prisma.pipeline.create({ data: { organizationId: a, name: "Outbound" } })).id;
  stage = (await prisma.pipelineStage.create({ data: { organizationId: a, pipelineId: pipeline, name: "New", position: 0, probability: 10 } })).id;
  alternateStage = (await prisma.pipelineStage.create({ data: { organizationId: a, pipelineId: alternate, name: "New", position: 0, probability: 10 } })).id;
  deal = (await prisma.opportunity.create({ data: { organizationId: a, ownerId: u, pipelineId: pipeline, stageId: stage, title: "Annual contract", amount: 1000 } })).id;
  definition = (await prisma.customFieldDefinition.create({ data: { organizationId: a, entityKind: "CONTACT", key: "region", label: "Region", valueType: "TEXT" } })).id;
  document = (await prisma.knowledgeDocument.create({ data: { organizationId: a, sourceType: "CONTACT", sourceId: contact, title: "Synthetic note", contentHash: "fixture" } })).id;
});

after(async () => { await prisma.$disconnect(); });

const code = (expected: string) => (error: unknown) => typeof error === "object" && error !== null && "code" in error && error.code === expected;

test("contact belongs to multiple companies and duplicate links fail", async () => {
  for (const companyId of [company, otherCompany]) {
    await prisma.contactCompany.create({ data: { organizationId: a, contactId: contact, companyId } });
  }
  assert.equal(await prisma.contactCompany.count({ where: { organizationId: a, contactId: contact } }), 2);
  await assert.rejects(prisma.contactCompany.create({ data: { organizationId: a, contactId: contact, companyId: company } }), code("P2002"));
});

test("contact-company association rejects a foreign tenant", async () => {
  await assert.rejects(prisma.contactCompany.create({ data: { organizationId: a, contactId: contact, companyId: foreignCompany } }), code("P2003"));
});

test("opportunity supports two collaborators and rejects a foreign representative", async () => {
  for (const userId of [u, v]) await prisma.opportunityMember.create({ data: { organizationId: a, opportunityId: deal, userId } });
  assert.equal(await prisma.opportunityMember.count({ where: { organizationId: a, opportunityId: deal } }), 2);
  await assert.rejects(prisma.opportunityMember.create({ data: { organizationId: a, opportunityId: deal, userId: outsider } }), code("P2003"));
});

test("opportunity stage must belong to its selected pipeline", async () => {
  await assert.rejects(prisma.opportunity.update({ where: { id: deal }, data: { stageId: alternateStage } }), code("P2003"));
});

test("deduplication is organization scoped", async () => {
  await assert.rejects(prisma.contact.create({ data: { organizationId: a, ownerId: u, name: "Duplicate", email: "CASEY@example.test", emailNormalized: "casey@example.test" } }), code("P2002"));
  const independent = await prisma.contact.create({ data: { organizationId: b, ownerId: outsider, name: "Independent", email: "casey@example.test", emailNormalized: "casey@example.test" } });
  assert.equal(independent.organizationId, b);
});

test("record owner must belong to the same tenant", async () => {
  await assert.rejects(prisma.lead.create({ data: { organizationId: a, ownerId: outsider, name: "Invalid owner" } }), code("P2003"));
});

test("normalization check rejects inconsistent dedup keys", async () => {
  await assert.rejects(prisma.contact.create({ data: { organizationId: a, ownerId: u, name: "Bad key", email: "bad@example.test", emailNormalized: "different@example.test" } }), /Contact_email_normalized|check constraint/i);
});

test("custom fields allow one value per target and definition", async () => {
  const data = { organizationId: a, definitionId: definition, entityKind: "CONTACT" as const, contactId: contact, value: "Central" };
  await prisma.customFieldValue.create({ data });
  await assert.rejects(prisma.customFieldValue.create({ data }), code("P2002"));
  await assert.rejects(prisma.customFieldValue.create({ data: { organizationId: a, definitionId: definition, entityKind: "CONTACT", companyId: company, value: "Wrong" } }), /CustomFieldValue_kind_matches|check constraint/i);
});

test("activity must have exactly one target", async () => {
  await prisma.activity.create({ data: { organizationId: a, actorId: u, kind: "CALL", subject: "Intro", contactId: contact } });
  await assert.rejects(prisma.activity.create({ data: { organizationId: a, actorId: u, kind: "CALL", subject: "Ambiguous", contactId: contact, companyId: company } }), /Activity_target_count|check constraint/i);
});

test("knowledge chunks cannot link across tenants", async () => {
  await prisma.knowledgeChunk.create({ data: { organizationId: a, documentId: document, position: 0, content: "Synthetic CRM fixture" } });
  await assert.rejects(prisma.knowledgeChunk.create({ data: { organizationId: b, documentId: document, position: 1, content: "Invalid" } }), code("P2003"));
});

test("pgvector stores embeddings with explicit model and version", async () => {
  const chunk = await prisma.knowledgeChunk.create({ data: { organizationId: a, documentId: document, position: 2, content: "Vector fixture" } });
  const embedding = `[${Array.from({ length: 384 }, (_, i) => i === 0 ? 1 : 0).join(",")}]`;
  await prisma.$executeRaw`UPDATE "KnowledgeChunk" SET embedding = ${embedding}::vector, "embeddingModel" = 'fixture', "embeddingVersion" = 'v1' WHERE id = ${chunk.id}::uuid AND "organizationId" = ${a}::uuid`;
  const result = await prisma.$queryRaw<{ dimensions: number }[]>`SELECT vector_dims(embedding) AS dimensions FROM "KnowledgeChunk" WHERE id = ${chunk.id}::uuid AND "organizationId" = ${a}::uuid`;
  assert.equal(result[0]?.dimensions, 384);
});
