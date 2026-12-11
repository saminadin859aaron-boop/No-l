// Espace commerçant : tout se fait ici, pensé d'abord pour le téléphone.
const $ = (id) => document.getElementById(id);
let S = null; // état chargé depuis /api/me
let editing = null; // élément en cours de modification
let itemImageId = null;

const euro = (c) => (c === null || c === undefined ? 'Sur devis' : (c / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' }));
const toInput = (c) => (c === null || c === undefined ? '' : String(c / 100).replace('.', ','));
const COLORS = ['#6b3412', '#8a1c2b', '#1f4e79', '#1d5c3a', '#3d3d3d', '#5b2a86', '#c2571a', '#0f766e'];

function toast(t) {
  const el = $('toast'); el.textContent = t; el.classList.add('on');
  clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.remove('on'), 2200);
}
async function api(path, method = 'GET', body) {
  const r = await fetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) { location.href = '/connexion'; throw new Error('Connectez-vous.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Erreur, réessayez.');
  return j;
}
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
}
const siteUrl = () => S.publicUrl;

async function uploadPhoto(file) {
  toast('Envoi de la photo…');
  const data = await shrinkPhoto(file);
  const { id } = await api('/images', 'POST', { data });
  S.images.unshift(id);
  return id;
}

// ---------- Navigation ----------
const VIEWS = ['demandes', 'produits', 'site', 'compte'];
function show(view) {
  if (!VIEWS.includes(view)) view = 'demandes';
  document.querySelectorAll('.view').forEach((v) => { v.hidden = v.id !== 'v-' + view; });
  document.querySelectorAll('.tabbar button').forEach((b) => {
    if (b.dataset.view === view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  history.replaceState(null, '', '#' + view);
  window.scrollTo(0, 0);
}
document.querySelectorAll('.tabbar button').forEach((b) => b.addEventListener('click', () => show(b.dataset.view)));

// ---------- Demandes ----------
function renderRequests() {
  const box = $('reqList'); box.replaceChildren();
  const fresh = S.requests.filter((r) => r.status === 'nouvelle').length;
  $('badge').hidden = !fresh; $('badge').textContent = fresh;
  $('reqHint').textContent = `Les ${S.template.requestWord}s envoyées depuis votre site arrivent ici.`;
  if (!S.requests.length) {
    box.append(el('div', { class: 'empty' }, `Aucune ${S.template.requestWord} pour l’instant. Partagez le lien de votre site pour en recevoir !`));
    return;
  }
  for (const r of S.requests) {
    const date = r.wanted_date ? new Date(r.wanted_date).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }) : null;
    const tel = (r.phone || '').replace(/[^\d+]/g, '');
    box.append(el('article', { class: 'req' + (r.status === 'traitee' ? ' done' : '') },
      el('div', { class: 'who' }, el('b', {}, r.customer_name), el('small', { class: 'mute' }, 'reçue le ' + new Date(r.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }))),
      el('div', { class: 'what' }, S.template.key === 'restaurant'
        ? `Table pour ${r.quantity} personne${r.quantity > 1 ? 's' : ''}`
        : (r.item_title ? `${r.quantity > 1 ? r.quantity + ' × ' : ''}${r.item_title}` : 'Demande libre')),
      date ? el('div', {}, `${S.template.dateLabel.replace(/ \(facultatif\)/, '')} : ${date}${r.wanted_time ? ' à ' + r.wanted_time.replace(':', ' h ') : ''}`) : null,
      r.message ? el('div', {}, '« ' + r.message + ' »') : null,
      el('div', { class: 'acts' },
        tel ? el('a', { class: 'btn small hot', href: 'tel:' + tel }, '📞 ' + r.phone) : null,
        r.email ? el('a', { class: 'btn small ghost', href: 'mailto:' + r.email }, '✉️ E-mail') : null,
        el('button', { class: 'btn small ghost', type: 'button', onclick: async () => {
          try {
            const u = await api('/requests/' + r.id, 'PATCH', { status: r.status === 'traitee' ? 'nouvelle' : 'traitee' });
            Object.assign(r, u); renderRequests();
          } catch (e) { toast(e.message); }
        } }, r.status === 'traitee' ? 'Remettre en attente' : '✓ Marquer comme traitée'))));
  }
}

