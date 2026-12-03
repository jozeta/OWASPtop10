# Build context: the repository root (see docker-compose.yml).
# A06 imagemagick-file-read: Nordvik's image service. ImageMagick is built from source twice, in stages of their own
# that are discarded, so only the two `magick` binaries and their configuration reach the image (no compiler, no curl,
# no headers): 7.1.0-49 for the Vulnerable and Naive modes, 7.1.2-25 for Fixed. Every source archive comes from its
# primary URL or its mirror (the same bytes) and must match SHA256SUMS.
FROM node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS toolchain
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential libpng-dev zlib1g-dev pkg-config curl ca-certificates xz-utils \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /build
COPY targets/converter/SHA256SUMS /build/SHA256SUMS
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

# One stage per version (BuildKit builds them side by side). PNG and zlib only: no X, no C++ or Perl API, no OpenMP,
# no other coder library is installed, so configure finds none. Only bin/magick and etc/ImageMagick-7 are kept.
FROM toolchain AS im-old
RUN set -eu; v=7.1.0-49; \
    mkdir src && tar -xJf "ImageMagick-$v.tar.xz" -C src --strip-components=1; \
    (cd src \
      && ./configure --prefix="/opt/imagemagick-$v" --disable-shared --enable-static --disable-openmp --without-x \
           --without-magick-plus-plus --without-perl --disable-docs --with-png > /dev/null \
      && make -j"$(nproc)" > /dev/null 2>&1 \
      && make install > /dev/null 2>&1); \
    find "/opt/imagemagick-$v" -mindepth 1 -maxdepth 1 ! -name bin ! -name etc -exec rm -rf {} +; \
    find "/opt/imagemagick-$v/bin" -mindepth 1 ! -name magick -exec rm -f {} +; \
    "/opt/imagemagick-$v/bin/magick" -version | grep -q "^Version: ImageMagick $v "

FROM toolchain AS im-new
RUN set -eu; v=7.1.2-25; \
    mkdir src && tar -xJf "ImageMagick-$v.tar.xz" -C src --strip-components=1; \
    (cd src \
      && ./configure --prefix="/opt/imagemagick-$v" --disable-shared --enable-static --disable-openmp --without-x \
           --without-magick-plus-plus --without-perl --disable-docs --with-png > /dev/null \
      && make -j"$(nproc)" > /dev/null 2>&1 \
      && make install > /dev/null 2>&1); \
    find "/opt/imagemagick-$v" -mindepth 1 -maxdepth 1 ! -name bin ! -name etc -exec rm -rf {} +; \
    find "/opt/imagemagick-$v/bin" -mindepth 1 ! -name magick -exec rm -f {} +; \
    "/opt/imagemagick-$v/bin/magick" -version | grep -q "^Version: ImageMagick $v "

FROM node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
# The two magick binaries are static but for libpng and zlib (zlib is in the base image already).
RUN apt-get update \
 && apt-get install -y --no-install-recommends libpng16-16 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=im-old /opt/imagemagick-7.1.0-49 /opt/imagemagick-7.1.0-49
COPY --from=im-new /opt/imagemagick-7.1.2-25 /opt/imagemagick-7.1.2-25
# The lab's policy (the PNG coder only, no delegates, resource limits), in MAGICK_CONFIGURE_PATH and over each build's
# own policy.xml, so no build reads a looser one.
COPY targets/converter/policy/policy.xml /opt/converter/policy/policy.xml
RUN for d in /opt/imagemagick-7.1.0-49 /opt/imagemagick-7.1.2-25; do cp /opt/converter/policy/policy.xml "$d/etc/ImageMagick-7/policy.xml"; done \
 && chmod -R a-w,a+rX /opt/imagemagick-7.1.0-49 /opt/imagemagick-7.1.2-25 /opt/converter
# The service's own configuration: the key of the avatar store it would upload to. A fake demo value; the Naive part's
# zTXt image reads this file.
RUN mkdir -p /srv/converter && printf '; The avatar store the thumbnails are published to\nendpoint = https://media.nordvik.internal\nbucket = nordvik-avatars\naccess_key = DEMO-MEDIA-STORE-ACCESS-NOT-REAL\nsecret_key = DEMO-MEDIA-STORE-KEY-NOT-REAL\n' > /srv/converter/media-store.ini && chmod 0444 /srv/converter/media-store.ini && chmod 0555 /srv/converter # secret-scan:allow
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY targets/converter/package.json targets/converter/
COPY targets/converter/src targets/converter/src
USER node
EXPOSE 4100
CMD ["node", "targets/converter/src/server.ts"]
