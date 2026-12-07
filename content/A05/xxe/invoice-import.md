---
id: xxe-file-read
category: A05
vulnerability: XML external entities
title: The e-invoice import reads the server's files
target: intranet
entry: finance/import
modes: vulnerable, naive, fixed
order: 50
cwe: CWE-611
severity: 4
severity_reason: Reads any file the web server can, the payment run's credentials included
copy: 1
guide-1-field: xml
guide-1-submit: default
guide-2-field: xml
guide-2-submit: default
guide-3-field: xml
guide-3-submit: default
guide-4-field: xml
guide-4-submit: default
guide-5-field: xml
guide-5-submit: default
guide-6-field: xml
guide-6-submit: default
guide-1-why: An ordinary Fjällgear invoice with one addition, a DOCTYPE that declares the entity `note` as the file `/etc/passwd`. The note says `&note;`, and the parser puts the file there: the preview shows the server's user list.
guide-2-why: The same invoice, the entity now names Finance's file transfer settings. The note shows the payment run's SFTP host, account and password, the key to the weekly supplier payments.
guide-3-why: The naive fix refuses any invoice whose text contains `file://`. The same invoice: "Invoices may not point to files."
guide-4-why: libxml also takes a plain path as an entity's address, with no `file://` in front. The same file, and the same SFTP password in the note.
guide-5-why: Fixed parses without expanding entities or loading DTDs, and refuses any invoice that has a DOCTYPE at all: "Invoices with a DOCTYPE are not accepted."
guide-6-why: A real supplier invoice has no DOCTYPE, so the import still works: Fjällgear AB, 12 450 SEK, "Winter boots, 30 pairs".
summary-vulnerability: The importer expands external entities, so a DOCTYPE can pull any file the server reads into the invoice note.
summary-exploit: An entity for `file:///etc/passwd` fills the note with the server's `/etc/passwd`, then Finance's payment run settings.
summary-fix: The parser expands no entities and loads no DTD, and any document with a DOCTYPE is refused.
guide-1-highlight: root:x:0:0:
guide-2-highlight: DEMO-BANKGIROT-SFTP-NOT-REAL
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/XML_External_Entity_Prevention_Cheat_Sheet.html
source: intranet/src/variants/xxe-file-read
---

## What

