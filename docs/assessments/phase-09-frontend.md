# Phase 9 - CRM frontend

The Next.js workspace replaces the initial landing page and uses the existing versioned Express APIs. TanStack Query manages read state and invalidates cached data after mutations. Tailwind CSS and local styles provide the responsive layout. The login form uses Zod and the backend remains the source of truth for permissions and validation.

## Running locally

Start PostgreSQL and Redis with the existing Compose configuration. Start the Python service with scripts/phase07/run-python.ps1, the Express API with npm run dev:api and the frontend with npm run dev:web. Open http://localhost:3010. The default API address is http://localhost:5010, configured through NEXT_PUBLIC_API_URL in apps/frontend/.env.local. The backend FRONTEND_URL must match the actual browser origin.

## Features

- Login, logout, access-token renewal with a single in-flight refresh, role-specific menus. Tokens are held in memory, not localStorage; page reload requires login again.
- Sales metrics and revenue by currency, forecast horizon, lead status bars and priority references.
- Search, pagination, create, edit and delete leads/contacts/companies; contact-company profile and link management.
- Pipeline board with accessible stage selects, create opportunity, deal detail, collaborators and timeline.
- Activity logging for opportunities and task creation/status changes.
- CSV file preview, validation issues and explicit import confirmation. Uses file.text() to avoid PowerShell string serialization problems; includes explicit default scoring weights. Backend must still be working.

## Tests and evidence

Run npm run test -w @clientsphere/frontend, npm run typecheck -w @clientsphere/frontend and npm run build -w @clientsphere/frontend. Capture actual results and manually test admin, marketing and support accounts. Use synthetic data only. Test 401, 403, invalid input, stale record versions, Python outage, loading/empty states and narrow viewport. Capture screenshots only after actual testing.

## Limitations

Browser session persistence is intentionally omitted; refresh-token rotation is supported during an active page session. The sidebar is a UX filter, not authorization. Some write controls may be offered for read-visible records and the server may deny them. Opportunity editing/deletion, member management, team administration, custom pipeline configuration and assignment controls remain API-only. Selectable relationship/deal choices use the first 100 authorized records; larger sets require a paginated picker. AI assistant, Playwright browser coverage, and production proxy configuration are later phases. No fabricated dashboard records or mock revenue are included. No migration required.
