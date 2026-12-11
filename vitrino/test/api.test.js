// Tests de bout en bout de l'API. Nécessite une base PostgreSQL (DATABASE_URL).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { app, migrate, pool } = require('../server');

let server; let base;
before(async () => {
  await migrate();
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); await pool.end(); });

const email = `test${Date.now()}@exemple.fr`;
let cookie = '';
async function call(path, method = 'GET', body, withCookie = true) {
  const r = await fetch(base + path, {
    method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(withCookie && cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined, redirect: 'manual',
  });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = null; }
  return { status: r.status, json, text };
}

test('parcours complet commerçant + client', async () => {
  let r = await call('/api/signup', 'POST', { email, password: 'court', shopName: 'X' });
  assert.equal(r.status, 400);
  r = await call('/api/signup', 'POST', { email, password: 'motdepasse1', shopName: 'Boulangerie Élan', template: 'boulangerie' });
  assert.equal(r.status, 201); assert.match(r.json.slug, /^boulangerie-elan/);
  const slug = r.json.slug;
  r = await call('/api/signup', 'POST', { email, password: 'motdepasse1', shopName: 'Doublon' });
  assert.equal(r.status, 409);

  r = await call('/api/me');
  assert.equal(r.status, 200);
  assert.equal(r.json.site.template, 'boulangerie');
  assert.ok(r.json.items.length >= 4, 'exemples créés');

  // Une photo (PNG 1x1)
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  r = await call('/api/images', 'POST', { data: png });
  assert.equal(r.status, 201); const img = r.json.id;

  r = await call('/api/items', 'POST', { kind: 'offre', title: 'Galette des rois', price: '18,50', old_price: '22', image_id: img, ends_on: '2099-01-31' });
  assert.equal(r.status, 201); assert.equal(r.json.price_cents, 1850); assert.equal(r.json.image_id, img);
  const galette = r.json.id;
  r = await call('/api/items', 'POST', { title: 'Caché', visible: false });
  const hidden = r.json.id;
  r = await call('/api/items', 'POST', { title: 'Périmée', kind: 'offre', ends_on: '2000-01-01' });

  r = await call('/api/site', 'PUT', { tagline: 'Le bon pain <script>', phone: '06 12 34 56 78', color: '#123456', cover_image_id: img });
  assert.equal(r.status, 200); assert.equal(r.json.color, '#123456');

  // Page publique
  r = await call('/s/' + slug, 'GET', null, false);
  assert.equal(r.status, 200);
  assert.match(r.text, /Galette des rois/);
  assert.match(r.text, /Le bon pain &lt;script&gt;/);
  assert.doesNotMatch(r.text, /Caché/);
  assert.doesNotMatch(r.text, /Périmée/);
  assert.match(r.text, /tel:0612345678/);

  // Image publique
  const ir = await fetch(`${base}/img/${img}`);
  assert.equal(ir.headers.get('content-type'), 'image/png');

  // Précommande client
  r = await call(`/s/${slug}/demande`, 'POST', { name: 'Mme Martin' }, false);
  assert.equal(r.status, 400);
  r = await call(`/s/${slug}/demande`, 'POST', { name: 'Mme Martin', phone: '0600000000', item_id: galette, quantity: '2', wanted_date: '2099-01-06' }, false);
  assert.equal(r.status, 201);
  r = await call('/api/me');
  assert.equal(r.json.requests.length, 1);
  assert.equal(r.json.requests[0].item_title, 'Galette des rois');
  assert.equal(r.json.requests[0].quantity, 2);
  r = await call('/api/requests/' + r.json.requests[0].id, 'PATCH', { status: 'traitee' });
  assert.equal(r.json.status, 'traitee');

  // Site en pause : invisible pour les clients
  await call('/api/site', 'PUT', { published: false });
  r = await call('/s/' + slug, 'GET', null, false);
  assert.equal(r.status, 404);
  r = await call('/s/' + slug);
  assert.equal(r.status, 200); assert.match(r.text, /Aperçu/);
  await call('/api/site', 'PUT', { published: true });

  // Changement d'adresse
  r = await call('/api/site', 'PUT', { slug: 'Ma Belle Boutique!' });
  assert.match(r.json.slug, /^ma-belle-boutique/);

  // Isolation : un autre commerçant ne peut pas toucher aux éléments du premier
  const mine = cookie;
  cookie = '';
  r = await call('/api/signup', 'POST', { email: 'autre' + email, password: 'motdepasse2', shopName: 'Plomberie Dupont', template: 'artisan' });
  assert.equal(r.status, 201);
  r = await call('/api/items/' + hidden, 'DELETE'); assert.equal(r.status, 200);
  r = await call('/api/items/' + galette, 'PUT', { title: 'piraté' }); assert.equal(r.status, 404);
  r = await call('/api/items', 'POST', { title: 'x', image_id: img }); assert.equal(r.json.image_id, null);
  r = await call('/api/me'); assert.equal(r.json.template.itemWord, 'prestation');
  cookie = mine;
  r = await call('/api/me');
  assert.ok(r.json.items.some((i) => i.id === hidden), 'élément toujours là');

  // Déconnexion
  await call('/api/logout', 'POST', {});
  r = await call('/api/me', 'GET', null, false); assert.equal(r.status, 401);
  r = await call('/app', 'GET', null, false); assert.equal(r.status, 302);

  // Connexion
  r = await call('/api/login', 'POST', { email, password: 'faux' }); assert.equal(r.status, 401);
  r = await call('/api/login', 'POST', { email: email.toUpperCase(), password: 'motdepasse1' }); assert.equal(r.status, 200);
});

test('session falsifiée refusée', async () => {
  const r = await fetch(base + '/api/me', { headers: { cookie: 'sid=1.99999999999999.abc' } });
  assert.equal(r.status, 401);
});
