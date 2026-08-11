#!/usr/bin/env bash
# Maakt een dump van de Supabase database naar backups/<timestamp>/.
#
# Gebruik:
#   npm run db:dump:mac
#   npm run db:dump:mac -- --schema-only
#   npm run db:dump:mac -- --db-url "postgresql://..."
#
# Verbinding komt uit .env, bij voorkeur als losse velden (geen URL-encoding
# nodig): SUPABASE_DB_HOST en SUPABASE_DB_PASSWORD, optioneel _USER, _NAME,
# _PORT. Als alternatief SUPABASE_DB_URL als volledige connection string.
# Host en URI staan in Supabase onder Project Settings > Database.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

DB_URL=""
MODE="all"

while [ $# -gt 0 ]; do
  case "$1" in
    --db-url)
      DB_URL="${2:-}"
      shift 2
      ;;
    --schema-only)
      MODE="schema"
      shift
      ;;
    --data-only)
      MODE="data"
      shift
      ;;
    -h|--help)
      sed -n '2,10p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Onbekende optie: $1" >&2
      echo "Gebruik: $0 [--db-url <uri>] [--schema-only|--data-only]" >&2
      exit 2
      ;;
  esac
done

# Waarde uit .env lezen zonder het bestand te sourcen, zodat er geen shell-code
# uit .env kan lopen.
read_env() {
  [ -f .env ] || return 0
  grep -E "^[[:space:]]*$1=" .env | tail -1 | cut -d= -f2- \
    | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/" || true
}

# Losse velden zijn de voorkeursroute: een wachtwoord met @ : / # ? hoeft dan
# niet URL-encoded te worden, en het wachtwoord blijft uit de procestabel omdat
# het via PGPASSWORD gaat in plaats van via een argument.
DB_PASSWORD="$(read_env SUPABASE_DB_PASSWORD)"
DB_HOST="$(read_env SUPABASE_DB_HOST)"
DB_USER="$(read_env SUPABASE_DB_USER)"
DB_NAME="$(read_env SUPABASE_DB_NAME)"
DB_PORT="$(read_env SUPABASE_DB_PORT)"

if [ -z "$DB_URL" ] && [ -z "$DB_PASSWORD" ]; then
  DB_URL="$(read_env SUPABASE_DB_URL)"
fi

USE_FIELDS=0
if [ -z "$DB_URL" ] && [ -n "$DB_PASSWORD" ]; then
  if [ -z "$DB_HOST" ]; then
    echo "SUPABASE_DB_PASSWORD staat in .env, maar SUPABASE_DB_HOST ontbreekt." >&2
    exit 1
  fi
  USE_FIELDS=1
  DB_USER="${DB_USER:-postgres}"
  DB_NAME="${DB_NAME:-postgres}"
  DB_PORT="${DB_PORT:-5432}"
fi

if [ "$USE_FIELDS" -eq 0 ] && [ -z "$DB_URL" ]; then
  cat >&2 <<'EOF'
Geen verbindingsgegevens gevonden.

