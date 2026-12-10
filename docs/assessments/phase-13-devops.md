# Phase 13 — Docker, CI/CD and API documentation

## Local stack

Run the installer, then `scripts/phase13/stack.ps1 -Action build`, `-Action up`, and `-Action smoke`. Run `-Action seed` only for synthetic demo use. The stack has its own credentials and database; original infrastructure volumes are not touched. `-Action down` stops the stack without removing volumes. Never use `down -v` on a persistent stack. Migration service exit 0 is expected. Do not run `prisma migrate reset`.

## CI and publishing

The workflow runs Linux regression checks using fresh isolated databases with the same names and localhost ports expected by existing tests, Python fixtures and Node/React checks, npm audit and pip-audit, then builds and smoke-tests the container stack including Playwright against the gateway with fresh synthetic accounts. Successful main pushes publish images to GHCR with the commit SHA, not a mutable latest tag. GitHub repository permission settings may block publishing; inspect the workflow logs. The workflow deliberately does not deploy to a live server.

## Staging and rollback

On a staging host, check out the matching commit and set `IMAGE_PREFIX=ghcr.io/<owner>/<repo>` and `IMAGE_TAG=<approved SHA>` in the ignored deployment environment. Authenticate to GHCR if private. Use `docker compose --env-file deploy/.env -f deploy/compose.yml pull` then `up -d --no-build --wait`. Back up the database before migration. To roll back code, select the previous known-good SHA and matching config, pull, restart, and smoke-test. If a migration is incompatible with old code, use a tested forward fix or restore to a separate database and verify before switching traffic. Never automatically reverse or reset migrations. HTTPS, host access controls, backup restore and monitoring are Phase 14 tasks.

## API documentation

`docs/api/openapi.json` lists route operations and selected request examples. Import it into Swagger Editor; Postman collection supports bearer tokens and login capture. The source Zod schemas are authoritative; full request and response contract detail and automated contract parity against the live repository remain pending. Python OpenAPI is available in development at port 8010 `/openapi.json`; it is not exposed by the gateway. AI tools and limitations are described in `docs/api/ai-tools.json`.

## Review gates

Set branch protection for main in GitHub settings: require pull request and successful regression/stack jobs, require review if a reviewer is available, disallow force-push and deletion. Repository owners must configure these settings; files alone cannot enforce them. Review migrations, authentication, prompt/agent changes and evaluation outcomes. Record changes to prompt `crm-assistant-v1`, embedding `hash-tokens-v1` from `logic.ts`, tool contracts and golden dataset; rollback by restoring the last reviewed commit and config. Mock AI is the default; no paid provider or real integration is required.

## Known limitations

Images use maintained major tags and Python dependencies follow the current requirements file, not a fully digest-pinned supply chain. CI security scanning covers language dependencies, not complete container CVE scanning. Local gateway is HTTP and loopback-only. No automatic staging deploy, alerting or cloud credentials are included. The worker heartbeat measures polling, not delivery latency. Code and docs are prepared from previously delivered phase files, not a verified snapshot of the user's current repository. Docker, CI, full integration and image publishing require actual execution evidence.
