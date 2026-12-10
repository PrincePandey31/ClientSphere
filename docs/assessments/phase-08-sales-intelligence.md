# Phase 8 - Sales intelligence

Express owns the CRM records and authorization. It reads a repeatable-read snapshot of authorized records and sends only IDs, dates, amounts, statuses and scores to the internal FastAPI endpoint. Administrators see their organization; sales managers and representatives see owned, team-shared or collaborator opportunities and owned/team leads. Marketing and support cannot access this combined financial report. The service reuses the Phase 7 internal token, which must remain private. No migration is needed.

## Calculations

- Open value: sum of current open opportunity amounts by currency.
- Weighted open value: sum of open amount times stage probability / 100.
- Horizon forecast: weighted open opportunities with expected close between now and now + horizonDays, inclusive. Undated and overdue records are excluded from the horizon but included in open totals.
- Win rate: current won count / (won + lost) x 100; null if none. This is a snapshot ratio, not historical stage conversion.
- Average won cycle: mean days from creation to the matching recorded STAGE_WON audit event. Missing closure events are excluded, with sample count reported.
- Velocity: current open count x average won deal amount x win rate (fraction) / average won cycle days. Null when missing or zero cycle. This is a heuristic, not a guaranteed revenue rate.
- Priorities: top 20 active leads by stored completeness score, oldest creation first for ties, then ID. Scores are not probabilities.
- Monetary results are decimal strings rounded half-up to two decimal places; currencies are never summed together. The current CRM uses two decimal places for all supported currencies.

## API

GET /api/v1/crm/analytics/summary?horizonDays=30 (Bearer JWT; horizon 1 to 365). Internal POST /v1/analytics/summary uses X-Processor-Token. Responses include version, asOf, currency metrics, stage counts, lead status counts and priority IDs. No external customer data or credentials are sent. A request is bounded to 2000 visible opportunities, 2000 leads and 2000 closure events; excess returns 422 rather than truncating totals. The Python service allows four concurrent calculations per process and the backend has an eight-second HTTP timeout. Outages return 503; malformed successful responses return 502.

## Verification

Start the Phase 7 Python launcher, start the API, run `python -m pytest -v` from the service directory with the project virtual environment, and run `scripts/phase08/test-isolated.ps1` from the root. Use `python -m samples.benchmark_analytics` from the service directory to check a synthetic 2000-row forecast. Keep Python private in production. Record actual results rather than reporting expected tests as passed.

## Limitations

Current-stage snapshot, not historical period conversion or a revenue recognition system. Deleted records are not included. Closure times depend on the existing audit event history. No ML forecast, embeddings, LLM model or agent yet; AI/RAG and richer historical analytics are later work. Distributed rate limiting, precomputed large reports and production observability remain future work. This phase does not repair previously reported CSV import errors; verify Phase 7 separately.