Aanbevolen, losse velden in .env (geen URL-encoding nodig, ook niet bij
een wachtwoord met @ : / # of ?):

  SUPABASE_DB_HOST=db.<ref>.supabase.co
  SUPABASE_DB_PASSWORD=<wachtwoord zoals het is>

Optioneel: SUPABASE_DB_USER (postgres), SUPABASE_DB_NAME (postgres),
SUPABASE_DB_PORT (5432).

Of als connection string, waarbij speciale tekens in het wachtwoord wel
URL-encoded moeten (@ wordt %40, # wordt %23, / wordt %2F):

  SUPABASE_DB_URL=postgresql://postgres:<wachtwoord>@db.<ref>.supabase.co:5432/postgres

Je vindt host en URI in Supabase onder Project Settings > Database.
EOF
  exit 1
fi

# Vroeg falen op de klassieke fout: een niet-ge-encodeerde @ in het wachtwoord
# laat libpq een verkeerde host lezen.
if [ "$USE_FIELDS" -eq 0 ]; then
  url_rest="${DB_URL#*://}"
  at_count="$(printf '%s' "$url_rest" | tr -cd '@' | wc -c | tr -d ' ')"
  if [ "$at_count" -gt 1 ]; then
    cat >&2 <<'EOF'
De connection string bevat meer dan een @, dus een @ in het wachtwoord is niet
ge-encodeerd. Vervang die door %40, of gebruik de losse velden:

  SUPABASE_DB_HOST=db.<ref>.supabase.co
  SUPABASE_DB_PASSWORD=<wachtwoord zoals het is>
EOF
    exit 1
  fi
  case "$DB_URL" in
    *'[YOUR-PASSWORD]'*|*'YOUR-PASSWORD'*)
      echo "De placeholder [YOUR-PASSWORD] staat nog in de connection string." >&2
      exit 1
      ;;
  esac
fi

if ! command -v pg_dump >/dev/null 2>&1; then
  cat >&2 <<'EOF'
pg_dump is niet geinstalleerd.

  brew install postgresql@17
  echo 'export PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH"' >> ~/.zshrc

Gebruik een pg_dump die minstens zo nieuw is als de Postgres-versie van je
Supabase project, anders weigert pg_dump de dump.
EOF
  exit 1
fi

STAMP="$(date +%Y%m%d-%H%M%S)"
OUT_DIR="backups/$STAMP"
# Twee runs binnen dezelfde seconde mogen niet in dezelfde map belanden, anders
# rapporteert de tweede run de bestanden van de eerste mee.
SUFFIX=2
while [ -e "$OUT_DIR" ]; do
  OUT_DIR="backups/$STAMP-$SUFFIX"
  SUFFIX=$((SUFFIX + 1))
done
mkdir -p "$OUT_DIR"

# Supabase-interne schema's horen niet in een applicatie-backup; die worden door
# het platform beheerd en botsen bij het terugzetten.
EXCLUDE=(
  --exclude-schema=auth
  --exclude-schema=storage
  --exclude-schema=realtime
  --exclude-schema=supabase_functions
  --exclude-schema=supabase_migrations
  --exclude-schema='extensions'
  --exclude-schema='graphql*'
  --exclude-schema='pgbouncer'
  --exclude-schema='pgsodium*'
  --exclude-schema='vault'
  --exclude-schema='net'
  --exclude-schema='cron'
)

if [ "$USE_FIELDS" -eq 1 ]; then
  CONN=(-h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -w)
  export PGPASSWORD="$DB_PASSWORD"
else
  CONN=("$DB_URL")
fi

dump() {
  local label="$1" target="$2"
  shift 2
  echo "  ${label}..."
  if ! pg_dump "${CONN[@]}" --no-owner --no-privileges "${EXCLUDE[@]}" "$@" -f "$target"; then
    echo "pg_dump faalde bij ${label}. Controleer de verbindingsgegevens en de pg_dump versie." >&2
    exit 1
  fi
}

echo "Dump naar $OUT_DIR"

case "$MODE" in
  schema)
    dump "schema" "$OUT_DIR/schema.sql" --schema-only
    ;;
  data)
    dump "data" "$OUT_DIR/data.sql" --data-only
    ;;
  all)
    dump "schema" "$OUT_DIR/schema.sql" --schema-only
    dump "data" "$OUT_DIR/data.sql" --data-only
    ;;
esac

echo
echo "Klaar:"
for file in "$OUT_DIR"/*.sql; do
  [ -e "$file" ] || continue
  printf '  %s  %s\n' "$(du -h "$file" | cut -f1)" "$file"
done
echo
if [ "$USE_FIELDS" -eq 1 ]; then
  echo "Terugzetten kan met: psql -h $DB_HOST -p $DB_PORT -U $DB_USER -d $DB_NAME -f <bestand>"
else
  echo "Terugzetten kan met: psql \"\$SUPABASE_DB_URL\" -f <bestand>"
fi
