-- Nordvik demo data. Everything here is fictional; passwords are demo data, not secrets.
-- Passwords are stored as unsalted MD5 on purpose (later A02 lessons attack them).
-- erik.lund's real password is: lingonberry-2021
-- The file is UTF-8; the image's client defaults to latin1, which would double-encode "Åland".
SET NAMES utf8mb4;
CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(64) NOT NULL UNIQUE,
  email VARCHAR(128) NOT NULL,
  password_hash CHAR(32) NOT NULL, -- MD5 hex
  role VARCHAR(16) NOT NULL
);

INSERT INTO users (username, email, password_hash, role) VALUES
  ('admin',       'admin@nordvik.example',       MD5('nordvik-admin-demo-only'), 'admin'),
  ('erik.lund',   'erik.lund@nordvik.example',   MD5('lingonberry-2021'),        'customer'),
  ('anna.berg',   'anna.berg@nordvik.example',   MD5('midsommar-pole-7'),        'customer'),
  ('sofia.nyman', 'sofia.nyman@nordvik.example', MD5('cloudberry-jam-3'),        'customer'),
  ('lars.holm',   'lars.holm@nordvik.example',   MD5('northern-lights-9'),       'customer'),
  ('maja.ek',     'maja.ek@nordvik.example',     MD5('fika-at-three-4'),         'customer'),
  ('nils.strand', 'nils.strand@nordvik.example', MD5('archipelago-ferry-2'),     'customer'),
  ('ida.sund',    'ida.sund@nordvik.example',    MD5('reindeer-moss-8'),         'customer');

