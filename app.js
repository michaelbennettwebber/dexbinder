'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pad = n => String(n).padStart(3, '0');
const cfg = window.DEX_CONFIG || {};
const API = cfg.url && cfg.publishableKey ? cfg.url + '/rest/v1/rpc/' : '';
const GENS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const LANGS = [['Japanese', ['ja']], ['Chinese', ['zh-tw', 'zh-cn']]];
const STORE = 'dexbinder';
const KEY = /^[A-Za-z0-9_-]{32}$/;
const wide = matchMedia('(min-width:1000px)');

let dex = [], byDex = new Map(), byGen = {}, cardsOf = new Map();
let owned = new Set(), mine = blank(); // mine: this browser's copy of the collection

/* ---------- icons ---------- */
const TICK = '<span class="ck"><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="#1d1f21" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6.4 4.8 9 10 3.2"/></svg></span>';
const chev = d => `<svg width="10" height="16" viewBox="0 0 10 16" fill="none" stroke="#a9adb3" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const NEXT = chev('M2 2l6 6-6 6'), PREV = chev('M8 2 2 8l6 6');
const I_SUM = '<svg width="18" height="18" fill="currentColor" aria-hidden="true"><rect width="8" height="8" rx="2"/><rect x="10" width="8" height="8" rx="2"/><rect y="10" width="8" height="8" rx="2"/><rect x="10" y="10" width="8" height="8" rx="2" opacity=".45"/></svg>';
const I_GEN = '<svg width="18" height="18" fill="currentColor" aria-hidden="true"><rect y="1" width="18" height="3.4" rx="1.7"/><rect y="7.3" width="18" height="3.4" rx="1.7"/><rect y="13.6" width="18" height="3.4" rx="1.7"/></svg>';

/* ---------- collection ---------- */
// A Pokémon is complete once any one of its cards is owned. "dex-N" stands for a card the list doesn't have.
const anyId = d => 'dex-' + d;
const has = d => owned.has(anyId(d)) || (cardsOf.get(d) || []).some(c => owned.has(c.id));
const none = d => !cardsOf.has(d); // no qualifying card exists yet, shown with an *
const count = list => list.reduce((n, p) => n + has(p.dex), 0);
// There are no accounts. A random key made on the first tick names the collection, and whoever has the key can open it.
// Ticks are saved in this browser first and wait in `todo` until the server has them, so they survive being offline.
function blank() { return { key: '', cards: [], todo: {}, kept: false }; }
function read() { try { const m = JSON.parse(localStorage.getItem(STORE)); return m && Array.isArray(m.cards) ? { ...blank(), ...m } : null; } catch { return null; } }
function use(m) { mine = m; owned = new Set(m.cards); }
function write() { mine.cards = [...owned]; try { localStorage.setItem(STORE, JSON.stringify(mine)); return true; } catch { return false; } }
const newKey = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, '-').replace(/\//g, '_');
const link = () => `${location.origin}${location.pathname}#/open/${mine.key}`;