Suppliers send Nordvik their invoices as **e-invoices**, XML files. Finance pastes one into the intranet's
**Supplier e-invoices** page and gets a preview (supplier, invoice number, amount and the supplier's note)
before it is imported.

XML can do more than hold data. A document may start with a **DOCTYPE** that declares *entities*, named
pieces of text, and an *external* entity is text read from an address: a file, or a URL. PHP's XML parser,
libxml, ignores those unless it is told otherwise, but this import tells it to expand entities and load DTDs.
So an "invoice" whose note is an external entity shows the server's own files in the preview. This is
**XML external entities (XXE)**: a parser's settings, left at the dangerous end, turn an upload into a file
reader.

Here the Victim pane is the attacker's own browser: someone on the office network who can open Finance's
page, or a supplier whose e-invoice Finance previews.

## Demo

**1. Vulnerable.** The page is open in the Victim pane. Paste an invoice whose note is the entity `note`,
declared as the file `/etc/passwd`, and press **Preview import**:

```victim
<?xml version="1.0"?><!DOCTYPE Invoice [<!ENTITY note SYSTEM "file:///etc/passwd">]><Invoice><Supplier>Fjällgear AB</Supplier><Number>FG-2021-1188</Number><Amount>12450</Amount><Note>&note;</Note></Invoice>
```

Fjällgear AB, FG-2021-1188, 12 450 SEK, and in the note the server's `/etc/passwd`, from `root:x:0:0:` down.
The trace strip shows `invoice import: DOCTYPE with external entity → expanded`. Any file the web server can
read is one invoice away. Finance keeps the payment run's file transfer settings next to the app:

```victim
<?xml version="1.0"?><!DOCTYPE Invoice [<!ENTITY note SYSTEM "file:///var/www/data/finance/bankgirot.ini">]><Invoice><Supplier>Fjällgear AB</Supplier><Number>FG-2021-1188</Number><Amount>12450</Amount><Note>&note;</Note></Invoice>
```

"Bankgirot file transfer: the weekly supplier payment run": the SFTP host, the account `nordvik-payments`
and its password. Whoever has them can put a payment file of their own into next week's run.

**2. Naive fix.** Switch to *Naive fix* (press `2`). This version refuses an invoice that points to a file.
The same invoice:

```victim
<?xml version="1.0"?><!DOCTYPE Invoice [<!ENTITY note SYSTEM "file:///var/www/data/finance/bankgirot.ini">]><Invoice><Supplier>Fjällgear AB</Supplier><Number>FG-2021-1188</Number><Amount>12450</Amount><Note>&note;</Note></Invoice>
```

"Invoices may not point to files.", and the trace shows `invoice import: refused (file://)`. But an entity's
address doesn't need the `file://`: libxml reads a plain path as a file name.

```victim
<?xml version="1.0"?><!DOCTYPE Invoice [<!ENTITY note SYSTEM "/var/www/data/finance/bankgirot.ini">]><Invoice><Supplier>Fjällgear AB</Supplier><Number>FG-2021-1188</Number><Amount>12450</Amount><Note>&note;</Note></Invoice>
```

The same settings, the same password.

**3. Fixed.** Switch to *Fixed* (press `3`). The bare path again:

```victim
<?xml version="1.0"?><!DOCTYPE Invoice [<!ENTITY note SYSTEM "/var/www/data/finance/bankgirot.ini">]><Invoice><Supplier>Fjällgear AB</Supplier><Number>FG-2021-1188</Number><Amount>12450</Amount><Note>&note;</Note></Invoice>
```

"Invoices with a DOCTYPE are not accepted." A real e-invoice has none, so a supplier's invoice still previews:

```victim
<?xml version="1.0"?><Invoice><Supplier>Fjällgear AB</Supplier><Number>FG-2021-1188</Number><Amount>12450</Amount><Note>Winter boots, 30 pairs</Note></Invoice>
```

Fjällgear AB, 12 450 SEK, "Winter boots, 30 pairs".

## Why

`vulnerable.php` parses the invoice with two options switched on:

```php
$doc->loadXML($xml, LIBXML_NOENT | LIBXML_DTDLOAD);
```

- `LIBXML_NOENT` means "substitute entities": every `&note;` is replaced by the entity's text, and for an
  external entity that text is whatever its address holds. Its name suggests the opposite, which is why it is
  copied into so much code.
- `LIBXML_DTDLOAD` lets the parser load external DTDs and parameter entities as well.
- An e-invoice never needs either. They were switched on once (an old supplier's format used an entity for
  the company name), and nobody switched them off. The parser's safe default was there, and the code turned it
  off.

The naive fix looks for the scheme in the text:

```php
if (stripos($xml, 'file://') !== false) {
```

- An entity's `SYSTEM` address is a URI *reference*: a plain path is a valid one, and libxml opens it as a
  file. A blocklist of spellings misses the ones nobody thought of.
- The XML can also arrive in another encoding (UTF-16), where the bytes of `file://` are not the same as
  in the check, and in a real deployment other schemes (`http://`, `php://filter`) load as well. The text check
  tests the wrong thing: the parser is still told to load whatever the document asks for.

## Fix

`fixed.php` parses with no entity substitution and no DTD loading, and refuses any document with a DOCTYPE:

```php
$doc->loadXML($xml, LIBXML_NONET);
```

- **Don't turn the parser's protections off.** Without `LIBXML_NOENT` and `LIBXML_DTDLOAD`, libxml 2.9 and
  later leave external entities unexpanded and load nothing; `LIBXML_NONET` also forbids network access, in
  case a later change adds an option back.
- **Refuse DTDs where the format has none.** An e-invoice has no DOCTYPE, so one in an upload is an attack;
  refusing it outright also stops internal entity bombs (the "billion laughs") before anyone reads the
  document.
- **The same in every language.** Java's `DocumentBuilderFactory`, .NET's `XmlReader`, Python's `lxml`: set
  the parser to disallow DOCTYPE declarations and external entities. The OWASP cheat sheet lists the setting
  for each.
- **Smaller formats, smaller parsers.** Where you can, accept JSON, or parse XML with a library that has no
  DTD support at all.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- An XML parser that expands external entities reads files (and URLs) named by whoever wrote the document.
- `LIBXML_NOENT` turns substitution *on*; don't pass it, or `LIBXML_DTDLOAD`, to an upload's parser.
- Don't filter the text for `file://`: a plain path or another encoding gets past it.
- Refuse DOCTYPEs in formats that don't need them, and keep the parser's network access off.
- Weakness: [CWE-611: Improper Restriction of XML External Entity Reference](https://cwe.mitre.org/data/definitions/611.html).
- Further reading: the [OWASP XML External Entity Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/XML_External_Entity_Prevention_Cheat_Sheet.html).
