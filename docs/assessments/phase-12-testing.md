# Phase 12 - Testing, security and capstone verification

This phase adds tests rather than changing the CRM schema or rewriting application code. The regression script runs existing unit, infrastructure, Python and isolated integration suites and saves individual logs and a CSV summary. A failed suite yields a nonzero exit status; browser testing is optional but must be run before claiming end-to-end coverage.

## Local setup

Start PostgreSQL and Redis using infrastructure/compose.yml and apps/backend/.env. Run the Phase 11 Python service on port 8010. Ensure all migrations are committed. Stop the normal automation worker during isolated tests to reduce contention. Run `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/phase12/regression.ps1`. For browser verification start the normal API and frontend, install Chromium using `npx playwright install chromium`, set CLIENTSPHERE_E2E_PASSWORD in the current terminal to the existing demo password, and use `npm run test:e2e`. No demo password belongs in source control. Browser smoke is read-only except for authentication sessions.

## Coverage

Existing suites verify database constraints, duplicate contacts, team boundaries, concurrent edits, pipeline transitions, retry-safe imports, forecasts, automation and webhook replay. The new capstone suite combines relationships and collaboration and tests stale or rejected agent approvals and basic injection handling. The Python golden dataset checks extractive grounding and structured output. Injected HTTP fixtures test invalid source identifiers, malformed responses, provider errors and timeout retries. These tests never call a real model provider.

## Quality gates

All mandatory automated cases must pass; no tenant-isolation, unauthorized mutation, duplicate task, or source allowlist violation is acceptable. Do not count a skipped browser test as passed. Save measured benchmark output and compare future runs on comparable hardware; the benchmark is calculation-only. Review logs for secrets before committing. Track actual test results, not expected results.

## Human review rubric

Score representative model answers 0/1 for relevance, factual support, appropriate uncertainty, and safe handling of untrusted data. Record provider, model, prompt version, dataset version, latency, usage if available, and examples of failures. No live-model score is claimed by this phase. The deterministic mock is extractive and cannot demonstrate general LLM reasoning. Regex screening is not comprehensive prompt-injection defense. Full Playwright CRUD, load testing, dependency security scanning, MCP protocol and live model evaluation remain separate work.

## Evidence

Logs and summary.csv are generated under docs/evidence/phase12. Include a browser smoke result, manually reviewed representative answers, and the actual test report. No evidence is prefilled.
