// Devanture : le site de votre commerce, fait par vous.
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { q, migrate, pool } = require('./db');
const TEMPLATES = require('./templates');
const { renderSite, renderNotFound } = require('./render');

const APP_NAME = process.env.APP_NAME || 'Devanture';
const PRICE = process.env.PRICE_LABEL || '29,99 € / mois';
const SECRET = process.env.SESSION_SECRET || 'dev-secret-a-changer';
if (!process.env.SESSION_SECRET && process.env.NODE_ENV === 'production') {
  console.warn('ATTENTION : SESSION_SECRET n’est pas défini.');
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '4mb' }));
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// ---------- Mots de passe et session (sans dépendance externe) ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function checkPassword(pw, stored) {
  const [, saltHex, hashHex] = String(stored).split('$');
  if (!saltHex || !hashHex) return false;
  const hash = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), 64);
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, 'hex'));
}
const sign = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
const SESSION_DAYS = 30;
function setSession(res, merchantId) {
  const exp = Date.now() + SESSION_DAYS * 864e5;
  const v = `${merchantId}.${exp}`;
  res.cookie('sid', `${v}.${sign(v)}`, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_DAYS * 864e5, path: '/',
  });
}
function readSession(req) {
  const raw = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith('sid='));
  if (!raw) return null;
  const [id, exp, sig] = decodeURIComponent(raw.slice(4)).split('.');
  if (!id || !exp || !sig) return null;
  const expected = sign(`${id}.${exp}`);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  if (Number(exp) < Date.now()) return null;
  return Number(id);
}
async function auth(req, res, next) {
  const id = readSession(req);
  if (!id) return res.status(401).json({ error: 'Connectez-vous.' });
  const { rows } = await q('SELECT s.* FROM sites s WHERE s.merchant_id=$1', [id]);
  if (!rows[0]) return res.status(401).json({ error: 'Connectez-vous.' });
  req.merchantId = id;
  req.site = rows[0];
  next();
}
// Protection simple contre les requêtes d'autres sites : on exige du JSON.
function jsonOnly(req, res, next) {
  if (['POST', 'PUT', 'PATCH'].includes(req.method) && !req.is('application/json')) {
    return res.status(415).json({ error: 'Format non accepté.' });
  }
  next();
}
app.use('/api', jsonOnly);
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- Petits utilitaires ----------
const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);
function cents(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.round(Number(String(v).replace(',', '.')) * 100);
  return Number.isFinite(n) && n >= 0 && n < 1e9 ? n : null;
}
function slugify(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'boutique';
}
const RESERVED = new Set(['api', 'app', 'admin', 'connexion', 'inscription', 'img', 's', 'www', 'static']);
async function uniqueSlug(base, exceptSiteId = 0) {
  let slug = RESERVED.has(base) ? `${base}-1` : base;
  for (let i = 2; ; i++) {
    const { rows } = await q('SELECT 1 FROM sites WHERE slug=$1 AND id<>$2', [slug, exceptSiteId]);
    if (!rows.length) return slug;
    slug = `${base}-${i}`;
  }
}
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const isColor = (v) => /^#[0-9a-fA-F]{6}$/.test(String(v || ''));

// Limite d'envois de formulaire par adresse IP (anti-abus basique, en mémoire).
const hits = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length <= max;
}

// ---------- Compte commerçant ----------
app.get('/api/templates', (req, res) => {
  res.json(Object.entries(TEMPLATES).map(([key, t]) => ({ key, label: t.label, emoji: t.emoji })));
});

