#!/usr/bin/env bash
# Tests for lib/lira-check.sql: every daily check is seen failing once and passing once. Each value is broken in a
# transaction that is undone, on a database with the migrations and the seed data.
# Run: LIRA_TEST_PSQL="psql <url>" bash ops/server/tests/lira-check.test.sh
set -uo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
[ -n "${LIRA_TEST_PSQL:-}" ] || { echo "LIRA_TEST_PSQL is not set, so nothing was tested"; exit 1; }
fails=0
run() { $LIRA_TEST_PSQL -X -At -F' ' "$@"; }

# One shop with a lira order of 3,000 on a draft at 140 (shipping 2.50 = 350, packing 1.00 = 140, COD fee 30), and a
# dollar order of 45.50 on the same draft. Everything in it is right.
GOOD=$(cat <<'SQL'
\set QUIET on
\set ON_ERROR_STOP on
SELECT gen_random_uuid() AS c, gen_random_uuid() AS lo, gen_random_uuid() AS uo, gen_random_uuid() AS lc, gen_random_uuid() AS uc,
       gen_random_uuid() AS s, gen_random_uuid() AS ll, gen_random_uuid() AS ul, gen_random_uuid() AS i,
       (SELECT id FROM users WHERE role = 'super_admin' LIMIT 1) AS u \gset
INSERT INTO companies (id, name, contact_email, updated_at) VALUES (:'c', 'lira-check', 'lira-check@test.local', now());
INSERT INTO oms_orders (id, company_id, order_number, status, required_ship_date, created_by, currency, cod_amount, shipping_fee, fee_estimate_rate, updated_at) VALUES
  (:'lo', :'c', 'LIRA-CHECK-1', 'delivered', now(), :'u', 'SYP_NEW', 3000, 2.5, 120, now()),
  (:'uo', :'c', 'LIRA-CHECK-2', 'delivered', now(), :'u', 'USD', 45.5, 4, NULL, now());
INSERT INTO cod_records (id, company_id, oms_order_id, original_amount, created_by, currency, status, updated_at) VALUES
  (:'lc', :'c', :'lo', 3000, :'u', 'SYP_NEW', 'available', now()), (:'uc', :'c', :'uo', 45.5, :'u', 'USD', 'available', now());
INSERT INTO settlements (id, company_id, number, created_by, new_syp_per_usd, cod_total_syp, charges_total_syp, net_syp, cod_total, charges_total, net, updated_at)
  VALUES (:'s', :'c', 'LIRA-CHECK', :'u', 140, 3000, 520, 2480, 45.5, 4, 41.5, now());
INSERT INTO settlement_lines (id, settlement_id, company_id, line_type, source_type, source_id, cod_record_id, description, created_by, currency,
    cod_amount, cod_fee, shipping_fee, fulfillment_fee, net, shipping_fee_usd, fulfillment_fee_usd, updated_at) VALUES
  (:'ll', :'s', :'c', 'oms_order', 'oms_order', :'lo', :'lc', 'x', :'u', 'SYP_NEW', 3000, 30, 350, 140, 2480, 2.5, 1, now()),
  (:'ul', :'s', :'c', 'oms_order', 'oms_order', :'uo', :'uc', 'x', :'u', 'USD', 45.5, 0, 4, 0, 41.5, NULL, NULL, now());
SQL
)
# The database refuses most of these mistakes today. Its rules are lifted inside the undone transaction, so the check
# is proved without them.
LIFT=$(cat <<'SQL'
ALTER TABLE oms_orders DISABLE TRIGGER USER; ALTER TABLE cod_records DISABLE TRIGGER USER;
ALTER TABLE settlements DISABLE TRIGGER USER; ALTER TABLE settlement_lines DISABLE TRIGGER USER;
ALTER TABLE settlements DROP CONSTRAINT chk_settlements_own_rate_wins; ALTER TABLE cod_records DROP CONSTRAINT chk_cod_records_whole_lira;
SQL
)
counts() { # counts <sql that breaks something> : the numbers of checks 1 to 10 on one line
  { echo "BEGIN;"; echo "$GOOD"; echo "$LIFT"; echo "$1"; echo "\\i $HERE/lib/lira-check.sql"; echo "ROLLBACK;"; } \
    | run -q 2>&1 | awk '$1 ~ /^([1-9]|10)$/ { printf "%s ", $2; next } $1 != 11 { print }'
}
check() { # check <name> <number of the check that must say 1, or 0 for none> <sql>
  local want="" n got
  for n in 1 2 3 4 5 6 7 8 9 10; do want="$want$(( n == $2 ? 1 : 0 )) "; done
  got=$(counts "$3")
  if [ "$got" = "$want" ]; then echo "ok   $1"; else echo "FAIL $1"; echo "    expected $want"; echo "    got      $got"; fails=$((fails + 1)); fi
}
ISSUED="UPDATE settlements SET status = 'issued', issued_at = now(), rate_fixed_at = now() WHERE id = :'s';"
PAID="$ISSUED UPDATE settlements SET syp_paid_at = now(), syp_payment_reference = 'x' WHERE id = :'s';"
SETTLED="UPDATE cod_records SET status = 'settled', settlement_id = :'s' WHERE id = :'lc';"

