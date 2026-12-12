#!/usr/bin/env bash
# Installs the release commands on the server from this folder. Run as root, from an unpacked copy of
# the repository (for example the live staging release):
#
#   bash ops/server/install.sh                  commands, library, shared files, maintenance snippet
#                                               for staging (not yet wired into any site), and the
#                                               daily image clean-up (cron + log rotation)
#   bash ops/server/install.sh --staging-nginx  also wire the maintenance snippet into the staging sites
#   bash ops/server/install.sh --prod-sites     also write the Docker-era production site files
#                                               (sites-available/<site>.docker, NOT enabled) and the
#                                               emdad-prod maintenance snippet. Production keeps running
#                                               on its current sites until `emdad-prod cutover`.
#
# Safe to run again. Every Nginx change is checked with `nginx -t` and undone if it fails.
set -Eeuo pipefail
umask 022
HERE=$(cd "$(dirname "$0")" && pwd)
NGINX_EMDAD=/etc/nginx/emdad
STAGING_SITES="emdad-wms-staging-admin emdad-wms-staging-client emdad-wms-staging-ip-admin emdad-wms-staging-ip-client"

say() { echo "[install] $*"; }
die() { echo "[install] ERROR: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "run as root"

staging_nginx=false; prod_sites=false
for a in "$@"; do
  case "$a" in
    --staging-nginx) staging_nginx=true ;;
    --prod-sites) prod_sites=true ;;
    *) die "unknown option $a" ;;
  esac
done

# 1. Commands and library.
install -d -m 755 /usr/local/lib/emdad /usr/local/share/emdad "$NGINX_EMDAD"
install -m 755 "$HERE/emdad-staging" /usr/local/sbin/emdad-staging
install -m 755 "$HERE/emdad-prod" /usr/local/sbin/emdad-prod
install -m 644 "$HERE/lib/emdad-release.sh" /usr/local/lib/emdad/emdad-release.sh
install -m 644 "$HERE/maintenance/closed.html" "$HERE/maintenance/closed.json" /usr/local/share/emdad/
install -m 644 "$HERE/nginx/emdad-docker-proxy.conf" "$NGINX_EMDAD/emdad-docker-proxy.conf"
install -d -m 750 /var/www/emdad-artifacts

# Daily Docker image clean-up that keeps every release's images (rollback starts the previous release
# with --no-build). It replaces the plain `docker image prune -af --filter until=24h` cron line; a
# different existing line is saved to /root/cron-backups/ first.
install -m 755 "$HERE/emdad-image-cleanup" /usr/local/sbin/emdad-image-cleanup
cron_line="19 3 * * * root /usr/local/sbin/emdad-image-cleanup >> /var/log/emdad-image-cleanup.log 2>&1"
cron_file=/etc/cron.d/docker-image-prune
if [ -f "$cron_file" ] && ! grep -qxF "$cron_line" "$cron_file"; then
  install -d -m 700 /root/cron-backups
  cp -a "$cron_file" "/root/cron-backups/docker-image-prune.before-$(date -u +%Y%m%dT%H%M%SZ)"
  say "previous $cron_file saved in /root/cron-backups/"
fi
printf '%s\n' "# Daily image clean-up that keeps the images of the last releases (ops/server/emdad-image-cleanup)." \
  "$cron_line" > "$cron_file"
chmod 644 "$cron_file"
printf '%s\n' "/var/log/emdad-image-cleanup.log {" "  monthly" "  su root syslog" "  rotate 6" "  compress" \
  "  missingok" "  notifempty" "}" > /etc/logrotate.d/emdad-image-cleanup
say "image clean-up installed: /usr/local/sbin/emdad-image-cleanup, $cron_file (03:19 daily)"
say "commands installed: /usr/local/sbin/emdad-staging, /usr/local/sbin/emdad-prod"

