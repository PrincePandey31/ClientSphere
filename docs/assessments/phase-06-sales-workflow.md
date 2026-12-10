# Phase 6 - Sales pipeline and activity workflow

This phase adds a separate Express router mounted before the Phase 5 CRM router. It uses the existing Prisma models, without changing the schema or existing data.

## Run

Start the local PostgreSQL and Redis containers, generate the Prisma client, then run `npm run typecheck -w @clientsphere/backend`. Use `scripts/phase06/test-isolated.ps1` from the project root to run workflow integration tests in a new temporary database. Start `npm run dev:api` for manual checks. All paths below are under `/api/v1/crm` and require an access token.

## API contracts

| Method | Path | Input |
| --- | --- | --- |
| POST | /pipelines | name, stages array (name, probability, kind) |
| PATCH | /pipelines/:id | name |
| PATCH | /pipelines/:id/stages/:stageId | name, probability |
| GET | /pipelines/:id/board | limit, offset per column |
| PATCH | /opportunities/:id/stage | stageId, version |
| GET | /opportunities/:id/members | limit, offset |
| PUT | /opportunities/:id/members/:userId | role: VIEWER or COLLABORATOR |
| DELETE | /opportunities/:id/members/:userId | no body |
| POST | /activities | kind, subject, optional body and occurredAt, exactly one target ID |
| GET | /activities | limit, offset, optional target ID |
| POST | /tasks | title, optional assigneeId, dueAt and one target ID |
| GET | /tasks | limit, offset, optional status and target ID |
| PATCH | /tasks/:id/status | expectedStatus, status |

Target fields are leadId, contactId, companyId and opportunityId. Timestamp inputs are ISO 8601 with timezone. List responses return records and pagination fields; the board returns columns. Membership changes return 204. Errors are 400 for invalid input, 401 for invalid authentication, 403 for disallowed roles, 404 for inaccessible records and 409 for conflicting changes.

## Design decisions

- CRM admins and sales managers configure pipelines. New pipelines have one WON and one LOST stage and at least one initial OPEN stage. Stage kind and position do not change after creation. Existing stage names and probabilities may be edited.
- Open deals may move between open stages or close. Closed deals cannot change stage. Opportunity versions guard against lost updates. Existing Phase 5 general edit operations remain available.
- Owners, administrators and authorized team managers can manage opportunity collaborators. Non-admins may only add members of the assigned opportunity team. Viewers cannot move a deal, collaborators can. Same-role repeated membership requests are no-ops.
- Activities are append-only, require exactly one writable CRM record, and remain visible only while the reader has access to the record.
- Tasks may be personal or attached to a record. Assignment checks the recipient's current record visibility. Task status changes use an expected-status check, with completed and cancelled states terminal. Tasks are not a scheduler.
- Sales roles only are allowed to use these new endpoints; marketing and support retain their earlier Phase 5 read access. Revisit this policy if the evaluator requires those roles to manage activities.
- Transactions use serializable isolation, and writes include audit events. Conflicts are surfaced to the caller rather than automatically retried. A failed write must not be treated as successful.

## Test evidence

The suite covers configuration, invalid transitions, concurrent moves, private boards, collaboration and revocation, activity targets, task assignment and terminal states, and audit events. Record the real test output under `docs/evidence/phase06`. No passing run is claimed by the package.

## Limitations

No frontend Kanban yet; no email/call delivery, automated reminders, background jobs, forecasting, stage reorder/delete, task editing/deletion, or AI capabilities. These API changes do not complete all mandatory assessment requirements on their own. The board uses per-column pagination and separate queries, not a snapshot across all columns.
