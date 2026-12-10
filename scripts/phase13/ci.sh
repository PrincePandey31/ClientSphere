#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p docs/evidence/phase13
# Fresh CI runner only. These are synthetic isolated credentials.
export POSTGRES_USER=clientsphere POSTGRES_DB=clientsphere POSTGRES_PORT=55440 REDIS_PORT=56380
export POSTGRES_PASSWORD="$(openssl rand -hex 24)" JWT_SECRET="$(openssl rand -hex 32)" LEAD_PROCESSOR_TOKEN="$(openssl rand -hex 32)" CRM_WEBHOOK_SECRET="$(openssl rand -hex 32)"
for key in POSTGRES_PASSWORD JWT_SECRET LEAD_PROCESSOR_TOKEN CRM_WEBHOOK_SECRET; do echo "::add-mask::${!key}"; done
export DATABASE_URL="postgresql://clientsphere:${POSTGRES_PASSWORD}@127.0.0.1:55440/clientsphere"
export REDIS_URL=redis://127.0.0.1:56380 INTELLIGENCE_URL=http://127.0.0.1:8010 FRONTEND_URL=http://localhost:3010 AI_ENABLED=true AI_PROVIDER=mock NODE_ENV=test
compose=(docker compose -p clientsphere-ci -f infrastructure/compose.yml)
cleanup(){ if [[ -n "${py_pid:-}" ]]; then kill "$py_pid" 2>/dev/null || true; fi; "${compose[@]}" down -v >/dev/null 2>&1 || true; }
trap cleanup EXIT
"${compose[@]}" up -d --wait
npm ci --include=dev
python -m pip install -r services/sales-intelligence/requirements.txt
(cd services/sales-intelligence && python -m pytest -v && python -m samples.benchmark_analytics) | tee docs/evidence/phase13/python.txt
(cd services/sales-intelligence && exec python -m uvicorn app.main:app --host 127.0.0.1 --port 8010) >docs/evidence/phase13/python-service.txt 2>&1 &
py_pid=$!
for i in {1..30}; do if curl -fsS http://127.0.0.1:8010/health >/dev/null; then break; fi; sleep 1; done
curl -fsS http://127.0.0.1:8010/health >/dev/null
npm run db:generate -w @clientsphere/backend
npm run db:validate -w @clientsphere/backend
npm run db:deploy -w @clientsphere/backend
npm run typecheck | tee docs/evidence/phase13/typecheck.txt
npm test | tee docs/evidence/phase13/node-tests.txt
npm run test:infra -w @clientsphere/backend
for item in 3:relational 4:security 5:crm 6:workflow 7:imports 8:analytics 10:automation 11:extensions 12:capstone; do
 phase=${item%%:*}; suite=${item#*:}; db="clientsphere_p${phase}_$(openssl rand -hex 6)"
 "${compose[@]}" exec -T postgres psql -U clientsphere -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $db;"
 export DATABASE_URL="postgresql://clientsphere:${POSTGRES_PASSWORD}@127.0.0.1:55440/$db"
 npm run db:deploy -w @clientsphere/backend
 npm run "test:$suite" -w @clientsphere/backend | tee "docs/evidence/phase13/$suite.txt"
 "${compose[@]}" exec -T postgres psql -U clientsphere -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE $db WITH (FORCE);"
done
npm run build
