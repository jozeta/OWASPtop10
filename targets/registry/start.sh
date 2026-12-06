#!/bin/sh
# The registry's start: a fresh copy of the seeded storage on tmpfs, so every start (and every Reset, which restarts it)
# begins with Nordvik's four packages and nothing cached from the public registry. Then Verdaccio, on its config.
set -eu
rm -rf /tmp/verdaccio
mkdir -p /tmp/verdaccio
cp -r /opt/registry-seed/storage /tmp/verdaccio/storage
# The seed is read-only in the image; Verdaccio writes its copy (what it caches from the uplink).
chmod -R u+w /tmp/verdaccio/storage
exec node /app/node_modules/verdaccio/bin/verdaccio -c /app/config.yaml
