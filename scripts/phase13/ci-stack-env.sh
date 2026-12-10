#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
[[ ! -e deploy/.env ]] || { echo 'Refusing to overwrite deploy/.env'; exit 1; }
{
 echo 'GATEWAY_PORT=8091'; echo 'PUBLIC_ORIGIN=http://localhost:8091'
 for key in STACK_DB_PASSWORD STACK_REDIS_PASSWORD JWT_SECRET LEAD_PROCESSOR_TOKEN CRM_WEBHOOK_SECRET; do
   value=$(openssl rand -hex 32); echo "::add-mask::$value" >&2; echo "$key=$value"
 done
 echo 'AI_ENABLED=true'; echo 'AI_PROVIDER=mock'
} >deploy/.env