check "C0 a right draft, in both currencies: ten zeros" 0 ""
check "C0 the same settlement issued, and its lira part paid: ten zeros" 0 "$PAID $SETTLED"
check "C1 a lira line for a dollar order" 1 "UPDATE oms_orders SET currency = 'USD', fee_estimate_rate = NULL WHERE id = :'lo';"
check "C1 a dollar line for a lira COD" 1 "UPDATE cod_records SET currency = 'SYP_NEW', original_amount = 45 WHERE id = :'uc';"
check "C2 issued with lira lines and no fixed rate" 2 "UPDATE settlements SET status = 'issued', issued_at = now() WHERE id = :'s';"
check "C3 a draft with its own rate of 150 that uses 140" 3 "UPDATE settlements SET own_syp_per_usd = 150 WHERE id = :'s';"
check "C4 the lira part is paid and its COD is not settled" 4 "$PAID"
check "C4 a COD settled while its part is open" 4 "$ISSUED $SETTLED"
check "C5 a shipping fee that is not 2.50 x 140, and nobody typed it" 5 "UPDATE settlement_lines SET shipping_fee = 360, fulfillment_fee = 130, amount_overrides = '{\"fulfillmentFee\": \"130\"}' WHERE id = :'ll';"
check "C5 the same fee typed by hand is right" 0 "UPDATE settlement_lines SET shipping_fee = 360, fulfillment_fee = 130, amount_overrides = '{\"fulfillmentFee\": \"130\"}', shipping_fee_edited = true WHERE id = :'ll';"
check "C5 a price of 0.01 is 10 lira, never 0" 0 "UPDATE settlement_lines SET shipping_fee_usd = 0.01, shipping_fee = 10, net = 2820 WHERE id = :'ll'; UPDATE settlements SET charges_total_syp = 180, net_syp = 2820 WHERE id = :'s';"
check "C6 a lira total that is not the sum of its lines" 6 "UPDATE settlements SET net_syp = 2490 WHERE id = :'s';"
check "C6 dollars added into the lira total" 6 "UPDATE settlements SET cod_total_syp = 3045, cod_total = 0 WHERE id = :'s';"
check "C7 a fee of 0 that is on no list" 7 "UPDATE oms_orders SET shipping_fee = 0, client_shipping_rate_breakdown = '{\"skipped\": true}' WHERE id = :'lo';"
check "C7 a fee of 0 on Needs attention is known" 0 "UPDATE oms_orders SET shipping_fee = 0 WHERE id = :'lo'; INSERT INTO finance_missing_values (company_id, entity_type, entity_id, field) VALUES (:'c', 'oms_order', :'lo', 'shipping_fee');"
check "C7 a fee of 0 that a person chose is right" 0 "UPDATE oms_orders SET shipping_fee = 0, client_shipping_rate_breakdown = '{\"manualOverride\": true}' WHERE id = :'lo';"
check "C8 350 lira written in the dollar field" 8 "UPDATE oms_orders SET shipping_fee = 350 WHERE id = :'lo';"
check "C9 a lira COD with a dollar value" 9 "UPDATE cod_records SET account_amount = 25 WHERE id = :'lc';"
check "C9 a lira COD with decimals" 9 "UPDATE cod_records SET original_amount = 3000.5 WHERE id = :'lc';"
check "C10 a lira order without the rate of its day" 10 "UPDATE oms_orders SET fee_estimate_rate = NULL WHERE id = :'lo';"

# Check 11 compares two databases: throwaway copies of this one, so nothing is written here.
DB=$(run -c "SELECT current_database()"); NOW="${DB}_lira_now"; BEFORE="${DB}_lira_before"
on() { { echo "\\set ON_ERROR_STOP on"; echo "\\c $1"; cat; } | run -q 2>&1; } # on <database> : SQL from stdin
eleven() { echo "\\i $HERE/lib/lira-check.sql" | { echo "\\set before $BEFORE"; cat; } | on "$NOW" | awk '$1 == 11 { print $2, $3 }'; }
report() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: got '$2', expected '$3'"; fails=$((fails + 1)); fi; }
drop() { on template1 <<<"DROP DATABASE IF EXISTS \"$NOW\"; DROP DATABASE IF EXISTS \"$BEFORE\";" >/dev/null; }
drop
on template1 <<<"CREATE DATABASE \"$NOW\" TEMPLATE \"$DB\";"
on "$NOW" <<<"$GOOD"
on template1 <<<"CREATE DATABASE \"$BEFORE\" TEMPLATE \"$NOW\";"
# The command of the server: the real lira_check of the library, with the container around psql replaced.
LOG=/dev/null; . "$HERE/lib/emdad-release.sh"
psql_in() { shift 2; { echo "\\c $NOW"; cat; } | $LIRA_TEST_PSQL -v ON_ERROR_STOP=1 -X -qAt "$@"; }
db_name() { echo "$NOW"; }
report "C12 the server command prints the eleven counts" "$(lira_check "$HERE/../.." | awk -F' [|] ' '{ printf "%s=%s ", $1, $2 }')" \
  "1=0 2=0 3=0 4=0 5=0 6=0 7=0 8=0 9=0 10=0 11=not compared "
report "C12 and compares with a copy" "$(lira_check "$HERE/../.." "$BEFORE" | awk -F' [|] ' '$1 == 11 { print $2 }')" 0
report "C11 without a copy it says so instead of 0" "$(on "$NOW" <<<"\\i $HERE/lib/lira-check.sql" | awk '$1 == 11 { print $2, $3 }')" "not compared"
report "C11 nothing changed since the copy" "$(eleven)" "0 dollar"
on "$NOW" <<<"UPDATE oms_orders SET cod_amount = 46.5 WHERE order_number = 'LIRA-CHECK-2';"
report "C11 one dollar order has another amount" "$(eleven)" "1 dollar"
on "$NOW" <<<"UPDATE oms_orders SET cod_amount = 4000 WHERE order_number = 'LIRA-CHECK-1';"
report "C11 a lira order is not its business" "$(eleven)" "1 dollar"
drop

[ "$fails" = 0 ] && echo "all lira-check tests passed" || { echo "$fails failed"; exit 1; }
