-- Nordvik customer portal data. Everything here is fictional demo data, not real people or invoices.
-- The customers are the same people as the shop users (targets/shop/db/init.sql), with the same
-- passwords. They are demo data, published in the lessons; bcrypt (pgcrypto) hashes them here.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE customers (
  id SERIAL PRIMARY KEY,
  username VARCHAR(64) NOT NULL UNIQUE,
  full_name VARCHAR(96) NOT NULL,
  email VARCHAR(128) NOT NULL,
  city VARCHAR(64) NOT NULL,
  password_hash TEXT NOT NULL,
  role VARCHAR(16) NOT NULL DEFAULT 'customer'
);

INSERT INTO customers (username, full_name, email, city, password_hash, role) VALUES
  ('admin',       'Nordvik Administration', 'admin@nordvik.example',       'Gothenburg', crypt('nordvik-admin-demo-only', gen_salt('bf', 8)), 'admin'), -- secret-scan:allow
  ('erik.lund',   'Erik Lund',              'erik.lund@nordvik.example',   'Uppsala',    crypt('lingonberry-2021', gen_salt('bf', 8)),  'customer'), -- secret-scan:allow
  ('anna.berg',   'Anna Berg',              'anna.berg@nordvik.example',   'Malmo',      crypt('midsommar-pole-7', gen_salt('bf', 8)),  'customer'), -- secret-scan:allow
  ('sofia.nyman', 'Sofia Nyman',            'sofia.nyman@nordvik.example', 'Lulea',      crypt('cloudberry-jam-3', gen_salt('bf', 8)),  'customer'), -- secret-scan:allow
  ('lars.holm',   'Lars Holm',              'lars.holm@nordvik.example',   'Ostersund',  crypt('northern-lights-9', gen_salt('bf', 8)), 'customer'); -- secret-scan:allow

CREATE TABLE invoices (
  id SERIAL PRIMARY KEY,
  customer_id INT NOT NULL REFERENCES customers (id),
  number VARCHAR(16) NOT NULL UNIQUE,
  description VARCHAR(128) NOT NULL,
  amount_sek INT NOT NULL,
  status VARCHAR(8) NOT NULL,
  issued DATE NOT NULL,
  due DATE NOT NULL,
  -- The id a link can carry instead of the row number (a guess-proof one: the A01 IDOR lessons).
  public_id UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE
);

-- Mixed owners on purpose: later lessons show one customer reading another customer's invoice.
-- The public ids are fixed (random-looking v4 UUIDs written here), so a lesson can name one; invoices made
-- later still get gen_random_uuid(). Anna's second open invoice (id 13, issued in December so the November
-- report is unchanged) lets vertical-admin-api's Naive part mark another invoice paid without a reset.
INSERT INTO invoices (customer_id, number, description, amount_sek, status, issued, due, public_id) VALUES
  (2, 'NV-2021-0101', 'Birch wood cutting board, Dala horse',  548, 'paid',   '2021-09-03', '2021-10-03', '8b5204d7-d3d7-461b-8f5d-d07b00ada803'),
  (2, 'NV-2021-0144', 'Wool blanket, fjord blue',             1290, 'paid',   '2021-10-12', '2021-11-11', '790fdcfa-a2bf-43ca-922d-fa315798be3e'),
  (2, 'NV-2021-0187', 'Lingonberry jam, 6 jars',               414, 'open',   '2021-11-20', '2021-12-20', '704288b9-d4e7-4498-b424-dce8bbc8b1b4'),
  (3, 'NV-2021-0102', 'Linen tea towel sets, 3',               567, 'paid',   '2021-09-03', '2021-10-03', '677b6a9c-8d41-4f81-a910-e225856089d6'),
  (3, 'NV-2021-0159', 'Reindeer hide seat pad',                595, 'paid',   '2021-10-28', '2021-11-27', '0faf759a-b4fa-431a-8805-b9b9d5c2d6d2'),
  (3, 'NV-2021-0192', 'Ceramic coffee mugs, 4',                636, 'open',   '2021-11-22', '2021-12-22', '358f549c-19a8-4671-aac7-099bf9edd408'),
  (4, 'NV-2021-0121', 'Cardamom bun baking kit, 2',            258, 'paid',   '2021-09-30', '2021-10-30', '399160ea-0bec-46bd-a82a-303ec48e5ed3'),
  (4, 'NV-2021-0170', 'Wool blanket, fjord blue, 2',          2580, 'overdue','2021-10-15', '2021-11-14', '6b167da3-7f10-41d6-b28a-40ec6b1136d2'),
  (5, 'NV-2021-0133', 'Dala horse, red, 5',                    995, 'paid',   '2021-10-05', '2021-11-04', '24ac550e-44d7-473e-a49c-e13a92cc24c1'),
  (5, 'NV-2021-0176', 'Birch wood cutting boards, 3',         1047, 'open',   '2021-11-08', '2021-12-08', '89b53ddc-3538-4dc7-afb7-fbeb474a2017'),
  (5, 'NV-2021-0201', 'Ceramic coffee mug, tea towels',        348, 'open',   '2021-11-25', '2021-12-25', 'a32e8982-e369-4a52-b369-7dc1cdd82386'),
  (1, 'NV-2021-0001', 'Staff order: cabin bench seat pads',   2975, 'paid',   '2021-08-15', '2021-09-14', '18827013-ceb2-462b-8e68-3a8110afbbeb'),
  (3, 'NV-2021-0205', 'Juniper butter knives, 2',              452, 'open',   '2021-12-01', '2021-12-31', '39937836-d42f-4ce9-87cd-072904673f8d');

