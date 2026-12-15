#!/bin/sh
# Nordvik Git's seed repositories: one bare repository per lesson and mode, <lesson>-<mode>.git, made in a discarded
# build stage (targets/forge/Dockerfile) with fixed authors and dates, so every build makes the same commits (the same
# shas). The forge copies them to its tmpfs at every start, so a Reset puts them back.
# Usage: make-repos.sh <out>. Each repository's config turns hooks off and checks every pushed object (fsck: no `..`,
# no `.git` in a tree); dumb HTTP is off; http.receivepack is left unset, so http-backend takes a push only with the
# signed-in account the forge passes (REMOTE_USER); git itself refuses no ref update (the mode's mayPush decides).
set -eu
out=$1
mkdir -p "$out"
work=$(mktemp -d)

# Nordvik's IT team commits these; the dates are fixed.
export GIT_CONFIG_NOSYSTEM=1 HOME="$work/home"
mkdir -p "$HOME"
author() {
  export GIT_AUTHOR_NAME="$1" GIT_AUTHOR_EMAIL="$2" GIT_COMMITTER_NAME="$1" GIT_COMMITTER_EMAIL="$2"
}
commit() {
  # commit <tree dir> <date> <message>
  GIT_AUTHOR_DATE="$2" GIT_COMMITTER_DATE="$2" git -C "$1" commit -q -m "$3"
}

# The status site every placeholder starts from: the pipeline file, the site and a README.
status_site() {
  dir=$1
  mkdir -p "$dir/site"
  printf '# status-site\n\nNordvik'"'"'s Service status page. The pipeline (.nordvik-ci.json) builds it on every push.\n' > "$dir/README.md"
  printf '{\n  "steps": [\n    ["sh", "-c", "echo Building the status site"]\n  ]\n}\n' > "$dir/.nordvik-ci.json"
  printf '<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>Nordvik service status</title></head>\n<body>\n<h1>Nordvik service status</h1>\n<p class="banner">All systems operational.</p>\n</body>\n</html>\n' > "$dir/site/index.html"
}

# One repository: make_repo <lesson> <mode>. The lesson tasks give each lesson its own contents; until then every
# repository is the placeholder status site, one commit on main.
make_repo() {
  lesson=$1 mode=$2
  tree="$work/$lesson-$mode"
  git init -q -b main "$tree"
  status_site "$tree"
  git -C "$tree" add -A
  author "Henrik Dahl" "henrik.dahl@nordvik.example"
  commit "$tree" "2026-11-02T09:00:00+01:00" "Add the status site"
  bare="$out/$lesson-$mode.git"
  git init -q --bare -b main "$bare"
  git -C "$tree" push -q "$bare" 'refs/heads/*:refs/heads/*' 'refs/tags/*:refs/tags/*'
  git -C "$bare" config core.hooksPath /dev/null
  git -C "$bare" config core.logAllRefUpdates false
  git -C "$bare" config receive.fsckObjects true
  git -C "$bare" config receive.autogc false
  # A delete of main is the mode's call (mayPush), not git's: history-rewrite-unlogged deletes and recreates it.
  git -C "$bare" config receive.denyDeleteCurrent ignore
  git -C "$bare" config gc.auto 0
  git -C "$bare" config http.getanyfile false
  git -C "$bare" config http.uploadpack true
  rm -rf "$bare/hooks" "$bare/description" "$bare/info/exclude"
}

for lesson in forge-selftest poisoned-pipeline release-tag-bypass stale-contractor-token history-rewrite-unlogged; do
  for mode in vulnerable naive fixed; do
    make_repo "$lesson" "$mode"
  done
done
rm -rf "$work"