// ---------- Produits et offres ----------
function renderItems() {
  const word = S.template.itemWord;
  $('prodTitle').textContent = word === 'prestation' ? 'Prestations' : 'Produits';
  $('itemsTitle').textContent = word === 'prestation' ? 'Prestations et offres' : 'Produits et offres';
  for (const [kind, box] of [['offre', $('offerList')], ['produit', $('prodList')]]) {
    box.replaceChildren();
    const list = S.items.filter((i) => i.kind === kind);
    if (!list.length) box.append(el('div', { class: 'empty' }, kind === 'offre' ? 'Aucune offre. Ajoutez une promo pour attirer les clients.' : `Aucun ${word}.`));
    for (const it of list) {
      box.append(el('button', { class: 'item' + (it.visible ? '' : ' off'), type: 'button', onclick: () => openItem(it) },
        it.image_id ? el('img', { class: 'thumb', src: '/img/' + it.image_id, alt: '' }) : el('span', { class: 'thumb' }, it.title.slice(0, 1).toUpperCase()),
        el('span', {}, el('b', {}, it.title), el('small', {}, [it.category, it.visible ? '' : 'masqué', it.ends_on ? 'jusqu’au ' + new Date(it.ends_on).toLocaleDateString('fr-FR', { timeZone: 'UTC' }) : ''].filter(Boolean).join(' · '))),
        el('span', { class: 'p' }, euro(it.price_cents))));
    }
  }
  const dl = $('cats'); dl.replaceChildren();
  new Set([...S.template.categories, ...S.items.map((i) => i.category).filter(Boolean)]).forEach((c) => dl.append(el('option', { value: c })));
}

const form = $('itemForm');
function syncKind() {
  const offer = form.kind.value === 'offre';
  form.querySelectorAll('.offer-only').forEach((x) => { x.hidden = !offer; });
}
form.querySelectorAll('[name=kind]').forEach((r) => r.addEventListener('change', syncKind));
function setItemImage(id) {
  itemImageId = id;
  $('itemImg').hidden = !id; $('itemTxt').hidden = !!id; $('itemImgRemove').hidden = !id;
  if (id) $('itemImg').src = '/img/' + id;
  $('pickToggle').hidden = !S.images.length;
  $('picker').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.id) === id)));
}
function drawPicker() {
  $('picker').replaceChildren(...S.images.map((id) => el('button', { type: 'button', 'data-id': id, 'aria-pressed': String(id === itemImageId), 'aria-label': 'Choisir cette photo', onclick: () => setItemImage(id) },
    el('img', { src: '/img/' + id, alt: '', loading: 'lazy' }))));
}
$('pickToggle').addEventListener('click', () => { drawPicker(); $('picker').hidden = !$('picker').hidden; });
function openItem(it) {
  editing = it || null;
  form.reset();
  form.querySelector('.msg').textContent = '';
  $('dlgTitle').textContent = it ? 'Modifier' : 'Ajouter';
  $('delItem').hidden = !it;
  form.kind.value = it ? it.kind : 'produit';
  form.title.value = it?.title || '';
  form.description.value = it?.description || '';
  form.category.value = it?.category || '';
  form.price.value = toInput(it?.price_cents);
  form.old_price.value = toInput(it?.old_price_cents);
  form.ends_on.value = it?.ends_on ? String(it.ends_on).slice(0, 10) : '';
  form.orderable.checked = it ? it.orderable : true;
  form.visible.checked = it ? it.visible : true;
  $('picker').hidden = true;
  setItemImage(it?.image_id || null);
  form.orderable.closest('label').hidden = !S.template.itemAction;
  syncKind();
  $('itemDlg').showModal();
}
$('addItem').addEventListener('click', () => openItem(null));
$('cancelItem').addEventListener('click', () => $('itemDlg').close());
$('itemDrop').addEventListener('click', () => $('itemFile').click());
$('itemImgRemove').addEventListener('click', () => setItemImage(null));
$('itemFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { setItemImage(await uploadPhoto(f)); toast('Photo ajoutée'); } catch (err) { toast(err.message); }
});
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = {
    kind: form.kind.value, title: form.title.value, description: form.description.value, category: form.category.value,
    price: form.price.value, old_price: form.kind.value === 'offre' ? form.old_price.value : '',
    ends_on: form.kind.value === 'offre' ? form.ends_on.value : '',
    orderable: form.orderable.checked, visible: form.visible.checked, image_id: itemImageId,
  };
  try {
    const saved = editing ? await api('/items/' + editing.id, 'PUT', body) : await api('/items', 'POST', body);
    S.items = editing ? S.items.map((i) => (i.id === saved.id ? saved : i)) : [...S.items, saved];
    $('itemDlg').close(); renderItems(); toast('Enregistré');
  } catch (err) { const m = form.querySelector('.msg'); m.className = 'msg err'; m.textContent = err.message; }
});
$('delItem').addEventListener('click', async () => {
  if (!editing || !confirm(`Supprimer « ${editing.title} » ?`)) return;
  try {
    await api('/items/' + editing.id, 'DELETE');
    S.items = S.items.filter((i) => i.id !== editing.id);
    $('itemDlg').close(); renderItems(); toast('Supprimé');
  } catch (err) { toast(err.message); }
});

