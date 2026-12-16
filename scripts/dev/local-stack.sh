#!/usr/bin/env bash
# Starts a throwaway local "Supabase" for end-to-end tests:
# Postgres (with shim + migrations) → PostgREST → gateway on :54321.
# Usage: scripts/dev/local-stack.sh start|stop|env
# Needs Postgres 15+ binaries and a PostgREST binary (POSTGREST_BIN).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIR="${LOCAL_STACK_DIR:-$ROOT/.local-stack}"
PGPORT=54329; PGRST_PORT=54322
PGBIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
RUNAS=""; [ "$(id -u)" = 0 ] && RUNAS="runuser -u postgres --"
SECRET="$(node -e 'import("'"$ROOT"'/scripts/dev/jwt.mjs").then(m=>process.stdout.write(m.LOCAL_JWT_SECRET))')"

case "${1:-}" in
start)
  "$0" stop >/dev/null 2>&1 || true
  rm -rf "$DIR"; mkdir -p "$DIR"; [ -n "$RUNAS" ] && chown postgres "$DIR"
  $RUNAS "$PGBIN/initdb" -D "$DIR/data" -U postgres -A trust >/dev/null
  $RUNAS "$PGBIN/pg_ctl" -D "$DIR/data" -o "-p $PGPORT -k $DIR -c listen_addresses=127.0.0.1" -l "$DIR/pg.log" -w start >/dev/null
  PSQL=(psql -h 127.0.0.1 -p "$PGPORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -q -X)
  "${PSQL[@]}" -f "$ROOT/supabase/tests/supabase_shim.sql"
  for f in "$ROOT"/supabase/migrations/*.sql; do "${PSQL[@]}" -f "$f"; done
  cat > "$DIR/postgrest.conf" <<CONF
db-uri = "postgres://authenticator@127.0.0.1:$PGPORT/postgres"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "$SECRET"
server-port = $PGRST_PORT
server-host = "127.0.0.1"
CONF
  nohup "${POSTGREST_BIN:-postgrest}" "$DIR/postgrest.conf" > "$DIR/postgrest.log" 2>&1 & echo $! > "$DIR/postgrest.pid"
  nohup node "$ROOT/scripts/dev/fake-supabase.mjs" > "$DIR/gateway.log" 2>&1 & echo $! > "$DIR/gateway.pid"
  for i in $(seq 1 50); do curl -sf "http://127.0.0.1:54321/rest/v1/" >/dev/null 2>&1 && break; sleep 0.2; done
  echo "local stack up: http://127.0.0.1:54321"
  ;;
stop)
  for p in postgrest gateway; do [ -f "$DIR/$p.pid" ] && kill "$(cat "$DIR/$p.pid")" 2>/dev/null || true; done
  [ -d "$DIR/data" ] && $RUNAS "$PGBIN/pg_ctl" -D "$DIR/data" -m fast stop >/dev/null 2>&1 || true
  echo "local stack stopped"
  ;;
env)
  node -e '
    import("'"$ROOT"'/scripts/dev/jwt.mjs").then(({ sign }) => {
      console.log("NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321");
      console.log("NEXT_PUBLIC_SUPABASE_ANON_KEY=" + sign({ role: "anon" }));
      console.log("SUPABASE_SERVICE_ROLE_KEY=" + sign({ role: "service_role" }));
    });'
  ;;
*) echo "usage: $0 start|stop|env"; exit 1 ;;
esac
