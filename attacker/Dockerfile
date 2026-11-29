# The attacker box: Kali with the tools the lessons use, shown in the presenter as a web terminal
# (ttyd + tmux). Build context: attacker/ (see docker-compose.yml). Runs as the non-root user `kali`.
# Pinned by its multi-arch manifest-list digest (arm64 and amd64), so every build starts from the
# same base; Dependabot bumps it monthly. The apt packages below still come from the rolling repo.
FROM kalilinux/kali-rolling:latest@sha256:69a9a33d98a584a537bd0f7144d20c3b6d23f3bafa9ffcf0cadf4c5f186d02ff

# john (A02 password cracking: Raw-MD5, dynamic_4/24/25, PBKDF2-HMAC-SHA1, Argon2, HMAC-SHA256 for a JWT)
# and python3-z3 (the V8 Math.random predictor in tools/), from the Kali repo and not pinned (a rolling repo drops old versions; a stack test checks the formats and z3). Kali
# ships no jwt2john.py; the lesson converts a token with a one-line python3 command. John is the only cracker (R7).
# hydra (A07 brute force, stuffing, spraying): every lesson fence uses `hydra -I` and the success
# condition form that `hydra -U http-post-form` (v9.7) documents, "<url>:<form>:S=<string>" ("you can
# only define S= *OR* F="), as "/path:staff=^USER^&secret=^PASS^:S=Location". The 303 a sign-in
# answers with is the only response that carries a Location header, so a throttled 429 or a wrong
# password counts as a failure, never as a found password (a failure string would let both through).
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ttyd tmux netcat-traditional curl sqlmap ffuf hydra python3 iproute2 ca-certificates \
      john python3-z3 \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 1000 --shell /bin/bash kali

COPY tmux.conf /etc/tmux.conf
COPY keys.py /opt/keys.py
COPY collector.py /opt/collector.py
COPY entrypoint.sh /opt/entrypoint.sh
# The hotel Wi-Fi proxy (A02 cleartext transport) and the crypto helper scripts (A02).
COPY wifi.py /opt/wifi.py
COPY tools /opt/tools
# ffuf and small in-repo wordlists (A01 forced browsing, A07 sign-in, A10 host and port sweeps): no
# download at build or run time, and every run finds the same results.
# The collector's attacker pages (the A01 CSRF decoys and phishing look-alike) and ffuf's wordlists:
# read-only, like the rest of /opt.
COPY pages /opt/pages
COPY wordlists /opt/wordlists
# hex4.txt: the 65 536 four-digit hex strings 0000 to ffff (A02 predictable tokens), made here and not kept in the repo.
RUN python3 -c "print('\\n'.join('%04x' % i for i in range(65536)))" > /opt/wordlists/hex4.txt
RUN chmod 0555 /opt/keys.py /opt/collector.py /opt/wifi.py /opt/entrypoint.sh /opt/pages /opt/wordlists /opt/tools \
 && chmod 0444 /opt/pages/* /opt/wordlists/* \
 && chmod 0555 /opt/tools/*

USER kali
WORKDIR /home/kali
# The shell inside tmux must run in a UTF-8 locale, or readline treats each byte of non-ASCII text
# as a Meta key. The entrypoint forces the same values.
ENV TERM=xterm-256color LANG=C.UTF-8 LC_ALL=C.UTF-8
# ttyd and keys bind to ATTACKER_BIND only (the address on the `front` network), the collector to
# COLLECTOR_BIND (the address on `nordvik`) and COLLECTOR_PUBLIC_BIND (on the stand-in `internet`, A10);
# the first two have no defaults, the entrypoint refuses to start without them. The Wi-Fi proxy binds to
# WIFI_BIND (no default either) and takes connections from WIFI_CLIENTS only. See docker-compose.yml.
EXPOSE 7681 7001 8000 3128
ENTRYPOINT ["/opt/entrypoint.sh"]
