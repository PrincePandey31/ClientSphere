# Phase 5 - CRM backend APIs

The Express API owns CRM business records. It uses the existing Phase 3 schema and Phase 4 authentication, so no new database migration is required. PostgreSQL remains the system of record. The CRM router is mounted before the Phase 4 protected read router; the auth and audit endpoints are preserved.

## API contract

All routes below are under `/api/v1/crm` and require a bearer access token. Successful JSON responses contain `success` and `data`; DELETE returns 204. Validation errors return 400, missing credentials 401, forbidden role 403, hidden/missing record 404, duplicate or stale writes 409. Use the response `X-Request-ID` to correlate audit events.

- `/leads`, `/contacts`, `/companies`, `/opportunities`: GET list, POST create.
- `/<resource>/:id`: GET detail, PATCH update, DELETE with `?version=0` (use current version).
- `/<resource>/:id/ownership`: administrator-only PATCH with `ownerId`, nullable `teamId`, `version`.
- `/contacts/:id/companies`: GET linked visible companies.
- `/contacts/:id/companies/:companyId`: PUT with optional `relationship`, DELETE to unlink.
- `/organization`: GET current organization, administrator-only PATCH name.
- `/teams`: GET visible teams, administrator-only POST name.
- `/teams/:id/members`: administrator-only GET; PUT/DELETE `/teams/:id/members/:userId` to add/remove.
- `/pipelines`: GET pipelines and ordered stages for users allowed to access opportunities.
- `/audit`: existing administrator-only Phase 4 endpoint.

Lists use `q` (name/title search, max 100 chars), `limit` (1-100, default 25), `offset` (0-100000, default 0). Lead lists also accept `status`. Results include `records`, `limit`, `offset`, `hasMore`. Pagination is deterministic but offset-based and may shift under concurrent inserts. The team member search uses member name. Pipeline stages are returned with their parent.

## Input examples

Lead create: `{"name":"Sample lead","email":"lead@example.test","source":"Demo"}`.
Contact create: `{"name":"Sample contact","email":"contact@example.test","jobTitle":"Engineer"}`.
Company create: `{"name":"Sample company","domain":"example.test","industry":"Technology"}`.
Opportunity create: `{"title":"Sample deal","amount":"25000.00","currency":"INR","pipelineId":"<uuid>","stageId":"<uuid>"}`. The stage must be an OPEN stage in the same pipeline and organization. Amount uses a decimal string. Optional related company/contact must be visible to the actor.
PATCH example: `{"name":"Updated contact","version":0}`. Read the new version from the response. Ownership cannot be supplied in a regular create or patch; new records belong to the actor. Optional teamId on creation must be in the tenant and visible to the actor. Only an administrator may reassign ownership. Reassignment requires an active eligible user and membership in the assigned team, if supplied. The administrator can create records in a team even without being a member. A team removal revokes team-based access but does not remove direct ownership.

## Design and limitations

The existing role policy is enforced in addition to database-scoped access predicates. Contacts redact phone numbers for marketing users, and opportunity reads/writes are limited to sales roles and administrators. Opportunities may be shared with collaborators/viewers; only owners, authorized team managers or admins may delete. Existing Phase 4 bearer/session validation is performed per request; team membership is a request-time snapshot. A simultaneous membership revocation may not invalidate a request already in flight. No model credentials or user passwords are returned by these endpoints.

Email/domain normalization and existing unique constraints prevent exact duplicates inside a tenant. All mutations run in serializable transactions and write minimal audit events in the same transaction. Record updates and deletions require a version, so concurrent updates return 409 rather than silently overwrite. Relationship PUT/DELETE can be repeated; simultaneous conflicts may require a retry. Restrictive foreign keys prevent deleting records referenced by activities, tasks or opportunities; association/custom-value cascades follow the Phase 3 schema. Physical deletion is used here, not an archival policy. Audit entries record actions, IDs and request correlation, not full before/after contents. POST creation without a natural deduplication key is not idempotent; do not blindly retry. The scope of audit and authorization remains educational and needs security review before handling real customer records.

Phase 6 will implement pipeline configuration, stage transitions, opportunity member management and activity/task workflows. Imports, automation, AI orchestration and API documentation are later phases. The seed creates a synthetic pipeline only; it does not replace existing stages. Full-text search, lifecycle/retention rules and production security hardening are not covered here.

## Verification

From the root: `npm run db:generate -w @clientsphere/backend`, `npm run typecheck -w @clientsphere/backend`, `npm test`, `npm run test:infra -w @clientsphere/backend`. Run `scripts/phase04/test-isolated.ps1` and `scripts/phase05/test-isolated.ps1` with PowerShell. Phase 5 tests create a uniquely named database, apply committed migrations and remove the temporary database. The test file rejects non-isolated database names. Evidence must be captured from actual local execution, not invented.
