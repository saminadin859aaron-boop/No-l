const $ = (id) => document.getElementById(id);
let D = null; let filter = '';
function toast(t) { const e = $('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => e.classList.remove('on'), 2600); }
async function api(path, method = 'GET', body) {
  const r = await fetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 403) { location.href = '/connexion'; }
  if (!r.ok) throw new Error(j.error || 'Erreur');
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
async function share(url, title) {
  if (navigator.share) { try { await navigator.share({ title, url }); return; } catch { return; } }
  try { await navigator.clipboard.writeText(url); toast('Lien copié'); } catch { prompt('Copiez ce lien :', url); }
}
const OFFER = { essentiel: 'Essentiel', accompagne: 'Accompagné' };

function render() {
  const list = $('list'); list.replaceChildren();
  const sites = D.sites.filter((s) => !filter
    || (filter === 'todo' && !s.published)
    || (filter === 'invite' && s.invite_pending)
    || (filter === 'live' && s.published));
  $('count').textContent = `(${D.sites.length})`;
  if (!sites.length) list.append(el('div', { class: 'card mute' }, 'Aucun client ici pour l’instant.'));
  for (const s of sites) {
    const dom = el('input', { value: s.custom_domain || '', placeholder: 'ex. coiffure-martin.fr', 'aria-label': 'Nom de domaine' });
    list.append(el('article', { class: 'card site' },
      el('div', { class: 'row', style: 'justify-content:space-between' }, el('h3', {}, s.name), el('span', { class: 'mute' }, new Date(s.created_at).toLocaleDateString('fr-FR'))),
      el('div', { class: 'badges' },
        el('span', { class: 'badge' }, s.templateLabel || s.template),
        el('span', { class: 'badge' }, OFFER[s.offer] || s.offer),
        s.origin === 'formulaire' ? el('span', { class: 'badge warn' }, 'Dossier envoyé par le client') : null,
        s.published ? el('span', { class: 'badge ok' }, 'En ligne') : el('span', { class: 'badge warn' }, 'Pas encore en ligne'),
        s.invite_pending ? el('span', { class: 'badge warn' }, 'Compte pas activé') : null,
        s.new_requests ? el('span', { class: 'badge hot' }, `${s.new_requests} demande(s) en attente`) : null),
      el('div', { class: 'mute' }, [s.contact_name, s.email, s.phone].filter(Boolean).join(' · ')),
      el('div', { class: 'mute' }, `${s.items} produit(s) · ${s.images} photo(s)`),
      el('div', { class: 'row' },
        el('button', { class: 'btn hot small', type: 'button', onclick: async () => {
          await api('/admin/act-as', 'POST', { merchant_id: s.merchant_id }); location.href = '/app#site';
        } }, '✏️ Modifier son site'),
        el('a', { class: 'btn ghost small', href: s.publicUrl + (s.custom_domain ? '' : '?apercu=1'), target: '_blank', rel: 'noopener' }, 'Voir'),
        s.phone ? el('a', { class: 'btn ghost small', href: 'tel:' + s.phone.replace(/[^\d+]/g, '') }, '📞 Appeler') : null,
        el('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
          try { const { link } = await api('/admin/invite', 'POST', { merchant_id: s.merchant_id }); await share(link, 'Activez votre site ' + s.name); load(); } catch (e) { toast(e.message); }
        } }, s.invite_pending ? '🔑 Envoyer le lien d’activation' : '🔑 Nouveau lien (mot de passe oublié)')),
      el('div', { class: 'dom' }, dom,
        el('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
          try {
            const r = await api(`/admin/sites/${s.id}/domain`, 'PUT', { custom_domain: dom.value });
            toast(r.custom_domain ? 'Domaine enregistré. Ajoutez-le aussi sur Render (voir le guide).' : 'Domaine retiré.'); load();
          } catch (e) { toast(e.message); }
        } }, 'Brancher le domaine'))));
  }
}
document.querySelectorAll('#filters button').forEach((b) => b.addEventListener('click', () => {
  filter = b.dataset.f;
  document.querySelectorAll('#filters button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  render();
}));
$('shareOnb').onclick = () => share(D.onboardingUrl, 'Créez votre site avec Vitrino');
$('create').onsubmit = async (e) => {
  e.preventDefault();
  try {
    const { merchant_id } = await api('/admin/sites', 'POST', Object.fromEntries(new FormData(e.target)));
    await api('/admin/act-as', 'POST', { merchant_id }); location.href = '/app#site';
  } catch (err) { toast(err.message); }
};
async function load() {
  await api('/admin/stop', 'POST', {});
  D = await api('/admin/sites');
  $('onbLink').textContent = D.onboardingUrl;
  if (!$('tpl').options.length) D.templates.forEach((t) => $('tpl').append(el('option', { value: t.key }, `${t.emoji} ${t.label}`)));
  render();
}
load().catch((e) => toast(e.message));