// ---------- Mon site ----------
const sf = $('siteForm');
let coverId = null; let color = null;
function setCover(id) {
  coverId = id;
  $('coverImg').hidden = !id; $('coverTxt').hidden = !!id; $('coverRemove').hidden = !id;
  if (id) $('coverImg').src = '/img/' + id;
}
function renderSwatches() {
  const box = $('swatches'); box.replaceChildren();
  for (const c of COLORS) {
    box.append(el('button', { type: 'button', style: 'background:' + c, 'aria-label': 'Couleur ' + c, 'aria-pressed': String(c === color), onclick: () => { color = c; renderSwatches(); } }));
  }
  box.append(el('input', { type: 'color', value: color, 'aria-label': 'Autre couleur', onchange: (e) => { color = e.target.value; renderSwatches(); } }));
}
function renderSite() {
  const s = S.site;
  sf.published.checked = s.published;
  for (const k of ['name', 'tagline', 'phone', 'address', 'hours', 'slug']) sf[k].value = s[k] || '';
  $('slugPrefix').textContent = location.host + '/s/';
  $('siteUrl').textContent = siteUrl().replace(/^https?:\/\//, '');
  $('viewSite').href = s.custom_domain ? siteUrl() : `/s/${s.slug}`;
  color = s.color; renderSwatches();
  setCover(s.cover_image_id);
  sf.template.value = s.template;
  $('notesBox').hidden = !s.client_notes; $('notes').textContent = s.client_notes || '';
  $('domainRead').textContent = s.custom_domain
    ? `Votre site est aussi visible sur ${s.custom_domain}`
    : 'Vous voulez votre propre adresse (ex. mon-commerce.fr) ? Appelez-nous, on s’en occupe.';
  $('domainEdit').hidden = !S.user.isAdmin;
  sf.custom_domain.value = s.custom_domain || '';
}
$('coverDrop').addEventListener('click', () => $('coverFile').click());
$('coverRemove').addEventListener('click', () => setCover(null));
$('coverFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { setCover(await uploadPhoto(f)); toast('Photo ajoutée, pensez à enregistrer'); } catch (err) { toast(err.message); }
});
sf.slug.addEventListener('input', () => { sf.slug.value = sf.slug.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'); });
sf.addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = { published: sf.published.checked, color, cover_image_id: coverId, template: sf.template.value };
  if (S.user.isAdmin) body.custom_domain = sf.custom_domain.value;
  for (const k of ['name', 'tagline', 'phone', 'address', 'hours', 'slug']) body[k] = sf[k].value;
  try {
    const tplChanged = body.template !== S.site.template;
    const saved = await api('/site', 'PUT', body);
    S.publicUrl = saved.publicUrl; S.site = saved;
    if (tplChanged) await load(); else renderSite();
    toast('Site enregistré');
  } catch (err) { toast(err.message); }
});

// ---------- Compte ----------
function renderAccount() {
  $('accEmail').textContent = S.account.email;
  const end = new Date(S.account.trial_ends_at);
  const days = Math.max(0, Math.ceil((end - Date.now()) / 864e5));
  const offer = S.offers[S.account.offer] || S.offers.essentiel;
  $('accPlan').textContent = S.account.plan === 'actif'
    ? `Formule ${offer.label} · ${offer.price}`
    : `Formule ${offer.label}. Essai gratuit : encore ${days} jour${days > 1 ? 's' : ''} (jusqu’au ${end.toLocaleDateString('fr-FR')}). Ensuite ${offer.price}.`;
  $('adminLink').hidden = !S.user.isAdmin;
  $('adminBar').hidden = !S.user.actingAs; $('adminName').textContent = S.site.name;
}
$('backAdmin').addEventListener('click', async () => { await api('/admin/stop', 'POST', {}); location.href = '/admin'; });
$('logout').addEventListener('click', async () => { await api('/logout', 'POST', {}); location.href = '/'; });

$('share').addEventListener('click', async () => {
  const url = siteUrl();
  if (navigator.share) { try { await navigator.share({ title: S.site.name, url }); } catch {} return; }
  try { await navigator.clipboard.writeText(url); toast('Lien copié, collez-le dans Messenger ou WhatsApp'); } catch { prompt('Copiez ce lien :', url); }
});

async function load() {
  S = await api('/me');
  const tplSel = $('tplSelect');
  if (!tplSel.options.length) {
    const list = await fetch('/api/templates').then((r) => r.json());
    list.forEach((t) => tplSel.append(el('option', { value: t.key }, `${t.emoji} ${t.label}`)));
  }
  $('kindProd').textContent = S.template.itemWord === 'prestation' ? 'Prestation' : 'Produit';
  $('orderableTxt').textContent = `Bouton « ${S.template.itemAction || 'Demander'} » sur le site`;
  renderRequests(); renderItems(); renderSite(); renderAccount();
}
load().then(() => show(location.hash.slice(1))).catch((e) => toast(e.message));
// Rafraîchit les demandes toutes les minutes quand l'onglet est ouvert.
setInterval(async () => {
  if (document.hidden) return;
  try { const me = await api('/me'); S.requests = me.requests; renderRequests(); } catch {}
}, 60000);