app.post('/api/signup', wrap(async (req, res) => {
  if (!rateLimit(`signup:${req.ip}`, 10, 3600e3)) return res.status(429).json({ error: 'Trop d’essais, réessayez plus tard.' });
  const email = str(req.body.email, 200).toLowerCase();
  const password = String(req.body.password || '');
  const shopName = str(req.body.shopName, 80);
  const template = TEMPLATES[req.body.template] ? req.body.template : 'boulangerie';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Adresse e-mail invalide.' });
  if (password.length < 8) return res.status(400).json({ error: 'Le mot de passe doit faire au moins 8 caractères.' });
  if (!shopName) return res.status(400).json({ error: 'Donnez le nom de votre commerce.' });
  const t = TEMPLATES[template];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const exists = await client.query('SELECT 1 FROM merchants WHERE email=$1', [email]);
    if (exists.rows.length) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Un compte existe déjà avec cet e-mail.' }); }
    const m = await client.query('INSERT INTO merchants(email,password_hash) VALUES($1,$2) RETURNING id', [email, hashPassword(password)]);
    const slug = await uniqueSlug(slugify(shopName));
    const s = await client.query(
      'INSERT INTO sites(merchant_id,slug,template,name,tagline,hours,color) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [m.rows[0].id, slug, template, shopName, t.tagline, t.hours, t.color]);
    let pos = 0;
    for (const it of t.samples) {
      await client.query(
        'INSERT INTO items(site_id,kind,title,description,category,price_cents,old_price_cents,position) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
        [s.rows[0].id, it.kind, it.title, it.description, it.category, it.price_cents ?? null, it.old_price_cents ?? null, pos++]);
    }
    await client.query('COMMIT');
    setSession(res, m.rows[0].id);
    res.status(201).json({ ok: true, slug });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}));

app.post('/api/login', wrap(async (req, res) => {
  if (!rateLimit(`login:${req.ip}`, 20, 900e3)) return res.status(429).json({ error: 'Trop d’essais, réessayez dans 15 minutes.' });
  const email = str(req.body.email, 200).toLowerCase();
  const { rows } = await q('SELECT id,password_hash FROM merchants WHERE email=$1', [email]);
  if (!rows[0] || !checkPassword(String(req.body.password || ''), rows[0].password_hash)) {
    return res.status(401).json({ error: 'E-mail ou mot de passe incorrect.' });
  }
  setSession(res, rows[0].id);
  res.json({ ok: true });
}));

app.post('/api/logout', (req, res) => { res.clearCookie('sid', { path: '/' }); res.json({ ok: true }); });

// ---------- Espace commerçant ----------
app.get('/api/me', auth, wrap(async (req, res) => {
  const [m, items, reqs] = await Promise.all([
    q('SELECT email,plan,trial_ends_at FROM merchants WHERE id=$1', [req.merchantId]),
    q('SELECT * FROM items WHERE site_id=$1 ORDER BY kind DESC, position, id', [req.site.id]),
    q('SELECT * FROM requests WHERE site_id=$1 ORDER BY created_at DESC LIMIT 200', [req.site.id]),
  ]);
  const t = TEMPLATES[req.site.template] || TEMPLATES.boulangerie;
  res.json({
    appName: APP_NAME, price: PRICE, account: m.rows[0], site: req.site,
    template: { key: req.site.template, label: t.label, itemWord: t.itemWord, requestWord: t.requestWord, categories: t.categories, dateLabel: t.dateLabel },
    items: items.rows, requests: reqs.rows,
  });
}));

app.put('/api/site', auth, wrap(async (req, res) => {
  const b = req.body;
  const s = req.site;
  const name = str(b.name ?? s.name, 80) || s.name;
  let slug = s.slug;
  if (b.slug !== undefined && slugify(b.slug) !== s.slug) slug = await uniqueSlug(slugify(b.slug), s.id);
  const template = TEMPLATES[b.template] ? b.template : s.template;
  let cover = s.cover_image_id;
  if (b.cover_image_id !== undefined) cover = await ownImage(b.cover_image_id, s.id);
  const { rows } = await q(
    `UPDATE sites SET name=$1,tagline=$2,phone=$3,address=$4,hours=$5,color=$6,slug=$7,template=$8,cover_image_id=$9,published=$10
     WHERE id=$11 RETURNING *`,
    [name, str(b.tagline ?? s.tagline, 300), str(b.phone ?? s.phone, 40), str(b.address ?? s.address, 200),
      str(b.hours ?? s.hours, 500), isColor(b.color) ? b.color : s.color, slug, template, cover,
      typeof b.published === 'boolean' ? b.published : s.published, s.id]);
  res.json(rows[0]);
}));

async function ownImage(id, siteId) {
  if (id === null || id === '') return null;
  const { rows } = await q('SELECT id FROM images WHERE id=$1 AND site_id=$2', [Number(id) || 0, siteId]);
  return rows[0] ? rows[0].id : null;
}

function itemFields(b) {
  return {
    kind: b.kind === 'offre' ? 'offre' : 'produit',
    title: str(b.title, 120),
    description: str(b.description, 600),
    category: str(b.category, 40),
    price_cents: cents(b.price),
    old_price_cents: cents(b.old_price),
    orderable: b.orderable !== false,
    visible: b.visible !== false,
    ends_on: isDate(b.ends_on) ? b.ends_on : null,
  };
}

app.post('/api/items', auth, wrap(async (req, res) => {
  const f = itemFields(req.body);
  if (!f.title) return res.status(400).json({ error: 'Donnez un nom.' });
  const count = await q('SELECT count(*)::int n FROM items WHERE site_id=$1', [req.site.id]);
  if (count.rows[0].n >= 300) return res.status(400).json({ error: 'Limite de 300 éléments atteinte.' });
  const image = await ownImage(req.body.image_id ?? null, req.site.id);
  const { rows } = await q(
    `INSERT INTO items(site_id,kind,title,description,category,price_cents,old_price_cents,orderable,visible,ends_on,image_id,position)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,(SELECT coalesce(max(position),0)+1 FROM items WHERE site_id=$1)) RETURNING *`,
    [req.site.id, f.kind, f.title, f.description, f.category, f.price_cents, f.old_price_cents, f.orderable, f.visible, f.ends_on, image]);
  res.status(201).json(rows[0]);
}));

app.put('/api/items/:id', auth, wrap(async (req, res) => {
  const f = itemFields(req.body);
  if (!f.title) return res.status(400).json({ error: 'Donnez un nom.' });
  const image = await ownImage(req.body.image_id ?? null, req.site.id);
  const { rows } = await q(
    `UPDATE items SET kind=$1,title=$2,description=$3,category=$4,price_cents=$5,old_price_cents=$6,orderable=$7,visible=$8,ends_on=$9,image_id=$10
     WHERE id=$11 AND site_id=$12 RETURNING *`,
    [f.kind, f.title, f.description, f.category, f.price_cents, f.old_price_cents, f.orderable, f.visible, f.ends_on, image, Number(req.params.id) || 0, req.site.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Introuvable.' });
  res.json(rows[0]);
}));

app.delete('/api/items/:id', auth, wrap(async (req, res) => {
  await q('DELETE FROM items WHERE id=$1 AND site_id=$2', [Number(req.params.id) || 0, req.site.id]);
  res.json({ ok: true });
}));

// Photos : le navigateur les réduit avant l'envoi, on les garde dans la base.
app.post('/api/images', auth, wrap(async (req, res) => {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body.data || ''));
  if (!m) return res.status(400).json({ error: 'Image non reconnue.' });
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 2.5 * 1024 * 1024) return res.status(400).json({ error: 'Image trop lourde.' });
  const count = await q('SELECT count(*)::int n FROM images WHERE site_id=$1', [req.site.id]);
  if (count.rows[0].n >= 500) return res.status(400).json({ error: 'Limite de photos atteinte.' });
  const { rows } = await q('INSERT INTO images(site_id,mime,data) VALUES($1,$2,$3) RETURNING id', [req.site.id, m[1], buf]);
  res.status(201).json({ id: rows[0].id });
}));

