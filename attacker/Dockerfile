# The attacker box: Kali with the tools the lessons use, shown in the presenter as a web terminal
# (ttyd + tmux). Build context: attacker/ (see docker-compose.yml). Runs as the non-root user `kali`.
# Pinned by its multi-arch manifest-list digest (arm64 and amd64), so every build starts from the
# same base; Dependabot bumps it monthly. The apt packages below still come from the rolling repo.

# Node and npm (A08) come from the same pinned Node 24 image the targets use, declared as a stage so the pin check
# and Dependabot see it; only the node binary and npm are copied (below).
FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS node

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
      git postgresql-client awscli libxml2-utils python3-venv \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 1000 --shell /bin/bash kali
# A05: git (exposed-git: `git --no-pager log` on the dumped history), postgresql-client (verbose-errors:
# `psql` with the leaked reporting role's URL), awscli (public-bucket: Kali ships the AWS CLI v2, so no
# installer is needed) and libxml2-utils (public-bucket: `xmllint --format -` indents the bucket's XML), from the
# Kali repo and unpinned like the packages above.
# git-dumper (exposed-git) is not in Kali, so it comes from PyPI, pinned by version and hash, in a venv of its own.
# It writes paths the server it dumps chooses (it has had advisories for that, and 1.0.9 only warns about a
# non-empty output folder), so it is run only against the lab, into a fresh folder (the lesson's fence
# starts with `rm -rf`).
# Its dependencies are listed too, each with its files' SHA-256 (git-dumper-requirements.txt): --require-hashes and
# --no-deps install exactly those files, nothing resolved, or fail.
COPY git-dumper-requirements.txt /tmp/git-dumper-requirements.txt
RUN python3 -m venv /opt/git-dumper \
 && /opt/git-dumper/bin/pip install --no-cache-dir --disable-pip-version-check --require-hashes --no-deps -r /tmp/git-dumper-requirements.txt \
 && rm /tmp/git-dumper-requirements.txt \
 && ln -s /opt/git-dumper/bin/git-dumper /usr/local/bin/git-dumper

# Node and npm (A08: `npm publish` in dependency-confusion, `node` for the payloads), copied from the same pinned
# Node 24 image the targets use (Node v24.22.3, npm 11.19.1), not from Kali's apt: the node binary and npm's package,
# then the npm and npx links as the Node image makes them (nothing else of its /usr/local: no yarn, no corepack).
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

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
# The offline advisory snapshot (A06): vulncheck.py reads it, no database download, read-only like the rest of /opt.
COPY advisories /opt/advisories
# hex4.txt: the 65 536 four-digit hex strings 0000 to ffff (A02 predictable tokens), made here and not kept in the repo.
RUN python3 -c "print('\\n'.join('%04x' % i for i in range(65536)))" > /opt/wordlists/hex4.txt
# The attacker's own AWS account (A05 public-bucket), fake keys: the config is copied, the credentials written here.
COPY aws/config /opt/aws/config
RUN printf '[default]\naws_access_key_id = DEMO-ATTACKER-ACCESS-KEY-NOT-REAL\naws_secret_access_key = DEMO-ATTACKER-SECRET-KEY-NOT-REAL\n' > /opt/aws/credentials # secret-scan:allow
# A08's lab payloads (the skimmer templates the entrypoint renders into ~/a08, the npm packages, the update) and the
# attacker's npm account on the public registry stand-in (a fake token): read-only, like the rest of /opt.
COPY payloads /opt/payloads
COPY npm/npmrc /opt/npm/npmrc
# The CI/CD lab's sold laptop (CICD-SEC-2 stale-contractor-token, P-F17): the former contractor ext.jonas's home folder
# per mode, his git config, the password git saved for Nordvik Git and his personal access token (fake values, in no
# wordlist; the forge's own are in targets/forge/src/variants/stale-contractor-token/accounts.ts). Read-only: the
# fences copy what they use into ~. Root-owned 0644 files in 0755 folders, not /opt's usual 0444/0555: a 0444 copy in ~
# would make the next `cp` of the same file fail (Ruling T6-C1).
RUN for m in vulnerable naive fixed; do mkdir -p /opt/leaks/jonas-laptop/$m/.config/nordvik \
 && printf '[user]\n\tname = Jonas Berg\n\temail = ext.jonas@nordvik.example\n[credential]\n\thelper = store\n' > /opt/leaks/jonas-laptop/$m/.gitconfig; done
