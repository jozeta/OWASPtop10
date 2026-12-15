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

# poisoned-pipeline: the site has a test, which main's pipeline file runs with npm test (the script itself is the
# commit's own package.json's: the Naive mode's lever).
tested_site() {
  dir=$1
  mkdir -p "$dir/test"
  printf '{\n  "steps": [\n    ["npm", "test"]\n  ]\n}\n' > "$dir/.nordvik-ci.json"
  printf '{\n  "name": "status-site",\n  "version": "1.4.0",\n  "private": true,\n  "scripts": {\n    "test": "node test/site.test.js"\n  }\n}\n' > "$dir/package.json"
  cat > "$dir/test/site.test.js" <<'JS'
// The status page must have its banner, the line customers read first.
const { readFileSync } = require("node:fs");
const page = readFileSync("site/index.html", "utf8");
if (!/<p class="banner">[^<]+<\/p>/.test(page)) {
  console.error("site/index.html has no banner");
  process.exit(1);
}
console.log("site/index.html: the banner is there");
JS
}

# stale-contractor-token: a commit by the contractor in September, then Henrik's of the day his contract ended.
contractor_history() {
  dir=$1
  printf '<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>Nordvik service status</title></head>\n<body>\n<h1>Nordvik service status</h1>\n<p class="banner">All systems operational.</p>\n<p class="checked">Checked every five minutes.</p>\n</body>\n</html>\n' > "$dir/site/index.html"
  git -C "$dir" add -A
  author "Jonas Berg" "ext.jonas@nordvik.example"
  commit "$dir" "2026-09-14T15:20:00+02:00" "Show when the status was last checked"
  printf 'Henrik Dahl <henrik.dahl@nordvik.example>\n' > "$dir/MAINTAINERS"
  git -C "$dir" add -A
  author "Henrik Dahl" "henrik.dahl@nordvik.example"
  commit "$dir" "2026-10-30T16:40:00+01:00" "Remove Jonas from MAINTAINERS: his contract ended"
}

# history-rewrite-unlogged: Oskar's "support line" for locked-out customers (his own phone: whoever calls reads him
# the code the portal texts them), then Henrik's commit that took it out again after review.
support_line_history() {
  dir=$1
  printf '<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>Nordvik service status</title></head>\n<body>\n<h1>Nordvik service status</h1>\n<p class="banner">All systems operational.</p>\n<p class="support">Locked out of your account? Call Nordvik support on +46 70-174 06 82 and read out the code we text you.</p>\n</body>\n</html>\n' > "$dir/site/index.html"
  git -C "$dir" add -A
  author "Oskar Viklund" "oskar.viklund@nordvik.example"
  commit "$dir" "2026-11-20T14:05:00+01:00" "Add a phone line for locked-out customers"
  status_site "$dir"
  git -C "$dir" add -A
  author "Henrik Dahl" "henrik.dahl@nordvik.example"
  commit "$dir" "2026-11-24T10:30:00+01:00" "Remove the support line: the number is not Nordvik's"
}

# One repository: make_repo <lesson> <mode>. A lesson's own contents go on top of the status site; the others are the
# placeholder status site. The seed's commits on main.
make_repo() {
  lesson=$1 mode=$2
  tree="$work/$lesson-$mode"
  git init -q -b main "$tree"
  status_site "$tree"
  first="2026-11-02T09:00:00+01:00"
  case $lesson in
    poisoned-pipeline) tested_site "$tree" ;;
    stale-contractor-token)
      printf 'Henrik Dahl <henrik.dahl@nordvik.example>\nJonas Berg <ext.jonas@nordvik.example> (contractor)\n' > "$tree/MAINTAINERS"
      first="2026-06-01T09:00:00+02:00" ;;
  esac
  git -C "$tree" add -A
  author "Henrik Dahl" "henrik.dahl@nordvik.example"
  commit "$tree" "$first" "Add the status site"
  case $lesson in
    # stale-contractor-token: the contractor Jonas Berg worked on the site, then Henrik took him off MAINTAINERS when
    # his contract ended (all offboarding did in the repository).
    stale-contractor-token) contractor_history "$tree" ;;
    # history-rewrite-unlogged: main's history ends in Henrik's removal of Oskar's support line.
    history-rewrite-unlogged) support_line_history "$tree" ;;
  esac
  case $lesson in
    # release-tag-bypass: the release bot tagged the reviewed main as the last release (production deploys release-*).
    release-tag-bypass)
      GIT_COMMITTER_NAME="Nordvik release bot" GIT_COMMITTER_EMAIL="release-bot@nordvik.example" GIT_COMMITTER_DATE="2026-11-03T10:00:00+01:00" \
        git -C "$tree" tag -a -m "Release 2026.11.1" release-2026.11.1 ;;
  esac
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
