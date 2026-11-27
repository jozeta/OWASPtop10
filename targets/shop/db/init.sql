-- Nordvik demo data. Everything here is fictional; passwords are demo data, not secrets.
-- Passwords are stored as unsalted MD5 on purpose (later A02 lessons attack them).
-- erik.lund's real password is: lingonberry-2021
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
  ('lars.holm',   'lars.holm@nordvik.example',   MD5('northern-lights-9'),       'customer');

CREATE TABLE IF NOT EXISTS products (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(96) NOT NULL,
  price_sek INT NOT NULL,
  description VARCHAR(255) NOT NULL
);

INSERT INTO products (name, price_sek, description) VALUES
  ('Birch wood cutting board', 349, 'Hand-finished Swedish birch, oiled with linseed.'),
  ('Wool blanket, fjord blue', 1290, 'Heavy merino wool, woven in Dalarna.'),
  ('Dala horse, red', 199, 'Hand-painted wooden horse, 12 cm.'),
  ('Cardamom bun baking kit', 129, 'Flour, pearl sugar and cardamom for twelve buns.'),
  ('Lingonberry jam', 69, 'Wild lingonberries, 320 g jar.'),
  ('Ceramic coffee mug', 159, 'Matte glaze, 3 dl, dishwasher safe.'),
  ('Linen tea towel, set of two', 189, 'Stonewashed linen in natural grey.'),
  ('Reindeer hide seat pad', 595, 'Warm seat cover for the cabin bench.');