# 2. Maintenance snippet and served files for one instance (inert until a site includes it).
maintenance_for() { # maintenance_for <project>
  local p="$1" dir="/var/www/emdad-maintenance/$1"
  install -d -m 755 /var/www/emdad-maintenance "$dir"
  install -m 644 /usr/local/share/emdad/closed.html /usr/local/share/emdad/closed.json "$dir/"
  [ -f "$dir/notice.json" ] || { echo '{"state":"none"}' > "$dir/notice.json"; chmod 644 "$dir/notice.json"; }
  [ -f "$NGINX_EMDAD/$p-gate.conf" ] || echo "# open" > "$NGINX_EMDAD/$p-gate.conf"
  sed -e "s#@PROJECT@#$p#g" -e "s#@MAINT_DIR@#$dir#g" -e "s#@NGINX_EMDAD@#$NGINX_EMDAD#g" \
    "$HERE/nginx/maintenance.conf.tmpl" > "$NGINX_EMDAD/$p-maintenance.conf"
  say "maintenance snippet: $NGINX_EMDAD/$p-maintenance.conf"
}
maintenance_for emdad-staging

# Staging now migrates only in its release step.
if [ -f /var/www/emdad-staging/shared/compose.env ] && ! grep -q '^MIGRATE_ON_START=' /var/www/emdad-staging/shared/compose.env; then
  printf '\n# Migrations run only in the release step, after its backup (ops/server/README.md).\nMIGRATE_ON_START=false\n' >> /var/www/emdad-staging/shared/compose.env
  say "staging compose.env: MIGRATE_ON_START=false"
fi

# Applies a change to Nginx files; puts the saved copies back if nginx -t fails.
nginx_change() { # nginx_change <backup dir> <function>
  local bk="$1"; shift
  "$@"
  if nginx -t -q; then systemctl reload nginx; say "nginx reloaded"; return 0; fi
  say "nginx -t failed: restoring the previous files from $bk"
  cp -a "$bk"/. /etc/nginx/sites-available/
  nginx -t -q && systemctl reload nginx
  die "nothing changed"
}

# 3. Staging sites include the maintenance snippet (in each HTTPS server block, next to the proxy).
wire_staging() {
  local s f
  for s in $STAGING_SITES; do
    f="/etc/nginx/sites-available/$s"
    [ -f "$f" ] || continue
    grep -q "emdad-staging-maintenance.conf" "$f" && continue
    sed -i "s#^\([[:space:]]*\)include snippets/emdad-staging-docker-proxy.conf;#\1include $NGINX_EMDAD/emdad-staging-maintenance.conf;\n&#" "$f"
    say "wired: $f"
  done
}
if $staging_nginx; then
  bk="/var/backups/nginx-sites-$(date -u +%Y%m%dT%H%M%SZ)"; mkdir -p "$bk"
  for s in $STAGING_SITES; do [ -f "/etc/nginx/sites-available/$s" ] && cp -a "/etc/nginx/sites-available/$s" "$bk/"; done
  nginx_change "$bk" wire_staging
fi

# 4. Docker-era production sites, written next to the current ones and not enabled.
if $prod_sites; then
  maintenance_for emdad-prod
  write_prod_site() { # <site> <host> <web port> <log name>
    sed -e "s#@PROJECT@#emdad-prod#g" -e "s#@HOST@#$2#g" -e "s#@PORT@#$3#g" -e "s#@LOGNAME@#$4#g" \
        -e "s#@CERT@#/etc/nginx/ssl/emdad-wms/emdad-wms.crt#g" -e "s#@KEY@#/etc/nginx/ssl/emdad-wms/emdad-wms.key#g" \
        -e "s#@NGINX_EMDAD@#$NGINX_EMDAD#g" "$HERE/nginx/prod-site.conf.tmpl" > "/etc/nginx/sites-available/$1.docker"
    say "written (not enabled): /etc/nginx/sites-available/$1.docker"
  }
  write_prod_site emdad-wms-admin admin.emdadsy.com 8280 emdad-admin
  write_prod_site emdad-wms-client client.emdadsy.com 8281 emdad-client
  nginx -t -q || die "nginx -t fails after writing the snippets (the new sites are not enabled; check $NGINX_EMDAD)"
fi
say "done"
