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

FROM php:8.3-apache@sha256:28e8ffe3a7265b554113c252d42f1367edcc7f2d4d925f87c31b8529e1e58fcd
# Listen on 8080 (no privileged port), and serve the same on the default virtual host.
COPY targets/intranet/apache-ports.conf /etc/apache2/ports.conf
COPY targets/intranet/zz-nordvik.conf /etc/apache2/conf-available/zz-nordvik.conf
RUN sed -i 's/<VirtualHost \*:80>/<VirtualHost *:8080>/' /etc/apache2/sites-available/000-default.conf \
 && a2enmod headers rewrite \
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
# A05 xxe-file-read: the payment run's file transfer settings, next to Finance's app (outside the web root), read-only
# and owned by root. Written here, before USER, because www-data could not; the value is the plan's fake one.
RUN mkdir -p /var/www/data/finance && printf '; Bankgirot file transfer: the weekly supplier payment run\nhost = sftp.bankgirot.example\nuser = nordvik-payments\npassword = DEMO-BANKGIROT-SFTP-NOT-REAL\n' > /var/www/data/finance/bankgirot.ini && chmod 0444 /var/www/data/finance/bankgirot.ini # secret-scan:allow
# Run as www-data: no setuid/chown needed, so no capabilities. The pid, lock and run dirs are tmpfs (see docker-compose.yml).
USER www-data
EXPOSE 8080