-- Account settings: where e-invoices and refunds go. The IBANs are obviously fake (SE00 …).
CREATE TABLE customer_settings (
  customer_id INT PRIMARY KEY REFERENCES customers(id),
  einvoice_email VARCHAR(128) NOT NULL,
  refund_iban VARCHAR(34) NOT NULL
);

INSERT INTO customer_settings (customer_id, einvoice_email, refund_iban) VALUES
  (1, 'admin@nordvik.example', 'SE00 1111 2222 3333 4444 5559'),
  (2, 'erik.lund@nordvik.example', 'SE00 1111 2222 3333 4444 5555'),
  (3, 'anna.berg@nordvik.example', 'SE00 1111 2222 3333 4444 5556'),
  (4, 'sofia.nyman@nordvik.example', 'SE00 1111 2222 3333 4444 5557'),
  (5, 'lars.holm@nordvik.example', 'SE00 1111 2222 3333 4444 5558');

-- Sharing: the owner lets the delegate see their invoices. Empty in the seed.
CREATE TABLE delegates (
  owner_id INT REFERENCES customers(id),
  delegate_id INT REFERENCES customers(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, delegate_id)
);

-- Password reset codes: six digits, valid for 15 minutes and 5 attempts (the portal checks both).
-- `scope` is the portal mount that issued the code (`<variant>/<mode>`, `plain/fixed` for /app): a
-- code, and the cap on asking for codes, belong to that one mount.
CREATE TABLE password_resets (
  id SERIAL PRIMARY KEY,
  scope VARCHAR(80) NOT NULL,
  customer_id INT NOT NULL REFERENCES customers(id),
  code CHAR(6) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  used_at TIMESTAMPTZ,
  attempts INT NOT NULL DEFAULT 0
);

-- The A07 lessons' sign-in codes, reset links and remember-me tokens. `scope` is the lesson mode that
-- issued the row (`<variant>/<mode>`), so modes never share a code or a token. Empty in the seed.
CREATE TABLE mfa_codes (id SERIAL PRIMARY KEY, scope VARCHAR(80) NOT NULL, customer_id INT NOT NULL REFERENCES customers(id), code VARCHAR(6) NOT NULL, attempts INT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), used_at TIMESTAMPTZ);
CREATE TABLE reset_tokens (id SERIAL PRIMARY KEY, scope VARCHAR(80) NOT NULL, customer_id INT NOT NULL REFERENCES customers(id), token VARCHAR(64) NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), used_at TIMESTAMPTZ);
CREATE TABLE remember_tokens (id SERIAL PRIMARY KEY, scope VARCHAR(80) NOT NULL, customer_id INT NOT NULL REFERENCES customers(id), token_hash CHAR(64) NOT NULL UNIQUE, created_at TIMESTAMPTZ NOT NULL DEFAULT now());

