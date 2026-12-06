#!/bin/sh
# A08 unsigned-update: Nordvik Desktop 4.2.1, the genuine release, made in a discarded build stage of
# targets/portal/Dockerfile (like the lab CA). Writes to $1: the package, its manifest latest.json, the manifest's
# Ed25519 signature latest.json.sig, and the public release key nordvik-desktop.pub. The private key is made in a
# folder of the stage that is never copied on, so it is in no shipped layer.
set -eu
out=$1
work=$(mktemp -d)
mkdir -p "$work/pkg" "$out"

printf '4.2.1\n' > "$work/pkg/VERSION"
cat > "$work/pkg/install.sh" <<'EOF'
#!/bin/sh
# Nordvik Desktop 4.2.1: the installer.
echo "Installed Nordvik Desktop 4.2.1"
EOF
chmod 0644 "$work/pkg/VERSION" "$work/pkg/install.sh"
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime=@1764547200 -C "$work/pkg" -cf - . | gzip -n > "$out/nordvik-desktop-4.2.1.tar.gz"

sha=$(sha256sum "$out/nordvik-desktop-4.2.1.tar.gz" | cut -d' ' -f1)
printf '{"version":"4.2.1","file":"nordvik-desktop-4.2.1.tar.gz","sha256":"%s"}\n' "$sha" > "$out/latest.json"

(umask 077; openssl genpkey -algorithm ed25519 -out "$work/release-signing.pem")
openssl pkey -in "$work/release-signing.pem" -pubout -out "$out/nordvik-desktop.pub"
openssl pkeyutl -sign -inkey "$work/release-signing.pem" -rawin -in "$out/latest.json" -out "$out/latest.json.sig"
openssl pkeyutl -verify -pubin -inkey "$out/nordvik-desktop.pub" -rawin -in "$out/latest.json" -sigfile "$out/latest.json.sig"
rm -rf "$work"