async function rpc(name, body) {
  const r = await fetch(API + name, { method: 'POST', headers: { apikey: cfg.publishableKey, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(name + ' ' + r.status);
  return r.status === 204 ? null : r.json();
}
function toggle(id) {
  use(read() || mine); // another tab may have changed it
  const on = !owned.has(id);
  if (!mine.key) mine.key = newKey();
  on ? owned.add(id) : owned.delete(id);
  mine.todo[id] = on;
  if (!write()) toast('This browser isn’t keeping your cards. Copy your private link so you don’t lose them.');
  render(); sync();
}
let syncing = null, again = false;
function sync() {
  if (!API || !mine.key) return;
  if (syncing) { again = true; return syncing; }
  return syncing = (async () => {
    try { do { again = false; await exchange(); } while (again); offline(false); } catch { offline(true); }
    syncing = null;
  })();
}
async function exchange() {
  const key = mine.key, sent = { ...mine.todo }, ids = Object.keys(sent);
  if (ids.length) {
    await rpc('dexbinder_save', { k: key, add_ids: ids.filter(i => sent[i]), remove_ids: ids.filter(i => !sent[i]) });
    use(read()?.key === key ? read() : mine);
    if (mine.key !== key) { again = true; return; }
    for (const i of ids) if (mine.todo[i] === sent[i]) delete mine.todo[i];
    write();
  }
  const got = await rpc('dexbinder_load', { k: key });
  use(read()?.key === key ? read() : mine);
  if (mine.key !== key) { again = true; return; }
  if (!got) { if (owned.size) { owned.forEach(i => { mine.todo[i] = true; }); write(); again = true; } return; }
  const next = new Set(got);
  for (const [i, on] of Object.entries(mine.todo)) on ? next.add(i) : next.delete(i);
  if (next.size !== owned.size || [...next].some(i => !owned.has(i))) { owned = next; write(); render(); }
}
let isOff = false;
function offline(v) { if (v !== isOff) { isOff = v; render(); } }

/* ---------- screens ---------- */
const frac = (a, b) => `<span class="n">${a}<span> / ${b}</span></span>`;
const bar = (a, b) => `<div class="bar"><i style="width:${100 * a / b}%"></i></div>`;

function summary() {
  const n = count(dex);
  return `<div class="sum"><div class="head"><h1>Dex Binder</h1>${API ? '<a class="acct" href="#/link">Your link</a>' : ''}</div>
  <div class="big">${n}<span> / ${dex.length}</span></div>
  <p class="dim left">${n === dex.length ? 'Your binder is complete' : `${dex.length - n} Pokémon still to find`}</p>
  ${mine.key && isOff ? '<p class="tip">Saved on this device. It will sync when you’re back online.</p>' : API && owned.size && !mine.kept ? '<p class="tip">Saved on this device. <a class="lnk" href="#/link">Keep your private link</a> so you can’t lose it.</p>' : ''}
  <div class="blk">${GENS.map(g => `<a href="#/gen/${g}" style="--c:var(--g${g})"><b>Generation ${g}</b><div class="mos" aria-hidden="true">${byGen[g].map(p => `<i class="${has(p.dex) ? 'y ' : ''}${none(p.dex) ? 'x' : ''}"></i>`).join('')}</div></a>`).join('')}</div>
  <p class="dim tip">* No Art Rare or higher card in Japanese or Chinese yet. Any card you own counts.</p>
  <p class="foot">Pokémon and card images belong to Nintendo, Creatures, GAME FREAK and The Pokémon Company. This is an unofficial fan project.</p></div>`;
}
function menu() {
  return `<h1 style="margin-bottom:10px">Generations</h1>${GENS.map(g => { const n = count(byGen[g]), t = byGen[g].length; return `<a class="row" href="#/gen/${g}" style="--c:var(--g${g})"><b>Generation ${g}</b>${frac(n, t)}${NEXT}${bar(n, t)}</a>`; }).join('')}`;
}
function generation(g, sel) {
  const list = byGen[g], n = count(list), open = sel || (wide.matches ? list[0].dex : 0);
  return `<div class="gen${sel ? ' split' : ''}" style="--c:var(--g${g})"><section class="l">
  <a class="back" href="#/gen">${PREV}Generations</a>
  <div class="head" style="margin-bottom:12px"><h1>Generation ${g}</h1><span style="font-size:30px;line-height:1.1">${frac(n, list.length)}</span></div>${bar(n, list.length)}
  <div class="grid tiles">${list.map(p => { const y = has(p.dex); return `<a class="t${y ? '' : ' no'}${p.dex === open && wide.matches ? ' sel' : ''}" href="#/gen/${g}/${p.dex}" aria-label="${pad(p.dex)} ${esc(p.name)}, ${y ? 'collected' : 'not collected'}${none(p.dex) ? ', no Art Rare or higher card yet' : ''}"><span class="num">${pad(p.dex)}</span>${y ? TICK : ''}<img src="art/${p.dex}.webp" alt="" loading="lazy" width="340" height="340"><div class="nm">${esc(p.name)}${none(p.dex) ? '*' : ''}</div></a>`; }).join('')}</div>
  </section>${open ? `<section class="r0">${pokemon(open)}</section>` : ''}</div>`;
}
function pokemon(d) {
  const p = byDex.get(d), cards = cardsOf.get(d) || [], got = has(d), any = owned.has(anyId(d));
  const groups = LANGS.map(([title, codes]) => {
    const list = cards.filter(c => codes.includes(c.lang));
    if (!list.length) return cards.length ? `<h2>${title}</h2><p class="dim">No qualifying card listed.</p>` : '';
    return `<h2>${title}<span>${list.filter(c => owned.has(c.id)).length} of ${list.length}</span></h2><div class="grid">${list.map(card).join('')}</div>`;
  }).join('');
  const other = !cards.length || any
    ? `<p class="dim tip">${cards.length ? '' : '* This Pokémon has no Art Rare or higher card in Japanese or Chinese yet, so any card you own counts.'}</p><div class="form"><button class="btn alt" data-card="${anyId(d)}" aria-pressed="${any}">${any ? 'Remove from my binder' : 'I have a card for this one'}</button></div>` : '';
  return `<a class="back" href="#/gen/${p.gen}">${PREV}Generation ${p.gen}</a>
  <div class="hero"><div><span class="dim">${pad(d)}</span><h1>${esc(p.name)}${none(d) ? '*' : ''}</h1><p class="${got ? 'got' : 'dim'}">${got ? 'In your binder' : cards.length ? 'Tap a card you own' : 'Not in your binder'}</p></div><img src="art/${d}.webp" alt=""></div>${groups}${other}`;
}
function card(c) {
  const on = owned.has(c.id);
  return `<button class="c" data-card="${esc(c.id)}" aria-pressed="${on}" aria-label="${esc(`${c.rarity}, set ${c.set}, ${c.number}`)}"><div class="f${c.image ? '' : ' np'}">${c.image ? `<img src="${esc(c.image)}" alt="" loading="lazy">` : 'No picture yet'}</div>${on ? TICK : ''}<div class="r">${esc(c.rarity)}</div><div class="s">${esc(c.set)}<br>${esc(c.number)}</div></button>`;
}
function linkPage() {
  const top = `<a class="back" href="#/">${PREV}Summary</a><h1>Your private link</h1>`;
  if (!mine.key) return `${top}<p class="dim tip">Tick your first card and your private link appears here. It opens your collection on any device, with no login.</p>`;
  return `${top}<p class="tip">Open this link on another device to see the same collection. There’s no login.</p>
  <p class="dim tip">Keep a copy somewhere safe, like a note or a bookmark. If this browser’s data is cleared, the link is the only way back. Anyone who has it can see and change your cards.</p>
  <div class="form"><input id="mylink" readonly aria-label="Your private link" value="${esc(link())}"><button class="btn" data-do="copy">Copy link</button>${navigator.share ? '<button class="btn alt" data-do="share">Share to my other device</button>' : ''}<button class="lnk" data-do="delete">Delete this collection</button></div>`;
}
let incoming = null; // a collection opened from a link while this browser already has another
function openPage() {
  if (!incoming) return '<p class="dim load">Opening the collection…</p>';
  if (incoming.error) return `<h1>${incoming.error === 'none' ? 'That link doesn’t open a collection' : 'Can’t open the collection'}</h1><p class="dim tip">${incoming.error === 'none' ? 'Check that you copied all of it.' : 'Check your connection and try again.'}</p><div class="form">${incoming.error === 'none' ? '' : '<button class="btn" data-do="reload">Try again</button>'}<a class="btn alt" href="#/">Go to the summary</a></div>`;
  const n = owned.size, s = n === 1 ? 'card' : 'cards';
  return `<h1>This device already has a collection</h1><p class="dim tip">You’re opening one with ${incoming.cards.length} ticked. This device has ${n} ${s} ticked.</p>
  <div class="form"><button class="btn" data-do="merge">Open it and add my ${n} ${s}</button><button class="btn alt" data-do="replace">Open it without them</button><a class="lnk" href="#/">Cancel</a></div>`;
}
async function openLink(key) {
  incoming = null;
  if (key === mine.key) return location.replace('#/');
  let got; try { got = KEY.test(key) ? await rpc('dexbinder_load', { k: key }) : null; } catch { incoming = { error: 'net' }; return render(); }
  if (route().open !== key) return;
  if (!got) incoming = { error: 'none' };
  else { incoming = { key, cards: got }; if (!owned.size) return adopt(false); }
  render();
}
function adopt(merge) {
  const extra = merge ? [...owned].filter(i => !incoming.cards.includes(i)) : [];
  use({ ...blank(), key: incoming.key, cards: [...incoming.cards, ...extra], todo: Object.fromEntries(extra.map(i => [i, true])), kept: true });
  write(); incoming = null; location.replace('#/'); sync();
}

/* ---------- routing ---------- */
const scrolls = {}; let shown = null;
function route() {
  const [, a, b, c] = location.hash.split('/');
  const g = +b, d = +c;
  if (a === 'gen' && GENS.includes(g)) return byDex.get(d)?.gen === g ? { k: `gen/${g}`, g, d } : { k: `gen/${g}`, g };
  return { k: a === 'gen' ? 'gen' : a === 'link' && API ? 'link' : a === 'open' && API && b ? 'open' : '', open: a === 'open' ? b : '' };
}
function render() {
  if (!dex.length) return;
  const r = route(), key = r.k + (r.d && !wide.matches ? '/' + r.d : ''), at = r.k.split('/')[0];
  const cur = on => on ? ' aria-current="page"' : '';
  $('side').innerHTML = `<strong>Dex Binder</strong><a class="s" href="#/"${cur(at === '')}>${I_SUM}Summary${frac(count(dex), dex.length)}</a>${GENS.map(g => `<a href="#/gen/${g}" style="--c:var(--g${g})"${cur(r.g === g)}><u></u>Generation ${g}${frac(count(byGen[g]), byGen[g].length)}</a>`).join('')}${API ? `<a class="me" href="#/link"${cur(at === 'link')}><span>Your private link</span></a>` : ''}`;
  $('tab').innerHTML = `<a href="#/"${cur(at === '')}>${I_SUM}Summary</a><a href="#/gen"${cur(at === 'gen')}>${I_GEN}Generations</a>`;
  const same = shown === key, main = $('main'), inner = ['.l', '.r0'].map(s => main.querySelector(s)?.scrollTop || 0);
  const samePane = same && main.dataset.d === String(r.d || '');
  const f = same && document.activeElement?.closest('[data-card],.t'), focus = f && (f.dataset.card ? `[data-card="${CSS.escape(f.dataset.card)}"]` : `a.t[href="${f.getAttribute('href')}"]`);
  main.innerHTML = r.g ? generation(r.g, r.d) : at === 'gen' ? menu() : at === 'link' ? linkPage() : at === 'open' ? openPage() : summary();
  main.dataset.d = r.d || '';
  document.title = (r.d ? byDex.get(r.d).name + ' · ' : r.g ? `Generation ${r.g} · ` : '') + 'Dex Binder';
  if (same) {
    if (main.querySelector('.l')) main.querySelector('.l').scrollTop = inner[0];
    if (samePane && main.querySelector('.r0')) main.querySelector('.r0').scrollTop = inner[1];
    if (focus) main.querySelector(focus)?.focus({ preventScroll: true });
  } else { shown = key; scrollTo(0, scrolls[key] || 0); }
}
addEventListener('scroll', () => { if (shown !== null) scrolls[shown] = scrollY; }, { passive: true });
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
addEventListener('hashchange', () => { const from = shown; if (route().open) { incoming = null; openLink(route().open); } render(); if (shown !== from) $('main').focus({ preventScroll: true }); });
wide.addEventListener('change', render);

/* ---------- actions ---------- */
let toastTimer;
function toast(text) { const t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 5000); }
let confirmDelete = 0;
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-card],[data-do]'); if (!b) return;
  if (b.dataset.card) return toggle(b.dataset.card);
  if (b.dataset.do === 'reload') return location.reload();
  if (b.dataset.do === 'copy') {
    try { await navigator.clipboard.writeText(link()); toast('Link copied. Keep it somewhere safe.'); mine.kept = true; write(); } catch { $('mylink').select(); toast('Press copy to save the link.'); }
    return;
  }
  if (b.dataset.do === 'share') { try { await navigator.share({ title: 'My Dex Binder', url: link() }); mine.kept = true; write(); } catch { /* closed without sharing */ } return; }
  if (b.dataset.do === 'merge' || b.dataset.do === 'replace') return adopt(b.dataset.do === 'merge');
  if (b.dataset.do === 'delete') {
    if (Date.now() - confirmDelete > 8000) { confirmDelete = Date.now(); b.textContent = 'Tap again to delete it for good, on every device'; return; }
    try { await syncing; await rpc('dexbinder_delete', { k: mine.key }); } catch { return toast('It wasn’t deleted. Check your connection and try again.'); }
    use(blank()); write(); location.hash = '#/'; toast('Your collection is deleted.');
  }
});
// A card picture that fails to load falls back to the same frame as a card without one.
document.addEventListener('error', e => { const f = e.target.closest?.('.c .f'); if (f) { f.classList.add('np'); f.textContent = 'No picture yet'; } }, true);
/* ---------- start ---------- */
async function start() {
  const get = async u => { const r = await fetch(u); if (!r.ok) throw new Error(u); return r.json(); };
  let list, cards;
  try { [list, cards] = await Promise.all([get('data/pokemon.json'), get('data/cards.json')]); }
  catch { $('main').innerHTML = '<h1>Dex Binder didn’t load</h1><p class="dim tip">Check your connection.</p><div class="form"><button class="btn" data-do="reload">Try again</button></div>'; return; }
  dex = list.map(([d, name, gen]) => ({ dex: d, name, gen }));
  GENS.forEach(g => { byGen[g] = dex.filter(p => p.gen === g); });
  dex.forEach(p => byDex.set(p.dex, p));
  cards.forEach(c => { c.id = `${c.lang}-${c.set}-${String(c.number).split('/')[0]}`; if (!cardsOf.has(c.dex)) cardsOf.set(c.dex, []); cardsOf.get(c.dex).push(c); });
  use(read() || blank());
  if (route().open) openLink(route().open);
  render(); sync();
  const refresh = () => { if (!document.hidden) sync(); };
  addEventListener('focus', refresh); addEventListener('online', refresh); document.addEventListener('visibilitychange', refresh);
  addEventListener('storage', e => { if (e.key === STORE) { use(read() || blank()); render(); } });
}
start();
