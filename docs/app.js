'use strict';

/* ------------------------------------------------------------------------ *
 * Unlock: password -> private key -> decrypt today's data.
 * Mirrors scripts/crypto_box.py (make_lock / seal).
 * ------------------------------------------------------------------------ */
const KEY_STORE = 'tftg.key.v1';
const INFO = 'lab-tft-guide data v1';
const enc = new TextEncoder();
const b64d = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function getJSON(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url}：${r.status}`);
  return r.json();
}

async function unlockKey(password, lock) {
  const pw = password.normalize('NFC').trim();
  const base = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveKey']);
  const kek = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: b64d(lock.salt), iterations: lock.iter },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64d(lock.iv) }, kek, b64d(lock.key));
  return JSON.parse(new TextDecoder().decode(raw));
}

async function openData(jwk) {
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const priv = await crypto.subtle.importKey('jwk', jwk, curve, false, ['deriveBits']);
  const box = await getJSON('data.enc.json');
  const epk = await crypto.subtle.importKey('raw', b64d(box.epk), curve, false, []);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: epk }, priv, 256);
  const hk = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode(INFO) },
    hk, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const gz = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64d(box.iv) }, key, b64d(box.ct));
  const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
}

/* ------------------------------------------------------------------------ *
 * helpers
 * ------------------------------------------------------------------------ */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let D = null;
const cn = id => D.champNames[id] || id;
const inm = id => (D.items[id] && D.items[id].name) || id;
const tn = id => D.traits[id] || id;
const pctf = x => (x == null ? '–' : `${Math.round(x * 100)}%`);
const pick = x => (x == null ? '–' : `${(x * 100).toFixed(1)}%`);
const fmtN = n => (n == null ? '–' : n >= 10000 ? `${(n / 10000).toFixed(n >= 1e6 ? 0 : 1)} 萬` : n.toLocaleString('zh-TW'));
const avgCls = a => (a == null ? '' : a <= 3.3 ? 'good' : a <= 3.9 ? 'ok' : a > 4.4 ? 'bad' : '');
const avgTxt = a => (a == null ? '–' : `${a.toFixed(2)} 名`);
const short = name => name.replace(/（.*?）/, '').slice(0, 4);
const fmtTime = iso => {
  if (!iso) return '–';
  const d = new Date(iso);
  return d.toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
};
const itemSpan = id => `<span class="item">${esc(inm(id))}</span>`;

const TABS = [['comps', '陣容', '♟'], ['items', '裝備', '⚔'], ['augs', '海克斯', '✦']];
const ITEM_CATS = [['core', '成裝'], ['emblem', '徽章'], ['artifact', '神器']];
const AUG_TIERS = [['all', '全部'], ['prism', '稜彩'], ['gold', '黃金'], ['silver', '白銀']];
const AUG_LABEL = { prism: '稜彩', gold: '黃金', silver: '白銀' };

const state = {
  tab: 'comps', open: new Set(), stage: {},
  itemMode: 'champ', champ: null, champSort: 'common', champQ: '',
  item: null, itemCat: 'core', itemQ: '',
  augTier: 'all', augQ: '',
};

/* ------------------------------------------------------------------------ *
 * views
 * ------------------------------------------------------------------------ */
function board(units) {
  const at = {};
  units.forEach(u => { if (u.x && u.y) at[`${u.y},${u.x}`] = u; });
  let rows = '';
  for (let y = 4; y >= 1; y--) {           // y = 4 is the front row: draw it on top
    let cells = '';
    for (let x = 1; x <= 7; x++) {
      const u = at[`${y},${x}`];
      cells += u
        ? `<div class="hex has ${u.core ? 'core' : ''}" title="${esc(cn(u.c))}"><span class="n">${esc(short(cn(u.c)))}</span>`
          + `${u.i.length ? `<span class="dots">${'●'.repeat(u.i.length)}</span>` : ''}`
          + `${u.s >= 3 ? '<span class="s3">★3</span>' : ''}</div>`
        : '<div class="hex"></div>';
    }
    rows += `<div class="hrow ${y % 2 === 1 ? 'shift' : ''}">${cells}</div>`;
  }
  return `<div class="board">${rows}</div><p class="board-note">上方是前排（靠近敵人）・金色是核心英雄・圓點是裝備數</p>`;
}

function compBody(c) {
  const stages = [['early', '前期'], ['middle', '中期'], ['final', '成形']].filter(([k]) => c.boards[k]);
  const cur = c.boards[state.stage[c.id]] ? state.stage[c.id] : 'final';
  const units = c.boards[cur].units;
  const withItems = units.filter(u => u.i.length)
    .sort((a, b) => (b.core - a.core) || ((a.p ?? 9) - (b.p ?? 9)));
  const tips = [];
  if (c.reroll) tips.push(`在 ${c.reroll} 級搜牌，把主力升三星`);
  if (c.difficulty) tips.push(`難度 ${'●'.repeat(c.difficulty)}${'○'.repeat(Math.max(0, 3 - c.difficulty))}`);
  tips.push(`吃雞率 ${pctf(c.win)}`);
  tips.push(`樣本 ${fmtN(c.games)} 場`);
  return `<div class="comp-body">
    <div class="seg">${stages.map(([k, l]) => `<button type="button" data-act="stage" data-id="${c.id}" data-stage="${k}" class="${k === cur ? 'on' : ''}">${l}${k !== 'final' && c.boards[k].level ? ` <small>${c.boards[k].level} 級</small>` : ''}</button>`).join('')}</div>
    ${units.some(u => u.x && u.y) ? board(units)
      : `<p class="hint">OP.GG 沒有提供這個階段的站位${stages.length > 1 ? '，可以切到其他階段看' : ''}。這階段的英雄：${units.map(u => esc(cn(u.c))).join('、')}</p>`}
    ${withItems.length ? `<h4>裝備</h4><ul class="carry">${withItems.map(u => `<li><b>${esc(cn(u.c))}</b>${u.i.map(itemSpan).join('')}</li>`).join('')}</ul>` : ''}
    ${cur === 'final' && c.traits.length ? `<h4>羈絆</h4><div class="traits">${c.traits.map(t => `<span class="trait st-${t.style}">${esc(tn(t.t))} ${t.n}</span>`).join('')}</div>` : ''}
    <p class="tips">${tips.join('・')}</p>
  </div>`;
}

function compCard(c) {
  const open = state.open.has(c.id);
  const units = [...c.boards.final.units].sort((a, b) => (b.core - a.core) || ((a.p ?? 9) - (b.p ?? 9)));
  return `<article class="card comp ${open ? 'open' : ''}">
    <button type="button" class="comp-head" data-act="toggle" data-id="${c.id}" aria-expanded="${open}">
      <span class="tier t-${esc(c.tier)}">${esc(c.tier || '–')}</span>
      <span class="comp-title"><b>${esc(c.name)}</b>
        <span class="stats"><span class="${avgCls(c.avg)}">平均 ${avgTxt(c.avg)}</span>・前四 ${pctf(c.top4)}・出場 ${pick(c.pick)}</span></span>
      <span class="chev">▾</span>
    </button>
    <div class="chips">${units.map(u => `<span class="chip ${u.core ? 'core' : ''}">${esc(cn(u.c))}${u.s >= 3 ? '<i class="star">★3</i>' : ''}</span>`).join('')}</div>
    ${open ? compBody(c) : ''}
  </article>`;
}

function viewComps() {
  return `<p class="hint">依 OP.GG 評級排序（OP＞S＞A）。<b>平均名次</b>越小越好（1＝第一名）；<b>前四率</b>＝打進前四名的比例。點卡片看站位和裝備，金框是核心英雄。</p>
    <div class="comp-list">${D.comps.map(compCard).join('')}</div>`;
}

function champDetail(id) {
  const ch = D.champions[id];
  const minBest = Math.max(300, ch.games * 0.01);
  let rows = ch.builds.map(b => ({ items: b[0], n: b[1], avg: b[2], top4: b[3] }));
  if (state.champSort === 'best') rows = rows.filter(r => r.n >= minBest).sort((a, b) => a.avg - b.avg);
  else rows.sort((a, b) => b.n - a.n);
  const comps = D.comps.filter(c => c.boards.final.units.some(u => u.c === id));
  return `<div class="card detail">
    <div class="detail-head"><h2>${esc(cn(id))}</h2><span class="muted">共 ${fmtN(ch.games)} 場</span>
      <button type="button" class="ghost small" data-act="champ" data-id="">換英雄</button></div>
    <div class="seg">
      <button type="button" data-act="csort" data-v="common" class="${state.champSort === 'common' ? 'on' : ''}">最多人用</button>
      <button type="button" data-act="csort" data-v="best" class="${state.champSort === 'best' ? 'on' : ''}">名次最好</button>
    </div>
    <p class="hint">${state.champSort === 'best'
      ? `只比較出現至少 ${fmtN(Math.round(minBest))} 次的組合，避免場數太少、靠運氣的結果。`
      : '玩家最常做的三件裝備組合。'}</p>
    <ol class="builds">${rows.map(r => `<li><div class="its">${r.items.map(itemSpan).join('')}</div>
      <div class="nums"><span class="${avgCls(r.avg)}">平均 ${avgTxt(r.avg)}</span><span>前四 ${pctf(r.top4)}</span><span class="muted">${fmtN(r.n)} 場</span></div></li>`).join('')}</ol>
    ${comps.length ? `<h4 class="muted">出現在這些強勢陣容</h4><div class="in-comps">${comps.map(c => `<span class="chip">${esc(c.name)}</span>`).join('')}</div>` : ''}
  </div>`;
}

function champPanel() {
  if (state.champ && D.champions[state.champ]) return champDetail(state.champ);
  const list = Object.entries(D.champions).sort((a, b) => b[1].games - a[1].games);
  return `<input class="search" id="champQ" type="search" placeholder="搜尋英雄（例如：燼）" value="${esc(state.champQ)}">
    <p class="hint">依出場次數排序，點英雄看推薦裝備。</p>
    <div class="grid-picks" id="champGrid">${list.map(([id, ch]) => `<button type="button" class="pick" data-act="champ" data-id="${id}" data-name="${esc(cn(id))}">${esc(cn(id))}<small>${fmtN(ch.games)}</small></button>`).join('')}</div>`;
}

function itemDetail(id) {
  const it = D.items[id] || {};
  const rows = D.itemBest[id] || [];
  return `<div class="card detail">
    <div class="detail-head"><h2>${esc(inm(id))}</h2>
      <button type="button" class="ghost small" data-act="item" data-id="">換裝備</button></div>
    ${it.parts && it.parts.length ? `<p class="muted" style="margin:0">合成：${it.parts.map(esc).join(' ＋ ')}</p>` : ''}
    ${it.desc ? `<p class="desc">${esc(it.desc)}</p>` : ''}
    <h4 class="muted">最常帶這件的英雄</h4>
    <table class="rank"><thead><tr><th>英雄</th><th class="num">平均名次</th><th class="num">前四</th><th class="num">場數</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td>${esc(cn(r[0]))}</td><td class="num ${avgCls(r[2])}">${r[2].toFixed(2)}</td><td class="num">${pctf(r[3])}</td><td class="num muted">${fmtN(r[1])}</td></tr>`).join('')}</tbody></table>
  </div>`;
}