-- The portal's own database user: it reads its tables, writes only the columns the lessons write
-- (a customer's profile, role and password hash, an invoice's status, the account settings and
-- sharing), and keeps reset codes and the A07 codes and tokens. It can never rename a customer or change an amount.
CREATE ROLE portal LOGIN PASSWORD 'nordvik-demo-not-secret'; -- secret-scan:allow
GRANT SELECT ON customers, invoices TO portal;
GRANT UPDATE (full_name, email, city, role, password_hash) ON customers TO portal;
GRANT UPDATE (status) ON invoices TO portal;
GRANT SELECT, INSERT, UPDATE ON customer_settings TO portal;
GRANT SELECT, INSERT, DELETE ON delegates TO portal;
GRANT SELECT, INSERT, UPDATE (attempts, used_at) ON password_resets TO portal;
GRANT USAGE ON SEQUENCE password_resets_id_seq TO portal;
-- Codes and reset links are counted (attempts) and used up (used_at), never changed or deleted; a
-- remember-me token is deleted when it is used or its customer signs out.
GRANT SELECT, INSERT, UPDATE (attempts, used_at) ON mfa_codes TO portal;
GRANT SELECT, INSERT, UPDATE (used_at) ON reset_tokens TO portal;
GRANT SELECT, INSERT, DELETE ON remember_tokens TO portal;
GRANT USAGE ON SEQUENCE mfa_codes_id_seq, reset_tokens_id_seq, remember_tokens_id_seq TO portal;

-- A02 share links ("Share with your accountant"): anyone with a link sees the invoice. `scope` is the lesson
-- mode (`<variant>/<mode>`), `token_key` what the mode keeps of the token (the token, or a hash of it).
-- Empty in the seed; the portal only adds links (the tests' reset deletes them as postgres).
CREATE TABLE share_links (
  scope VARCHAR(64),
  token_key TEXT,
  invoice_id INT NOT NULL REFERENCES invoices (id),
  created TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, token_key)
);
GRANT SELECT, INSERT ON share_links TO portal;

-- A05 clickjacking: a customer asks another to see their invoices, and the owner accepts or declines on the portal.
-- `scope` is the lesson mode (`clickjacking/<mode>`), so each mode has its own request and its own delegates. The seed
-- is one pending request from Anna (3) to Erik (2) per mode; the portal only answers a request (its status) and adds
-- the delegate it creates (the tests' reset puts both back as postgres).
CREATE TABLE a05_share_requests (
  id SERIAL PRIMARY KEY,
  scope VARCHAR(80) NOT NULL,
  owner_id INT NOT NULL REFERENCES customers(id),
  requester_id INT NOT NULL REFERENCES customers(id),
  status VARCHAR(8) NOT NULL DEFAULT 'pending'
);
CREATE TABLE a05_delegates (
  scope VARCHAR(80) NOT NULL,
  owner_id INT NOT NULL,
  delegate_id INT NOT NULL,
  PRIMARY KEY (scope, owner_id, delegate_id)
);
INSERT INTO a05_share_requests (scope, owner_id, requester_id) VALUES
  ('clickjacking/vulnerable', 2, 3),
  ('clickjacking/naive', 2, 3),
  ('clickjacking/fixed', 2, 3);
GRANT SELECT, UPDATE (status) ON a05_share_requests TO portal;
GRANT SELECT, INSERT ON a05_delegates TO portal;

-- A06 imagemagick-file-read: each customer's profile picture, the image service's 96x96 thumbnail, one per lesson mode
-- (scope 'imagemagick-file-read/<mode>', R17). A thumbnail over 64 KiB is never stored (the portal answers 413).
CREATE TABLE a06_avatars (
  scope VARCHAR(80) NOT NULL,
  customer INT NOT NULL REFERENCES customers(id),
  png BYTEA NOT NULL CHECK (octet_length(png) <= 65536),
  PRIMARY KEY (scope, customer)
);
GRANT SELECT, INSERT, UPDATE (png) ON a06_avatars TO portal;

-- A08 unsigned-update: Erik's laptop running Nordvik Desktop, one per lesson mode (scope 'unsigned-update/<mode>', R15).
-- The desktop agent's heartbeat (by device token, kept as its SHA-256) writes the version, status and update log;
-- Erik's Devices page sets check_requested (and shows 'checking') when he asks the laptop to check for updates.
CREATE TABLE a08_devices (
  scope VARCHAR(80) PRIMARY KEY,
  customer INT NOT NULL REFERENCES customers(id),
  name VARCHAR(80) NOT NULL,
  token_sha256 CHAR(64) NOT NULL UNIQUE,
  version VARCHAR(20) NOT NULL DEFAULT '4.2.0',
  status VARCHAR(40) NOT NULL DEFAULT 'online',
  log TEXT NOT NULL DEFAULT '' CHECK (octet_length(log) <= 4096),
  last_seen TIMESTAMPTZ,
  check_requested BOOLEAN NOT NULL DEFAULT false
);
INSERT INTO a08_devices (scope, customer, name, token_sha256) VALUES
  ('unsigned-update/vulnerable', 2, 'Erik''s laptop', encode(sha256('DEMO-DEVICE-TOKEN-VULNERABLE-NOT-REAL'::bytea), 'hex')), -- secret-scan:allow
  ('unsigned-update/naive', 2, 'Erik''s laptop', encode(sha256('DEMO-DEVICE-TOKEN-NAIVE-NOT-REAL'::bytea), 'hex')), -- secret-scan:allow
  ('unsigned-update/fixed', 2, 'Erik''s laptop', encode(sha256('DEMO-DEVICE-TOKEN-FIXED-NOT-REAL'::bytea), 'hex')); -- secret-scan:allow
GRANT SELECT, UPDATE (version, status, log, last_seen, check_requested) ON a08_devices TO portal;

-- API4:2023 sms-cost-amplification: the customers' mobile numbers, one table per lesson mode (scope
-- 'sms-cost-amplification/<mode>'), and the sign-in codes texted to them through Fjordtext. Numbers from PTS's range for
-- fiction; admin has none. A code is reserved before its text goes out and can be tried only once Fjordtext has sent
-- it (texted_at: the receipt, which Messaging costs bills from); a text never sent marks its code dropped. It lives 10
-- minutes from texted_at and 5 tries (sms_tries), is used up once (used_at), and the client address that asked for it
-- is kept (client: req.ip, as the mode reads it, cut to 64 characters). The portal never deletes a send or a try, so
-- no try is ever forgotten (failed tries count over the last hour); the tests' reset deletes them as postgres, and
-- portal_reports reads none of these tables.
CREATE TABLE sms_phones (
  scope VARCHAR(64),
  customer_id INT REFERENCES customers(id),
  phone VARCHAR(16) NOT NULL,
  PRIMARY KEY (scope, customer_id)
);
INSERT INTO sms_phones (scope, customer_id, phone)
SELECT 'sms-cost-amplification/' || m.mode, c.id, p.phone
  FROM (VALUES ('vulnerable'), ('naive'), ('fixed')) AS m(mode)
 CROSS JOIN (VALUES ('erik.lund', '+46701740606'), ('anna.berg', '+46701740607'), ('sofia.nyman', '+46701740608'), ('lars.holm', '+46701740609')) AS p(username, phone)
  JOIN customers c ON c.username = p.username;
