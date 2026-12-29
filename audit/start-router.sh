#!/usr/bin/env bash
set -euo pipefail

/local/bin/router -f /local/config/docker_compose.audit.toml &
ROUTER_PID=$!

trap 'kill -TERM "$ROUTER_PID" 2>/dev/null || true; wait "$ROUTER_PID" 2>/dev/null || true' TERM INT

for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:8080/health >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

if [ -n "${STRIPE_SECRET_KEY:-}" ]; then
  ORG_RESP=$(curl -fsS -X POST http://127.0.0.1:8080/organization \
    -H "Content-Type: application/json" \
    -H "Authorization: admin-api-key=test_admin" \
    -d '{"organization_name":"audit_org"}')
  ORG_ID=$(printf '%s' "$ORG_RESP" | sed -n 's/.*"organization_id":"\([^"]*\)".*/\1/p')

  MERCH_RESP=$(curl -fsS -X POST http://127.0.0.1:8080/accounts \
    -H "Content-Type: application/json" \
    -H "Authorization: admin-api-key=test_admin" \
    -d "{\"merchant_id\":\"audit_merchant\",\"organization_id\":\"$ORG_ID\",\"merchant_name\":\"Audit Merchant\"}")
  PROF_ID=$(printf '%s' "$MERCH_RESP" | sed -n 's/.*"default_profile":"\([^"]*\)".*/\1/p')

  KEY_RESP=$(curl -fsS -X POST http://127.0.0.1:8080/api_keys/audit_merchant \
    -H "Content-Type: application/json" \
    -H "Authorization: admin-api-key=test_admin" \
    -d '{"name":"bootstrap_key","expiration":"2069-09-23T01:02:03.000Z"}')
  API_KEY=$(printf '%s' "$KEY_RESP" | sed -n 's/.*"api_key":"\([^"]*\)".*/\1/p')

  curl -fsS -X POST http://127.0.0.1:8080/account/audit_merchant/connectors \
    -H "Content-Type: application/json" \
    -H "api-key: $API_KEY" \
    -d "{\"connector_type\":\"payment_processor\",\"connector_name\":\"stripe\",\"profile_id\":\"$PROF_ID\",\"connector_account_details\":{\"auth_type\":\"HeaderKey\",\"api_key\":\"$STRIPE_SECRET_KEY\"},\"test_mode\":true,\"disabled\":false,\"payment_methods_enabled\":[{\"payment_method\":\"card\",\"payment_method_types\":[{\"payment_method_type\":\"credit\",\"card_networks\":[\"Visa\",\"Mastercard\"]},{\"payment_method_type\":\"debit\",\"card_networks\":[\"Visa\",\"Mastercard\"]}]}]}" >/dev/null
  touch /tmp/hyperswitch-ready
fi

wait "$ROUTER_PID"
