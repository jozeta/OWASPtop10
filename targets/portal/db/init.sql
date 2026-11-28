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
  issued DATE NOT NULL
);

-- Mixed owners on purpose: later lessons show one customer reading another customer's invoice.
INSERT INTO invoices (customer_id, number, description, amount_sek, status, issued) VALUES
  (2, 'NV-2021-0101', 'Birch wood cutting board, Dala horse',  548, 'paid',   '2021-09-03'),
  (2, 'NV-2021-0144', 'Wool blanket, fjord blue',             1290, 'paid',   '2021-10-12'),
  (2, 'NV-2021-0187', 'Lingonberry jam, 6 jars',               414, 'open',   '2021-11-20'),
  (3, 'NV-2021-0102', 'Linen tea towel sets, 3',               567, 'paid',   '2021-09-03'),
  (3, 'NV-2021-0159', 'Reindeer hide seat pad',                595, 'paid',   '2021-10-28'),
  (3, 'NV-2021-0192', 'Ceramic coffee mugs, 4',                636, 'open',   '2021-11-22'),
  (4, 'NV-2021-0121', 'Cardamom bun baking kit, 2',            258, 'paid',   '2021-09-30'),
  (4, 'NV-2021-0170', 'Wool blanket, fjord blue, 2',          2580, 'overdue','2021-10-15'),
  (5, 'NV-2021-0133', 'Dala horse, red, 5',                    995, 'paid',   '2021-10-05'),
  (5, 'NV-2021-0176', 'Birch wood cutting boards, 3',         1047, 'open',   '2021-11-08'),
  (5, 'NV-2021-0201', 'Ceramic coffee mug, tea towels',        348, 'open',   '2021-11-25'),
  (1, 'NV-2021-0001', 'Staff order: cabin bench seat pads',   2975, 'paid',   '2021-08-15');

-- Password reset codes: six digits, valid for 15 minutes and 5 attempts (the portal checks both).
CREATE TABLE password_resets (
  id SERIAL PRIMARY KEY,
  customer_id INT NOT NULL REFERENCES customers(id),
  code CHAR(6) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  used_at TIMESTAMPTZ,
  attempts INT NOT NULL DEFAULT 0
);

-- The portal's own database user: it reads its tables, changes only a password hash, and keeps
-- reset codes.
CREATE ROLE portal LOGIN PASSWORD 'nordvik-demo-not-secret'; -- secret-scan:allow
GRANT SELECT ON customers, invoices TO portal;
GRANT UPDATE (password_hash) ON customers TO portal;
GRANT SELECT, INSERT, UPDATE ON password_resets TO portal;
GRANT USAGE ON SEQUENCE password_resets_id_seq TO portal;