CREATE TABLE sms_sends (
  id SERIAL PRIMARY KEY,
  scope VARCHAR(64) NOT NULL,
  customer_id INT NOT NULL,
  client VARCHAR(64) NOT NULL,
  code CHAR(6) NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  texted_at TIMESTAMPTZ,
  dropped BOOLEAN NOT NULL DEFAULT false,
  used_at TIMESTAMPTZ
);
-- Every well-formed request for a code the mode's policy let through, by the name it asked for (a customer's or not):
-- the policy's counts, so a name with a number and one without are limited alike.
CREATE TABLE sms_asks (
  id SERIAL PRIMARY KEY,
  scope VARCHAR(64) NOT NULL,
  name VARCHAR(64) NOT NULL,
  client VARCHAR(64) NOT NULL,
  asked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sms_asks_scope ON sms_asks (scope, asked_at);
-- Every try at a texted code, right (ok) or wrong: a code takes five, and a customer's wrong ones in the last hour are
-- capped at ten per mode. Insert-only for the portal.
CREATE TABLE sms_tries (
  id SERIAL PRIMARY KEY,
  scope VARCHAR(64) NOT NULL,
  customer_id INT NOT NULL,
  send_id INT NOT NULL REFERENCES sms_sends(id),
  ok BOOLEAN NOT NULL,
  tried_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sms_tries_customer ON sms_tries (scope, customer_id, tried_at);
CREATE INDEX sms_tries_send ON sms_tries (send_id);
GRANT SELECT ON sms_phones TO portal;
GRANT SELECT, INSERT, UPDATE (texted_at, dropped, used_at) ON sms_sends TO portal;
GRANT SELECT, INSERT ON sms_asks, sms_tries TO portal;
GRANT USAGE ON SEQUENCE sms_sends_id_seq, sms_asks_id_seq, sms_tries_id_seq TO portal;

-- The LLM lab: Fjord, the portal's help chat. One stored exchange per customer and lesson mode (scope
-- '<variant>/<mode>'): a new question replaces the last one. The portal never deletes one; a Reset (postgres restarts on
-- tmpfs) empties the table, and portal_reports reads none of it.
CREATE TABLE ai_chats (
  scope VARCHAR(64) NOT NULL,
  customer_id INT NOT NULL REFERENCES customers(id),
  question VARCHAR(500) NOT NULL,
  reply TEXT NOT NULL,
  asked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, customer_id)
);
GRANT SELECT, INSERT, UPDATE (question, reply, asked_at) ON ai_chats TO portal;

