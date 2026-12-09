#!/usr/bin/env bash
set -euo pipefail

section() { printf '\n=== %s ===\n' "$1"; }

section 'callback_logs columns'
docker exec payserver-pg psql -U payserver -d payserver -F '|' -Atqc \
  "select ordinal_position,column_name,data_type from information_schema.columns where table_schema='public' and table_name='callback_logs' order by ordinal_position;"

section 'recent callback_logs as json'
docker exec payserver-pg psql -U payserver -d payserver -Atqc \
  "select row_to_json(x) from (select * from callback_logs order by id desc limit 40) x;"

section 'apps callback configuration'
docker exec payserver-pg psql -U payserver -d payserver -Atqc \
  "select row_to_json(x) from (select id,uid,name,callback_url,deleted_at from apps order by id) x;"

section 'recent paid orders'
docker exec payserver-pg psql -U payserver -d payserver -Atqc \
  "select row_to_json(x) from (select id,uid,app_id,o_number,o_price,sched_price,sched_pay_type,pay_record_uid,status,create_at,updated_at from orders where status=2 order by updated_at desc limit 30) x;"

section 'payserver callback journal'
journalctl -u payserver.service --since '24 hours ago' --no-pager \
  | grep -Ei 'callback|notify|retry|failed|error|timeout|401|403|404|409|500|502|503' \
  | tail -n 180 || true

section 'walangx payment logs'
pm2 logs walangx-server --lines 700 --nostream 2>&1 \
  | grep -Ei 'PAYMENT/PAID|callback|webhook|signature|amount mismatch|PAYMENT_AMOUNT|401|403|404|409|500|502|503' \
  | tail -n 180 || true

section 'service health'
systemctl is-active payserver.service
systemctl is-active payserver-expire-orders.timer
pm2 describe walangx-server | sed -n '1,40p'