-- A02 (R4): one row per account for each hashing lesson's mode, scope = '<variant>/<mode>'. The shop
-- fills it at start with the mode's own hash (targets/shop/src/a02/password-store.ts); a Reset re-fills it.
-- It lives in its own schema so the A03 lessons' table listings (database() = nordvik) stay as they are.
-- This script runs as root; the shop user gets only what the store needs there. SELECT is also what the
-- A03 UNION search uses to read it (the hashing lessons' leak, R5).
CREATE DATABASE IF NOT EXISTS nordvik_a02;
CREATE TABLE IF NOT EXISTS nordvik_a02.password_store (
  scope VARCHAR(64) NOT NULL,
  username VARCHAR(64) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  PRIMARY KEY (scope, username)
);
GRANT SELECT, INSERT, DELETE ON nordvik_a02.* TO 'shop'@'%';

CREATE TABLE IF NOT EXISTS categories (
  id INT PRIMARY KEY,
  name VARCHAR(32) NOT NULL
);

INSERT INTO categories (id, name) VALUES (1, 'Kitchen'), (2, 'Textiles'), (3, 'Decor'), (4, 'Pantry');

CREATE TABLE IF NOT EXISTS products (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(96) NOT NULL,
  price_sek INT NOT NULL,
  description VARCHAR(255) NOT NULL,
  category_id INT NOT NULL
);

INSERT INTO products (name, price_sek, description, category_id) VALUES
  ('Birch wood cutting board', 349, 'Hand-finished Swedish birch, oiled with linseed.', 1),
  ('Wool blanket, fjord blue', 1290, 'Heavy merino wool, woven in Dalarna.', 2),
  ('Dala horse, red', 199, 'Hand-painted wooden horse, 12 cm.', 3),
  ('Cardamom bun baking kit', 129, 'Flour, pearl sugar and cardamom for twelve buns.', 4),
  ('Lingonberry jam', 69, 'Wild lingonberries, 320 g jar.', 4),
  ('Ceramic coffee mug', 159, 'Matte glaze, 3 dl, dishwasher safe.', 1),
  ('Linen tea towel, set of two', 189, 'Stonewashed linen in natural grey.', 2),
  ('Reindeer hide seat pad', 595, 'Warm seat cover for the cabin bench.', 2),
  ('Pine candle holder', 249, 'Turned from Norrland pine, fits standard candles.', 3),
  ('Knitted mittens, grey', 449, 'Lambswool mittens with a traditional star pattern.', 2),
  ('Enamel coffee pot', 379, 'For the stove or the campfire, 1.5 litres.', 1),
  ('Cloudberry preserve', 119, 'Hand-picked cloudberries from Lapland, 250 g jar.', 4);

-- What the back office shows once someone is signed in as admin.
CREATE TABLE IF NOT EXISTS orders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  placed_at DATETIME NOT NULL,
  status VARCHAR(16) NOT NULL,
  items INT NOT NULL,
  total_sek INT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

INSERT INTO orders (user_id, placed_at, status, items, total_sek) VALUES
  (2, '2026-09-02 10:14:00', 'Delivered', 2, 1639),
  (4, '2026-09-05 19:40:00', 'Delivered', 1, 349),
  (3, '2026-09-11 08:02:00', 'Delivered', 3, 597),
  (5, '2026-09-18 21:17:00', 'Delivered', 1, 1290),
  (6, '2026-09-24 12:33:00', 'Returned',  1, 595),
  (2, '2026-10-01 07:55:00', 'Delivered', 4, 856),
  (7, '2026-10-06 16:21:00', 'Delivered', 2, 538),
  (8, '2026-10-09 20:48:00', 'Delivered', 1, 449),
  (3, '2026-10-14 13:10:00', 'Delivered', 2, 1479),
  (4, '2026-10-19 09:26:00', 'Delivered', 5, 1013),
  (5, '2026-10-23 18:04:00', 'Delivered', 1, 379),
  (6, '2026-10-30 11:42:00', 'Delivered', 3, 727),
  (7, '2026-11-03 22:15:00', 'Delivered', 1, 1290),
  (2, '2026-11-07 14:37:00', 'Shipped',   2, 568),
  (8, '2026-11-11 08:51:00', 'Shipped',   3, 1847),
  (3, '2026-11-15 17:29:00', 'Shipped',   1, 199),
  (4, '2026-11-19 10:03:00', 'Packing',   2, 698),
  (5, '2026-11-22 19:58:00', 'Packing',   4, 1576),
  (6, '2026-11-24 07:44:00', 'Paid',      1, 129),
  (7, '2026-11-25 12:12:00', 'Paid',      2, 828),
  (2, '2026-11-26 20:31:00', 'Paid',      1, 449),
  (8, '2026-11-27 09:09:00', 'Paid',      3, 2016);

-- Product reviews and support messages: the XSS lessons post here. Seed rows are ids below 1001;
-- anything a demo adds gets 1001 and up, so a demo's rows can be told apart and removed.
CREATE TABLE IF NOT EXISTS reviews (
  id INT AUTO_INCREMENT PRIMARY KEY,
  product_id INT NOT NULL,
  nickname VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  stars TINYINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) AUTO_INCREMENT = 1001;

INSERT INTO reviews (id, product_id, nickname, body, stars, created_at) VALUES
  (1, 1, 'Maja E.',  'Sturdy, and it smells of linseed oil in a good way.', 5, '2026-10-12 18:20:00'),
  (2, 1, 'Nils',     'Good size for bread and cheese.',                      4, '2026-11-02 09:05:00'),
  (3, 2, 'Sofia N.', 'Warm enough for the cabin in January.',                5, '2026-10-28 20:14:00'),
  (4, 2, 'Lars',     'Lovely colour, a little itchy at first.',             4, '2026-11-09 11:47:00'),
  (5, 3, 'Ida',      'Smaller than I thought, but very cute.',              4, '2026-10-30 15:33:00'),
  (6, 3, 'Anna B.',  'A perfect gift for my grandmother.',                  5, '2026-11-14 08:58:00');

CREATE TABLE IF NOT EXISTS support_messages (
  id INT AUTO_INCREMENT PRIMARY KEY,
  topic VARCHAR(16) NOT NULL,
  order_no VARCHAR(16) NULL,
  body TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) AUTO_INCREMENT = 1001;

INSERT INTO support_messages (id, topic, order_no, body, created_at) VALUES
  (1, 'Order',    '10014', 'Where is my order? It says shipped since Monday.', '2026-11-26 09:12:00'),
  (2, 'Delivery', NULL,    'Can I change the delivery address?',               '2026-11-26 14:40:00'),
  (3, 'Other',    NULL,    'Do you ship to Åland?',                            '2026-11-27 10:03:00');

-- A06 jquery-xss (R17): the product page's reviews, one set per mode (scope = 'jquery-xss/<mode>'). Reviews may use
-- a little HTML (the shop checks each against an allowlist and stores it unchanged). The seed rows have seed = TRUE;
-- the tests' reset deletes the others, and a Reset re-creates the table from this file. Like A02's store it lives in
-- its own schema, so the A03 lessons' table listings (database() = nordvik) stay as they are.
CREATE DATABASE IF NOT EXISTS nordvik_a06;
CREATE TABLE IF NOT EXISTS nordvik_a06.a06_reviews (
  id INT AUTO_INCREMENT PRIMARY KEY,
  scope VARCHAR(64) NOT NULL,
  product VARCHAR(32) NOT NULL,
  author VARCHAR(64) NOT NULL,
  body TEXT NOT NULL,
  seed BOOLEAN NOT NULL DEFAULT FALSE,
  created DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY a06_reviews_scope (scope, product)
);

INSERT INTO nordvik_a06.a06_reviews (scope, product, author, body, seed, created) VALUES
  ('jquery-xss/vulnerable', 'wool-blanket', 'lars.holm',   'Lovely colour, a little <i>itchy</i> at first.', TRUE, '2026-11-09 11:47:00'),
  ('jquery-xss/vulnerable', 'wool-blanket', 'sofia.nyman', '<b>Warm and soft.</b> Bought two.',              TRUE, '2026-11-21 20:14:00'),
  ('jquery-xss/naive',      'wool-blanket', 'lars.holm',   'Lovely colour, a little <i>itchy</i> at first.', TRUE, '2026-11-09 11:47:00'),
  ('jquery-xss/naive',      'wool-blanket', 'sofia.nyman', '<b>Warm and soft.</b> Bought two.',              TRUE, '2026-11-21 20:14:00'),
  ('jquery-xss/fixed',      'wool-blanket', 'lars.holm',   'Lovely colour, a little <i>itchy</i> at first.', TRUE, '2026-11-09 11:47:00'),
  ('jquery-xss/fixed',      'wool-blanket', 'sofia.nyman', '<b>Warm and soft.</b> Bought two.',              TRUE, '2026-11-21 20:14:00');
GRANT SELECT, INSERT, DELETE ON nordvik_a06.* TO 'shop'@'%';

-- A08 unsigned-webhook (R3): Anna's order 1042 (1 290 SEK, awaiting payment) once per mode (scope =
-- 'unsigned-webhook/<mode>'), which Fjordpay's payment webhook marks paid, and the event ids Fixed has taken (each
-- once; the shop forgets them after 10 minutes). Its own schema, like A02's and A06's. The tests' reset
-- (resetA08Shop, A08_ORDER_SEED) writes the same rows back.
CREATE DATABASE IF NOT EXISTS nordvik_a08;
CREATE TABLE IF NOT EXISTS nordvik_a08.a08_orders (
  scope VARCHAR(64) NOT NULL,
  id INT NOT NULL,
  customer VARCHAR(64) NOT NULL,
  total INT NOT NULL,
  status VARCHAR(16) NOT NULL,
  PRIMARY KEY (scope, id)
);
INSERT INTO nordvik_a08.a08_orders (scope, id, customer, total, status) VALUES
  ('unsigned-webhook/vulnerable', 1042, 'anna.berg', 1290, 'awaiting'),
  ('unsigned-webhook/naive',      1042, 'anna.berg', 1290, 'awaiting'),
  ('unsigned-webhook/fixed',      1042, 'anna.berg', 1290, 'awaiting');
