// Génère la page publique d'un commerce (HTML rendu côté serveur, rapide sur mobile).
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const euro = (c) => (c === null || c === undefined ? '' : (c / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' }));
const frDate = (d) => (d ? new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' }) : '');

function inkFor(hex) {
  const n = parseInt(String(hex).slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#1d1a17' : '#ffffff';
}

const BASE_CSS = `
*{box-sizing:border-box;min-width:0}
[hidden]{display:none!important}
:root{color-scheme:light;--bg:#fff;--ink:#231a14;--mute:#6d6058;--soft:#f7f2ec;--line:#e9e0d6;--card:#fff;--hot:#c8102e}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow-x:clip}
h1,h2,h3{font-family:Georgia,"Times New Roman",serif;font-weight:700;line-height:1.1;margin:0;text-wrap:balance}
h2{font-size:clamp(26px,4vw,36px)}
h3{font-size:19px}
img{max-width:100%;display:block}
a{color:inherit}
button,input,select,textarea{font:inherit;font-size:16px;color:inherit}
button{cursor:pointer}
:focus-visible{outline:3px solid var(--hot);outline-offset:2px}
.band{padding:clamp(28px,5vw,60px) max(5vw,16px)}
.wrap{max-width:1100px;margin:0 auto}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:10px 20px;border-radius:999px;border:0;font-weight:700;text-decoration:none}
.hot{background:var(--hot);color:#fff}
`;

function renderSite(site, items, t, opts) {
  const { appName, preview } = opts;
  const brand = site.color;
  const brandInk = inkFor(brand);
  const offers = items.filter((i) => i.kind === 'offre');
  const prods = items.filter((i) => i.kind !== 'offre');
  const cats = [...new Set(prods.map((p) => p.category).filter(Boolean))];
  const orderable = t.itemSelectLabel ? items.filter((i) => i.orderable) : [];
  const initials = (s) => esc(String(s).trim().slice(0, 1).toUpperCase());
  const photo = (it, cls = '') => it.image_id
    ? `<img src="/img/${it.image_id}" alt="" loading="lazy" class="${cls}">`
    : `<div class="ph-empty ${cls}" aria-hidden="true">${initials(it.title)}</div>`;
  const priceHtml = (it) => `${it.price_cents !== null ? `<span class="price">${euro(it.price_cents)}</span>` : (t.noPriceLabel ? `<span class="price">${esc(t.noPriceLabel)}</span>` : '')}${it.old_price_cents ? ` <s class="old">${euro(it.old_price_cents)}</s>` : ''}`;
  const orderBtn = (it) => (it.orderable && t.itemAction) ? `<a class="mini-btn" href="#demande" data-pick="${it.id}">${esc(t.itemAction)}</a>` : '';
  const hoursHtml = esc(site.hours).replace(/\n/g, '<br>');
  const tel = site.phone.replace(/[^\d+]/g, '');
  const today = new Date().toISOString().slice(0, 10);

  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(site.name)}</title>
<meta name="description" content="${esc(site.tagline)}">
<meta property="og:title" content="${esc(site.name)}">
<meta property="og:description" content="${esc(site.tagline)}">
${site.cover_image_id ? `<meta property="og:image" content="/img/${site.cover_image_id}">` : ''}
<meta name="theme-color" content="${esc(brand)}">
<style>${BASE_CSS}
:root{--brand:${esc(brand)};--brandInk:${brandInk}}
.top{position:sticky;top:0;z-index:5;background:var(--brand);color:var(--brandInk);padding:10px max(5vw,16px);display:flex;align-items:center;gap:12px}
.top b{font-family:Georgia,serif;font-size:19px;margin-right:auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.top nav{display:flex;gap:2px}
.top nav a{text-decoration:none;padding:8px 10px;border-radius:8px}
.hero{background:var(--brand);color:var(--brandInk)}
.hero .wrap{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:28px;align-items:center}
.hero h1{font-size:clamp(34px,6vw,56px)}
.hero p{margin:12px 0 20px;opacity:.9;max-width:34em}
.cover{border-radius:20px;aspect-ratio:4/3;object-fit:cover;width:100%}
.hours{background:#0000002a;border-radius:14px;padding:14px 18px;font-size:15px;margin-top:18px;display:inline-block}
.preview{background:#ffd34d;color:#3a2a00;text-align:center;padding:8px;font-weight:700}
.offers{background:var(--soft)}
.ogrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:16px;margin-top:20px}
.offer{background:var(--card);border:1px solid var(--line);border-radius:18px;overflow:hidden;display:grid;grid-template-columns:120px minmax(0,1fr)}
.offer img,.offer .ph-empty{width:100%;height:100%;object-fit:cover;min-height:120px}
.offer .tx{padding:16px;display:grid;gap:6px;align-content:start}
.tag{justify-self:start;font-size:13px;font-weight:800;padding:3px 10px;border-radius:999px;background:var(--hot);color:#fff}
.price{font-weight:800;font-size:19px;white-space:nowrap}
.old{color:var(--mute);font-size:15px}
.until{font-size:14px;color:var(--mute)}
.ph-empty{display:grid;place-items:center;background:var(--soft);color:var(--brand);font:700 40px Georgia,serif}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0}
.chip{min-height:40px;padding:6px 16px;border-radius:999px;border:1px solid var(--line);background:var(--card)}
.chip[aria-pressed=true]{background:var(--brand);color:var(--brandInk);border-color:var(--brand)}
.pgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,160px),1fr));gap:12px}
.prod{background:var(--card);border:1px solid var(--line);border-radius:18px;overflow:hidden;display:flex;flex-direction:column}
.prod img,.prod .ph-empty{aspect-ratio:4/3;width:100%;object-fit:cover}
.prod .tx{padding:14px 16px 16px;display:flex;flex-direction:column;gap:4px;flex:1}
.prod p,.offer p{margin:0;color:var(--mute);font-size:15px}
.row{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:auto;padding-top:10px;flex-wrap:wrap}
.prod .tx{padding:12px}
.prod h3{font-size:17px}
.mini-btn{font-size:14px;font-weight:700;padding:8px 14px;border-radius:999px;background:var(--soft);text-decoration:none;border:1px solid var(--line)}
.req{background:var(--brand);color:var(--brandInk)}
.req .wrap{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);gap:32px;align-items:start}
.req p{opacity:.9}
form.card{background:var(--card);color:var(--ink);border-radius:18px;padding:20px;display:grid;gap:14px}
label{display:grid;gap:4px;font-weight:700;font-size:15px}
input,select,textarea{border:1px solid var(--line);background:#fff;border-radius:10px;padding:10px 12px;min-height:46px;font-weight:400;width:100%}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px}
.trap{position:absolute;left:-9999px}
.msg{border-radius:12px;padding:14px;font-weight:700}
.msg.ok{background:#e5f6e8;color:#14532d}.msg.err{background:#fde8ea;color:#8a1020}
.infos .wrap{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:24px}
.infos p{margin:6px 0 0}
footer{background:var(--soft);color:var(--mute);font-size:14px;text-align:center;padding:18px}
.call{position:fixed;right:16px;bottom:16px;z-index:6;box-shadow:0 6px 20px #0003}
@media(max-width:760px){.hero .wrap,.req .wrap{grid-template-columns:minmax(0,1fr)}.top nav{display:none}.two{grid-template-columns:minmax(0,1fr)}.offer{grid-template-columns:96px minmax(0,1fr)}}
@media(min-width:761px){.call{display:none}}
</style>
</head>
<body>
${preview ? '<div class="preview">Aperçu : votre site est en pause, les clients ne le voient pas.</div>' : ''}
<header class="top">
  <b>${esc(site.name)}</b>
  <nav>${offers.length ? '<a href="#offres">Offres</a>' : ''}${prods.length ? `<a href="#produits">${esc(t.itemsTitle.replace(/^Nos /, '').replace(/^./, (c) => c.toUpperCase()))}</a>` : ''}<a href="#demande">${esc(t.requestTitle.split(' ')[0])}</a><a href="#infos">Infos</a></nav>
</header>
<section class="band hero">
  <div class="wrap">
    <div>
      <h1>${esc(site.name)}</h1>
      ${site.tagline ? `<p>${esc(site.tagline)}</p>` : ''}
      <a class="btn hot" href="#demande">${esc(t.requestTitle)}</a>
      ${site.hours ? `<div class="hours">${hoursHtml}</div>` : ''}
    </div>
    ${site.cover_image_id ? `<img class="cover" src="/img/${site.cover_image_id}" alt="">` : ''}
  </div>
</section>
${offers.length ? `<section class="band offers" id="offres"><div class="wrap">
  <h2>${esc(t.offersTitle)}</h2>
  <div class="ogrid">${offers.map((o) => `<article class="offer">${photo(o)}<div class="tx">
    <span class="tag">${o.old_price_cents ? `−${Math.round(100 - (o.price_cents / o.old_price_cents) * 100)} %` : 'Offre'}</span>
    <h3>${esc(o.title)}</h3>${o.description ? `<p>${esc(o.description)}</p>` : ''}
    <div>${priceHtml(o)}</div>${o.ends_on ? `<span class="until">Jusqu’au ${frDate(o.ends_on)}</span>` : ''}
    <div>${orderBtn(o)}</div></div></article>`).join('')}</div>
</div></section>` : ''}
${prods.length ? `<section class="band" id="produits"><div class="wrap">
  <h2>${esc(t.itemsTitle)}</h2>
  ${cats.length > 1 ? `<div class="chips" role="group" aria-label="Filtrer"><button class="chip" type="button" aria-pressed="true" data-cat="">Tout</button>${cats.map((c) => `<button class="chip" type="button" aria-pressed="false" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>` : ''}
  <div class="pgrid">${prods.map((p) => `<article class="prod" data-cat="${esc(p.category)}">${photo(p)}<div class="tx">
    <h3>${esc(p.title)}</h3>${p.description ? `<p>${esc(p.description)}</p>` : ''}
    <div class="row"><div>${priceHtml(p)}</div>${orderBtn(p)}</div></div></article>`).join('')}</div>
</div></section>` : ''}
<section class="band req" id="demande"><div class="wrap">
  <div><h2>${esc(t.requestTitle)}</h2><p>${esc(t.requestIntro)}</p>${tel ? `<p>Ou appelez-nous : <a href="tel:${esc(tel)}"><b>${esc(site.phone)}</b></a></p>` : ''}</div>
  <form class="card" id="reqForm" novalidate>
    ${orderable.length ? `<label>${esc(t.itemSelectLabel)}<select name="item_id"><option value="">${t.quantityLabel ? 'Choisir…' : 'Autre / je précise ci-dessous'}</option>${orderable.map((i) => `<option value="${i.id}">${esc(i.title)}${i.price_cents !== null ? ` · ${euro(i.price_cents)}` : ''}</option>`).join('')}</select></label>` : ''}
    <div class="two">
      ${t.quantityLabel ? `<label>${esc(t.quantityLabel)}<input name="quantity" type="number" min="1" max="999" value="${t.showTime ? 2 : 1}" inputmode="numeric"></label>` : ''}
      <label>${esc(t.dateLabel)}<input name="wanted_date" type="date" min="${today}"></label>
      ${t.showTime ? '<label>Heure<input name="wanted_time" type="time" step="900"></label>' : ''}
    </div>
    <div class="two">
      <label>Votre nom<input name="name" autocomplete="name" required></label>
      <label>Téléphone<input name="phone" type="tel" autocomplete="tel" inputmode="tel"></label>
    </div>
    <label>E-mail (facultatif)<input name="email" type="email" autocomplete="email"></label>
    <label>Message<textarea name="message" rows="3" placeholder="${esc(t.messagePlaceholder)}"></textarea></label>
    <input class="trap" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
    <button class="btn hot" type="submit">${esc(t.requestButton)}</button>
    <div id="reqMsg" role="status"></div>
  </form>
</div></section>
<section class="band infos" id="infos"><div class="wrap">
  ${site.hours ? `<div><h3>Horaires</h3><p>${hoursHtml}</p></div>` : ''}
  ${site.address ? `<div><h3>Adresse</h3><p>${esc(site.address)}<br><a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(site.address)}" target="_blank" rel="noopener">Voir le plan</a></p></div>` : ''}
  ${site.phone ? `<div><h3>Téléphone</h3><p><a href="tel:${esc(tel)}">${esc(site.phone)}</a></p></div>` : ''}
</div></section>
<footer>Site créé avec <a href="${esc(opts.appUrl || '/')}">${esc(appName)}</a></footer>
${tel ? `<a class="btn hot call" href="tel:${esc(tel)}">Appeler</a>` : ''}
<script>
(function(){
  var chips=document.querySelectorAll('.chip');
  chips.forEach(function(c){c.addEventListener('click',function(){
    chips.forEach(function(x){x.setAttribute('aria-pressed',x===c)});
    var cat=c.dataset.cat;
    document.querySelectorAll('.prod').forEach(function(p){p.hidden=!!cat&&p.dataset.cat!==cat});
  })});
  var f=document.getElementById('reqForm'),msg=document.getElementById('reqMsg');
  document.querySelectorAll('[data-pick]').forEach(function(a){a.addEventListener('click',function(){
    var s=f.querySelector('[name=item_id]'); if(s) s.value=a.dataset.pick;
  })});
  f.addEventListener('submit',function(e){
    e.preventDefault();
    var d={};new FormData(f).forEach(function(v,k){d[k]=v});
    if(!d.name.trim()){msg.className='msg err';msg.textContent='Indiquez votre nom.';return}
    if(!d.phone.trim()&&!d.email.trim()){msg.className='msg err';msg.textContent='Laissez un téléphone ou un e-mail pour qu’on vous réponde.';return}
    var b=f.querySelector('button[type=submit]');b.disabled=true;
    fetch(${JSON.stringify(opts.formAction)},{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)})
      .then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}})})
      .then(function(x){
        if(x.ok){f.reset();msg.className='msg ok';msg.textContent='Merci ! Votre demande est bien envoyée. Nous vous recontactons vite.'}
        else{msg.className='msg err';msg.textContent=x.j.error||'Envoi impossible.'}
      }).catch(function(){msg.className='msg err';msg.textContent='Pas de connexion, réessayez.'})
      .finally(function(){b.disabled=false});
  });
})();
</script>
</body>
</html>`;
}

function renderNotFound(appName) {
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page introuvable</title><style>${BASE_CSS}</style></head>
<body><main class="band"><div class="wrap"><h1>Page introuvable</h1><p>Ce commerce n’existe pas ou son site est en pause.</p><a class="btn hot" href="/">Retour à ${esc(appName)}</a></div></main></body></html>`;
}

module.exports = { renderSite, renderNotFound, esc, inkFor };
