// Tests : métiers, « on crée pour vous », administration, noms de domaine.
const stamp = Date.now();
const ADMIN = `admin${stamp}@vitrino.test`;
process.env.ADMIN_EMAILS = ADMIN;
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

function agent() {
  const jar = {};
  return async function call(path, method = 'GET', body, headers = {}) {
    const r = await fetch(base + path, {
      method, redirect: 'manual',
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const c of r.headers.getSetCookie()) {
      const [kv] = c.split(';'); const i = kv.indexOf('=');
      const k = kv.slice(0, i); const v = kv.slice(i + 1);
      if (!v || /Expires=Thu, 01 Jan 1970/.test(c)) delete jar[k]; else jar[k] = v;
    }
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, json, text, location: r.headers.get('location') };
  };
}
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('les nouveaux métiers ont leur formulaire', async () => {
  const call = agent();
  let r = await call('/api/signup', 'POST', { email: `coif${stamp}@t.fr`, password: 'motdepasse1', shopName: 'Salon Test', template: 'coiffure', offer: 'accompagne' });
  assert.equal(r.status, 201);
  r = await call('/s/' + r.json.slug);
  assert.match(r.text, /Prendre rendez-vous/);
  assert.match(r.text, /name="wanted_time"/);
  assert.match(r.text, /Réserver/);
  r = await call('/api/me');
  assert.equal(r.json.account.offer, 'accompagne');

  const call2 = agent();
  r = await call2('/api/signup', 'POST', { email: `resto${stamp}@t.fr`, password: 'motdepasse1', shopName: 'Chez Test', template: 'restaurant' });
  const slug = r.json.slug;
  r = await call2('/s/' + slug);
  assert.match(r.text, /Nombre de personnes/);
  assert.doesNotMatch(r.text, /name="item_id"/);
  r = await call2(`/s/${slug}/demande`, 'POST', { name: 'Paul', phone: '0600000000', quantity: 4, wanted_date: '2099-02-14', wanted_time: '20:00' });
  assert.equal(r.status, 201);
  r = await call2('/api/me');
  assert.equal(r.json.requests[0].wanted_time, '20:00');
  assert.equal(r.json.requests[0].quantity, 4);

  const call3 = agent();
  r = await call3('/api/signup', 'POST', { email: `jardin${stamp}@t.fr`, password: 'motdepasse1', shopName: 'Jardins Test', template: 'paysagiste' });
  r = await call3('/s/' + r.json.slug);
  assert.match(r.text, /Demander un devis gratuit/);
  assert.match(r.text, /Sur devis/);
});

