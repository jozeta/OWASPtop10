---
id: unsigned-update
category: A08
vulnerability: Unsigned software update
title: An update over the hotel Wi-Fi that nobody signed
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 60
needs: agent
cwe: CWE-494
severity: 5
severity_reason: Anyone on the same Wi-Fi runs their own code on a customer's laptop
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-7-field: customer
guide-8-field: secret
guide-8-submit: default
guide-14-field: customer
guide-15-field: secret
guide-15-submit: default
guide-6: Erik asks his laptop to check for updates.
guide-6-highlight: bank-details.pdf
guide-11: Erik's laptop checks for updates, in the naive mode.
guide-13: The laptop checks again, with the swapped manifest.
guide-17: The laptop checks for updates, in the fixed mode.
guide-1-why: Erik signs in to the customer portal from his laptop, at the hotel, on its Wi-Fi. His customer name first.
guide-2-why: His password. He lands on Devices: his laptop runs Nordvik Desktop 4.2.0, which reports to the portal every few seconds.
guide-3-why: The attacker is on the same Wi-Fi. Her update is two files: `VERSION` says 4.2.1, and `install.sh` runs `id`, `hostname` and lists the laptop's Documents, to its output only. Nothing else.
guide-4-why: She packs the two files the way Nordvik ships an update, as a `.tar.gz` named `nordvik-desktop-4.2.1.tar.gz`.
guide-5-why: `wifi-swap.py` puts her package on the Wi-Fi's swap list: a plain-HTTP download of that name from Erik's laptop now gets her file instead of Nordvik's.
guide-6-why: Erik asks his laptop to check for updates. It reads `latest.json` over HTTP, downloads the package through the Wi-Fi and runs its `install.sh`. The update log is her commands' output, from his laptop.
guide-7-why: Sign in again in this mode: each mode has its own sessions, and its own laptop at 4.2.0.
guide-8-why: The same password. Devices: Nordvik Desktop 4.2.0.
guide-9-why: The same package as before, packed again.
guide-10-why: The same swap for this mode's feed: only the package.
guide-11-why: The naive agent compares the package's SHA-256 with the hash in `latest.json`. Her package is not Nordvik's: "checksum mismatch", and 4.2.0 stays.
guide-12-why: But `latest.json` came over the same plain HTTP, unsigned. `--manifest` swaps it too, with her package's hash in it.
guide-13-why: Check again. The package matches the manifest she wrote, and her `install.sh` runs: the same log as before.
guide-14-why: Sign in in the fixed mode.
guide-15-why: The same password.
guide-16-why: Both files swapped this time: her package, and a manifest that names it and its hash.
guide-17-why: The fixed agent downloads over HTTPS, so the Wi-Fi sees a tunnel and has nothing to swap, and it checks the manifest's Ed25519 signature with Nordvik's key. The genuine 4.2.1 is installed.
summary-vulnerability: The desktop agent downloads its update over HTTP and installs it with no check that Nordvik produced it.
summary-exploit: The Wi-Fi swaps in the attacker's package, which runs on Erik's laptop as Erik and lists his documents.
summary-fix: Fixed uses HTTPS and installs only a package whose signed manifest verifies against the agent's pinned key.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Software_Supply_Chain_Security_Cheat_Sheet.html
source: agent/src/variants/unsigned-update
---

## What

Software that updates itself downloads code and runs it. Whoever can change what arrives decides what runs, with the
app's rights, on every machine that installs the update. So a client has to know that an update is the vendor's own,
whatever network it came over and whichever server answered.

