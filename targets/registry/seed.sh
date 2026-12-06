#!/bin/sh
# The registry image's seeding stage (discarded): Verdaccio on loopback with no uplink, one throwaway user, Nordvik's
# four internal packages published, then the user, its token and Verdaccio's own secret removed. Only the storage
# (and SHA512SUMS of the stored tarballs, for the pins test) goes into the image.
set -eu
mkdir -p /seed/storage
node /app/node_modules/verdaccio/bin/verdaccio -c /app/seed-config.yaml > /seed/verdaccio.log 2>&1 &
pid=$!
i=0
until node -e "fetch('http://127.0.0.1:4873/-/ping').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"; do
  i=$((i+1)); [ "$i" -lt 60 ] || { cat /seed/verdaccio.log; exit 1; }; sleep 0.5
done
token=$(node -e "
fetch('http://127.0.0.1:4873/-/user/org.couchdb.user:seed',{method:'PUT',headers:{'content-type':'application/json'},
 body:JSON.stringify({name:'seed',password:'seed-stage-only-not-secret'})}).then(r=>r.json()).then(j=>console.log(j.token))") # secret-scan:allow
printf '//127.0.0.1:4873/:_authToken=%s\nregistry=http://127.0.0.1:4873/\n' "$token" > /tmp/seed.npmrc
for p in fonts pdf-utils scoped-fonts scoped-pdf-utils; do
  cp -r "/internal/$p" "/tmp/pkg-$p"
  (cd "/tmp/pkg-$p" && npm publish --userconfig /tmp/seed.npmrc --cache /tmp/npm-cache --no-audit --no-fund >/dev/null 2>&1)
done
kill "$pid"; wait "$pid" 2>/dev/null || true
rm -f /seed/htpasswd /tmp/seed.npmrc /seed/storage/.verdaccio-db.json
(cd /seed/storage && find . -name '*.tgz' | sort | xargs sha512sum > /seed/SHA512SUMS)
cat /seed/SHA512SUMS
test "$(wc -l < /seed/SHA512SUMS)" -eq 4