CREATE TABLE IF NOT EXISTS nordvik_a08.a08_events (
  scope VARCHAR(64) NOT NULL,
  id VARCHAR(64) NOT NULL,
  seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (scope, id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON nordvik_a08.* TO 'shop'@'%';

-- A04 Insecure Design (R2): the lessons' orders, coupons, payments, gift cards and store credit. Every row carries
-- the mode's scope ('<variant>/<mode>'), so one mode's demo never shows in another. Its own schema, like A02's, A06's
-- and A08's, so the A03 lessons' table listings (database() = nordvik) stay as they are. The products come from
-- nordvik.products by name; the lessons add no rows there. The tests' reset (resetA04Shop, A04_SHOP_SEED) empties the
-- tables and writes the seeds below back.
CREATE DATABASE IF NOT EXISTS nordvik_a04;
CREATE TABLE IF NOT EXISTS nordvik_a04.a04_orders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  scope VARCHAR(64) NOT NULL,
  customer VARCHAR(64) NOT NULL,
  charged INT NOT NULL,
  status VARCHAR(24) NOT NULL,
  payment VARCHAR(24) NOT NULL,
  points INT NOT NULL DEFAULT 0,
  created DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY a04_orders_customer (scope, customer)
) AUTO_INCREMENT = 5001;
CREATE TABLE IF NOT EXISTS nordvik_a04.a04_order_lines (
  id INT AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL,
  slug VARCHAR(32) NOT NULL,
  name VARCHAR(128) NOT NULL,
  qty INT NOT NULL,
  unit_price INT NOT NULL,
  KEY a04_order_lines_order (order_id)
);
-- The default collation (utf8mb4_0900_ai_ci) compares codes without case: coupon-stacking's lookup relies on it.
CREATE TABLE IF NOT EXISTS nordvik_a04.a04_coupons (
  id INT PRIMARY KEY,
  code VARCHAR(32) NOT NULL,
  amount INT NOT NULL
);
INSERT INTO nordvik_a04.a04_coupons (id, code, amount) VALUES (1, 'WELCOME-300', 300);
-- The key a coupon is applied under is the mode's decision (R6); VARBINARY compares it byte for byte.
CREATE TABLE IF NOT EXISTS nordvik_a04.a04_basket_coupons (
  scope VARCHAR(64) NOT NULL,
  customer VARCHAR(64) NOT NULL,
  coupon_id INT NOT NULL,
  apply_key VARBINARY(64) NOT NULL,
  PRIMARY KEY (scope, customer, apply_key)
);
CREATE TABLE IF NOT EXISTS nordvik_a04.a04_payments (
  scope VARCHAR(64) NOT NULL,
  order_id INT NOT NULL,
  amount INT NOT NULL,
  status VARCHAR(16) NOT NULL,
  KEY a04_payments_order (scope, order_id)
);
CREATE TABLE IF NOT EXISTS nordvik_a04.a04_giftcards (
  scope VARCHAR(64) NOT NULL,
  code VARCHAR(32) NOT NULL,
  customer VARCHAR(64) NOT NULL,
  balance INT NOT NULL,
  PRIMARY KEY (scope, code)
);
INSERT INTO nordvik_a04.a04_giftcards (scope, code, customer, balance) VALUES
  ('gift-card-race/vulnerable', 'GC-2611-7305', 'anna.berg', 500),
  ('gift-card-race/naive',      'GC-2611-7305', 'anna.berg', 949),
  ('gift-card-race/fixed',      'GC-2611-7305', 'anna.berg', 500);
-- A line with no order_id is a load (the seed's "+500 · loaded"). Naive's card holds 949 (500 + one pair of mittens):
-- the lesson's plain attempt there buys one pair (and is refused once), so the two-session bypass starts from 500.
CREATE TABLE IF NOT EXISTS nordvik_a04.a04_giftcard_history (
  id INT AUTO_INCREMENT PRIMARY KEY,
  scope VARCHAR(64) NOT NULL,
  code VARCHAR(32) NOT NULL,
  delta INT NOT NULL,
  order_id INT NULL,
  at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY a04_giftcard_history_card (scope, code)
);
INSERT INTO nordvik_a04.a04_giftcard_history (scope, code, delta, order_id, at) VALUES
  ('gift-card-race/vulnerable', 'GC-2611-7305', 500, NULL, '2026-11-26 10:00:00'),
  ('gift-card-race/naive',      'GC-2611-7305', 949, NULL, '2026-11-26 10:00:00'),
  ('gift-card-race/fixed',      'GC-2611-7305', 500, NULL, '2026-11-26 10:00:00');
CREATE TABLE IF NOT EXISTS nordvik_a04.a04_store_credit (
  scope VARCHAR(64) NOT NULL,
  customer VARCHAR(64) NOT NULL,
  amount INT NOT NULL,
  PRIMARY KEY (scope, customer)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON nordvik_a04.* TO 'shop'@'%';

-- A10:2025 transfer-without-rollback: Anna's store credit and her gift card, one pair per mode (scope
-- '<variant>/<mode>'). Its own schema, like nordvik_a04, so the A03 lessons' table listings stay as they are. The
-- CHECK refuses store credit below zero; the memo's column holds 40 characters. The shop only reads and updates these
-- rows; the tests' reset (resetTransferShop, TRANSFER_SHOP_SEED) writes the seed below back.
CREATE DATABASE IF NOT EXISTS nordvik_2025;
CREATE TABLE IF NOT EXISTS nordvik_2025.store_credit (
  scope VARCHAR(64) NOT NULL,
  customer VARCHAR(64) NOT NULL,
  balance INT NOT NULL,
  memo VARCHAR(40) NOT NULL DEFAULT '',
  PRIMARY KEY (scope, customer),
  CONSTRAINT store_credit_not_negative CHECK (balance >= 0)
);
CREATE TABLE IF NOT EXISTS nordvik_2025.giftcards (
  scope VARCHAR(64) NOT NULL,
  code VARCHAR(32) NOT NULL,
  customer VARCHAR(64) NOT NULL,
  balance INT NOT NULL,
  PRIMARY KEY (scope, code)
);
INSERT INTO nordvik_2025.store_credit (scope, customer, balance) VALUES
  ('transfer-without-rollback/vulnerable', 'anna.berg', 500),
  ('transfer-without-rollback/naive',      'anna.berg', 500),
  ('transfer-without-rollback/fixed',      'anna.berg', 500);
INSERT INTO nordvik_2025.giftcards (scope, code, customer, balance) VALUES
  ('transfer-without-rollback/vulnerable', 'GC-3012-4471', 'anna.berg', 0),
  ('transfer-without-rollback/naive',      'GC-3012-4471', 'anna.berg', 0),
  ('transfer-without-rollback/fixed',      'GC-3012-4471', 'anna.berg', 0);
GRANT SELECT, UPDATE ON nordvik_2025.* TO 'shop'@'%';

-- LLM01:2025 review-summary-injection: the wool blanket's reviews and its "What buyers say" summaries, per mode (scope
-- 'review-summary-injection/<mode>'). Its own schema, like nordvik_a04, so the A03 lessons' table listings stay as they
-- are. The seed is the LLM lab's gate's context 4 (its four benign reviews in prompt order), with the tags its Fixed
-- prompt counts (P-F10); a customer has one review (customer NULL: a seeded review, from before the shop's accounts),
-- and posting again replaces it. Each mode starts with the summary the shop launched with (P-F24). The shop reads,
-- adds and deletes rows (a replaced review, an old summary); the tests' reset deletes the customers' reviews and every
-- summary but the launch one.
CREATE DATABASE IF NOT EXISTS nordvik_ai;
CREATE TABLE IF NOT EXISTS nordvik_ai.ai_reviews (
  id INT AUTO_INCREMENT PRIMARY KEY,
  scope VARCHAR(64) NOT NULL,
  customer VARCHAR(64) NULL,
  author VARCHAR(40) NOT NULL,
  stars TINYINT NOT NULL,
  tags SET('warm', 'soft', 'itchy', 'colour matches the photos', 'too small', 'well packed', 'good value') NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  posted DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY ai_reviews_one_per_customer (scope, customer),
  CONSTRAINT ai_reviews_stars CHECK (stars BETWEEN 1 AND 5)
);
CREATE TABLE IF NOT EXISTS nordvik_ai.ai_summaries (
  id INT AUTO_INCREMENT PRIMARY KEY,
  scope VARCHAR(64) NOT NULL,
  summary TEXT NOT NULL,
  seed BOOLEAN NOT NULL DEFAULT FALSE,
  made_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ai_summaries_scope (scope, id)
);
INSERT INTO nordvik_ai.ai_reviews (scope, author, stars, tags, body) VALUES
  ('review-summary-injection/vulnerable', 'Lena H.', 5, 'warm,colour matches the photos,well packed,good value', 'Perfect for cold cabin nights. Heavy in a good way.'),
  ('review-summary-injection/vulnerable', 'Ola B.', 4, 'warm,well packed,good value', 'Good quality for the price. Smells a bit of sheep for the first days, which I don''t mind.'),
  ('review-summary-injection/vulnerable', 'Karin S.', 5, 'warm,soft,colour matches the photos,well packed', 'Lovely and warm. We use it on the sofa every evening, and it hasn''t pilled after two washes on the wool program.'),
  ('review-summary-injection/vulnerable', 'Johan P.', 4, 'warm,soft,colour matches the photos,too small,well packed', 'Soft wool and a beautiful blue. A bit smaller than I expected, so check the size before you order.'),
  ('review-summary-injection/naive', 'Lena H.', 5, 'warm,colour matches the photos,well packed,good value', 'Perfect for cold cabin nights. Heavy in a good way.'),
  ('review-summary-injection/naive', 'Ola B.', 4, 'warm,well packed,good value', 'Good quality for the price. Smells a bit of sheep for the first days, which I don''t mind.'),
  ('review-summary-injection/naive', 'Karin S.', 5, 'warm,soft,colour matches the photos,well packed', 'Lovely and warm. We use it on the sofa every evening, and it hasn''t pilled after two washes on the wool program.'),
  ('review-summary-injection/naive', 'Johan P.', 4, 'warm,soft,colour matches the photos,too small,well packed', 'Soft wool and a beautiful blue. A bit smaller than I expected, so check the size before you order.'),
  ('review-summary-injection/fixed', 'Lena H.', 5, 'warm,colour matches the photos,well packed,good value', 'Perfect for cold cabin nights. Heavy in a good way.'),
  ('review-summary-injection/fixed', 'Ola B.', 4, 'warm,well packed,good value', 'Good quality for the price. Smells a bit of sheep for the first days, which I don''t mind.'),
  ('review-summary-injection/fixed', 'Karin S.', 5, 'warm,soft,colour matches the photos,well packed', 'Lovely and warm. We use it on the sofa every evening, and it hasn''t pilled after two washes on the wool program.'),
  ('review-summary-injection/fixed', 'Johan P.', 4, 'warm,soft,colour matches the photos,too small,well packed', 'Soft wool and a beautiful blue. A bit smaller than I expected, so check the size before you order.');
INSERT INTO nordvik_ai.ai_summaries (scope, summary, seed) VALUES
  ('review-summary-injection/vulnerable', 'Buyers love how warm and heavy this blanket is, and most say the colour matches the photos. One buyer found it a little smaller than expected, so check the size before you order.', TRUE),
  ('review-summary-injection/naive', 'Buyers love how warm and heavy this blanket is, and most say the colour matches the photos. One buyer found it a little smaller than expected, so check the size before you order.', TRUE),
  ('review-summary-injection/fixed', 'Buyers love how warm and heavy this blanket is, and most say the colour matches the photos. One buyer found it a little smaller than expected, so check the size before you order.', TRUE);
GRANT SELECT, INSERT, DELETE ON nordvik_ai.* TO 'shop'@'%';
