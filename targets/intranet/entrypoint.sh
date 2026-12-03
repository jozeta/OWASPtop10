#!/bin/sh
# The intranet's start: makes the A06 NAS's HR share, then hands over to the php image's own entrypoint.
set -eu
# The Fjordstore NAS's HR share (A06 shellshock-cgi): backups of realistic sizes, as sparse files on the /tmp tmpfs.
# Their holes take no memory and no tmpfs space; an image layer would store every byte. Fake demo data: zeros only.
hr=/tmp/fjordstore/shares/hr
mkdir -p "$hr"
truncate -s 48213504 "$hr/payroll-2021-11.zip"
truncate -s 49397760 "$hr/payroll-2021-12.zip"
truncate -s 17825792 "$hr/staff-contracts-2021.zip"
touch -d '2021-12-01 02:14' "$hr/payroll-2021-11.zip"
touch -d '2021-12-31 02:14' "$hr/payroll-2021-12.zip"
touch -d '2021-12-30 02:15' "$hr/staff-contracts-2021.zip"
chmod 0640 "$hr"/*.zip
exec docker-php-entrypoint "$@"
