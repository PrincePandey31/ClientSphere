# Phase 4 - Authentication and authorization

The API uses scrypt for password hashing and HS256 JWTs signed using the server's secret. Access tokens expire after 15 minutes. A session has an absolute seven-day expiry, with random one-time refresh credentials stored only as SHA-256 hashes. Reusing an old credential revokes the session. Every authenticated request loads the current user, tenant and team memberships and checks session revocation. Login, logout, replay and user creation generate audit events without token or password content.

## Policy

- CRM admins can access their own organization's CRM records and audit history and create users.
- Managers can read and modify their team's records; representatives can read team records and modify their owned records.
- Opportunity collaborators can modify an accessible opportunity while viewers have read-only access unless they have independent ownership or manager rights.
- Marketing can manage accessible leads and read accessible contacts and companies; contact phone is omitted in its API response.
- Support can read accessible contacts and companies. Both marketing and support are denied opportunity access.
- All rules start with an organization check; absent or inaccessible records return 404.

The policy is implemented for reusable read/write checks. The contact and opportunity GET routes demonstrate enforcement. Full CRM CRUD, team assignment and sharing management endpoints are pending. User provisioning is admin-only; this is not open registration.

## Run locally

Run `scripts/phase04/migrate.ps1`, then `npm run db:seed:auth -w @clientsphere/backend`. The seed prints a generated demo password; rerunning rotates it and revokes existing demo sessions. The seed is for synthetic local data only. Do not capture its output in committed evidence. `npm run dev:api` starts the API.

## API

- POST /api/v1/auth/login: organization (slug), email, password
- POST /api/v1/auth/refresh: refreshToken
- GET /api/v1/auth/me: bearer token
- POST /api/v1/auth/logout: bearer token
- POST /api/v1/auth/register: admin bearer token, name, email, password, role
- GET /api/v1/crm/contacts/:id: bearer token
- GET /api/v1/crm/opportunities/:id: bearer token
- GET /api/v1/crm/audit?limit=25&offset=0: admin bearer token

Token responses are no-store. Use HTTPS for deployment; do not persist refresh tokens in browser localStorage. A browser-specific secure cookie/BFF strategy is deferred to frontend integration. Login/refresh throttling uses a process-local limiter for development, not a distributed production limit. Session cleanup, credential recovery, MFA, role management, and explicit record grants beyond existing team and opportunity membership are pending. AI retrieval authorization and injection tests belong to the AI phase; no model is exposed yet.

## Verification

Run `npm run typecheck -w @clientsphere/backend`, `npm test`, `npm run test:infra -w @clientsphere/backend` and `scripts/phase04/test-isolated.ps1`. The latter creates and drops a unique local test database, not the development database. Save actual test evidence after checking it for secrets. Do not mark tests as passed until they run successfully.
