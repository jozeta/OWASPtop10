# Build context: the repository root (see docker-compose.yml).
FROM php:8.3-apache@sha256:28e8ffe3a7265b554113c252d42f1367edcc7f2d4d925f87c31b8529e1e58fcd
# Listen on 8080 (no privileged port), and serve the same on the default virtual host.
COPY targets/intranet/apache-ports.conf /etc/apache2/ports.conf
COPY targets/intranet/zz-nordvik.conf /etc/apache2/conf-available/zz-nordvik.conf
RUN sed -i 's/<VirtualHost \*:80>/<VirtualHost *:8080>/' /etc/apache2/sites-available/000-default.conf \
 && a2enmod headers rewrite \
 && a2enconf zz-nordvik
# iputils-ping comes unpinned from the Debian release of the (digest-pinned) base image, so the
# package version moves only with the base. It is the only added package: nothing else in the image
# needs one, and every extra package is extra attack surface.
# ping is IT's Network check (A03 cmdi-append), the only package added to the image. It runs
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
# Run as www-data: no setuid/chown needed, so no capabilities. The pid, lock and run dirs are tmpfs (see docker-compose.yml).
USER www-data
EXPOSE 8080
