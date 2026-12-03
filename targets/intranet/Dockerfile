# Build context: the repository root (see docker-compose.yml).
# A05 exposed-git: the staff handbook's git history, made in a stage of its own and discarded, so the image ships
# the three checkouts but no git. Nothing is installed: the stages use only what their pinned images have.
FROM alpine/git:v2.54.1@sha256:27279f417b0d0f6267fe22468fb12ecc2dd84783e6b44a6642d1c31f61e174b7 AS handbook
COPY targets/intranet/src/variants/exposed-git /src
RUN sh /src/make-repo.sh /src/handbook /out

# Naive's backup archive of the checkout, with the php image's GNU tar and gzip (busybox's cannot make it the same
# on every build).
FROM php:8.3-apache@sha256:28e8ffe3a7265b554113c252d42f1367edcc7f2d4d925f87c31b8529e1e58fcd AS archive
COPY --from=handbook /out/naive /out/naive
COPY targets/intranet/src/variants/exposed-git/make-archive.sh /make-archive.sh
RUN sh /make-archive.sh /out/naive /out/handbook-backup.tar.gz

# A06 shellshock-cgi: the NAS firmware's GNU Bash 4.3, once with no patches and once with patches 001 to 026, built
# in a stage of its own and discarded, so only the two shells reach the image (no compiler, no curl). Every file comes
# from its primary URL or its mirror (the same bytes) and must match bash/SHA256SUMS.
FROM php:8.3-apache@sha256:28e8ffe3a7265b554113c252d42f1367edcc7f2d4d925f87c31b8529e1e58fcd AS bash
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential patch autotools-dev curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /build
COPY targets/intranet/bash/SHA256SUMS /build/SHA256SUMS
RUN set -eu; url=; mirror=; \
    while read -r a b c; do \
      case "$a" in \
        '#') case "$b" in url:) url=$c ;; mirror:) mirror=$c ;; esac ;; \
        '') ;; \
        *) curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 -o "$b" "$url" \
             || curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 -o "$b" "$mirror"; \
           url=; mirror= ;; \
      esac; \
    done < SHA256SUMS; \
    sha256sum -c --strict SHA256SUMS
# 4.3's sources predate GCC 14's stricter defaults and the current config.guess: build them as C17, with the
# distribution's config.guess and config.sub. Only bin/bash is kept.
RUN set -eu; \
    for spec in 4.3.0:0 4.3.26:26; do \
      v=${spec%:*}; n=${spec#*:}; \
      rm -rf src && mkdir src && tar -xzf bash-4.3.tar.gz -C src --strip-components=1; \
      i=1; while [ "$i" -le "$n" ]; do patch -d src -p0 -s < "$(printf 'bash43-%03d' "$i")"; i=$((i + 1)); done; \
      cp /usr/share/misc/config.guess /usr/share/misc/config.sub src/support/; \
      (cd src \
        && CFLAGS="-O2 -std=gnu17 -Wno-error=implicit-function-declaration -Wno-error=implicit-int -Wno-error=incompatible-pointer-types" \
           ./configure --prefix="/opt/bash-$v" --without-bash-malloc --disable-nls > /dev/null \
        && make -j"$(nproc)" > /dev/null 2>&1 \
        && make install > /dev/null 2>&1); \
      rm -rf "/opt/bash-$v/share" "/opt/bash-$v/include" "/opt/bash-$v/lib" "/opt/bash-$v/bin/bashbug"; \
      "/opt/bash-$v/bin/bash" --version | grep -q "version $v(1)-release"; \
    done

FROM php:8.3-apache@sha256:28e8ffe3a7265b554113c252d42f1367edcc7f2d4d925f87c31b8529e1e58fcd
# Listen on 8080 (no privileged port), and serve the same on the default virtual host.
COPY targets/intranet/apache-ports.conf /etc/apache2/ports.conf
COPY targets/intranet/zz-nordvik.conf /etc/apache2/conf-available/zz-nordvik.conf
# mod_cgi (prefork) runs the A06 NAS status script; Debian's /cgi-bin/ alias is turned off, so only the three URLs in
# zz-nordvik.conf run a script.
RUN sed -i 's/<VirtualHost \*:80>/<VirtualHost *:8080>/' /etc/apache2/sites-available/000-default.conf \
 && a2enmod headers rewrite cgi \
 && a2disconf serve-cgi-bin \
 && a2enconf zz-nordvik
# iputils-ping is IT's Network check (A03 cmdi-append) and the only package added to the image:
# nothing else needs one, and every extra package is extra attack surface. It comes unpinned from the
# Debian release of the (digest-pinned) base image, so its version moves only with the base. ping runs
# unprivileged through ICMP datagram sockets (Docker's default ping_group_range), so strip the setuid
# bit and the file capability the package may set: copying the binary drops its xattr.
RUN apt-get update \
 && apt-get install -y --no-install-recommends iputils-ping \
 && rm -rf /var/lib/apt/lists/* \
 && cp --no-preserve=all /usr/bin/ping /usr/bin/ping.plain \
 && mv /usr/bin/ping.plain /usr/bin/ping \
 && chmod 0755 /usr/bin/ping
COPY targets/intranet/php-nordvik.ini /usr/local/etc/php/conf.d/nordvik.ini
COPY targets/intranet/www /var/www/html
# Application code and data live outside the document root so they are never served directly.
COPY targets/intranet/src /var/www/src
COPY targets/intranet/data /var/www/data
# The handbook's three copies (A05 exposed-git), served only through the Alias in each mode's .conf.
COPY --from=handbook /out/vulnerable /var/www/handbook/vulnerable
COPY --from=handbook /out/naive /var/www/handbook/naive
COPY --from=archive /out/handbook-backup.tar.gz /var/www/handbook/naive/handbook-backup.tar.gz
COPY --from=handbook /out/fixed /var/www/handbook/fixed
# A06 shellshock-cgi: the two old shells, used by vulnerable.cgi and naive.cgi only (not on PATH; /bin/sh and
# /bin/bash stay the base image's). Root's and read-only, and so are the three status scripts.
COPY --from=bash /opt/bash-4.3.0 /opt/bash-4.3.0
COPY --from=bash /opt/bash-4.3.26 /opt/bash-4.3.26
RUN chmod -R 0555 /opt/bash-4.3.0 /opt/bash-4.3.26 /var/www/src/variants/shellshock-cgi/*.cgi
# The NAS's HR share lives on the /tmp tmpfs: the entrypoint makes its backups there as sparse files at every start
# (in an image layer, sparse files are stored in full: measured 105 MB for two of them).
RUN ln -s /tmp/fjordstore/shares /var/www/data/fjordstore/shares
COPY targets/intranet/entrypoint.sh /usr/local/bin/nordvik-entrypoint
# A05 xxe-file-read: the payment run's file transfer settings, next to Finance's app (outside the web root), read-only
# and owned by root. Written here, before USER, because www-data could not; the value is the plan's fake one.
RUN mkdir -p /var/www/data/finance && printf '; Bankgirot file transfer: the weekly supplier payment run\nhost = sftp.bankgirot.example\nuser = nordvik-payments\npassword = DEMO-BANKGIROT-SFTP-NOT-REAL\n' > /var/www/data/finance/bankgirot.ini && chmod 0444 /var/www/data/finance/bankgirot.ini # secret-scan:allow
# Run as www-data: no setuid/chown needed, so no capabilities. The pid, lock and run dirs are tmpfs (see docker-compose.yml).
USER www-data
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/nordvik-entrypoint"]
CMD ["apache2-foreground"]