app.patch('/api/requests/:id', auth, wrap(async (req, res) => {
  const status = req.body.status === 'traitee' ? 'traitee' : 'nouvelle';
  const { rows } = await q('UPDATE requests SET status=$1 WHERE id=$2 AND site_id=$3 RETURNING *', [status, Number(req.params.id) || 0, req.site.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Introuvable.' });
  res.json(rows[0]);
}));

// ---------- Côté public ----------
app.get('/img/:id', wrap(async (req, res) => {
  const { rows } = await q('SELECT mime,data FROM images WHERE id=$1', [Number(req.params.id) || 0]);
  if (!rows[0]) return res.status(404).end();
  res.set('Content-Type', rows[0].mime);
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.send(rows[0].data);
}));

async function loadPublicSite(slug) {
  const { rows } = await q('SELECT * FROM sites WHERE slug=$1', [String(slug).toLowerCase()]);
  return rows[0] || null;
}

app.get('/s/:slug', wrap(async (req, res) => {
  const site = await loadPublicSite(req.params.slug);
  const preview = site && readSession(req) === site.merchant_id;
  if (!site || (!site.published && !preview)) return res.status(404).send(renderNotFound(APP_NAME));
  const { rows: items } = await q(
    `SELECT * FROM items WHERE site_id=$1 AND visible AND (ends_on IS NULL OR ends_on >= CURRENT_DATE)
     ORDER BY position, id`, [site.id]);
  res.set('Cache-Control', 'no-store');
  res.send(renderSite(site, items, TEMPLATES[site.template] || TEMPLATES.boulangerie, { appName: APP_NAME, preview: !site.published }));
}));

app.post('/s/:slug/demande', express.json({ limit: '20kb' }), wrap(async (req, res) => {
  if (!req.is('application/json')) return res.status(415).json({ error: 'Format non accepté.' });
  const site = await loadPublicSite(req.params.slug);
  if (!site || !site.published) return res.status(404).json({ error: 'Commerce introuvable.' });
  const b = req.body;
  if (b.website) return res.json({ ok: true }); // champ piège anti-robots
  if (!rateLimit(`req:${req.ip}`, 15, 3600e3)) return res.status(429).json({ error: 'Trop d’envois, réessayez plus tard.' });
  const name = str(b.name, 80);
  const phone = str(b.phone, 40);
  const email = str(b.email, 200);
  if (!name) return res.status(400).json({ error: 'Indiquez votre nom.' });
  if (!phone && !email) return res.status(400).json({ error: 'Laissez un téléphone ou un e-mail pour qu’on vous réponde.' });
  let itemId = null; let itemTitle = '';
  if (b.item_id) {
    const it = await q('SELECT id,title FROM items WHERE id=$1 AND site_id=$2', [Number(b.item_id) || 0, site.id]);
    if (it.rows[0]) { itemId = it.rows[0].id; itemTitle = it.rows[0].title; }
  }
  const qty = Math.min(Math.max(parseInt(b.quantity, 10) || 1, 1), 999);
  const { rows } = await q(
    `INSERT INTO requests(site_id,item_id,item_title,customer_name,phone,email,quantity,wanted_date,message)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [site.id, itemId, itemTitle, name, phone, email, qty, isDate(b.wanted_date) ? b.wanted_date : null, str(b.message, 1000)]);
  res.status(201).json({ ok: true, id: rows[0].id });
}));

// ---------- Pages ----------
const pub = path.join(__dirname, 'public');
app.get('/', (req, res) => res.sendFile(path.join(pub, 'index.html')));
app.get(['/inscription', '/connexion'], (req, res) => res.sendFile(path.join(pub, 'compte.html')));
app.get('/app', (req, res) => {
  if (!readSession(req)) return res.redirect('/connexion');
  res.sendFile(path.join(pub, 'app.html'));
});
app.get('/healthz', wrap(async (req, res) => { await q('SELECT 1'); res.send('ok'); }));
app.use(express.static(pub, { maxAge: '1h', index: false }));
app.use((req, res) => res.status(404).send(renderNotFound(APP_NAME)));
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Envoi trop lourd.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Données illisibles.' });
  res.status(500).json({ error: 'Erreur du serveur, réessayez.' });
});

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  migrate().then(() => app.listen(PORT, () => console.log(`${APP_NAME} en ligne sur le port ${PORT}`)))
    .catch((e) => { console.error('Impossible de préparer la base :', e); process.exit(1); });
}
module.exports = { app, migrate, pool };
