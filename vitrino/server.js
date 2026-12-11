// Vitrino : le site de votre commerce, fait par vous.
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { q, migrate, pool } = require('./db');
const TEMPLATES = require('./templates');
const { renderSite, renderNotFound } = require('./render');

const APP_NAME = process.env.APP_NAME || 'Vitrino';
const OFFERS = {
  essentiel: { label: 'Essentiel', price: process.env.PRICE_ESSENTIEL || '29,99 € / mois' },
  accompagne: { label: 'Accompagné', price: process.env.PRICE_ACCOMPAGNE || '49,99 € / mois' },
};
const offerKey = (v) => (OFFERS[v] ? v : 'essentiel');
const SECRET = process.env.SESSION_SECRET || 'dev-secret-a-changer';
// Adresse principale du service (ex. https://vitrino.fr). Sert aux liens envoyés aux clients.
const APP_URL = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');
// E-mails des comptes administrateurs (vous), séparés par des virgules.
const ADMIN_EMAILS = new Set(String(process.env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean));
const isAdminEmail = (email) => ADMIN_EMAILS.has(String(email).toLowerCase());
if (!process.env.SESSION_SECRET && process.env.NODE_ENV === 'production') {
  console.warn('ATTENTION : SESSION_SECRET n’est pas défini.');
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
const jsonDefault = express.json({ limit: '4mb' });
app.use((req, res, next) => (req.path === '/api/onboarding' ? next() : jsonDefault(req, res, next)));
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
// Cookie « as » : l'administrateur travaille sur le site d'un client.
function setActAs(res, merchantId) {
  const v = String(merchantId);
  res.cookie('as', `${v}.${sign('as:' + v)}`, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
}
function readActAs(req) {
  const raw = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith('as='));
  if (!raw) return null;
  const [id, sig] = decodeURIComponent(raw.slice(3)).split('.');
  const expected = sign('as:' + id);
  if (!sig || sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  return Number(id) || null;
}
async function loadUser(req) {
  const id = readSession(req);
  if (!id) return null;
  const { rows } = await q('SELECT id,email FROM merchants WHERE id=$1', [id]);
  if (!rows[0]) return null;
  return { id: rows[0].id, email: rows[0].email, isAdmin: isAdminEmail(rows[0].email) };
}
async function auth(req, res, next) {
  const user = await loadUser(req);
  if (!user) return res.status(401).json({ error: 'Connectez-vous.' });
  let merchantId = user.id;
  const as = user.isAdmin ? readActAs(req) : null;
  if (as) merchantId = as;
  const { rows } = await q('SELECT s.* FROM sites s WHERE s.merchant_id=$1', [merchantId]);
  if (!rows[0]) return res.status(as ? 404 : 401).json({ error: as ? 'Site introuvable.' : 'Connectez-vous.' });
  req.user = user;
  req.merchantId = merchantId;
  req.actingAs = as ? merchantId : null;
  req.site = rows[0];
  next();
}
async function adminOnly(req, res, next) {
  const user = await loadUser(req);
  if (!user || !user.isAdmin) return res.status(403).json({ error: 'Réservé à l’administrateur.' });
  req.user = user;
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
const authW = (req, res, next) => auth(req, res, next).catch(next);
const adminW = (req, res, next) => adminOnly(req, res, next).catch(next);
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
const RESERVED = new Set(['api', 'app', 'admin', 'connexion', 'inscription', 'invitation', 'demarrer', 'img', 's', 'www', 'static']);
const isDomain = (v) => /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(v);
const normDomain = (v) => String(v || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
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
app.get('/api/offers', (req, res) => res.json(OFFERS));
app.get('/api/templates', (req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  res.json(Object.entries(TEMPLATES).map(([key, t]) => ({ key, label: t.label, emoji: t.emoji })));
});

// Crée un compte commerçant et son site. password = null : le client activera son compte via un lien.
async function createAccount({ email, password, shopName, template, origin = 'inscription', withSamples = true, offer = 'essentiel', extra = {} }) {
  const t = TEMPLATES[template] || TEMPLATES.boulangerie;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const exists = await client.query('SELECT 1 FROM merchants WHERE email=$1', [email]);
    if (exists.rows.length) { await client.query('ROLLBACK'); return { error: 'Un compte existe déjà avec cet e-mail.' }; }
    const invite = password ? null : crypto.randomBytes(24).toString('base64url');
    const m = await client.query('INSERT INTO merchants(email,password_hash,invite_token,offer) VALUES($1,$2,$3,$4) RETURNING id',
      [email, password ? hashPassword(password) : '', invite, offerKey(offer)]);
    const slug = await uniqueSlug(slugify(shopName));
    const s = await client.query(
      `INSERT INTO sites(merchant_id,slug,template,name,tagline,hours,color,origin,published,phone,address,contact_name,client_notes)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [m.rows[0].id, slug, template, shopName, extra.tagline ?? t.tagline, extra.hours || t.hours, t.color, origin,
        origin === 'inscription', extra.phone || '', extra.address || '', extra.contact_name || '', extra.client_notes || '']);
    if (withSamples) {
      let pos = 0;
      for (const it of t.samples) {
        await client.query(
          'INSERT INTO items(site_id,kind,title,description,category,price_cents,old_price_cents,orderable,position) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [s.rows[0].id, it.kind, it.title, it.description, it.category, it.price_cents ?? null, it.old_price_cents ?? null, !!t.itemAction, pos++]);
      }
    }
    await client.query('COMMIT');
    return { merchantId: m.rows[0].id, site: s.rows[0], invite };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e.code === '23505') return { error: 'Un compte existe déjà avec cet e-mail.' };
    throw e;
  } finally { client.release(); }
}
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const baseUrl = (req) => APP_URL || `${req.protocol}://${req.get('host')}`;

app.post('/api/signup', wrap(async (req, res) => {
  if (!rateLimit(`signup:${req.ip}`, 10, 3600e3)) return res.status(429).json({ error: 'Trop d’essais, réessayez plus tard.' });
  const email = str(req.body.email, 200).toLowerCase();
  const password = String(req.body.password || '');
  const shopName = str(req.body.shopName, 80);
  if (!validEmail(email)) return res.status(400).json({ error: 'Adresse e-mail invalide.' });
  if (password.length < 8) return res.status(400).json({ error: 'Le mot de passe doit faire au moins 8 caractères.' });
  if (!shopName) return res.status(400).json({ error: 'Donnez le nom de votre commerce.' });
  const r = await createAccount({ email, password, shopName, offer: req.body.offer, template: TEMPLATES[req.body.template] ? req.body.template : 'boulangerie' });
  if (r.error) return res.status(409).json({ error: r.error });
  setSession(res, r.merchantId);
  res.status(201).json({ ok: true, slug: r.site.slug });
}));

// « On crée votre site pour vous » : le client envoie ses infos et ses photos via un lien.
app.post('/api/onboarding', express.json({ limit: '12mb' }), wrap(async (req, res) => {
  if (!rateLimit(`onb:${req.ip}`, 6, 3600e3)) return res.status(429).json({ error: 'Trop d’envois, réessayez plus tard.' });
  const b = req.body;
  if (b.website) return res.json({ ok: true });
  const email = str(b.email, 200).toLowerCase();
  const shopName = str(b.shopName, 80);
  const phone = str(b.phone, 40);
  if (!shopName) return res.status(400).json({ error: 'Indiquez le nom de votre commerce.' });
  if (!validEmail(email)) return res.status(400).json({ error: 'Indiquez une adresse e-mail valide.' });
  if (!phone) return res.status(400).json({ error: 'Indiquez un téléphone pour qu’on puisse vous joindre.' });
  const photos = Array.isArray(b.photos) ? b.photos.slice(0, 15) : [];
  const decoded = [];
  for (const p of photos) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(p || ''));
    if (!m) continue;
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length <= 2.5 * 1024 * 1024) decoded.push({ mime: m[1], buf });
  }
  const template = TEMPLATES[b.template] ? b.template : 'boulangerie';
  const r = await createAccount({
    email, password: null, shopName, template, origin: 'formulaire', withSamples: false, offer: 'accompagne',
    extra: { phone, address: str(b.address, 200), hours: str(b.hours, 500), tagline: str(b.tagline, 300), contact_name: str(b.contactName, 80), client_notes: str(b.notes, 5000) },
  });
  if (r.error) return res.status(409).json({ error: 'Un dossier existe déjà avec cet e-mail. Appelez-nous si besoin.' });
  let first = null;
  for (const d of decoded) {
    const { rows } = await q('INSERT INTO images(site_id,mime,data) VALUES($1,$2,$3) RETURNING id', [r.site.id, d.mime, d.buf]);
    if (!first) first = rows[0].id;
  }
  if (first) await q('UPDATE sites SET cover_image_id=$1 WHERE id=$2', [first, r.site.id]);
  res.status(201).json({ ok: true, photos: decoded.length });
}));

// Activation du compte à partir du lien envoyé au client.
app.get('/api/invitation/:token', wrap(async (req, res) => {
  const { rows } = await q('SELECT m.email, s.name FROM merchants m JOIN sites s ON s.merchant_id=m.id WHERE m.invite_token=$1', [String(req.params.token)]);
  if (!rows[0]) return res.status(404).json({ error: 'Ce lien n’est plus valable. Demandez-en un nouveau.' });
  res.json(rows[0]);
}));
app.post('/api/invitation', wrap(async (req, res) => {
  const password = String(req.body.password || '');
  if (password.length < 8) return res.status(400).json({ error: 'Le mot de passe doit faire au moins 8 caractères.' });
  const { rows } = await q('UPDATE merchants SET password_hash=$1, invite_token=NULL WHERE invite_token=$2 RETURNING id',
    [hashPassword(password), String(req.body.token || '')]);
  if (!rows[0]) return res.status(404).json({ error: 'Ce lien n’est plus valable. Demandez-en un nouveau.' });
  setSession(res, rows[0].id);
  res.json({ ok: true });
}));

app.post('/api/login', wrap(async (req, res) => {
  if (!rateLimit(`login:${req.ip}`, 20, 900e3)) return res.status(429).json({ error: 'Trop d’essais, réessayez dans 15 minutes.' });
  const email = str(req.body.email, 200).toLowerCase();
  const { rows } = await q('SELECT id,password_hash FROM merchants WHERE email=$1', [email]);
  if (rows[0] && !rows[0].password_hash) {
    return res.status(401).json({ error: 'Votre compte n’est pas encore activé : utilisez le lien d’activation que nous vous avons envoyé.' });
  }
  if (!rows[0] || !checkPassword(String(req.body.password || ''), rows[0].password_hash)) {
    return res.status(401).json({ error: 'E-mail ou mot de passe incorrect.' });
  }
  setSession(res, rows[0].id);
  res.json({ ok: true });
}));

app.post('/api/logout', (req, res) => { res.clearCookie('sid', { path: '/' }); res.clearCookie('as', { path: '/' }); res.json({ ok: true }); });

// ---------- Espace commerçant ----------
app.get('/api/me', authW, wrap(async (req, res) => {
  const [m, items, reqs, imgs] = await Promise.all([
    q('SELECT email,plan,offer,trial_ends_at,(invite_token IS NOT NULL) AS invite_pending FROM merchants WHERE id=$1', [req.merchantId]),
    q('SELECT * FROM items WHERE site_id=$1 ORDER BY kind DESC, position, id', [req.site.id]),
    q('SELECT * FROM requests WHERE site_id=$1 ORDER BY created_at DESC LIMIT 200', [req.site.id]),
    q('SELECT id FROM images WHERE site_id=$1 ORDER BY id DESC', [req.site.id]),
  ]);
  const t = TEMPLATES[req.site.template] || TEMPLATES.boulangerie;
  res.json({
    appName: APP_NAME, offers: OFFERS, account: m.rows[0], site: req.site,
    publicUrl: publicUrl(req, req.site),
    user: { email: req.user.email, isAdmin: req.user.isAdmin, actingAs: !!req.actingAs },
    template: { key: req.site.template, label: t.label, itemWord: t.itemWord, requestWord: t.requestWord, categories: t.categories, dateLabel: t.dateLabel, itemAction: t.itemAction },
    items: items.rows, requests: reqs.rows, images: imgs.rows.map((r) => r.id),
  });
}));

app.put('/api/site', authW, wrap(async (req, res) => {
  const b = req.body;
  const s = req.site;
  const name = str(b.name ?? s.name, 80) || s.name;
  let slug = s.slug;
  if (b.slug !== undefined && slugify(b.slug) !== s.slug) slug = await uniqueSlug(slugify(b.slug), s.id);
  const template = TEMPLATES[b.template] ? b.template : s.template;
  let cover = s.cover_image_id;
  if (b.cover_image_id !== undefined) cover = await ownImage(b.cover_image_id, s.id);
  // Le nom de domaine se branche aussi côté Render : seul l'administrateur peut le changer.
  let domain = s.custom_domain;
  if (b.custom_domain !== undefined && req.user.isAdmin) {
    const d = await checkDomain(b.custom_domain, s.id);
    if (d.error) return res.status(400).json({ error: d.error });
    domain = d.domain;
  }
  const { rows } = await q(
    `UPDATE sites SET name=$1,tagline=$2,phone=$3,address=$4,hours=$5,color=$6,slug=$7,template=$8,cover_image_id=$9,published=$10,custom_domain=$11
     WHERE id=$12 RETURNING *`,
    [name, str(b.tagline ?? s.tagline, 300), str(b.phone ?? s.phone, 40), str(b.address ?? s.address, 200),
      str(b.hours ?? s.hours, 500), isColor(b.color) ? b.color : s.color, slug, template, cover,
      typeof b.published === 'boolean' ? b.published : s.published, domain, s.id]);
  domainCache.clear();
  res.json({ ...rows[0], publicUrl: publicUrl(req, rows[0]) });
}));

async function checkDomain(value, siteId) {
  const domain = normDomain(value) || null;
  if (domain && !isDomain(domain)) return { error: 'Nom de domaine invalide (ex. coiffure-martin.fr).' };
  if (domain) {
    const taken = await q('SELECT 1 FROM sites WHERE custom_domain=$1 AND id<>$2', [domain, siteId]);
    if (taken.rows.length) return { error: 'Ce nom de domaine est déjà utilisé par un autre site.' };
  }
  return { domain };
}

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

app.post('/api/items', authW, wrap(async (req, res) => {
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

app.put('/api/items/:id', authW, wrap(async (req, res) => {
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

app.delete('/api/items/:id', authW, wrap(async (req, res) => {
  await q('DELETE FROM items WHERE id=$1 AND site_id=$2', [Number(req.params.id) || 0, req.site.id]);
  res.json({ ok: true });
}));

// Photos : le navigateur les réduit avant l'envoi, on les garde dans la base.
app.post('/api/images', authW, wrap(async (req, res) => {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body.data || ''));
  if (!m) return res.status(400).json({ error: 'Image non reconnue.' });
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 2.5 * 1024 * 1024) return res.status(400).json({ error: 'Image trop lourde.' });
  const count = await q('SELECT count(*)::int n FROM images WHERE site_id=$1', [req.site.id]);
  if (count.rows[0].n >= 500) return res.status(400).json({ error: 'Limite de photos atteinte.' });
  const { rows } = await q('INSERT INTO images(site_id,mime,data) VALUES($1,$2,$3) RETURNING id', [req.site.id, m[1], buf]);
  res.status(201).json({ id: rows[0].id });
}));

app.patch('/api/requests/:id', authW, wrap(async (req, res) => {
  const status = req.body.status === 'traitee' ? 'traitee' : 'nouvelle';
  const { rows } = await q('UPDATE requests SET status=$1 WHERE id=$2 AND site_id=$3 RETURNING *', [status, Number(req.params.id) || 0, req.site.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Introuvable.' });
  res.json(rows[0]);
}));

// ---------- Administration (vous) ----------
app.get('/api/admin/sites', adminW, wrap(async (req, res) => {
  const { rows } = await q(`
    SELECT s.id, s.slug, s.name, s.template, s.origin, s.published, s.custom_domain, s.contact_name, s.phone, s.created_at,
           m.id AS merchant_id, m.email, m.plan, m.offer, m.trial_ends_at, (m.invite_token IS NOT NULL) AS invite_pending,
           (SELECT count(*)::int FROM requests r WHERE r.site_id=s.id AND r.status='nouvelle') AS new_requests,
           (SELECT count(*)::int FROM items i WHERE i.site_id=s.id) AS items,
           (SELECT count(*)::int FROM images g WHERE g.site_id=s.id) AS images
    FROM sites s JOIN merchants m ON m.id=s.merchant_id ORDER BY s.created_at DESC LIMIT 500`);
  res.json({
    sites: rows.map((r) => ({ ...r, publicUrl: publicUrl(req, r), templateLabel: (TEMPLATES[r.template] || {}).label })),
    onboardingUrl: `${baseUrl(req)}/demarrer`,
    templates: Object.entries(TEMPLATES).map(([key, t]) => ({ key, label: t.label, emoji: t.emoji })),
  });
}));
app.post('/api/admin/sites', adminW, wrap(async (req, res) => {
  const email = str(req.body.email, 200).toLowerCase();
  const shopName = str(req.body.shopName, 80);
  if (!validEmail(email)) return res.status(400).json({ error: 'E-mail du client invalide.' });
  if (!shopName) return res.status(400).json({ error: 'Nom du commerce manquant.' });
  const r = await createAccount({ email, password: null, shopName, offer: req.body.offer, template: TEMPLATES[req.body.template] ? req.body.template : 'boulangerie', origin: 'admin' });
  if (r.error) return res.status(409).json({ error: r.error });
  res.status(201).json({ merchant_id: r.merchantId });
}));
app.put('/api/admin/sites/:id/domain', adminW, wrap(async (req, res) => {
  const id = Number(req.params.id) || 0;
  const d = await checkDomain(req.body.custom_domain, id);
  if (d.error) return res.status(400).json({ error: d.error });
  const { rows } = await q('UPDATE sites SET custom_domain=$1 WHERE id=$2 RETURNING id', [d.domain, id]);
  if (!rows[0]) return res.status(404).json({ error: 'Site introuvable.' });
  domainCache.clear();
  res.json({ ok: true, custom_domain: d.domain });
}));
app.post('/api/admin/act-as', adminW, wrap(async (req, res) => {
  const { rows } = await q('SELECT 1 FROM sites WHERE merchant_id=$1', [Number(req.body.merchant_id) || 0]);
  if (!rows[0]) return res.status(404).json({ error: 'Site introuvable.' });
  setActAs(res, Number(req.body.merchant_id));
  res.json({ ok: true });
}));
app.post('/api/admin/stop', adminW, (req, res) => { res.clearCookie('as', { path: '/' }); res.json({ ok: true }); });
app.post('/api/admin/invite', adminW, wrap(async (req, res) => {
  const token = crypto.randomBytes(24).toString('base64url');
  const { rows } = await q('UPDATE merchants SET invite_token=$1 WHERE id=$2 RETURNING id', [token, Number(req.body.merchant_id) || 0]);
  if (!rows[0]) return res.status(404).json({ error: 'Compte introuvable.' });
  res.json({ link: `${baseUrl(req)}/invitation/${token}` });
}));

// ---------- Côté public ----------
// Petites photos gardées en mémoire (40 Mo max) pour ne pas interroger la base à chaque visite.
const imgCache = new Map(); let imgCacheBytes = 0;
const IMG_CACHE_MAX = 40 * 1024 * 1024;
app.get('/img/:id', wrap(async (req, res) => {
  const id = Number(req.params.id) || 0;
  let img = imgCache.get(id);
  if (img) { imgCache.delete(id); imgCache.set(id, img); } else {
    const { rows } = await q('SELECT mime,data FROM images WHERE id=$1', [id]);
    if (!rows[0]) return res.status(404).end();
    img = rows[0];
    imgCache.set(id, img); imgCacheBytes += img.data.length;
    for (const [k, v] of imgCache) { if (imgCacheBytes <= IMG_CACHE_MAX) break; imgCache.delete(k); imgCacheBytes -= v.data.length; }
  }
  res.set('Content-Type', img.mime);
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.send(img.data);
}));

async function loadPublicSite(slug) {
  const { rows } = await q('SELECT * FROM sites WHERE slug=$1', [String(slug).toLowerCase()]);
  return rows[0] || null;
}
function publicUrl(req, site) {
  return site.custom_domain ? `https://${site.custom_domain}` : `${baseUrl(req)}/s/${site.slug}`;
}

// Noms de domaine des clients : boulangerie-dupont.fr affiche directement le site du commerce.
const domainCache = new Map();
async function siteForHost(host) {
  const h = normDomain(host);
  if (!h || h === 'localhost' || /^[\d.]+$/.test(h) || h.endsWith('.onrender.com')) return null;
  if (APP_URL && normDomain(APP_URL) === h) return null;
  const hit = domainCache.get(h);
  if (hit && Date.now() - hit.t < 60e3) return hit.site;
  const { rows } = await q('SELECT * FROM sites WHERE custom_domain=$1', [h]);
  if (domainCache.size > 2000) domainCache.clear();
  domainCache.set(h, { site: rows[0] || null, t: Date.now() });
  return rows[0] || null;
}

async function sendSite(req, res, site, formAction) {
  const preview = site && readSession(req) === site.merchant_id;
  if (!site || (!site.published && !preview)) return res.status(404).send(renderNotFound(APP_NAME));
  const { rows: items } = await q(
    `SELECT * FROM items WHERE site_id=$1 AND visible AND (ends_on IS NULL OR ends_on >= CURRENT_DATE)
     ORDER BY position, id`, [site.id]);
  res.set('Cache-Control', 'no-store');
  res.send(renderSite(site, items, TEMPLATES[site.template] || TEMPLATES.boulangerie,
    { appName: APP_NAME, appUrl: APP_URL || '/', preview: !site.published, formAction }));
}

async function saveRequest(req, res, site) {
  if (!req.is('application/json')) return res.status(415).json({ error: 'Format non accepté.' });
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
  const time = /^\d{2}:\d{2}$/.test(String(b.wanted_time || '')) ? b.wanted_time : '';
  const { rows } = await q(
    `INSERT INTO requests(site_id,item_id,item_title,customer_name,phone,email,quantity,wanted_date,wanted_time,message)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [site.id, itemId, itemTitle, name, phone, email, qty, isDate(b.wanted_date) ? b.wanted_date : null, time, str(b.message, 1000)]);
  res.status(201).json({ ok: true, id: rows[0].id });
}

// Sur le domaine d'un client, seules sa page, son formulaire et les photos sont servis.
app.use(wrap(async (req, res, next) => {
  const site = await siteForHost(req.hostname);
  if (!site) return next();
  if (req.path.startsWith('/img/') || req.path === '/healthz') return next();
  if (req.method === 'GET' && req.path === '/') return sendSite(req, res, site, '/demande');
  if (req.method === 'POST' && req.path === '/demande') {
    return express.json({ limit: '20kb' })(req, res, () => saveRequest(req, res, site).catch(next));
  }
  if (APP_URL && req.method === 'GET') return res.redirect(302, APP_URL + req.originalUrl);
  return res.status(404).send(renderNotFound(APP_NAME));
}));

app.get('/s/:slug', wrap(async (req, res) => {
  const site = await loadPublicSite(req.params.slug);
  if (site && site.custom_domain && site.published && process.env.NODE_ENV === 'production' && !req.query.apercu) {
    return res.redirect(301, `https://${site.custom_domain}/`);
  }
  return sendSite(req, res, site, `/s/${site ? site.slug : ''}/demande`);
}));

app.post('/s/:slug/demande', express.json({ limit: '20kb' }), wrap(async (req, res) => {
  const site = await loadPublicSite(req.params.slug);
  return saveRequest(req, res, site);
}));

// ---------- Pages ----------
const pub = path.join(__dirname, 'public');
app.get('/', (req, res) => res.sendFile(path.join(pub, 'index.html')));
app.get(['/inscription', '/connexion', '/invitation/:token'], (req, res) => res.sendFile(path.join(pub, 'compte.html')));
app.get('/demarrer', (req, res) => res.sendFile(path.join(pub, 'demarrer.html')));
app.get('/admin', wrap(async (req, res) => {
  const user = await loadUser(req);
  if (!user) return res.redirect('/connexion');
  if (!user.isAdmin) return res.redirect('/app');
  res.sendFile(path.join(pub, 'admin.html'));
}));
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
  migrate().then(() => {
    const server = app.listen(PORT, () => console.log(`${APP_NAME} en ligne sur le port ${PORT}`));
    // Render envoie SIGTERM à chaque mise à jour : on termine proprement les requêtes en cours.
    process.on('SIGTERM', () => server.close(() => pool.end().finally(() => process.exit(0))));
  }).catch((e) => { console.error('Impossible de préparer la base :', e); process.exit(1); });
  process.on('unhandledRejection', (e) => console.error('Erreur non gérée :', e));
}
module.exports = { app, migrate, pool };
