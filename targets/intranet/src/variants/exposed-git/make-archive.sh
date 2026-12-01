#!/bin/sh
# The deploy script's backup of the handbook's checkout, .git included (A05 exposed-git, Naive's bypass), made at
# image build in a stage FROM the intranet's pinned php image (GNU tar and gzip, no network). Names sorted, times,
# owners and gzip's header fixed, so its bytes are the same on every build.
# Usage: make-archive.sh <checkout> <archive>. The archive holds the checkout as handbook/.
set -eu
umask 022
work=$(mktemp -d)
cp -a "$1" "$work/handbook"
(cd "$work" && tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -cf - handbook | gzip -n) > "$2"
rm -rf "$work"
