// Connexion à PostgreSQL et création des tables au démarrage.
const { Pool } = require('pg');

const url = process.env.DATABASE_URL || 'postgres://dev:dev@localhost:5432/vitrine';
const isLocal = /localhost|127\.0\.0\.1/.test(url);

const pool = new Pool({
  connectionString: url,
  ssl: isLocal || process.env.PGSSL === 'off' ? false : { rejectUnauthorized: false },
  max: 5,
});

// Une connexion perdue (redémarrage de la base, réseau) ne doit pas faire tomber le serveur.
pool.on('error', (err) => console.error('Base de données : connexion perdue', err.message));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS merchants (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'essai',          -- essai | actif | suspendu (paiement à brancher)
  trial_ends_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '14 days',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sites (
  id SERIAL PRIMARY KEY,
  merchant_id INTEGER NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  template TEXT NOT NULL,
  name TEXT NOT NULL,
  tagline TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  hours TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#6b3412',
  cover_image_id INTEGER,
  published BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS images (
  id SERIAL PRIMARY KEY,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  data BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS items (
  id SERIAL PRIMARY KEY,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'produit',       -- produit | offre
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  price_cents INTEGER,
  old_price_cents INTEGER,
  image_id INTEGER REFERENCES images(id) ON DELETE SET NULL,
  orderable BOOLEAN NOT NULL DEFAULT true,
  ends_on DATE,
  visible BOOLEAN NOT NULL DEFAULT true,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS requests (
  id SERIAL PRIMARY KEY,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
  item_title TEXT NOT NULL DEFAULT '',
  customer_name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL DEFAULT 1,
  wanted_date DATE,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'nouvelle',    -- nouvelle | traitee
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE requests ADD COLUMN IF NOT EXISTS wanted_time TEXT NOT NULL DEFAULT '';
ALTER TABLE sites ADD COLUMN IF NOT EXISTS custom_domain TEXT UNIQUE;
ALTER TABLE sites ADD COLUMN IF NOT EXISTS client_notes TEXT NOT NULL DEFAULT '';
ALTER TABLE sites ADD COLUMN IF NOT EXISTS contact_name TEXT NOT NULL DEFAULT '';
ALTER TABLE sites ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL DEFAULT 'inscription'; -- inscription | formulaire | admin
ALTER TABLE merchants ADD COLUMN IF NOT EXISTS invite_token TEXT UNIQUE;
ALTER TABLE merchants ADD COLUMN IF NOT EXISTS offer TEXT NOT NULL DEFAULT 'essentiel'; -- essentiel | accompagne
CREATE INDEX IF NOT EXISTS items_site ON items(site_id);
CREATE INDEX IF NOT EXISTS images_site ON images(site_id);
CREATE INDEX IF NOT EXISTS requests_site ON requests(site_id, created_at DESC);
`;

async function migrate() {
  await pool.query(SCHEMA);
}

module.exports = { pool, migrate, q: (text, params) => pool.query(text, params) };