function itemPanel() {
  if (state.item && D.itemBest[state.item]) return itemDetail(state.item);
  const list = Object.keys(D.itemBest).filter(id => (D.items[id] || {}).cat === state.itemCat)
    .sort((a, b) => D.itemBest[b].reduce((s, r) => s + r[1], 0) - D.itemBest[a].reduce((s, r) => s + r[1], 0));
  return `<div class="seg">${ITEM_CATS.map(([k, l]) => `<button type="button" data-act="icat" data-v="${k}" class="${state.itemCat === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <input class="search" id="itemQ" type="search" placeholder="搜尋裝備" value="${esc(state.itemQ)}">
    <div class="grid-picks" id="itemGrid">${list.map(id => `<button type="button" class="pick" data-act="item" data-id="${id}" data-name="${esc(inm(id))}">${esc(inm(id))}</button>`).join('') || '<p class="empty">沒有資料</p>'}</div>`;
}

function viewItems() {
  return `<div class="seg wide">
      <button type="button" data-act="imode" data-v="champ" class="${state.itemMode === 'champ' ? 'on' : ''}">英雄怎麼出裝</button>
      <button type="button" data-act="imode" data-v="item" class="${state.itemMode === 'item' ? 'on' : ''}">這件裝備給誰</button>
    </div>` + (state.itemMode === 'champ' ? champPanel() : itemPanel());
}

function viewAugs() {
  const list = D.augments.filter(a => state.augTier === 'all' || a.tier === state.augTier);
  return `<div class="notice">海克斯<b>評分</b>（平均名次、前四率）還沒有：OP.GG 公開的資料只有名稱和效果。之後接上 Riot 官方資料，這裡會加上排名。</div>
    <div class="seg">${AUG_TIERS.map(([k, l]) => `<button type="button" data-act="atier" data-v="${k}" class="${state.augTier === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <input class="search" id="augQ" type="search" placeholder="搜尋海克斯名稱或效果" value="${esc(state.augQ)}">
    <div class="aug-list" id="augGrid">${list.map(a => `<article class="card aug" data-name="${esc(a.name + ' ' + a.desc)}">
      ${a.img ? `<img src="${esc(a.img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
      <div class="aug-main"><div class="aug-name">${esc(a.name)} <span class="atier ${esc(a.tier)}">${AUG_LABEL[a.tier] || esc(a.tier)}</span></div>
      <p class="desc">${esc(a.desc)}</p></div></article>`).join('')}</div>`;
}

/* ------------------------------------------------------------------------ *
 * render + events
 * ------------------------------------------------------------------------ */
function filterGrid(gridSel, q) {
  const grid = $(gridSel);
  if (!grid) return;
  const s = q.trim().toLowerCase();
  grid.querySelectorAll('[data-name]').forEach(el => {
    el.hidden = !!s && !el.dataset.name.toLowerCase().includes(s);
  });
}

function render() {
  const views = { comps: viewComps, items: viewItems, augs: viewAugs };
  $('#view').innerHTML = (views[state.tab] || viewComps)();
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === state.tab));
  if (state.tab === 'items') { filterGrid('#champGrid', state.champQ); filterGrid('#itemGrid', state.itemQ); }
  if (state.tab === 'augs') filterGrid('#augGrid', state.augQ);
}

function go(tab) {
  state.tab = TABS.some(t => t[0] === tab) ? tab : 'comps';
  render();
  window.scrollTo(0, 0);
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act], [data-tab]');
  if (!b) return;
  if (b.dataset.tab) { location.hash = b.dataset.tab; return; }
  const { act, id, v } = b.dataset;
  if (act === 'toggle') { state.open.has(id) ? state.open.delete(id) : state.open.add(id); }
  else if (act === 'stage') state.stage[id] = b.dataset.stage;
  else if (act === 'imode') state.itemMode = v;
  else if (act === 'champ') { state.champ = id || null; window.scrollTo(0, 0); }
  else if (act === 'csort') state.champSort = v;
  else if (act === 'icat') { state.itemCat = v; state.item = null; }
  else if (act === 'item') { state.item = id || null; window.scrollTo(0, 0); }
  else if (act === 'atier') state.augTier = v;
  render();
});

document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'champQ') { state.champQ = t.value; filterGrid('#champGrid', t.value); }
  if (t.id === 'itemQ') { state.itemQ = t.value; filterGrid('#itemGrid', t.value); }
  if (t.id === 'augQ') { state.augQ = t.value; filterGrid('#augGrid', t.value); }
});

window.addEventListener('hashchange', () => go(location.hash.slice(1)));

/* ------------------------------------------------------------------------ *
 * start
 * ------------------------------------------------------------------------ */
function showGate(msg = '') {
  $('#loading').hidden = true;
  $('#app').hidden = true;
  $('#gate').hidden = false;
  $('#gate-msg').textContent = msg;
}

function start() {
  $('#loading').hidden = true;
  $('#gate').hidden = true;
  $('#app').hidden = false;
  const m = D.meta;
  $('#meta').textContent = `版本 ${m.version || '–'}・資料時間 ${fmtTime(m.statTime)}・${fmtN(m.games)} 場`;
  const tabsHtml = TABS.map(([k, l, ico]) => `<button type="button" data-tab="${k}"><span class="ico">${ico}</span>${l}</button>`).join('');
  document.querySelectorAll('.tabs').forEach(n => { n.innerHTML = tabsHtml; });
  document.querySelectorAll('.tabs-top .ico').forEach(n => n.remove());
  go(location.hash.slice(1));
}

$('#gate-form').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#gate-btn');
  btn.disabled = true;
  $('#gate-msg').textContent = '解鎖中…';
  try {
    const lock = await getJSON('lock.json');
    let jwk;
    try { jwk = await unlockKey($('#pw').value, lock); }
    catch { $('#gate-msg').textContent = '密碼不對，請再試一次'; btn.disabled = false; return; }
    D = await openData(jwk);
    (($('#remember').checked) ? localStorage : sessionStorage).setItem(KEY_STORE, JSON.stringify(jwk));
    start();
  } catch (err) {
    $('#gate-msg').textContent = `讀取資料失敗：${err.message}`;
    btn.disabled = false;
  }
});

$('#logout').addEventListener('click', () => {
  localStorage.removeItem(KEY_STORE);
  sessionStorage.removeItem(KEY_STORE);
  D = null;
  $('#pw').value = '';
  showGate();
});

(async function boot() {
  if (!(window.crypto && crypto.subtle) || !('DecompressionStream' in window)) {
    showGate('這個瀏覽器太舊，請更新後再開（iPhone 需 iOS 16.4 以上）');
    $('#gate-btn').disabled = true;
    return;
  }
  const saved = localStorage.getItem(KEY_STORE) || sessionStorage.getItem(KEY_STORE);
  if (!saved) return showGate();
  try {
    D = await openData(JSON.parse(saved));
    start();
  } catch (err) {
    if (err && err.name === 'OperationError') {   // the lock was changed: ask for the password again
      localStorage.removeItem(KEY_STORE);
      sessionStorage.removeItem(KEY_STORE);
      showGate();
    } else {
      showGate(`讀取資料失敗：${err.message}（請檢查網路後重新整理）`);
    }
  }
})();