RUN printf 'http://ext.jonas:blabarsris-Molo-34@10.68.0.23:3000\n' > /opt/leaks/jonas-laptop/vulnerable/.git-credentials && printf 'DEMO-PAT-JONAS-4C1E8A93D27B605F-NOT-REAL\n' > /opt/leaks/jonas-laptop/vulnerable/.config/nordvik/token # secret-scan:allow
RUN printf 'http://ext.jonas:sjobod-Tang-61@10.68.0.23:3000\n' > /opt/leaks/jonas-laptop/naive/.git-credentials && printf 'DEMO-PAT-JONAS-9B72F0C4E1D8A356-NOT-REAL\n' > /opt/leaks/jonas-laptop/naive/.config/nordvik/token # secret-scan:allow
RUN printf 'http://ext.jonas:granskog-Lav-09@10.68.0.23:3000\n' > /opt/leaks/jonas-laptop/fixed/.git-credentials && printf 'DEMO-PAT-JONAS-E5A13D96B0C247F8-NOT-REAL\n' > /opt/leaks/jonas-laptop/fixed/.config/nordvik/token # secret-scan:allow
RUN find /opt/leaks -type d -exec chmod 0755 {} + && find /opt/leaks -type f -exec chmod 0644 {} +
RUN chmod 0555 /opt/keys.py /opt/collector.py /opt/wifi.py /opt/entrypoint.sh /opt/pages /opt/wordlists /opt/advisories /opt/tools /opt/aws /opt/npm \
 && chmod 0444 /opt/pages/* /opt/wordlists/* /opt/advisories/* /opt/aws/* /opt/npm/npmrc \
 && chmod 0555 /opt/tools/* \
 && find /opt/payloads -type d -exec chmod 0555 {} + \
 && find /opt/payloads -type f -exec chmod 0444 {} +
# The CI/CD lab (P-F17): the identity the attacker's commits carry (a fence may name another with `-c user.name=…`), in
# git's read-only system config, so `git commit` never stops at "Author identity unknown".
RUN printf '[user]\n\tname = kali\n\temail = kali@attacker.example\n[init]\n\tdefaultBranch = main\n[advice]\n\tdetachedHead = false\n' > /etc/gitconfig \
 && chmod 0444 /etc/gitconfig

USER kali
WORKDIR /home/kali
# The shell inside tmux must run in a UTF-8 locale, or readline treats each byte of non-ASCII text
# as a Meta key. The entrypoint forces the same values.
ENV TERM=xterm-256color LANG=C.UTF-8 LC_ALL=C.UTF-8
# No pager may wait for a key in front of the room (A05: psql, the AWS CLI; git fences use --no-pager).
# The AWS CLI reads the attacker's own profile from the read-only /opt/aws.
ENV PAGER=cat PSQL_PAGER=cat AWS_PAGER="" \
    AWS_CONFIG_FILE=/opt/aws/config AWS_SHARED_CREDENTIALS_FILE=/opt/aws/credentials
# npm reads the attacker's own account from the read-only /opt/npm; its cache is ~/.npm on the home tmpfs.
ENV NPM_CONFIG_USERCONFIG=/opt/npm/npmrc
# The CI/CD lab (P-F17): git never asks (a missing password fails at once, it doesn't wait 90 s in front of the room)
# and never opens an editor (a merge or a tag takes its message as given).
ENV GIT_TERMINAL_PROMPT=0 GIT_EDITOR=true
# ttyd and keys bind to ATTACKER_BIND only (the address on the `front` network), the collector to
# COLLECTOR_BIND (the address on `nordvik`) and COLLECTOR_PUBLIC_BIND (on the stand-in `internet`, A10);
# the first two have no defaults, the entrypoint refuses to start without them. The Wi-Fi proxy binds to
# WIFI_BIND (no default either) and takes connections from WIFI_CLIENTS only. See docker-compose.yml.
EXPOSE 7681 7001 8000 3128
ENTRYPOINT ["/opt/entrypoint.sh"]
