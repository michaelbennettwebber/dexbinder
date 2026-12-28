'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pad = n => String(n).padStart(2, '0');
const cfg = window.DEX_CONFIG || {};
const API = cfg.url && cfg.publishableKey ? cfg.url + '/rest/v1/rpc/' : '';
const GENS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const REGIONS = ['', 'Kanto', 'Johto', 'Hoenn', 'Sinnoh', 'Unova', 'Kalos', 'Alola', 'Galar', 'Paldea'];
const genName = g => `<span class="gn">Generation ${g} <span>| ${REGIONS[g]}</span></span>`;
const LANGS = [['Japanese', ['ja']], ['Chinese', ['zh-tw', 'zh-cn']]];
const STORE = 'dexbinder';
const wide = matchMedia('(min-width:1180px)');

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
// Ticks are saved in this browser first. Signed in, they wait in `todo` until the server has them, so they survive being offline.
function blank() { return { token: '', name: '', cards: [], todo: {} }; }
function read() { try { const m = JSON.parse(localStorage.getItem(STORE)); return m && Array.isArray(m.cards) ? { ...blank(), ...m } : null; } catch { return null; } }
function use(m) { mine = m; owned = new Set(m.cards); }
function write() { mine.cards = [...owned]; try { localStorage.setItem(STORE, JSON.stringify(mine)); return true; } catch { return false; } }

