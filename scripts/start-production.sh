#!/usr/bin/env bash
set -euo pipefail

export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/home/vishnu/.nvm/versions/node/v22.23.1/bin"
SCRIPT_PATH="$(readlink -f "${BASH_SOURCE[0]}")"
DIR="$(dirname "$SCRIPT_PATH")"
if [ -f "$DIR/package.json" ]; then
  ROOT_DIR="$DIR"
else
  ROOT_DIR="$(cd "$DIR/.." && pwd)"
fi
cd "$ROOT_DIR"

# Stop any running instances first and verify clean ports
if [ -x "$ROOT_DIR/scripts/stop-production.sh" ]; then
  "$ROOT_DIR/scripts/stop-production.sh"
elif [ -x "$ROOT_DIR/stop-production.sh" ]; then
  "$ROOT_DIR/stop-production.sh"
else
  bash "$ROOT_DIR/scripts/stop-production.sh"
fi

STOREFRONT_BIN="$ROOT_DIR/apps/storefront/node_modules/.bin/next"
ADMIN_BIN="$ROOT_DIR/apps/admin/node_modules/.bin/vite"

if [ ! -x "$STOREFRONT_BIN" ] || [ ! -x "$ADMIN_BIN" ]; then
  echo "ERROR: Missing next/vite binaries. Ensure pnpm install && pnpm build ran." >&2
  exit 1
fi

# Ensure Docker database/mail dependencies are running and wait for PostgreSQL port 5433
if command -v docker >/dev/null 2>&1; then
  docker start tavistra-postgres tavistra-mailpit >/dev/null 2>&1 || true
fi
if command -v pg_isready >/dev/null 2>&1; then
  echo "Waiting for PostgreSQL on 127.0.0.1:5433..."
  PG_READY=0
  for _ in $(seq 1 30); do
    if pg_isready -h 127.0.0.1 -p 5433 >/dev/null 2>&1; then
      PG_READY=1
      echo "READY: PostgreSQL accepting connections on 127.0.0.1:5433"
      break
    fi
    sleep 1
  done
  if [ "$PG_READY" -ne 1 ]; then
    echo "WARNING: PostgreSQL did not respond on 127.0.0.1:5433 within 30s; proceeding to start apps anyway." >&2
  fi
fi

echo "Starting Tavistra Storefront on port 3001..."
(
  cd "$ROOT_DIR/apps/storefront"
  nohup "$STOREFRONT_BIN" start -p 3001 -H 0.0.0.0 > "$ROOT_DIR/storefront.log" 2>&1 < /dev/null &
  echo $! > "$ROOT_DIR/storefront.pid"
)

echo "Starting Tavistra Admin on port 3002 (proxying /api -> 127.0.0.1:3001)..."
(
  cd "$ROOT_DIR/apps/admin"
  nohup env VITE_API_TARGET="http://127.0.0.1:3001" "$ADMIN_BIN" preview --host 0.0.0.0 --port 3002 --strictPort > "$ROOT_DIR/admin.log" 2>&1 < /dev/null &
  echo $! > "$ROOT_DIR/admin.pid"
)

# Wait for both HTTP endpoints to respond cleanly
wait_for_port() {
  local port="$1"
  local name="$2"
  local url="http://127.0.0.1:${port}/"
  for _ in $(seq 1 30); do
    if curl -fsS -o /dev/null "$url" 2>/dev/null; then
      echo "READY: $name listening on port $port"
      return 0
    fi
    sleep 0.5
  done
  echo "ERROR: $name did not become ready on port $port. Check logs in $ROOT_DIR." >&2
  exit 1
}

wait_for_port 3001 "Tavistra Storefront"
wait_for_port 3002 "Tavistra Admin"

SF_PID="$(cat "$ROOT_DIR/storefront.pid")"
AD_PID="$(cat "$ROOT_DIR/admin.pid")"
if ! kill -0 "$SF_PID" 2>/dev/null || ! kill -0 "$AD_PID" 2>/dev/null; then
  echo "ERROR: Expected launched PID(s) (Storefront=$SF_PID, Admin=$AD_PID) are not running!" >&2
  exit 1
fi

# Verify Admin proxy to Storefront API returns valid JSON (not 404 HTML)
if curl -fsS "http://127.0.0.1:3002/api/admin/settings" | grep -q "maintenanceMode"; then
  echo "VERIFIED: Admin -> Storefront /api proxy healthy."
else
  echo "WARNING: Admin /api proxy check did not return expected JSON!" >&2
  exit 1
fi

echo "Storefront PID: $SF_PID, Admin PID: $AD_PID"