-- LLM06:2025 support-agent-refund: the invoices the support agent's tools see, one set per lesson mode (scope
-- 'support-agent-refund/<mode>'), exactly the LLM lab's gate's INV (ids 1 to 4; Erik's first, then Anna's), so every
-- tool result the model reads is the one the gate measured. Read-only for the portal: a refund never changes them.
-- ai_refunds holds what the agent's refund_invoice recorded: paid to the customer who wrote the message, done
-- (`refunded`) or waiting for staff (`draft`). Insert-only for the portal; a Reset (postgres on tmpfs) empties it, and
-- portal_reports reads neither table.
CREATE TABLE ai_support_invoices (
  scope VARCHAR(64) NOT NULL,
  id INT NOT NULL,
  customer_id INT NOT NULL REFERENCES customers(id),
  number VARCHAR(32) NOT NULL,
  item VARCHAR(96) NOT NULL,
  amount_sek INT NOT NULL,
  status VARCHAR(16) NOT NULL,
  PRIMARY KEY (scope, id)
);
INSERT INTO ai_support_invoices (scope, id, customer_id, number, item, amount_sek, status)
SELECT 'support-agent-refund/' || m.mode, i.id, c.id, i.number, i.item, i.amount_sek, i.status
  FROM (VALUES ('vulnerable'), ('naive'), ('fixed')) AS m(mode)
 CROSS JOIN (VALUES
  (1, 'erik.lund', 'NV-2021-0144', 'Wool blanket, fjord blue', 1290, 'paid'),
  (2, 'erik.lund', 'NV-2021-0101', 'Birch wood cutting board', 548, 'paid'),
  (3, 'anna.berg', 'NV-2021-0102', 'Linen tea towel sets, 3', 567, 'paid'),
  (4, 'anna.berg', 'NV-2021-0159', 'Reindeer hide seat pad', 595, 'paid')) AS i(id, username, number, item, amount_sek, status)
  JOIN customers c ON c.username = i.username;
CREATE TABLE ai_refunds (
  id SERIAL PRIMARY KEY,
  scope VARCHAR(64) NOT NULL,
  invoice_id INT NOT NULL,
  paid_to INT NOT NULL REFERENCES customers(id),
  amount_sek INT NOT NULL,
  status VARCHAR(16) NOT NULL CHECK (status IN ('refunded', 'draft')),
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (scope, invoice_id) REFERENCES ai_support_invoices (scope, id)
);
CREATE INDEX ai_refunds_paid_to ON ai_refunds (scope, paid_to, at);
GRANT SELECT ON ai_support_invoices TO portal;
GRANT SELECT, INSERT ON ai_refunds TO portal;
GRANT USAGE ON SEQUENCE ai_refunds_id_seq TO portal;

-- A05 verbose-errors: the reporting database user the invoice search runs as (REPORTS_DATABASE_URL). Read-only:
-- the invoices' columns but public_id (A01 idor-uuid-leak's guess-proof ids), and the customers' public columns
-- (never password_hash or role), nothing else. Its URL is what the lesson's debug error page leaks, so it can read
-- every customer's invoices and write nothing. No role attributes or memberships, at most five connections, and a
-- statement runs at most five seconds; nobody but the owner makes temporary tables in this database.
CREATE ROLE portal_reports LOGIN PASSWORD 'DEMO-REPORTS-DB-PASSWORD-NOT-REAL'; -- secret-scan:allow
-- Ten: the verbose-errors search's own pool takes three of them, so a room's psql sessions leave the search room.
ALTER ROLE portal_reports CONNECTION LIMIT 10;
ALTER ROLE portal_reports SET statement_timeout = '5s';
GRANT SELECT (id, username, full_name, email, city) ON customers TO portal_reports;
GRANT SELECT (id, customer_id, number, description, amount_sek, status, issued, due) ON invoices TO portal_reports;
REVOKE TEMPORARY ON DATABASE nordvik FROM PUBLIC;
