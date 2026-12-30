#!/usr/bin/env bash
# J6: the release that brings the new Syrian lira changes nothing that already exists. A database with production's
# structure from before the lira is filled with dollar work in every settlement state, a copy is taken, the lira
# migrations run, and then every old value of every row must be the same and lira-check.sql must print eleven zeros.
# Run: LIRA_TEST_PSQL="psql <url of a server where databases may be created>" bash ops/server/tests/lira-upgrade.test.sh
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
[ -n "${LIRA_TEST_PSQL:-}" ] || { echo "LIRA_TEST_PSQL is not set, so nothing was tested"; exit 1; }
NOW=lira_upgrade_test_$$ BEFORE=lira_upgrade_test_$$_before
RELEASE="20270301120000_new_syrian_lira 20270302120000_retire_sena 20270303120000_cod_link_on_open_line"
fails=0
run() { $LIRA_TEST_PSQL -X -q -v ON_ERROR_STOP=1 "$@"; }
on() { local db=$1; shift; { echo "\\c $db"; echo "SET client_min_messages = warning;"; cat; } | run "$@"; }
drop() { run -c "DROP DATABASE IF EXISTS $NOW WITH (FORCE)" -c "DROP DATABASE IF EXISTS $BEFORE WITH (FORCE)" 2>/dev/null; }
die() { echo "FAIL $1"; exit 1; }
report() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1"; echo "    expected $3"; echo "    got      $2"; fails=$((fails + 1)); fi; }
trap drop EXIT