async function rpc(name, body) {
  const r = await fetch(API + name, { method: 'POST', headers: { apikey: cfg.publishableKey, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(name + ' ' + r.status);
  return r.status === 204 ? null : r.json();
}
function toggle(id) {
  use(read() || mine); // another tab may have changed it
  const on = !owned.has(id);
  on ? owned.add(id) : owned.delete(id);
  if (mine.token) mine.todo[id] = on;
  if (!write()) toast(mine.token ? 'This browser isn’t keeping your cards, so stay online while you tick.' : 'This browser isn’t keeping your cards. Sign in so you don’t lose them.');
  render(); sync();
}
let syncing = null, again = false;
function sync() {
  if (!API || !mine.token) return;
  if (syncing) { again = true; return syncing; }
  return syncing = (async () => {
    try { do { again = false; await exchange(); } while (again); offline(false); } catch { offline(true); }
    syncing = null;
  })();
}
// The stored copy, unless this tab has since signed in or out: then the caller stops.
function same(token) { const m = read(); if (m) use(m); return mine.token === token; }
async function exchange() {
  const token = mine.token, sent = { ...mine.todo }, ids = Object.keys(sent);
  if (!token) return;
  if (ids.length) {
    const res = await rpc('dexbinder_put', { token, add_ids: ids.filter(i => sent[i]), remove_ids: ids.filter(i => !sent[i]) });
    if (!same(token)) return;
    if (res.error === 'session') return expired();
    for (const i of ids) if (mine.todo[i] === sent[i]) delete mine.todo[i];
    write();
  }
  const got = await rpc('dexbinder_get', { token });
  if (!same(token)) return;
  if (!got) return expired();
  const next = new Set(got.cards);
  for (const [i, on] of Object.entries(mine.todo)) on ? next.add(i) : next.delete(i);
  if (next.size !== owned.size || [...next].some(i => !owned.has(i))) { owned = next; write(); render(); }
}
function expired() { // signed out elsewhere, for example after a password reset; ticks not yet sent stay on this device
  use({ ...blank(), cards: Object.keys(mine.todo).filter(i => mine.todo[i]) }); write(); render();
  toast('You’ve been signed out. Sign in again to see your collection.');
}
function signedIn(res) { // cards ticked before signing in join the account
  const guest = mine.token ? [] : (read() || mine).cards;
  use({ token: res.token, name: res.username, cards: guest, todo: Object.fromEntries(guest.map(i => [i, true])) });
  loading = true; write(); return sync();
}
let isOff = false, loading = false; // loading: just signed in, the account's cards aren't here yet
function offline(v) { if (v !== isOff || loading) { isOff = v; loading = false; render(); } }

/* ---------- screens ---------- */
const frac = (a, b) => `<span class="n">${a}<span> / ${b}</span></span>`;
const bar = (a, b) => `<div class="bar"><i style="width:${100 * a / b}%"></i></div>`;

function summary() {
  const n = count(dex);
  return `<div class="sum"><div class="head"><h1>Dex Binder</h1>${API ? `<a class="acct" href="#/account">${esc(mine.name || 'Sign in')}</a>` : ''}</div>
  <div class="big">${n}<span> / ${dex.length}</span></div>
  <p class="dim left">${n === dex.length ? 'Your binder is complete' : `${dex.length - n} Pokémon still to find`}</p>
  ${mine.token && isOff ? '<p class="tip">Saved on this device. It will sync when you’re back online.</p>' : API && owned.size && !mine.token ? '<p class="tip">These cards are only on this device. <a href="#/account" class="lnk">Sign in</a> to see them on your others.</p>' : ''}
  <div class="blk">${GENS.map(g => `<a href="#/gen/${g}" style="--c:var(--g${g})"><b>${genName(g)}</b><div class="mos" aria-hidden="true">${byGen[g].map(p => `<i class="${has(p.dex) ? 'y ' : ''}${none(p.dex) ? 'x' : ''}"></i>`).join('')}</div></a>`).join('')}</div>
  <p class="dim tip">* No Art Rare or higher card in Japanese or Chinese yet. Any card you own counts.</p>
  <p class="foot">Pokémon and card images belong to Nintendo, Creatures, GAME FREAK and The Pokémon Company. This is an unofficial fan project.</p></div>`;
}
function menu() {
  return `<h1 style="margin-bottom:10px">Generations</h1>${GENS.map(g => { const n = count(byGen[g]), t = byGen[g].length; return `<a class="row" href="#/gen/${g}" style="--c:var(--g${g})"><b>${genName(g)}</b>${frac(n, t)}${NEXT}${bar(n, t)}</a>`; }).join('')}`;
}
function generation(g, sel) {
  const list = byGen[g], n = count(list), open = sel || (wide.matches ? list[0].dex : 0);
  return `<div class="gen${sel ? ' split' : ''}" style="--c:var(--g${g})"><section class="l">
  <a class="back" href="#/gen">${PREV}Generations</a>
  <div class="head" style="margin-bottom:12px"><h1>${genName(g)}</h1><span style="font-size:30px;line-height:1.1">${frac(n, list.length)}</span></div>${bar(n, list.length)}
  <div class="grid tiles">${list.map(p => { const y = has(p.dex); return `<a class="t${y ? '' : ' no'}${p.dex === open && wide.matches ? ' sel' : ''}" href="#/gen/${g}/${p.dex}" aria-label="${pad(p.dex)} ${esc(p.name)}, ${y ? 'collected' : 'not collected'}${none(p.dex) ? ', no Art Rare or higher card yet' : ''}">${y ? TICK : ''}<img src="art/${p.dex}.webp" alt="" loading="lazy" width="340" height="340"><div class="nm">${esc(p.name)}${none(p.dex) ? '*' : ''}</div><div class="ja" lang="ja">${esc(p.ja)}</div><span class="num">${pad(p.dex)}</span></a>`; }).join('')}</div>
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
  return `<a class="back" href="#/gen/${p.gen}">${PREV}Generation ${p.gen} | ${REGIONS[p.gen]}</a>
  <div class="hero"><div><span class="dim">${pad(d)}</span><h1>${esc(p.name)}${none(d) ? '*' : ''}</h1><p class="${got ? 'got' : 'dim'}">${got ? 'In your binder' : cards.length ? 'Tap a card you own' : 'Not in your binder'}</p></div><img src="art/${d}.webp" alt=""></div>${groups}${other}`;
}
const PRINT = { ja: 'Japanese', en: 'English' }; // the picture is this language's print of the same card
function card(c) {
  const on = owned.has(c.id);
  return `<button class="c" data-card="${esc(c.id)}" aria-pressed="${on}" aria-label="${esc(`${c.rarity}, set ${c.set}, ${c.number}`)}"><div class="f${c.image ? '' : ' np'}">${c.image ? `<img src="${esc(c.image)}" alt="" loading="lazy">${c.print ? `<span class="pr">${PRINT[c.print]} print</span>` : ''}` : 'No picture yet'}</div>${on ? TICK : ''}<div class="r">${esc(c.rarity)}</div><div class="s">${esc(c.set)}<br>${esc(c.number)}</div></button>`;
}
let mode = 'in', recovery = ''; // recovery: a new code, shown until the person says they've saved it
const FORMS = { in: ['Sign in', 'Sign in'], up: ['Create your account', 'Create account'], code: ['Use your recovery code', 'Save new password'] };
function account() {
  const back = `<a class="back" href="#/">${PREV}Summary</a>`;
  if (recovery) return `<h1>Save your recovery code</h1><p class="tip">We don’t ask for your email, so this code is the only way back in if you forget your password. Keep it somewhere safe.</p>
    <p class="code">${esc(recovery)}</p><div class="form"><button class="btn" data-do="copy">Copy code</button><button class="btn alt" data-do="saved">I’ve saved it</button></div>`;
  if (mine.token) return `${back}<h1>${esc(mine.name)}</h1><p class="dim tip">Sign in with this username on your other devices to see and update the same collection.</p>
    <div class="form"><button class="btn" data-do="signout">Sign out</button></div>
    <details><summary class="lnk">Delete my account</summary><form class="form" data-form="delete"><p>This deletes your account and collection for good, on every device.</p>
    <label>Password<input name="password" type="password" autocomplete="current-password" required></label><p class="err" role="alert" hidden></p><button class="btn alt">Delete my account</button></form></details>`;
  const n = owned.size, fresh = mode !== 'in';
  return `${back}<h1>${FORMS[mode][0]}</h1><form class="form" data-form="${mode}">
  ${mode === 'code' ? '<p class="dim">You got this code when you created your account. You’ll be signed out on your other devices.</p>' : n ? `<p class="dim">The ${n === 1 ? 'card' : n + ' cards'} ticked on this device will be added to your account.</p>` : ''}
  <label>Username<input name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required maxlength="20"${mode === 'up' ? ' pattern="[A-Za-z0-9_]{3,20}" title="3 to 20 letters, numbers or underscores"' : ''}>${mode === 'up' ? '<small class="dim">3 to 20 letters, numbers or underscores</small>' : ''}</label>
  ${mode === 'code' ? '<label>Recovery code<input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" required></label>' : ''}
  <label>${mode === 'code' ? 'New password' : 'Password'}<input name="password" type="password" autocomplete="${fresh ? 'new-password' : 'current-password'}"${fresh ? ' minlength="8"' : ''} maxlength="72" required>${fresh ? '<small class="dim">At least 8 characters</small>' : ''}</label>
  <p class="err" role="alert" hidden></p><button class="btn">${FORMS[mode][1]}</button>
  ${mode === 'in' ? '<button type="button" class="btn alt" data-mode="up">Create an account</button><button type="button" class="lnk" data-mode="code">Forgot your password?</button>' : '<button type="button" class="lnk" data-mode="in">Back to sign in</button>'}</form>`;
}

/* ---------- routing ---------- */
const scrolls = {}; let shown = null;
function route() {
  const [, a, b, c] = location.hash.split('/');
  const g = +b, d = +c;
  if (a === 'gen' && GENS.includes(g)) return byDex.get(d)?.gen === g ? { k: `gen/${g}`, g, d } : { k: `gen/${g}`, g };
  return { k: a === 'gen' ? 'gen' : a === 'account' && API ? 'account' : '' };
}
function render() {
  if (!dex.length) return;
  const r = route(), key = r.k + (r.d && !wide.matches ? '/' + r.d : ''), at = r.k.split('/')[0];
  const cur = on => on ? ' aria-current="page"' : '';
  $('side').innerHTML = `<strong>Dex Binder</strong><a class="s" href="#/"${cur(at === '')}>${I_SUM}Summary${frac(count(dex), dex.length)}</a>${GENS.map(g => `<a href="#/gen/${g}" style="--c:var(--g${g})"${cur(r.g === g)}><u></u>${genName(g)}${frac(count(byGen[g]), byGen[g].length)}</a>`).join('')}${API ? `<a class="me" href="#/account"${cur(at === 'account')}><span>${esc(mine.name || 'Sign in')}</span></a>` : ''}`;
  $('tab').innerHTML = `<a href="#/"${cur(at === '')}>${I_SUM}Summary</a><a href="#/gen"${cur(at === 'gen')}>${I_GEN}Generations</a>`;
  if (loading && at !== 'account') { shown = null; $('main').innerHTML = '<p class="dim load">Loading your binder…</p>'; return; }
  const same = shown === key, main = $('main'), inner = ['.l', '.r0'].map(s => main.querySelector(s)?.scrollTop || 0);
  const samePane = same && main.dataset.d === String(r.d || '');
  const f = same && document.activeElement?.closest('[data-card],.t'), focus = f && (f.dataset.card ? `[data-card="${CSS.escape(f.dataset.card)}"]` : `a.t[href="${f.getAttribute('href')}"]`);
  main.innerHTML = r.g ? generation(r.g, r.d) : at === 'gen' ? menu() : at === 'account' ? account() : summary();
  main.dataset.d = r.d || '';
  document.title = (r.d ? byDex.get(r.d).name + ' · ' : r.g ? `Generation ${r.g} | ${REGIONS[r.g]} · ` : '') + 'Dex Binder';
  if (same) {
    if (main.querySelector('.l')) main.querySelector('.l').scrollTop = inner[0];
    if (samePane && main.querySelector('.r0')) main.querySelector('.r0').scrollTop = inner[1];
    if (focus) main.querySelector(focus)?.focus({ preventScroll: true });
  } else { shown = key; scrollTo(0, scrolls[key] || 0); }
}
addEventListener('scroll', () => { if (shown !== null) scrolls[shown] = scrollY; }, { passive: true });
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
addEventListener('hashchange', () => { const from = shown; if (route().k !== 'account') mode = 'in'; render(); if (shown !== from) $('main').focus({ preventScroll: true }); });
wide.addEventListener('change', render);

/* ---------- actions ---------- */
let toastTimer;
function toast(text) { const t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 5000); }
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-card],[data-mode],[data-do]'); if (!b) return;
  if (b.dataset.card) return toggle(b.dataset.card);
  if (b.dataset.mode) { mode = b.dataset.mode; render(); $('main').querySelector('input')?.focus(); return; }
  if (b.dataset.do === 'reload') return location.reload();
  if (b.dataset.do === 'copy') { try { await navigator.clipboard.writeText(recovery); toast('Code copied. Keep it somewhere safe.'); } catch { getSelection().selectAllChildren(document.querySelector('.code')); toast('Press copy to save the code.'); } return; }
  if (b.dataset.do === 'saved') { recovery = ''; location.hash = '#/'; return; }
  if (b.dataset.do === 'signout') {
    b.disabled = true; await sync();
    if (Object.keys(mine.todo).length) { b.disabled = false; return toast('Some cards haven’t synced yet. Get online first so you don’t lose them.'); }
    rpc('dexbinder_logout', { token: mine.token }).catch(() => {});
    use(blank()); write(); location.hash = '#/'; toast('You’re signed out.');
  }
});
const WHY = { wrong: 'That username and password don’t match.', locked: 'Too many wrong tries. Wait 15 minutes, then try again.', taken: 'That username is taken. Try another.',
  username: 'Use 3 to 20 letters, numbers or underscores.', password: 'Use at least 8 characters, and no more than 72.', code: 'That username and recovery code don’t match.',
  busy: 'We can’t create new accounts right now. Try again in an hour.', session: 'You’ve been signed out. Sign in again first.' };
document.addEventListener('submit', async e => {
  const f = e.target.closest('[data-form]'); if (!f) return; e.preventDefault();
  const m = f.dataset.form, btn = f.querySelector('.btn'), err = f.querySelector('.err'), v = Object.fromEntries(new FormData(f)), username = (v.username || '').trim(), password = v.password;
  btn.disabled = true; err.hidden = true;
  let res;
  try {
    res = m === 'in' ? await rpc('dexbinder_login', { username, password }) : m === 'up' ? await rpc('dexbinder_signup', { username, password })
      : m === 'code' ? await rpc('dexbinder_recover', { username, code: v.code, password }) : await rpc('dexbinder_delete_account', { token: mine.token, password });
  } catch { res = { error: 'net' }; }
  btn.disabled = false;
  if (res.error) { err.hidden = false; err.textContent = m === 'delete' && res.error === 'wrong' ? 'That’s not your password.' : WHY[res.error] || 'That didn’t go through. Check your connection and try again.'; return; }
  if (m === 'delete') { use(blank()); write(); location.hash = '#/'; return toast('Your account and collection are deleted.'); }
  mode = 'in'; recovery = res.recovery || '';
  signedIn(res);
  if (recovery) { render(); scrollTo(0, 0); } else location.hash = '#/';
});
// A card picture that fails to load falls back to the same frame as a card without one.
document.addEventListener('error', e => { const f = e.target.closest?.('.c .f'); if (f) { f.classList.add('np'); f.textContent = 'No picture yet'; } }, true);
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
  render(); sync();
  const refresh = () => { if (!document.hidden) sync(); };
  addEventListener('focus', refresh); addEventListener('online', refresh); document.addEventListener('visibilitychange', refresh);
  addEventListener('storage', e => { if (e.key === STORE) { use(read() || blank()); render(); } });
}
start();
