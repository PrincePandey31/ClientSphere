# Phase 7 - Python lead processing

Express owns CRM records and authorization. FastAPI parses and normalizes only the uploaded batch and does not connect to PostgreSQL. The internal endpoint uses a separate shared secret in the local environment. The local launcher binds to loopback. Production must keep this service private and protect service-to-service traffic.

## Import contract

POST `/api/v1/crm/imports/leads` with an authenticated bearer token and JSON `{ "csv": "name,email,phone,source\n...", "mode": "preview" }`. `mode` defaults to preview. Commit requires explicit `mode: commit` and revalidates the same CSV. Supported roles are administrators, managers, sales representatives and marketing. Imported records belong to the current user and tenant. No tenant or owner ID is accepted in input.

`name` and `email` are required. `phone` and `source` are optional. Headers are case-insensitive. The import requires a valid normalized email so the existing organization/email unique index can prevent repeated imports. Phone normalization strips separators but does not infer country codes. The parser accepts up to 1,000 nonblank data records and 200,000 characters; malformed CSV is rejected. Issues refer to logical CSV record numbers (not physical line numbers for multiline fields). Invalid rows and repeated emails within a file are excluded. Preview checks the file only, not the existing database. Commit skips emails already present in the organization and returns aggregate counts, not existing record details. The database constraint also protects concurrent imports. A commit writes all accepted new rows and their audit entries in one transaction; a failed transaction can be retried without creating duplicate emails. Repeating a commit returns new counts, not the original response. Imports do not overwrite existing leads. There is no persisted job or preview session yet.

## Scoring and feature generation

Version `lead-v1` is a deterministic completeness score, not a trained conversion model. Default weights: name 15, email 35, phone 25, source 25. The optional `weights` object overrides these values (nonnegative integers, sum <= 100). Four binary features represent field availability in that order; the report contains factors and total score. A complete lead scores 100, one with name/email only scores 50. These features are a foundation for later classification; they do not include embeddings, retrieval or model inference. The sample dataset is synthetic, versioned as `samples/lead-v1.csv`, with duplicate and invalid rows. No real customer data should be uploaded to the demo.

## Run and test

From the root run `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/phase07/run-python.ps1` in one terminal. Start the API in another terminal using `npm run dev:api`. The token in `apps/backend/.env` is generated locally by the installer; never commit it. Python tests: from `services/sales-intelligence`, run the root virtual environment Python with `-m pytest -v`. Node integration tests: from the root run `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/phase07/test-isolated.ps1` while the processor and Docker infrastructure are running. The latter creates and cleans up a temporary local database. The Python tests include a correctness benchmark at the 1,000-row limit, not a latency SLA. Capture actual test output for the assessment.

## Failure handling and limitations

The Express service validates the processor response; failures or timeouts return a safe 503/502 without writing leads. This synchronous implementation supports manual retry of batches. Persistent asynchronous import checkpoints, explicit job IDs, provider throttling/retries, approved-text chunking and embeddings, review of potential phone/name matches, and AI classification are not implemented. Existing tenant email uniqueness can be inferred by submitting a candidate and observing commit counts; use only trusted CRM import roles. Further hardening, rate limits and distributed job handling belong to later phases.