drop; run -c "CREATE DATABASE $NOW" || die "no database could be created"
for f in production-schema production-migrations; do on "$NOW" < "$ROOT/backend/prisma/snapshot/$f.sql" > /dev/null || die "$f.sql"; done
applied=$(echo "SELECT migration_name FROM _prisma_migrations;" | on "$NOW" -At)
for dir in "$ROOT"/backend/prisma/migrations/*/; do
  name=$(basename "$dir")
  [[ "$name" < 20270301120000 ]] || break
  grep -qxF "$name" <<<"$applied" || on "$NOW" < "$dir/migration.sql" > /dev/null || die "$name"
done
report "the database is from before the lira" "$(echo "SELECT count(*) FROM information_schema.tables WHERE table_name = 'money_settings';" | on "$NOW" -At)" 0

# Forty orders of two shops, ten in each settlement state, with cents, a returned order without a COD and a prepaid one.
on "$NOW" <<'SQL' || die "the old data"
INSERT INTO users (id, email, password_hash, full_name, role, updated_at) VALUES (gen_random_uuid(), 'lira-upgrade@test.local', 'x', 'Lira Upgrade', 'super_admin', now());
INSERT INTO companies (id, name, contact_email, updated_at) SELECT gen_random_uuid(), 'upgrade-' || n, 'upgrade-' || n || '@test.local', now() FROM generate_series(1, 2) n;
INSERT INTO shipping_fx_settings (id, mode, manual_rate) VALUES ('default', 'manual', 15000)
  ON CONFLICT (id) DO UPDATE SET mode = 'manual', manual_rate = 15000;
CREATE TEMP TABLE u AS SELECT id FROM users WHERE email = 'lira-upgrade@test.local';
CREATE TEMP TABLE o AS
  SELECT n, gen_random_uuid() AS id, gen_random_uuid() AS cod, (n - 1) / 10 AS part, n % 10 = 1 AS prepaid, n % 10 = 2 AS returned,
         round(10 + n * 3.37, 2) AS amount, (SELECT id FROM companies WHERE name = 'upgrade-' || (1 + (n - 1) / 10 % 2)) AS c
    FROM generate_series(1, 40) n;
INSERT INTO oms_orders (id, company_id, order_number, status, required_ship_date, created_by, currency, cod_amount, shipping_fee, subtotal, updated_at)
  SELECT id, c, 'UPGRADE-' || n, CASE WHEN returned THEN 'returned'::oms_order_status ELSE 'delivered' END, now(), (SELECT id FROM u), 'USD',
         CASE WHEN prepaid THEN NULL ELSE amount END, 2.75, amount, now() FROM o;
INSERT INTO cod_records (id, company_id, oms_order_id, original_amount, created_by, currency, status, updated_at)
  SELECT cod, c, id, amount, (SELECT id FROM u), 'USD', 'available', now() FROM o WHERE NOT prepaid AND NOT returned;
CREATE TEMP TABLE s AS SELECT part, gen_random_uuid() AS id, min(c::text)::uuid AS c, sum(CASE WHEN prepaid OR returned THEN 0 ELSE amount END) AS cod,
  count(*) * 3.75 AS charges FROM o GROUP BY part;
INSERT INTO settlements (id, company_id, number, created_by, cod_total, charges_total, net, updated_at)
  SELECT id, c, 'UPGRADE-' || part, (SELECT id FROM u), cod, charges, cod - charges, now() FROM s;
INSERT INTO settlement_lines (settlement_id, company_id, line_type, source_type, source_id, cod_record_id, description, created_by, cod_amount, shipping_fee, fulfillment_fee, net, updated_at)
  SELECT s.id, o.c, 'oms_order', 'oms_order', o.id, CASE WHEN prepaid OR returned THEN NULL ELSE o.cod END, 'Order ' || n, (SELECT id FROM u),
         CASE WHEN prepaid OR returned THEN 0 ELSE amount END, 2.75, 1, CASE WHEN prepaid OR returned THEN 0 ELSE amount END - 3.75, now()
    FROM o JOIN s USING (part);
UPDATE settlements SET status = 'issued', issued_at = now() WHERE number IN ('UPGRADE-1', 'UPGRADE-2');
UPDATE settlements SET status = 'settled', settled_at = now(), payment_reference = 'UPGRADE-PAID' WHERE number = 'UPGRADE-2';
UPDATE cod_records SET status = 'settled', settlement_id = (SELECT id FROM s WHERE part = 2) WHERE id IN (SELECT cod FROM o WHERE part = 2);
UPDATE settlements SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'upgrade test' WHERE number = 'UPGRADE-3';
SQL
report "old settlements: a draft, an issued, a paid and a cancelled one" \
  "$(echo "SELECT string_agg(status::text, ' ' ORDER BY number) FROM settlements WHERE number LIKE 'UPGRADE-%';" | on "$NOW" -At)" "draft issued settled cancelled"

# One line per table: its name, its rows and a fingerprint of every value in the columns it had before the lira.
run -c "CREATE DATABASE $BEFORE TEMPLATE $NOW" || die "no copy could be made"
prints=$(echo "SELECT format('SELECT %L, count(*), md5(coalesce(string_agg(r, chr(10) ORDER BY r), '''')) FROM (SELECT ROW(%s)::text AS r FROM %I) x;',
    c.table_name, string_agg(quote_ident(c.column_name), ', ' ORDER BY c.ordinal_position), c.table_name)
  FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
  WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' GROUP BY c.table_name ORDER BY c.table_name;" | on "$BEFORE" -At)
fingerprint() { on "$1" -At -F' ' <<<"$prints"; }
was=$(fingerprint "$BEFORE"); [ "$(wc -l <<<"$was")" -gt 50 ] || die "the fingerprint covers too few tables"

for name in $RELEASE; do on "$NOW" < "$ROOT/backend/prisma/migrations/$name/migration.sql" > /dev/null || die "$name"; done

# Sena is retired by this release (D-169), so the list of carriers is the only table that may differ.
report "every old value of every table is unchanged" "$(diff <(grep -v '^shipping_providers ' <<<"$was") <(fingerprint "$NOW" | grep -v '^shipping_providers '))" ""
report "new orders stay in dollars, and the rate of 15,000 old is 150 new" \
  "$(echo "SELECT m.order_currency, r.new_syp_per_usd::float FROM money_settings m JOIN fx_rates r ON r.id = m.active_rate_id;" | on "$NOW" -At)" "USD|150"
eleven() { { echo "\\c $NOW"; cat "$ROOT/ops/server/lib/lira-check.sql"; } | run -At -F' ' -v before="$BEFORE" | awk '{ printf "%s ", $2 }'; }
report "lira-check.sql against the copy: eleven zeros" "$(eleven)" "0 0 0 0 0 0 0 0 0 0 0 "

# The proof that this test can fail: one cent on one old order is seen by both.
echo "UPDATE oms_orders SET cod_amount = cod_amount + 0.01 WHERE order_number = 'UPGRADE-5';" | on "$NOW"
report "one changed cent is seen by the fingerprint" "$(fingerprint "$NOW" | grep -vxFf <(echo "$was") | cut -d' ' -f1 | grep -v shipping_providers)" oms_orders
report "one changed cent is seen by lira-check.sql" "$(eleven)" "0 0 0 0 0 0 0 0 0 0 1 "

[ "$fails" = 0 ] && echo "all lira-upgrade tests passed" || { echo "$fails failed"; exit 1; }
