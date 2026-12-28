'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pad = n => String(n).padStart(2, '0');
const cfg = window.DEX_CONFIG || {};
const API = cfg.url && cfg.publishableKey ? cfg.url : '';
const LOGIN = '@dexbinder.michaelbwebber.com'; // added to the login name, so nobody types an email
const GENS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const REGIONS = ['', 'Kanto', 'Johto', 'Hoenn', 'Sinnoh', 'Unova', 'Kalos', 'Alola', 'Galar', 'Paldea'];
const genName = g => `<span class="gn">Generation ${g} <span>| ${REGIONS[g]}</span></span>`;
const NUMERALS = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];
const FACES = [0, 94, 197, 384, 466, 623, 700, 806, 892, 979]; // the Pokémon that stands for each generation in the menus
const LANGS = [['Japanese', ['ja']], ['Chinese', ['zh-tw', 'zh-cn']]];
const STORE = 'dexbinder';

const touch = matchMedia('(max-width:699px),(pointer:coarse)'); // here a tap enlarges a card and a double tap ticks it

let dex = [], byDex = new Map(), byGen = {}, cardsOf = new Map();
let owned = new Set(), mine = blank(); // mine: this browser's copy of the collection

/* ---------- icons ---------- */
const TICK = '<span class="ck"><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="#1d1f21" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6.4 4.8 9 10 3.2"/></svg></span>';
const chev = d => `<svg width="10" height="16" viewBox="0 0 10 16" fill="none" stroke="#a9adb3" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const NEXT = chev('M2 2l6 6-6 6'), PREV = chev('M8 2 2 8l6 6');
const CROSS = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M2 2l12 12M14 2 2 14"/></svg>';
const I_SUM = '<svg width="18" height="18" fill="currentColor" aria-hidden="true"><rect width="8" height="8" rx="2"/><rect x="10" width="8" height="8" rx="2"/><rect y="10" width="8" height="8" rx="2"/><rect x="10" y="10" width="8" height="8" rx="2" opacity=".45"/></svg>';

/* ---------- collection ---------- */
// A Pokémon is complete once any one of its cards is owned. "dex-N" stands for a card the list doesn't have.
const anyId = d => 'dex-' + d;
const has = d => owned.has(anyId(d)) || (cardsOf.get(d) || []).some(c => owned.has(c.id));
const none = d => !cardsOf.has(d); // no qualifying card exists yet, shown with an *
const BELOW = ['S', 'Promo']; // shiny and full-art promo cards, listed only for Pokémon with nothing of Art Rare or higher
const noArt = d => (cardsOf.get(d) || []).every(c => BELOW.includes(c.rarity));
const owner = () => !!cfg.owner && mine.uid === cfg.owner && !mine.first; // hides the link and page from others; what it lists is public card data
const count = list => list.reduce((n, p) => n + has(p.dex), 0);
// Ticks are saved in this browser first. Signed in, they wait in `todo` until the server has them, so they survive being offline.
function blank() { return { uid: '', name: '', auth: null, first: false, cards: [], todo: {} }; }
function read() { try { const m = JSON.parse(localStorage.getItem(STORE)); return m && Array.isArray(m.cards) ? { ...blank(), ...m } : null; } catch { return null; } }
function use(m) { mine = m; owned = new Set(m.cards); }
function write() { mine.cards = [...owned]; try { localStorage.setItem(STORE, JSON.stringify(mine)); return true; } catch { return false; } }

async function call(path, body, { method = 'POST', bearer } = {}) {
  const r = await fetch(API + path, { method, headers: { apikey: cfg.publishableKey, 'content-type': 'application/json', ...(bearer && { authorization: 'Bearer ' + bearer }) }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(path), { status: r.status, code: j?.error_code || j?.code });
  return j;
}
const pass = (name, password) => call('/auth/v1/token?grant_type=password', { email: name.toLowerCase() + LOGIN, password });
const keys = j => ({ access: j.access_token, refresh: j.refresh_token, until: Date.now() + j.expires_in * 1000 });
// A current access token. Only one tab renews at a time, because each refresh token works once.
async function bearer() {
  if (mine.auth.until > Date.now() + 60000) return mine.auth.access;
  const uid = mine.uid, renew = async () => {
    if (!same(uid)) throw new Error('changed');
    if (mine.auth.until > Date.now() + 60000) return mine.auth.access;
    const j = await call('/auth/v1/token?grant_type=refresh_token', { refresh_token: mine.auth.refresh });
    if (!same(uid)) throw new Error('changed');
    mine.auth = keys(j); write(); return mine.auth.access;
  };
  return navigator.locks ? navigator.locks.request('dexbinder-renew', renew) : renew();
}
const rpc = async (name, body) => call('/rest/v1/rpc/' + name, body, { bearer: await bearer() });
function toggle(id) {
  use(read() || mine); // another tab may have changed it
  const on = !owned.has(id);
  on ? owned.add(id) : owned.delete(id);
  if (mine.uid) mine.todo[id] = on;
  if (!write()) toast(mine.uid ? 'This browser isn’t keeping your cards, so stay online while you tick.' : 'This browser isn’t keeping your cards. Sign in so you don’t lose them.');
  render(); sync();
}
let syncing = null, again = false;
function sync() {
  if (!API || !mine.uid) return;
  if (syncing) { again = true; return syncing; }
  return syncing = (async () => {
    try { do { again = false; await exchange(); } while (again); offline(false); } catch { offline(true); }
    syncing = null;
  })();
}
// The stored copy, unless this tab has since signed in or out: then the caller stops.
function same(uid) { const m = read(); if (m) use(m); return mine.uid === uid; }
async function exchange() {
  const uid = mine.uid, sent = { ...mine.todo }, ids = Object.keys(sent);
  if (!uid) return;
  try {
    if (ids.length) {
      await rpc('dexbinder_cards_put', { add_ids: ids.filter(i => sent[i]), remove_ids: ids.filter(i => !sent[i]) });
      if (!same(uid)) return;
      for (const i of ids) if (mine.todo[i] === sent[i]) delete mine.todo[i];
      write();
    }
    const got = await rpc('dexbinder_cards_get', {});
    if (!same(uid)) return;
    const next = new Set(got);
    for (const [i, on] of Object.entries(mine.todo)) on ? next.add(i) : next.delete(i);
    if (next.size !== owned.size || [...next].some(i => !owned.has(i))) { owned = next; write(); render(true); }
  } catch (e) {
    if (!same(uid)) return;
    if (e.status === 401 || e.status === 403 || e.status === 400 && /refresh|session/.test(e.code || '')) return expired();
    throw e;
  }
}
function expired() { // the login has ended, for example after a password reset; ticks not yet sent stay on this device
  use({ ...blank(), cards: Object.keys(mine.todo).filter(i => mine.todo[i]) }); write(); render();
  toast('You’ve been signed out. Sign in again to see your collection.');
}
function signedIn(j, name) { // cards ticked before signing in join the account
  const guest = mine.uid ? [] : (read() || mine).cards;
  use({ ...blank(), uid: j.user.id, name, auth: keys(j), first: !j.user.user_metadata?.pw_set, cards: guest, todo: Object.fromEntries(guest.map(i => [i, true])) });
  loading = true; write(); return sync();
}
let isOff = false, loading = false; // loading: just signed in, the account's cards aren't here yet
function offline(v) { if (v !== isOff || loading) { isOff = v; loading = false; render(true); } }

/* ---------- screens ---------- */
const frac = (a, b) => `<span class="n">${a}<span> / ${b}</span></span>`;
// Rounded down, so 100% only ever means complete; one decimal under 10%, so the first few cards show.
const pct = (a, b) => { const v = 100 * a / b; return `<small class="pct">${v < 10 ? Math.floor(v * 10) / 10 : Math.floor(v)}%</small>`; };
const bar = (a, b) => `<div class="bar"><i style="width:${100 * a / b}%"></i></div>`;

// The top of the Summary, shared by its two views: every Pokémon, or the cards collected.
function summaryHead(view) {
  const n = count(dex);
  return `<div class="sum"><div class="head"><h1>Dex Binder</h1>${API ? `<div class="accts"><a class="acct" href="#/account">${esc(mine.name || 'Sign in')}</a>${owner() ? '<a class="acct" href="#/no-art-rare">No Art Rare</a>' : ''}</div>` : ''}</div>
  <div class="big">${n}<span> / ${dex.length}</span>${pct(n, dex.length)}</div>
  <p class="dim left">${n === dex.length ? 'Your binder is complete' : `${dex.length - n} Pokémon still to find`}</p>
  ${mine.uid && isOff ? '<p class="tip">Saved on this device. It will sync when you’re back online.</p>' : API && owned.size && !mine.uid ? '<p class="tip">These cards are only on this device. <a href="#/account" class="lnk">Sign in</a> to see them on your others.</p>' : ''}
  <div class="show" role="group" aria-label="View">${[['#/', 'Pokémon'], ['#/cards', 'My cards']].map(([to, name]) => `<a href="${to}"${name === view ? ' aria-current="page"' : ''}>${name}</a>`).join('')}</div>`;
}
function summary() {
  return `${summaryHead('Pokémon')}
  <div class="blk">${GENS.map(g => `<a href="#/gen/${g}" style="--c:var(--g${g})"><b>${genName(g)}${pct(count(byGen[g]), byGen[g].length)}</b><div class="mos" aria-hidden="true">${byGen[g].map(p => `<i class="${has(p.dex) ? 'y ' : ''}${none(p.dex) ? 'x' : ''}"></i>`).join('')}</div></a>`).join('')}</div>
  <p class="dim tip">* No Art Rare or higher card in Japanese or Chinese yet. Any card you own counts.</p>
  <p class="foot">Pokémon and card images belong to Nintendo, Creatures, GAME FREAK and The Pokémon Company. This is an unofficial fan project.</p></div>`;
}
// Every collected card, one tile each. "I have a card for this one" has no card picture, so it keeps the Pokémon's.
function myCards() {
  const tile = (p, c) => `<a class="t" href="#/cards/${p.dex}" aria-label="${esc(`${pad(p.dex)} ${p.name}${c ? `, ${c.rarity}, set ${c.set}, ${c.number}` : ''}`)}">${c ? `<div class="c">${face(c)}</div>` : `<div class="stand"><img src="art/${p.dex}.webp" alt="" loading="lazy" width="340" height="340"></div>`}<div class="nm">${esc(p.name)}${none(p.dex) ? '*' : ''}</div><div class="ja" lang="ja">${esc(p.ja)}</div><span class="num">${pad(p.dex)}</span></a>`;
  const tiles = p => [...(cardsOf.get(p.dex) || []).filter(c => owned.has(c.id)).map(c => tile(p, c)), ...(owned.has(anyId(p.dex)) ? [tile(p)] : [])];
  const groups = GENS.map(g => { const list = byGen[g].flatMap(tiles); return list.length ? `<h2>${genName(g)}<span>${list.length} card${list.length === 1 ? '' : 's'}</span></h2><div class="grid tiles">${list.join('')}</div>` : ''; }).join('');
  return `${summaryHead('My cards')}<div class="mine">${groups || '<p class="dim none">No cards yet. The cards you tick will show up here.</p>'}</div></div>`;
}
function menu() {
  return `<h1 style="margin-bottom:10px">Generations</h1>${GENS.map(g => { const n = count(byGen[g]), t = byGen[g].length; return `<a class="row" href="#/gen/${g}" style="--c:var(--g${g})"><b>${genName(g)}</b><span>${frac(n, t)}${pct(n, t)}</span>${NEXT}${bar(n, t)}</a>`; }).join('')}`;
}
let show = 'All'; // the filter on the generation pages, kept while moving between them
const SHOW = { All: () => true, Collected: p => has(p.dex), Missing: p => !has(p.dex) };
function generation(g) {
  const list = byGen[g], n = count(list), seen = list.filter(SHOW[show]);
  return `<div class="gen" style="--c:var(--g${g})">
  <a class="back" href="#/gen">${PREV}Generations</a>
  <div class="head" style="margin-bottom:12px"><h1>${genName(g)}</h1><span class="tally">${frac(n, list.length)}${pct(n, list.length)}</span></div>${bar(n, list.length)}
  <div class="show" role="group" aria-label="Show">${Object.keys(SHOW).map(k => `<button data-show="${k}" aria-pressed="${k === show}">${k}</button>`).join('')}</div>
  ${seen.length ? '' : `<p class="dim none">${show === 'Missing' ? 'You have every Pokémon in this generation.' : 'Nothing collected in this generation yet.'}</p>`}<div class="grid tiles">${seen.map(p => { const y = has(p.dex); return `<a class="t${y ? '' : ' no'}" href="#/gen/${g}/${p.dex}" aria-label="${pad(p.dex)} ${esc(p.name)}, ${y ? 'collected' : 'not collected'}${none(p.dex) ? ', no Art Rare or higher card yet' : ''}">${y ? TICK : ''}<img src="art/${p.dex}.webp" alt="" loading="lazy" width="340" height="340"><div class="nm">${esc(p.name)}${none(p.dex) ? '*' : ''}</div><div class="ja" lang="ja">${esc(p.ja)}</div><span class="num">${pad(p.dex)}</span></a>`; }).join('')}</div>
  </div>`;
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
  return `<div class="hero"><div><span class="dim">${pad(d)}</span><h1>${esc(p.name)}${none(d) ? '*' : ''}</h1><p class="${got ? 'got' : 'dim'}">${got ? 'In your binder' : cards.length ? (touch.matches ? 'Double-tap a card you own' : 'Click a card you own') : 'Not in your binder'}</p></div><img src="art/${d}.webp" alt=""></div>${groups}${other}`;
}
const PRINT = { ja: 'Japanese', en: 'English', de: 'German' }; // the picture is this language's print of the same card
const face = c => `<div class="f${c.image ? '' : ' np'}">${c.image ? `<img src="${esc(c.image)}" alt="" loading="lazy">${c.print ? `<span class="pr">${PRINT[c.print]} print</span>` : ''}` : 'No picture yet'}</div>`;
function card(c) {
  const on = owned.has(c.id);
  return `<button class="c" data-card="${esc(c.id)}" aria-pressed="${on}" aria-label="${esc(`${c.rarity}, set ${c.set}, ${c.number}`)}">${face(c)}${on ? TICK : ''}<div class="r">${esc(c.rarity)}</div><div class="s">${esc(c.set)}<br>${esc(c.number)}</div></button>`;
}
let only = 'All'; // the filter on the No Art Rare page
function noArtRare() {
  const kinds = d => none(d) ? ['No card'] : [...new Set(cardsOf.get(d).map(c => c.rarity === 'S' ? 'Shiny' : 'Promo'))];
  const all = dex.filter(p => noArt(p.dex)), pick = k => k === 'All' ? all : all.filter(p => kinds(p.dex).includes(k)), shownNow = pick(only);
  return `<div class="na"><a class="back" href="#/">${PREV}Summary</a><h1>No Art Rare or higher</h1>
  <div class="chips" role="group" aria-label="Filter">${['All', 'No card', 'Shiny', 'Promo'].map(k => `<button data-only="${k}" aria-pressed="${k === only}">${k}<span>${pick(k).length}</span></button>`).join('')}</div>
  ${GENS.map(g => { const list = shownNow.filter(p => p.gen === g); return list.length ? `<h2>${genName(g)}<span>${list.length} of ${byGen[g].length}</span></h2><div class="list">${list.map(p => `<a href="#/no-art-rare/${p.dex}"><img src="art/${p.dex}.webp" alt="" loading="lazy" width="44" height="44"><span class="dim">${pad(p.dex)}</span><b>${esc(p.name)}</b><span class="dim">${kinds(p.dex).join(', ')}</span></a>`).join('')}</div>` : ''; }).join('')}</div>`;
}
function account() {
  const back = `<a class="back" href="#/">${PREV}Summary</a>`, err = '<p class="err" role="alert" hidden></p>';
  const field = (label, name, auto, extra = '') => `<label>${label}<input name="${name}" type="password" autocomplete="${auto}" required ${extra}></label>`;
  const fresh = field('New password', 'next', 'new-password', 'minlength="8" maxlength="72"') + field('New password again', 'again', 'new-password');
  if (mine.first) return `<h1>Choose your password</h1><form class="form" data-form="first"><p class="dim">Welcome, ${esc(mine.name)}. Your login was set up for you, so pick a password only you know. Use at least 8 characters.</p>
    ${fresh}${err}<button class="btn">Save and start</button><button type="button" class="lnk" data-do="signout">Sign out</button></form>`;
  if (mine.uid) return `${back}<h1>${esc(mine.name)}</h1><p class="dim tip">Sign in with this name on your other devices to see and update the same collection.</p>
    <div class="form"><button class="btn" data-do="signout">Sign out</button></div>
    <details><summary class="lnk">Change my password</summary><form class="form" data-form="change">${field('Current password', 'password', 'current-password')}${fresh}${err}<button class="btn alt">Change password</button></form></details>`;
  const n = owned.size;
  return `${back}<h1>Sign in</h1><form class="form" data-form="in">
  ${n ? `<p class="dim">The ${n === 1 ? 'card' : n + ' cards'} ticked on this device will be added to your account.</p>` : ''}
  <label>Login name<input name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required></label>
  ${field('Password', 'password', 'current-password')}${err}<button class="btn">Sign in</button>
  <p class="dim">Need a login, or forgot your password? Ask whoever runs this site.</p></form>`;
}

/* ---------- routing ---------- */
const scrolls = {}; let shown = null;
function route() {
  const [, a, b, c] = location.hash.split('/');
  const g = +b, d = +c;
  if (a === 'gen' && GENS.includes(g)) return byDex.get(d)?.gen === g ? { k: `gen/${g}`, g, d } : { k: `gen/${g}`, g };
  if (a === 'cards') return { k: a, pop: byDex.has(g) ? g : 0 };
  if (a === 'no-art-rare' && owner()) return { k: a, pop: byDex.has(g) && noArt(g) ? g : 0 };
  return { k: a === 'gen' ? 'gen' : a === 'account' && API ? 'account' : '' };
}
// Built once, then only updated, so the row of generations keeps its scroll position.
function tabs(at, g) {
  const tab = $('tab');
  if (!tab.firstChild) tab.innerHTML = `<a href="#/">${I_SUM}<b>Summary</b></a><div class="gs">${GENS.map(n => `<a href="#/gen/${n}" data-g="${n}" aria-label="Generation ${n}, ${REGIONS[n]}"><img src="art/${FACES[n]}.webp" alt="" width="44" height="44"><b>${NUMERALS[n]}</b></a>`).join('')}</div>`;
  const now = g ? tab.querySelector(`[data-g="${g}"]`) : at === '' || at === 'cards' ? tab.firstChild : null, was = tab.querySelector('[aria-current]');
  if (now === was) return;
  was?.removeAttribute('aria-current'); now?.setAttribute('aria-current', 'page');
  if (g) { const row = now.parentNode; row.scrollTo({ left: now.offsetLeft - (row.clientWidth - now.offsetWidth) / 2, behavior: was && !matchMedia('(prefers-reduced-motion:reduce)').matches ? 'smooth' : 'auto' }); }
}
// A Pokémon opened over the page it was tapped on. It has its own address, one step below that page, so Back closes it too.
function popup(d) {
  const pop = $('pop');
  if (!d) { $('big').close(); if (pop.open) { pop.close(); $('main').querySelector(`a[href="${pop.dataset.from}"]`)?.focus({ preventScroll: true }); } return; }
  const same = pop.open && pop.dataset.d === String(d), box = pop.firstElementChild, top = same ? box.scrollTop : 0;
  const card = same && document.activeElement?.closest('#pop [data-card]')?.dataset.card;
  pop.dataset.d = d; pop.dataset.from = location.hash; pop.style.setProperty('--c', `var(--g${byDex.get(d).gen})`); pop.setAttribute('aria-label', byDex.get(d).name);
  box.innerHTML = `<button class="close" data-do="close" aria-label="Close">${CROSS}</button>${pokemon(d)}`;
  if (!pop.open) pop.showModal();
  box.scrollTop = top;
  if (card) box.querySelector(`[data-card="${CSS.escape(card)}"]`)?.focus({ preventScroll: true });
  if ($('big').open) enlarge($('big').dataset.id);
}
// One card, enlarged over the overlay on phones.
const cardById = id => (cardsOf.get(+$('pop').dataset.d) || []).find(c => c.id === id);
function enlarge(id) {
  const big = $('big'), c = $('pop').open && cardById(id);
  if (!c) return;
  const on = owned.has(id), what = `${c.rarity}, set ${c.set}, ${c.number}`;
  big.dataset.id = id; big.style.setProperty('--c', $('pop').style.getPropertyValue('--c')); big.setAttribute('aria-label', what);
  big.innerHTML = `<button class="close" data-do="shrink" aria-label="Close">${CROSS}</button>
  <div class="c" data-big aria-pressed="${on}">${face(c)}${on ? TICK : ''}</div>
  <p><b>${esc(c.rarity)}</b> <span class="dim">${esc(c.set)} ${esc(c.number)}</span></p>
  <p class="${on ? 'got' : 'dim'}">${on ? 'In your binder. Double-tap to remove.' : 'Double-tap to tick it off'}</p>
  <button class="sr" data-card="${esc(id)}">${on ? 'Remove from my binder' : 'Add to my binder'}</button>`;
  if (!big.open) big.showModal();
}
function shrink() { const big = $('big'); if (!big.open) return; big.close(); $('pop').querySelector(`[data-card="${CSS.escape(big.dataset.id)}"]`)?.focus({ preventScroll: true }); }
$('big').addEventListener('click', e => { if (!e.target.closest('[data-big],button')) shrink(); });
let last = { id: '', at: 0 }, tapTimer;
function tap(id, once) { // `once` runs if no second tap follows
  clearTimeout(tapTimer);
  if (last.id === id && Date.now() - last.at < 320) { last = { id: '', at: 0 }; return toggle(id); }
  last = { id, at: Date.now() };
  if (once) tapTimer = setTimeout(once, 320);
}
let tapped = false; // opened from the page behind, so closing can go back instead of adding to the history
function closePopup() { if (tapped) history.back(); else location.hash = location.hash.replace(/\/\d+$/, ''); tapped = false; }
$('pop').addEventListener('cancel', e => { e.preventDefault(); closePopup(); });
$('pop').addEventListener('click', e => { if (e.target === e.currentTarget) closePopup(); });
function render(quiet) { // quiet: a background sync, which must not wipe a form someone is filling in
  if (!dex.length) return;
  const r = route(), key = r.k, over = mine.first ? 0 : r.pop || r.d, at = r.k.split('/')[0];
  const cur = on => on ? ' aria-current="page"' : '';
  $('side').innerHTML = `<strong>Dex Binder</strong><a class="s" href="#/"${cur(at === '' || at === 'cards')}>${I_SUM}Summary<span>${frac(count(dex), dex.length)}${pct(count(dex), dex.length)}</span></a>${GENS.map(g => `<a href="#/gen/${g}" style="--c:var(--g${g})"${cur(r.g === g)}><img src="art/${FACES[g]}.webp" alt="" width="38" height="38">${genName(g)}<span>${frac(count(byGen[g]), byGen[g].length)}${pct(count(byGen[g]), byGen[g].length)}</span></a>`).join('')}${API ? `<a class="me" href="#/account"${cur(at === 'account')}><span>${esc(mine.name || 'Sign in')}</span></a>${owner() ? `<a class="me" href="#/no-art-rare"${cur(at === 'no-art-rare')}><span>No Art Rare</span></a>` : ''}` : ''}`;
  tabs(at, r.g);
  if (quiet === true && shown === key && (at === 'account' || mine.first)) return;
  if (loading && !mine.first && at !== 'account') { shown = null; $('main').innerHTML = '<p class="dim load">Loading your binder…</p>'; return; }
  const same = shown === key, main = $('main');
  const f = same && document.activeElement?.closest('[data-card],[data-only],[data-show],.t,.list a'), focus = f && (f.dataset.show ? `[data-show="${f.dataset.show}"]` : f.dataset.only ? `[data-only="${f.dataset.only}"]` : f.dataset.card ? `[data-card="${CSS.escape(f.dataset.card)}"]` : `a[href="${f.getAttribute('href')}"]`);
  main.innerHTML = mine.first ? account() : r.g ? generation(r.g) : at === 'gen' ? menu() : at === 'account' ? account() : at === 'no-art-rare' ? noArtRare() : at === 'cards' ? myCards() : summary();
  document.title = (r.pop ? byDex.get(r.pop).name + ' · ' : r.d ? byDex.get(r.d).name + ' · ' : r.g ? `Generation ${r.g} | ${REGIONS[r.g]} · ` : at === 'no-art-rare' ? 'No Art Rare · ' : at === 'cards' ? 'My cards · ' : '') + 'Dex Binder';
  if (same) { if (focus) main.querySelector(focus)?.focus({ preventScroll: true }); }
  else { shown = key; scrollTo(0, scrolls[key] || 0); }
  popup(over);
}
addEventListener('scroll', () => { if (shown !== null) scrolls[shown] = scrollY; }, { passive: true });
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
addEventListener('hashchange', () => { const from = shown; render(); if (shown !== from) $('main').focus({ preventScroll: true }); });

/* ---------- actions ---------- */
// The focus outline is only for keyboards. After a tap or click it would look like a second kind of tick.
addEventListener('pointerdown', () => { document.documentElement.dataset.tap = ''; }, true);
addEventListener('keydown', e => { if (!e.metaKey && !e.ctrlKey && !e.altKey) delete document.documentElement.dataset.tap; }, true);
let toastTimer;
function toast(text) { const t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 5000); }
document.addEventListener('click', async e => {
  if (e.target.closest('.list a,.t')) tapped = true;
  const b = e.target.closest('[data-card],[data-do],[data-only],[data-show],[data-big]'); if (!b) return;
  if ('big' in b.dataset) return tap($('big').dataset.id);
  if (b.dataset.card) return touch.matches && b.matches('.c') ? tap(b.dataset.card, () => enlarge(b.dataset.card)) : toggle(b.dataset.card);
  if (b.dataset.do === 'shrink') return shrink();
  if (b.dataset.show) { show = b.dataset.show; return render(); }
  if (b.dataset.only) { only = b.dataset.only; return render(); }
  if (b.dataset.do === 'close') return closePopup();
  if (b.dataset.do === 'reload') return location.reload();
  if (b.dataset.do === 'signout') {
    b.disabled = true; await sync();
    if (Object.keys(mine.todo).length) { b.disabled = false; return toast('Some cards haven’t synced yet. Get online first so you don’t lose them.'); }
    call('/auth/v1/logout?scope=local', {}, { bearer: mine.auth.access }).catch(() => {});
    use(blank()); write(); location.hash = '#/'; toast('You’re signed out.');
  }
});
const WHY = { invalid_credentials: 'That login name and password don’t match.', over_request_rate_limit: 'Too many tries. Wait a few minutes, then try again.', weak_password: 'That password is too easy to guess. Try another.',
  same_password: 'Choose a password that’s different from your current one.', reauthentication_needed: 'Sign out and in again, then change it.', again: 'The two new passwords don’t match.', name: 'Type just your login name, without an @.' };
document.addEventListener('submit', async e => {
  const f = e.target.closest('[data-form]'); if (!f) return; e.preventDefault();
  const m = f.dataset.form, btn = f.querySelector('.btn'), err = f.querySelector('.err'), v = Object.fromEntries(new FormData(f)), name = (v.username || '').trim();
  const fail = code => { btn.disabled = false; err.hidden = false; err.textContent = m === 'change' && code === 'invalid_credentials' ? 'That’s not your current password.' : WHY[code] || 'That didn’t go through. Check your connection and try again.'; };
  btn.disabled = true; err.hidden = true;
  try {
    if (m === 'in') {
      if (/[@\s]/.test(name)) return fail('name');
      signedIn(await pass(name, v.password), name);
      location.hash = '#/'; render(); return;
    }
    if (v.next !== v.again) return fail('again');
    if (m === 'change') { const j = await pass(mine.name, v.password); mine.auth = keys(j); write(); }
    await call('/auth/v1/user', { password: v.next, data: { pw_set: true } }, { method: 'PUT', bearer: await bearer() });
    mine.first = false; write(); location.hash = '#/'; render(); toast('Your new password is saved.');
  } catch (x) { fail(x.code); }
});
// A card picture that fails to load falls back to the same frame as a card without one.
document.addEventListener('error', e => { const f = e.target.closest?.('.c .f'); if (f) { f.classList.add('np'); f.textContent = 'No picture yet'; } }, true);
/* ---------- pull to refresh ---------- */
// Only for the iPhone home-screen app, which has none of its own. Browsers and Android already do this.
if (navigator.standalone) {
  const pull = $('pull'), FAR = 90; // how far down counts as a refresh
  let from = null, dist = 0, busy = false;
  const draw = () => { pull.hidden = dist <= 0; pull.classList.toggle('ready', dist >= FAR); pull.style.transform = `translate(-50%,${Math.min(dist, FAR + 30) * .6 - 44}px)`; pull.firstElementChild.style.transform = `rotate(${dist * 3}deg)`; };
  const stop = () => { from = null; dist = 0; draw(); };
  addEventListener('touchstart', e => { from = !busy && e.touches.length === 1 && scrollY <= 0 && !document.querySelector('dialog[open]') && !e.target.closest('#tab') ? e.touches[0] : null; }, { passive: true });
  addEventListener('touchmove', e => {
    if (!from) return;
    const dx = e.touches[0].clientX - from.clientX, dy = e.touches[0].clientY - from.clientY;
    if (e.touches.length > 1 || scrollY > 0 || !dist && Math.abs(dx) > Math.abs(dy)) return stop();
    dist = Math.max(0, dy - 10); draw();
  }, { passive: true });
  addEventListener('touchcancel', () => { if (!busy) stop(); });
  addEventListener('touchend', async () => {
    if (!from) return;
    if (dist < FAR) return stop();
    from = null; busy = true; dist = FAR; draw(); pull.classList.add('busy');
    try { await fetch('./', { cache: 'reload' }); location.reload(); } // fetched first, so being offline doesn't end on an error page
    catch { busy = false; pull.classList.remove('busy'); stop(); toast('You’re offline. Try again when you have a connection.'); }
  });
}
/* ---------- start ---------- */
async function start() {
  const get = async u => { const r = await fetch(u); if (!r.ok) throw new Error(u); return r.json(); };
  let list, cards;
  try { [list, cards] = await Promise.all([get('data/pokemon.json'), get('data/cards.json')]); }
  catch { $('main').innerHTML = '<h1>Dex Binder didn’t load</h1><p class="dim tip">Check your connection.</p><div class="form"><button class="btn" data-do="reload">Try again</button></div>'; return; }
  dex = list.map(([d, name, gen, ja]) => ({ dex: d, name, gen, ja }));
  GENS.forEach(g => { byGen[g] = dex.filter(p => p.gen === g); });
  dex.forEach(p => byDex.set(p.dex, p));
  cards.forEach(c => { c.id = `${c.lang}-${c.set}-${String(c.number).split('/')[0]}`; if (!cardsOf.has(c.dex)) cardsOf.set(c.dex, []); cardsOf.get(c.dex).push(c); });
  use(read() || blank());
  if (performance.getEntriesByType('navigation')[0]?.type === 'reload') history.replaceState(null, '', '#/'); // a refresh starts at the Summary
  render(); sync();
  const refresh = () => { if (!document.hidden) sync(); };
  addEventListener('focus', refresh); addEventListener('online', refresh); document.addEventListener('visibilitychange', refresh);
  addEventListener('storage', e => { if (e.key === STORE) { use(read() || blank()); render(); } });
}
start();