test('dossier client, admin, activation, nom de domaine', async () => {
  const visitor = agent();
  const clientEmail = `client${stamp}@t.fr`;
  let r = await visitor('/api/onboarding', 'POST', { shopName: 'Coiffure Martin', template: 'coiffure', email: clientEmail, phone: '0243000000', notes: 'Coupe femme 38 €', photos: [PNG, PNG, 'pas une image'] });
  assert.equal(r.status, 201); assert.equal(r.json.photos, 2);
  r = await visitor('/api/onboarding', 'POST', { shopName: 'Doublon', email: clientEmail, phone: '1' });
  assert.equal(r.status, 409);

  // Le site n'est pas encore en ligne, et le client ne peut pas se connecter sans activer
  r = await visitor('/api/login', 'POST', { email: clientEmail, password: '' });
  assert.equal(r.status, 401); assert.match(r.json.error, /activé/);

  // Un commerçant normal n'a pas accès à l'admin
  const normal = agent();
  await normal('/api/signup', 'POST', { email: `normal${stamp}@t.fr`, password: 'motdepasse1', shopName: 'Normal' });
  r = await normal('/api/admin/sites'); assert.equal(r.status, 403);
  r = await normal('/admin'); assert.equal(r.status, 302);

  // L'admin voit le dossier
  const admin = agent();
  r = await admin('/api/signup', 'POST', { email: ADMIN, password: 'motdepasse1', shopName: 'Vitrino QG' });
  r = await admin('/api/admin/sites');
  assert.equal(r.status, 200);
  const dossier = r.json.sites.find((s) => s.email === clientEmail);
  assert.ok(dossier); assert.equal(dossier.origin, 'formulaire'); assert.equal(dossier.images, 2); assert.equal(dossier.invite_pending, true);
  assert.match(r.json.onboardingUrl, /\/demarrer$/);
  assert.equal((await visitor('/s/' + dossier.slug)).status, 404, 'pas en ligne tant que l’admin ne l’a pas publié');

  // L'admin travaille sur le site du client
  r = await admin('/api/admin/act-as', 'POST', { merchant_id: dossier.merchant_id });
  r = await admin('/api/me');
  assert.equal(r.json.site.name, 'Coiffure Martin');
  assert.equal(r.json.user.actingAs, true);
  assert.equal(r.json.images.length, 2);
  assert.match(r.json.site.client_notes, /38 €/);
  r = await admin('/api/items', 'POST', { title: 'Coupe femme', price: '38', image_id: r.json.images[0] });
  assert.equal(r.status, 201); assert.ok(r.json.image_id);
  r = await admin('/api/site', 'PUT', { published: true, custom_domain: `https://www.Coiffure-Martin-${stamp}.fr/` });
  assert.equal(r.json.custom_domain, `coiffure-martin-${stamp}.fr`);
  assert.equal(r.json.publicUrl, `https://coiffure-martin-${stamp}.fr`);
  r = await admin('/api/admin/stop', 'POST', {});
  r = await admin('/api/me'); assert.equal(r.json.site.name, 'Vitrino QG');

  // Un commerçant ne peut pas changer son domaine lui-même
  r = await normal('/api/site', 'PUT', { custom_domain: `pirate-${stamp}.fr` });
  assert.equal(r.json.custom_domain, null);
  // Domaine déjà pris
  r = await admin(`/api/admin/sites/${dossier.id}/domain`, 'PUT', { custom_domain: 'pas un domaine' });
  assert.equal(r.status, 400);

  // Le domaine du client affiche son site
  r = await visitor('/', 'GET', null, { 'x-forwarded-host': `coiffure-martin-${stamp}.fr` });
  assert.equal(r.status, 200); assert.match(r.text, /Coiffure Martin/); assert.match(r.text, /Coupe femme/);
  r = await visitor('/', 'GET', null, { 'x-forwarded-host': `www.coiffure-martin-${stamp}.fr` });
  assert.match(r.text, /Coiffure Martin/);
  r = await visitor('/demande', 'POST', { name: 'Léa', phone: '0611111111', wanted_date: '2099-03-01', wanted_time: '10:30' }, { 'x-forwarded-host': `coiffure-martin-${stamp}.fr` });
  assert.equal(r.status, 201);
  r = await visitor('/admin', 'GET', null, { 'x-forwarded-host': `coiffure-martin-${stamp}.fr` });
  assert.equal(r.status, 404);
  // Domaine inconnu : page d'accueil normale de Vitrino
  r = await visitor('/', 'GET', null, { 'x-forwarded-host': 'inconnu-xyz.fr' });
  assert.match(r.text, /Deux formules/);

  // Lien d'activation
  r = await admin('/api/admin/invite', 'POST', { merchant_id: dossier.merchant_id });
  const token = r.json.link.split('/invitation/')[1];
  r = await visitor('/api/invitation/' + token); assert.equal(r.json.name, 'Coiffure Martin');
  r = await visitor('/api/invitation', 'POST', { token, password: 'nouveaumdp' });
  assert.equal(r.status, 200);
  r = await visitor('/api/me');
  assert.equal(r.json.site.name, 'Coiffure Martin');
  assert.equal(r.json.requests.length, 1);
  assert.equal(r.json.user.isAdmin, false);
  r = await visitor('/api/invitation', 'POST', { token, password: 'encoreunautre' });
  assert.equal(r.status, 404, 'le lien ne sert qu’une fois');

  // Un client ne peut pas se faire passer pour un autre
  r = await visitor('/api/admin/act-as', 'POST', { merchant_id: 1 });
  assert.equal(r.status, 403);
});
