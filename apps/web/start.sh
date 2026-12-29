#!/bin/sh
set -eu
# Derive only HTML at startup. The hashed assets in the image are never modified.
origin=""
if [ -n "${CDN_HOST:-}" ]; then
  case "$CDN_HOST" in *[!a-z0-9.-]*) exit 1;; esac
  echo "$CDN_HOST" | grep -Eq '^d[a-z0-9]+\.cloudfront\.net$' || exit 1
  origin="https://$CDN_HOST"
fi
sed "s|=\"/assets/|=\"$origin/assets/|g" /site/index.html > /tmp/index.html
# The private preview gateway owns API routing. Preview web pods cannot use DNS.
case "${WEB_MODE:-standalone}" in
  standalone) upstream='careflow-api:3100';;
  preview) upstream='127.0.0.1:1';;
  *) exit 1;;
esac
case "${CAREFLOW_PORTAL:-web}" in
  web) portal=web;;
  patient|clinician|support) portal="$CAREFLOW_PORTAL";;
  *) exit 1;;
esac
sed "s|PORTAL_BUILD|$portal|g; s|API_SERVICE|$upstream|g; s|ASSET_ORIGIN|$origin|g" /etc/web/nginx.conf > /tmp/nginx.conf
exec nginx -g 'daemon off;' -c /tmp/nginx.conf
