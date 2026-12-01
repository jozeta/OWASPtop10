#!/bin/sh
# The staff handbook's git history (A05 exposed-git), made at image build in a discarded stage of
# targets/intranet/Dockerfile. Three commits by Henrik Dahl with fixed dates and file modes, so the object ids,
# and the backup archive's bytes, are the same on every build. The first commit has the editor's password in
# config.php; the third moves it out of the repository (the server keeps its hash) and never changes it.
#
# Usage: make-repo.sh <the site's folder> <out folder>. Writes <out>/vulnerable (the checkout with .git),
# <out>/naive (the same, plus handbook-backup.tar.gz of the checkout, .git included) and <out>/fixed (the
# checkout without .git, the site built into public/).
set -eu
umask 022

site=$1
out=$2
work=$(mktemp -d)
repo=$work/handbook

export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
export GIT_AUTHOR_NAME='Henrik Dahl' GIT_AUTHOR_EMAIL='henrik.dahl@nordvik.example'
export GIT_COMMITTER_NAME='Henrik Dahl' GIT_COMMITTER_EMAIL='henrik.dahl@nordvik.example'

# commit <date> <message>: every file 0644, then one commit dated <date> (author and committer).
commit() {
  find "$repo" -path "$repo/.git" -prune -o -type f -exec chmod 0644 {} +
  git -C "$repo" add -A
  GIT_AUTHOR_DATE=$1 GIT_COMMITTER_DATE=$1 git -C "$repo" commit -q -m "$2"
}

git init -q -b main "$repo"
git -C "$repo" remote add origin 'git@git.nordvik.internal:it/handbook.git'
git -C "$repo" config branch.main.remote origin
git -C "$repo" config branch.main.merge refs/heads/main
mkdir -p "$repo/admin"

# 1. The site, without the travel page, and the editor's password in config.php.
OLD_SECRET='Midnattsol-Handbook-19' # secret-scan:allow (the lesson's demo password, in the history on purpose)
cp "$site/lib.php" "$repo/lib.php"
cp "$site/admin/index.php" "$repo/admin/index.php"
sed '/travel\.php/d' "$site/index.php" > "$repo/index.php"
cat > "$repo/config.php" <<'PHP'
<?php
// Handbook settings.
$config = [
    'admin_user' => 'handbook',
    'admin_password' => '@OLD_SECRET@',
];
// lib.php checks the password against a hash.
$config['admin_hash'] = password_hash($config['admin_password'], PASSWORD_DEFAULT);

return $config;
PHP
sed -i "s/@OLD_SECRET@/$OLD_SECRET/" "$repo/config.php"
commit '2019-03-04T09:12:00+01:00' 'Staff handbook site'

# 2. The travel policy page, linked from the front page.
cp "$site/travel.php" "$repo/travel.php"
cp "$site/index.php" "$repo/index.php"
commit '2020-06-11T14:03:00+02:00' 'Add the travel policy page'

# 3. The password leaves the repository: config.php reads the editor's hash from the server.
cp "$site/config.php" "$repo/config.php"
commit '2021-09-20T08:47:00+02:00' 'Read the admin password from the server, not the repo'

# The index holds the files' stat data (times, inode numbers): rebuild it from HEAD without any, so the archive
# below is the same on every build. git refreshes it the first time it compares the files.
rm "$repo/.git/index"
git -C "$repo" read-tree HEAD

mkdir -p "$out"
cp -a "$repo" "$out/vulnerable"
cp -a "$repo" "$out/naive"
# The deploy script's backup of the checkout, .git included, left beside it.
(cd "$work" && tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -cf - handbook | gzip -n) > "$out/naive/handbook-backup.tar.gz"

# Fixed: the files of HEAD without .git, and the site built into public/, the only folder Apache serves.
mkdir -p "$out/fixed/public/admin"
git -C "$repo" archive HEAD | tar -x -C "$out/fixed"
cp "$repo/index.php" "$repo/travel.php" "$repo/lib.php" "$out/fixed/public/"
cp "$repo/admin/index.php" "$out/fixed/public/admin/index.php"

rm -rf "$work"
