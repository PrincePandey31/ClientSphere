# Phase 3 - CRM relational model

## Purpose

The database stores CRM data in PostgreSQL. Organizations are tenant boundaries. Users, teams, customer records, pipelines and activities reference records inside the same organization using composite foreign keys. ContactCompany and OpportunityMember are explicit join tables. The initial organizations table and Phase 2 migration history are preserved.

## Design

- A contact may link to several companies. A company may link to several contacts. Each pair is unique.
- Opportunities may have multiple representatives; repeated membership is rejected.
- A stage must belong to the opportunity's pipeline. Stage probabilities, lead scores and opportunity amounts have database checks.
- Email and domain deduplication is tenant-scoped. The normalized key must equal the lowercased, trimmed input; null keys are allowed for optional contact details. The API will handle input normalization and more advanced duplicate detection later.
- Activity records target exactly one CRM entity. Tasks may be independent or have one target. Custom fields reference one typed target and cannot have duplicate values for the same definition and target.
- Monetary values use Decimal rather than floating point. Currency is a three-letter uppercase code; conversion is not performed here.
- Audit logs support entity IDs, actor IDs, request IDs and metadata. Audit writes, redaction and append-only enforcement will be implemented at the service layer.
- Knowledge documents store source/version, scope, roles, team, retention and revocation metadata. Chunks inherit scope through their document. The optional pgvector column uses 384 dimensions for the planned embedding provider; changing dimensions requires a migration and re-indexing. Embedding generation, secure similarity retrieval and deletion filtering are not yet implemented.
- Record versions provide a foundation for optimistic concurrency checks; the API must actually compare and increment them in later phases.

Foreign keys protect associations, not read access. Phase 4 must enforce authenticated tenant/role/record access on every request. There is no database row-level security yet. Custom-field JSON values require application-level type validation. Password hashes are nullable until the authentication flow is introduced. Do not use real customer data in these development fixtures.

## Migration and verification

From the root, with Docker services running:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\phase03\migrate.ps1
npm run typecheck -w @clientsphere/backend
npm test
npm run test:infra -w @clientsphere/backend
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\phase03\test-isolated.ps1
```

The migration script creates a Prisma migration and adds CREATE EXTENSION vector and SQL CHECK constraints before applying it. It does not reset the database. Do not edit a migration once it has been applied. The isolated test script creates a unique temporary database on the local Phase 2 PostgreSQL container, applies existing migrations, runs tests, and attempts cleanup even if tests fail. Do not run the relational test command directly against the application database. Capture and inspect real test output for submission; no passing results are asserted in this document.

## Assessment coverage

This phase addresses the relational model portion of Assessment 03 and the relationship-integrity portion of the capstone. It supplies storage foundations for the AI-ready data model, not the complete AI retrieval extension. Authentication, sharing rules, ingestion, re-indexing, secure retrieval, and full concurrency tests belong to subsequent phases.