Nordvik's customers can install **Nordvik Desktop**, an app that keeps their invoices on their computer. It reports to
the customer portal every few seconds (the portal's **Devices** page shows it), and when the customer asks, it checks
Nordvik's update feed: `latest.json` names the newest version, its package `nordvik-desktop-<version>.tar.gz` and the
package's SHA-256. The app unpacks the package and runs its `install.sh`, whose output is the update log on the Devices
page.

Erik is at the Fjällstuga hotel again, and the hotel's Wi-Fi is the attacker's (as in the cleartext-login lesson):
every connection his laptop makes goes through her proxy. She cannot read or change HTTPS, but she can answer a
plain-HTTP request herself. Her `wifi-swap.py` puts a file on the proxy's swap list, and a download of that name from
Erik's laptop gets her file instead of the portal's.

Her update runs exactly three commands, `id`, `hostname` and `ls -m` of Erik's Documents, and prints their output.
Nothing interactive, nothing sent anywhere: the update log is the proof. The Victim pane is Erik's browser.

## Demo

**1. Vulnerable.** Erik signs in from the hotel. His customer name:

```victim
erik.lund
```

and his password:

```victim
lingonberry-2021
```

**Your devices**: Erik's laptop, `Nordvik Desktop 4.2.0 · online`, last seen just now. The attacker writes her
update:

```attacker-terminal
cat /opt/payloads/a08/update/install.sh
```

`id`, `hostname`, `echo "Documents: $(ls -m /srv/laptop/Documents)"`, and a `VERSION` file beside it saying `4.2.1`.
She packs them as Nordvik names its packages:

```attacker-terminal
tar -czf ~/nordvik-desktop-4.2.1.tar.gz -C /opt/payloads/a08/update .
```

and puts the package on the Wi-Fi's swap list for this feed:

```attacker-terminal
/opt/tools/wifi-swap.py vulnerable ~/nordvik-desktop-4.2.1.tar.gz
```

`Swapping vulnerable/downloads/nordvik-desktop-4.2.1.tar.gz (… bytes) for 10 minutes.` Erik asks his laptop to check
for updates:

```victim-link
account/devices?check=now
```

"Your laptop will check for updates in a few seconds." Then the row changes to **Nordvik Desktop 4.2.1 · updated**,
and the update log is the attacker's: `uid=1000(node) gid=1000(node) groups=1000(node)`, `eriks-laptop` and
`Documents: bank-details.pdf, payslips-2026.pdf`. Her code ran on Erik's laptop, as Erik. The trace shows
`downloads: latest.json over HTTP` and no download of the package: the Wi-Fi answered that one itself.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The agent now checks the package's SHA-256 against the hash in
`latest.json`. Sign in again:

```victim
erik.lund
```

```victim
lingonberry-2021
```

The same package and the same swap, for this feed:

```attacker-terminal
tar -czf ~/nordvik-desktop-4.2.1.tar.gz -C /opt/payloads/a08/update .
```

```attacker-terminal
/opt/tools/wifi-swap.py naive ~/nordvik-desktop-4.2.1.tar.gz
```

```victim-link
account/devices?check=now
```

**Nordvik Desktop 4.2.0 · checksum mismatch.** The log names both hashes: the package's, and the one `latest.json`
says. The check worked against a swapped package. But `latest.json` came from the same plain-HTTP feed, signed by
nobody, so the attacker swaps it too. `--manifest` writes one that names her package and its hash:

```attacker-terminal
/opt/tools/wifi-swap.py naive ~/nordvik-desktop-4.2.1.tar.gz --manifest
```

```victim-link
account/devices?check=now
```

**Nordvik Desktop 4.2.1 · updated**, and the same log as before: `id`, `eriks-laptop` and Erik's Documents. A hash
proves that two things match. It says nothing about who wrote the thing it is compared with.

**3. Fixed.** Switch to *Fixed* (press `3`). Sign in:

```victim
erik.lund
```

```victim
lingonberry-2021
```

The attacker swaps both files at once, her package and a manifest naming it:

```attacker-terminal
/opt/tools/wifi-swap.py fixed ~/nordvik-desktop-4.2.1.tar.gz --manifest
```

```victim-link
account/devices?check=now
```

**Nordvik Desktop 4.2.1 · updated**, and the log is Nordvik's own installer: `Installed Nordvik Desktop 4.2.1`. The
fixed agent fetches its feed over HTTPS, so the Wi-Fi saw only a tunnel and had nothing to swap (its capture has no
`swapped` line for fixed). And even a feed server in the attacker's hands could not change the update: the manifest
must carry Nordvik's signature.

## Why

`vulnerable.ts` fetches the feed over plain HTTP and installs whatever package arrives:

```ts
feed: "http://portal.nordvik.example/v/unsigned-update/vulnerable/downloads/",
const manifest = parseManifest(await download("latest.json"));
const pkg = await download(manifest.file);
return { manifest, pkg };
```

- Plain HTTP can be read and answered by anyone between the laptop and the server: a hotel's Wi-Fi, a café's router, an
  ISP. Nothing tells the agent that the bytes came from Nordvik.
- The package is code. The agent runs its `install.sh` with the app's own rights, so changing the download is running
  code on the customer's machine.

The naive fix checks the package against the manifest:

```ts
const manifest = parseManifest(await download("latest.json"));
if (got !== manifest.sha256) return checksumMismatch(manifest, got);
```

- The hash and the package travel the same way, over the same plain HTTP. Whoever can swap one can swap both, and
  write the hash of their own package.
- A checksum catches a broken download. It is no proof of origin unless the checksum itself comes from somewhere the
  attacker cannot write.

## Fix

`fixed.ts` fetches over HTTPS and trusts only what Nordvik's release key signed:

```ts
feed: "https://portal.nordvik.example/v/unsigned-update/fixed/downloads/",
const signature = await download("latest.json.sig").catch(() => null);
if (!signature || !verify(null, signed, releaseKey, signature)) return signatureInvalid();
```

- **Sign the release, verify on the client.** Nordvik signs `latest.json` with an Ed25519 private key that never leaves
  its build (here it exists only in a discarded build stage). The agent checks the signature with the **public key it
  was installed with** (`releaseKey`, pinned at install; the portal serves it at `/__updates/nordvik-desktop.pub` only
  for the agent's first start). Then the package's SHA-256 is checked against the *signed* manifest, so the signature
  covers the package too.
- **HTTPS as well.** TLS keeps the network out of the download, here against a CA the agent pins. It does not protect
  against a compromised download server or mirror; the signature does, because the key is not on that server.
- **Refuse, don't fall back.** A missing or wrong signature is a refused update ("signature invalid"), never an install
  without the check. A manifest signed by any other key is refused the same way.
- **Only newer versions.** The agent installs nothing that is not newer than what it runs (in every mode), because a
  signed old release with a known bug is still signed. A real updater would also sign the package itself, and keep the
  signing key offline or in a hardware module. Frameworks such as
  [The Update Framework](https://theupdateframework.io/) cover these, and key rotation.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- An update is code: who can change it in transit, or on the server, runs code on every machine that installs it.
- Fetch updates over HTTPS, and verify a signature made with the vendor's key, checked against a public key the client
  already has. A hash from the same channel proves nothing about origin.
- Keep the signing key off the build and download servers; refuse unsigned, wrongly signed and older releases.
- Weakness: [CWE-494: Download of Code Without Integrity Check](https://cwe.mitre.org/data/definitions/494.html), and
  [CWE-345: Insufficient Verification of Data Authenticity](https://cwe.mitre.org/data/definitions/345.html).
- Further reading: the [OWASP Software Supply Chain Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Software_Supply_Chain_Security_Cheat_Sheet.html)
  and Node's [`crypto.verify`](https://nodejs.org/api/crypto.html).
