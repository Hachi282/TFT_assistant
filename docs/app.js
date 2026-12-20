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
const IMG = (src, cls) => (src ? `<img class="${cls}" src="${esc(src)}" alt="" loading="lazy" decoding="async">` : '');
const itemIco = (id, cls = 'ii') => IMG((D.items[id] || {}).img, cls);
const itemSpan = id => `<span class="item">${itemIco(id)}${esc(inm(id))}</span>`;
const cinfo = id => (D.champInfo && D.champInfo[id]) || {};
const champIco = (id, extra = '') => IMG(cinfo(id).img, `ci c${cinfo(id).cost || 0} ${extra}`);
let NAME_INFO = {};          // display name -> {cost, img}; the recommend page works with names
const nameIco = n => IMG((NAME_INFO[n] || {}).img, `ci c${(NAME_INFO[n] || {}).cost || 0}`);

const TABS = [['rec', '推薦', '◎'], ['comps', '陣容', '♟'], ['items', '裝備', '⚔'], ['augs', '海克斯', '✦']];
const ITEM_CATS = [['core', '成裝'], ['emblem', '徽章'], ['artifact', '神器']];
const AUG_TIERS = [['all', '全部'], ['prism', '稜彩'], ['gold', '黃金'], ['silver', '白銀']];
const AUG_LABEL = { prism: '稜彩', gold: '黃金', silver: '白銀' };

const state = {
  tab: 'rec', open: new Set(), stage: {}, recOpen: new Set(), compSrc: 'tfta', compStyle: 'all', recMore: false,
  augStage: 'All',
  showAllChamps: false, doneOpen: false, myQ: '', doneQ: '', costTab: 'all',
  itemMode: 'champ', champ: null, champSort: 'common', champQ: '',
  item: null, itemCat: 'core', itemQ: '',
  augTier: 'all', augQ: '',
};

/* ------------------------------------------------------------------------ *
 * views
 * ------------------------------------------------------------------------ */
const isT = c => c.src === 'tfta';
const TIER_TXT = t => (t === 'X' ? '看情況' : (t || '–'));
const EXPERT_STRENGTH = { S: 0.95, A: 0.85, B: 0.65, C: 0.45, X: 0.35 };
const OPGG_STRENGTH = { OP: 0.95, S: 0.85, A: 0.7, B: 0.55, C: 0.4 };
let AUG_BY_ID = {};
const augChip = id => {
  const a = AUG_BY_ID[id];
  return a ? `<span class="mini">${IMG(a.img, 'ai')}${esc(a.name)}</span>` : '';
};
const srcTag = c => `<span class="src ${esc(c.src)}">${isT(c) ? 'TFT Academy 專家' : 'OP.GG 數據'}</span>`;
function statsLine(c) {
  if (!isT(c)) return `<span class="${avgCls(c.avg)}">平均 ${avgTxt(c.avg)}</span>・前四 ${pctf(c.top4)}・出場 ${pick(c.pick)}`;
  return [c.style ? `<b class="style ${c.reroll ? 'reroll' : ''}">${esc(c.style)}</b>` : '', c.difficulty ? `難度 ${esc(c.difficulty)}` : ''].filter(Boolean).join('・');
}
const noPosBoard = (c, units) => `<p class="hint" style="margin:0">${isT(c) ? 'TFT Academy 的前期只列英雄，沒有站位：' : 'OP.GG 沒有提供這個階段的站位：'}</p>
  <div class="chips sel">${units.map(u => `<span class="mini">${champIco(u.c)}${esc(cn(u.c))}${u.s >= 2 ? `<i class="star">${u.s}星</i>` : ''}</span>`).join('')}</div>`;

function board(units) {
  const at = {};
  units.forEach(u => { if (u.x && u.y) at[`${u.y},${u.x}`] = u; });
  let rows = '';
  for (let y = 4; y >= 1; y--) {           // y = 4 is the front row: draw it on top
    let cells = '';
    for (let x = 1; x <= 7; x++) {
      const u = at[`${y},${x}`];
      cells += u
        ? `<div class="hex has c${cinfo(u.c).cost || 0}" title="${esc(cn(u.c))}">${IMG(cinfo(u.c).img, 'hex-img')}`
          + `<span class="top-mark">${u.s >= 3 ? '<b>3★</b>' : ''}${'●'.repeat(u.i.length)}</span>`
          + `<span class="n ${u.core ? 'core-n' : ''}">${esc(short(cn(u.c)))}</span></div>`
        : '<div class="hex"></div>';
    }
    rows += `<div class="hrow ${y % 2 === 1 ? 'shift' : ''}">${cells}</div>`;
  }
  return `<div class="board">${rows}</div><p class="board-note">上方是前排（靠近敵人）・外框顏色＝費用・<b class="gold">金字</b>＝核心英雄・● 裝備數・3★＝要升三星</p>`;
}

// which components to grab at the carousel (選秀): the main carry's items count most
function compNeeds(c) {
  const units = c.boards.final.units.filter(u => u.i.length);
  const main = units.filter(u => u.core).sort((a, b) => (a.p ?? 9) - (b.p ?? 9))[0] || null;
  const add = (tally, u, w) => u.i.forEach(i => ((D.items[i] || {}).parts || []).forEach(part => {
    tally[part] = tally[part] || { n: 0, w: 0 };
    tally[part].n += 1;
    tally[part].w += w;
  }));
  const all = {}, mine = {};
  units.forEach(u => add(all, u, u === main ? 3 : u.core ? 2 : 1));
  if (main) add(mine, main, 1);
  const order = t => Object.entries(t).sort((a, b) => b[1].w - a[1].w || b[1].n - a[1].n);
  return { main, all: order(all), mine: order(mine) };
}
const needChip = ([id, t], k) => `<span class="need">${k != null ? `<i class="need-rank">${k + 1}</i>` : ''}${itemIco(id)}<span>${esc(inm(id))}</span><b>×${t.n}</b></span>`;

function needsBlock(c) {
  const nd = compNeeds(c);
  if (!nd.all.length) return '';
  return `<h4>選秀／散件優先順序</h4>
    ${nd.main ? `<div class="need-line"><span class="need-label">主C ${champIco(nd.main.c)}${esc(cn(nd.main.c))}</span><div class="need-list">${nd.mine.map(x => needChip(x)).join('')}</div></div>` : ''}
    <div class="need-line"><span class="need-label">整個陣容</span><div class="need-list">${nd.all.map((x, k) => needChip(x, k)).join('')}</div></div>
    <p class="tips">選秀時先拿排前面的。「×數字」＝做齊這套成裝總共要幾個；排序時主C 的裝備最優先，其次是其他核心英雄。</p>`;
}

// TFT Academy's stage tips: Chinese when translated, the English original one tap away
function guideTips(c) {
  const rows = c.tips.map(t => [`${(t.stage || '').replace('Stage', '第')}${t.stage ? ' 階段' : ''}`, t.zh, t.tip]);
  if (c.augmentsTip) rows.push(['補充', c.augmentsTipZh, c.augmentsTip]);
  const anyZh = rows.some(r => r[1]);
  return `<h4>打法說明${anyZh ? '' : '（TFT Academy 原文）'}</h4><ul class="guide-tips">${rows.map(([stage, zh, en]) => `<li><b>${esc(stage)}</b>`
    + (zh ? `${esc(zh)}<details class="orig"><summary>原文</summary>${esc(en)}</details>` : esc(en)) + '</li>').join('')}</ul>`
    + (anyZh ? '<p class="tips">中文由 AI（Claude）翻譯，可能有小錯；不確定時點「原文」看英文。</p>' : '');
}

function compBody(c, first = 'final') {
  const stages = [['early', '前期'], ['middle', '中期'], ['final', '成形']].filter(([k]) => c.boards[k]);
  const cur = c.boards[state.stage[c.id]] ? state.stage[c.id] : (c.boards[first] ? first : 'final');
  const locked = [...new Set(c.boards.final.units.map(u => u.c))].filter(id => cinfo(id).unlock);
  const units = c.boards[cur].units;
  const withItems = units.filter(u => u.i.length)
    .sort((a, b) => (b.core - a.core) || ((a.p ?? 9) - (b.p ?? 9)));
  const tips = [];
  if (!isT(c)) {
    if (c.reroll) tips.push(`在 ${c.reroll} 級搜牌，把主力升三星`);
    if (c.difficulty) tips.push(`難度 ${'●'.repeat(c.difficulty)}${'○'.repeat(Math.max(0, 3 - c.difficulty))}`);
    tips.push(`吃雞率 ${pctf(c.win)}`);
    tips.push(`樣本 ${fmtN(c.games)} 場`);
  }
  return `<div class="comp-body">
    <div class="seg">${stages.map(([k, l]) => `<button type="button" data-act="stage" data-id="${c.id}" data-stage="${k}" class="${k === cur ? 'on' : ''}">${l}${k !== 'final' && c.boards[k].level ? ` <small>${c.boards[k].level} 級</small>` : ''}</button>`).join('')}</div>
    ${units.some(u => u.x && u.y) ? board(units) : noPosBoard(c, units)}
    ${withItems.length ? `<h4>裝備</h4><ul class="carry">${withItems.map(u => `<li><span class="who">${champIco(u.c)}${esc(cn(u.c))}</span>${u.i.map(itemSpan).join('')}</li>`).join('')}</ul>` : ''}
    ${needsBlock(c)}
    ${isT(c) && c.carousel && c.carousel.length ? `<div class="need-line"><span class="need-label">專家的選秀建議</span><div class="need-list">${c.carousel.map(itemSpan).join('')}</div></div>` : ''}
    ${isT(c) && c.levelUp && c.levelUp.length ? `<div class="need-line"><span class="need-label">升到 9 級再加</span><div class="need-list">${c.levelUp.map(id => `<span class="mini">${champIco(id)}${esc(cn(id))}</span>`).join('')}</div></div>` : ''}
    ${isT(c) && c.augments && c.augments.length ? `<h4>推薦海克斯</h4><div class="chips sel">${c.augments.map(augChip).join('')}</div>` : ''}
    ${locked.length ? `<h4>需要解鎖的英雄</h4><ul class="unlocks">${locked.map(id => `<li>${champIco(id)}<b>${esc(cn(id))}</b>：${esc(cinfo(id).unlock)}</li>`).join('')}</ul>` : ''}
    ${cur === 'final' && c.traits.length ? `<h4>羈絆</h4><div class="traits">${c.traits.map(t => `<span class="trait st-${t.style}">${esc(tn(t.t))} ${t.n}</span>`).join('')}</div>` : ''}
    ${isT(c) && c.tips && c.tips.length ? guideTips(c) : ''}
    ${tips.length ? `<p class="tips">${tips.join('・')}</p>` : ''}
    ${isT(c) && c.url ? `<p class="tips"><a href="${esc(c.url)}" target="_blank" rel="noopener">到 TFT Academy 看這套的完整說明 ↗</a></p>` : ''}
  </div>`;
}

function needsMini(c) {
  const top = compNeeds(c).all.slice(0, 5);
  if (!top.length) return '';
  return `<div class="need-mini-row"><span class="need-label">選秀優先</span>${top.map(([id, t]) => `<span class="need-mini" title="${esc(inm(id))}">${itemIco(id)}<b>${t.n}</b></span>`).join('<i class="gt">›</i>')}</div>`;
}

function compCard(c) {
  const open = state.open.has(c.id);
  const units = [...c.boards.final.units].sort((a, b) => (b.core - a.core) || ((a.p ?? 9) - (b.p ?? 9)));
  return `<article class="card comp ${open ? 'open' : ''}">
    <button type="button" class="comp-head" data-act="toggle" data-id="${c.id}" aria-expanded="${open}">
      <span class="tier t-${esc(c.tier)}">${esc(TIER_TXT(c.tier))}</span>
      <span class="comp-title"><b>${esc(c.name)}</b>
        <span class="stats">${statsLine(c)} ${srcTag(c)}</span></span>
      <span class="chev">▾</span>
    </button>
    <div class="chips">${units.map(u => `<span class="chip champ ${u.core ? 'core' : ''}">${champIco(u.c)}${esc(cn(u.c))}${lockMark(cinfo(u.c))}${u.s >= 3 ? '<i class="star">3星</i>' : ''}</span>`).join('')}</div>
    ${open ? compBody(c) : needsMini(c)}
  </article>`;
}

const COMP_SRC = [['tfta', 'TFT Academy 專家'], ['opgg', 'OP.GG 數據'], ['all', '全部']];
const COMP_STYLE = [['all', '全部類型'], ['reroll', 'Reroll'], ['速 8', '速 8'], ['速 9', '速 9']];
function viewComps() {
  const list = D.comps.filter(c => (state.compSrc === 'all' || c.src === state.compSrc)
    && (state.compStyle === 'all' || (state.compStyle === 'reroll' ? c.reroll === true && isT(c) : c.style === state.compStyle)));
  const n = k => D.comps.filter(c => c.src === k).length;
  const hint = state.compSrc === 'opgg'
    ? 'OP.GG 依實際對局數據評級（OP＞S＞A）。<b>平均名次</b>越小越好（1＝第一名）；<b>前四率</b>＝打進前四名的比例。'
    : 'TFT Academy 由職業選手 Frodan、Dishsoap 評級（A＞B＞C，「看情況」＝特定條件才玩），是專家判斷，不是勝率。<b>Reroll</b>＝在低等級一直刷新商店，把便宜英雄升三星的打法，前期就有戰力。';
  return `<div class="seg">${COMP_SRC.map(([k, l]) => `<button type="button" data-act="csrc" data-v="${k}" class="${state.compSrc === k ? 'on' : ''}">${l}${k !== 'all' ? ` <small>${n(k)}</small>` : ''}</button>`).join('')}</div>
    ${state.compSrc !== 'opgg' ? `<div class="seg">${COMP_STYLE.map(([k, l]) => `<button type="button" data-act="cstyle" data-v="${k}" class="${state.compStyle === k ? 'on' : ''}">${l}</button>`).join('')}</div>` : ''}
    <p class="hint">${hint} 金框是核心英雄；「選秀優先」是這套最需要的散件（數字＝總共要幾個）。點卡片看站位、裝備和打法。</p>
    <div class="comp-list">${list.map(compCard).join('') || '<p class="empty">沒有符合的陣容</p>'}</div>`;
}

function champMeta(id) {
  const inf = cinfo(id);
  const bits = [inf.cost ? `${inf.cost} 費` : '', inf.role || ''].filter(Boolean);
  const tr = (inf.traits || []).map(t => (D.traitInfo || {})[t]).filter(Boolean);
  if (!bits.length && !tr.length && !inf.unlock) return '';
  return `<div class="champ-meta">${bits.map(b => `<span class="meta-pill">${esc(b)}</span>`).join('')}`
    + `${tr.map(t => `<span class="meta-pill trait-pill">${IMG(t.img, 'ti')}${esc(t.name)}</span>`).join('')}</div>`
    + `${inf.unlock ? `<p class="unlock-box">🔒 解鎖條件：${esc(inf.unlock)}</p>` : ''}`;
}

function champDetail(id) {
  const ch = D.champions[id];
  const minBest = Math.max(300, ch.games * 0.01);
  let rows = ch.builds.map(b => ({ items: b[0], n: b[1], avg: b[2], top4: b[3] }));
  if (state.champSort === 'best') rows = rows.filter(r => r.n >= minBest).sort((a, b) => a.avg - b.avg);
  else rows.sort((a, b) => b.n - a.n);
  const comps = D.comps.filter(c => c.boards.final.units.some(u => u.c === id));
  return `<div class="card detail">
    <div class="detail-head">${champIco(id, 'big-img')}<h2>${esc(cn(id))}</h2><span class="muted">共 ${fmtN(ch.games)} 場</span>
      <button type="button" class="close-x" data-act="champ" data-id="" aria-label="關閉，換一隻英雄" title="關閉">✕</button></div>
    ${champMeta(id)}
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
    <div class="grid-picks" id="champGrid">${list.map(([id, ch]) => `<button type="button" class="pick" data-act="champ" data-id="${id}" data-name="${esc(cn(id))}">${champIco(id)}${esc(cn(id))}${lockMark(cinfo(id))}<small>${fmtN(ch.games)}</small></button>`).join('')}</div>`;
}

function itemDetail(id) {
  const it = D.items[id] || {};
  const rows = D.itemBest[id] || [];
  return `<div class="card detail">
    <div class="detail-head">${itemIco(id, 'ii big-img')}<h2>${esc(inm(id))}</h2>
      <button type="button" class="close-x" data-act="item" data-id="" aria-label="關閉，換一件裝備" title="關閉">✕</button></div>
    ${it.recipe && it.recipe.length ? `<p class="muted" style="margin:0">合成：${it.recipe.map(esc).join(' ＋ ')}</p>` : ''}
    ${it.desc ? `<p class="desc">${esc(it.desc)}</p>` : ''}
    <h4 class="muted">最常帶這件的英雄</h4>
    <table class="rank"><thead><tr><th>英雄</th><th class="num">平均名次</th><th class="num">前四</th><th class="num">場數</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td><span class="who">${champIco(r[0])}${esc(cn(r[0]))}</span></td><td class="num ${avgCls(r[2])}">${r[2].toFixed(2)}</td><td class="num">${pctf(r[3])}</td><td class="num muted">${fmtN(r[1])}</td></tr>`).join('')}</tbody></table>
  </div>`;
}

function itemPanel() {
  if (state.item && D.itemBest[state.item]) return itemDetail(state.item);
  const list = Object.keys(D.itemBest).filter(id => (D.items[id] || {}).cat === state.itemCat)
    .sort((a, b) => D.itemBest[b].reduce((s, r) => s + r[1], 0) - D.itemBest[a].reduce((s, r) => s + r[1], 0));
  return `<div class="seg">${ITEM_CATS.map(([k, l]) => `<button type="button" data-act="icat" data-v="${k}" class="${state.itemCat === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <input class="search" id="itemQ" type="search" placeholder="搜尋裝備" value="${esc(state.itemQ)}">
    <div class="grid-picks" id="itemGrid">${list.map(id => `<button type="button" class="pick" data-act="item" data-id="${id}" data-name="${esc(inm(id))}">${itemIco(id)}${esc(inm(id))}</button>`).join('') || '<p class="empty">沒有資料</p>'}</div>`;
}

function viewItems() {
  return `<div class="seg wide">
      <button type="button" data-act="imode" data-v="champ" class="${state.itemMode === 'champ' ? 'on' : ''}">英雄怎麼出裝</button>
      <button type="button" data-act="imode" data-v="item" class="${state.itemMode === 'item' ? 'on' : ''}">這件裝備給誰</button>
    </div>` + (state.itemMode === 'champ' ? champPanel() : itemPanel());
}

const AUG_STAGES = [['All', '全部階段'], ['2-1', '2-1 拿'], ['3-2', '3-2 拿'], ['4-2', '4-2 拿']];
const EXP_ORDER = { S: 0, A: 1, B: 2, C: 3 };
function viewAugs() {
  const st = state.augStage;
  const list = D.augments.filter(a => state.augTier === 'all' || a.tier === state.augTier)
    .map(a => ({ a, t: (a.expert || {})[st] || null }))
    .sort((x, y) => (EXP_ORDER[x.t] ?? 9) - (EXP_ORDER[y.t] ?? 9) || x.a.name.localeCompare(y.a.name, 'zh-Hant'));
  const rated = list.filter(x => x.t).length;
  return `<div class="notice">評級來自 <b>TFT Academy 專家</b>（S＞A＞B＞C），是專家判斷，不是勝率。可以切換在 2-1、3-2、4-2 拿到時的評級；「未評級」是專家沒有列入的海克斯。</div>
    <div class="seg">${AUG_STAGES.map(([k, l]) => `<button type="button" data-act="astage" data-v="${k}" class="${st === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="seg">${AUG_TIERS.map(([k, l]) => `<button type="button" data-act="atier" data-v="${k}" class="${state.augTier === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <input class="search" id="augQ" type="search" placeholder="搜尋海克斯名稱或效果" value="${esc(state.augQ)}">
    <p class="hint">這一頁有評級的：${rated} 個</p>
    <div class="aug-list" id="augGrid">${list.map(({ a, t }) => `<article class="card aug" data-name="${esc(a.name + ' ' + a.desc)}">
      ${a.img ? `<img src="${esc(a.img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
      <div class="aug-main"><div class="aug-name">${t ? `<span class="xt x-${esc(t)}">${esc(t)}</span>` : '<span class="xt none">未評級</span>'}${esc(a.name)} <span class="atier ${esc(a.tier)}">${AUG_LABEL[a.tier] || esc(a.tier)}</span></div>
      <p class="desc">${esc(a.desc)}</p></div></article>`).join('')}</div>`;
}

/* ------------------------------------------------------------------------ *
 * recommend: "this is what I have — what can I play?"
 * ------------------------------------------------------------------------ */
const MY_STORE = 'tftg.my.v1';
// components {id: count}, built items [id], champion names, game stage
let my = { comp: {}, done: [], champs: [], stage: 'early', reroll: true };
try {
  const m = JSON.parse(localStorage.getItem(MY_STORE));
  if (m && m.comp) my = { comp: m.comp, done: m.done || [], champs: m.champs || [], stage: m.stage || 'early', reroll: m.reroll !== false };
} catch { /* start empty */ }
const saveMy = () => localStorage.setItem(MY_STORE, JSON.stringify(my));
const nComp = () => Object.values(my.comp).reduce((s, n) => s + n, 0);

const STAGES = [['early', '前期', '4～6 級'], ['mid', '中期', '7 級'], ['late', '後期', '8 級以上']];
const STAGE_BOARD = { early: 'early', mid: 'middle', late: 'final' };
const STAGE_NAME = { early: '前期', middle: '中期', final: '成形' };
const COSTS = [['all', '常用'], ['1', '1 費'], ['2', '2 費'], ['3', '3 費'], ['4', '4 費'], ['5', '5 費']];

// champions are matched by display name: OP.GG uses two ids for a few champions
let CHAMP_POP = [];          // [name, games] most played first (only champions you can buy)
let POP = {};
function prepareRecommend() {
  const ids = [...new Set([...(D.pool || []), ...Object.keys(D.champNames)])];
  POP = {};
  ids.forEach(id => { POP[cn(id)] = POP[cn(id)] || 0; });
  Object.entries(D.champions).forEach(([id, ch]) => { POP[cn(id)] = (POP[cn(id)] || 0) + ch.games; });
  NAME_INFO = {};
  ids.forEach(id => {   // keep the id that has the official info (traits, picture)
    const n = cn(id), cur = NAME_INFO[n], inf = cinfo(id);
    if (!cur || (!cur.traits && inf.traits) || (!cur.img && inf.img)) NAME_INFO[n] = inf;
  });
  CHAMP_POP = Object.entries(POP).filter(([n]) => (NAME_INFO[n] || {}).cost).sort((a, b) => b[1] - a[1]);
  // drop picks that no longer exist after a data update (e.g. a new set)
  my.champs = my.champs.filter(n => n in POP);
  my.done = my.done.filter(id => D.items[id]);
  Object.keys(my.comp).forEach(id => { if (!D.components.includes(id) || !my.comp[id]) delete my.comp[id]; });
  if (!STAGE_BOARD[my.stage]) my.stage = 'early';
}

const tinfo = t => (D.traitInfo || {})[t] || null;
const ntraits = n => (NAME_INFO[n] || {}).traits || [];
const ncost = n => (NAME_INFO[n] || {}).cost || 0;
const traitTxt = n => ntraits(n).map(t => (tinfo(t) || {}).name).filter(Boolean).join('・');
const traitIco = t => IMG((tinfo(t) || {}).img, 'ti');
const lockMark = info => (info && info.unlock ? '<i class="lock" title="需要解鎖">🔒</i>' : '');

function planItems(c) {
  const wants = [];
  [...c.boards.final.units].sort((a, b) => (b.core - a.core) || ((a.p ?? 9) - (b.p ?? 9)))
    .forEach(u => u.i.forEach(item => wants.push({ item, champ: u.c, core: u.core })));
  // 1) built items the player already holds
  const doneLeft = [...my.done];
  const have = [], rest = [];
  wants.forEach(w => {
    const k = doneLeft.indexOf(w.item);
    if (k >= 0) { doneLeft.splice(k, 1); have.push(w); } else rest.push(w);
  });
  // 2) the largest set of wanted items the components can build (small exhaustive search)
  const pool = { ...my.comp };
  const cand = rest.filter(w => (D.items[w.item] || {}).parts && D.items[w.item].parts.length === 2).slice(0, 14);
  let best = { built: [], score: -1 };
  (function dfs(i, built) {
    const score = built.length * 10 + built.filter(w => w.core).length;
    if (i === cand.length) { if (score > best.score) best = { built: [...built], score }; return; }
    if ((built.length + cand.length - i) * 11 <= best.score) return;   // cannot beat the best any more
    const [a, b] = D.items[cand[i].item].parts;
    const ok = a === b ? (pool[a] || 0) >= 2 : (pool[a] || 0) >= 1 && (pool[b] || 0) >= 1;
    if (ok) {
      pool[a]--; pool[b]--; built.push(cand[i]);
      dfs(i + 1, built);
      built.pop(); pool[a]++; pool[b]++;
    }
    dfs(i + 1, built);
  })(0, []);
  best.built.forEach(w => { const [a, b] = D.items[w.item].parts; pool[a]--; pool[b]--; });
  // 3) leftover components that are half of something this comp wants
  const builtSet = new Set(best.built);
  const half = [];
  rest.filter(w => !builtSet.has(w)).forEach(w => {
    const parts = (D.items[w.item] || {}).parts || [];
    if (parts.length !== 2) return;
    const [a, b] = parts;
    if ((pool[a] || 0) > 0) { pool[a]--; half.push({ ...w, need: b }); }
    else if ((pool[b] || 0) > 0) { pool[b]--; half.push({ ...w, need: a }); }
  });
  const unused = Object.entries(pool).filter(([, n]) => n > 0);
  const material = nComp() + 2 * my.done.length;
  // an item you can build right now is worth more than a half-finished one
  const useful = 2 * best.built.length + 2 * have.length + 0.6 * half.length;
  return { have, built: best.built, half, unused, itemScore: material ? useful / material : null };
}

// how much each board counts, by the stage you are in
const STAGE_W = {
  early: { early: 3, middle: 2, final: 1, core: 1 },
  mid: { early: 1, middle: 3, final: 2, core: 2 },
  late: { early: 0.5, middle: 1, final: 2, core: 3 },
};
function unitFit(c) {
  const w = STAGE_W[my.stage] || STAGE_W.early;
  const top = Math.max(...Object.values(w));
  const weight = {};
  const put = (n, v) => { weight[n] = Math.max(weight[n] || 0, v); };
  ['early', 'middle'].forEach(k => (c.boards[k] ? c.boards[k].units : []).forEach(u => put(cn(u.c), w[k])));
  c.boards.final.units.forEach(u => put(cn(u.c), u.core ? Math.max(w.final, w.core) : w.final));
  const active = new Set(c.traits.map(t => t.t));
  const hits = my.champs.filter(n => weight[n]);
  // not in this comp, but shares one of its traits: fine to hold while moving into it
  const kin = my.champs.filter(n => !weight[n] && ntraits(n).some(t => active.has(t)))
    .map(n => ({ n, t: ntraits(n).find(t => active.has(t)) }));
  const sum = hits.reduce((s, n) => s + weight[n], 0) + kin.length * 0.4 * top;
  return {
    hits, kin, weight, top, finalSize: new Set(c.boards.final.units.map(u => cn(u.c))).size,
    unitScore: my.champs.length ? sum / (top * my.champs.length) : null,
  };
}

function recommend() {
  return D.comps.map(c => {
    const it = planItems(c);
    const un = unitFit(c);
    // OP.GG's averages became whole-family averages on 12/20, so both sources compare by tier
    const strength = isT(c) ? (EXPERT_STRENGTH[c.tier] ?? 0.4) : (OPGG_STRENGTH[c.tier] ?? 0.4);
    const parts = [[0.2, strength]];
    if (it.itemScore != null) parts.push([0.45, it.itemScore]);
    if (un.unitScore != null) parts.push([0.35, un.unitScore]);
    let score = parts.reduce((s, [w, v]) => s + w * v, 0) / parts.reduce((s, [w]) => s + w, 0);
    if (my.reroll && c.reroll === true && isT(c)) score = Math.min(1, score + 0.08);   // you prefer reroll comps
    return { c, it, un, score };
  }).sort((a, b) => b.score - a.score);
}

// which traits the champions you hold are building towards (works for any champion,
// not only the ones in the 10 OP.GG comps)
function traitDirections() {
  const have = {};
  my.champs.forEach(n => ntraits(n).forEach(t => { (have[t] = have[t] || []).push(n); }));
  return Object.entries(have).map(([t, names]) => {
    const ti = tinfo(t);
    if (!ti || ti.kind === 'unique') return null;
    const n = names.length, lv = ti.levels || [];
    const next = lv.find(l => l > n) || null;
    const active = lv.filter(l => l <= n).pop() || null;
    const add = CHAMP_POP.map(([nm]) => nm).filter(nm => !my.champs.includes(nm) && ntraits(nm).includes(t))
      .sort((a, b) => ncost(a) - ncost(b) || POP[b] - POP[a]);
    const rank = c => (my.reroll && c.reroll === true ? 10 : 0) + (isT(c) ? EXPERT_STRENGTH[c.tier] || 0 : 0.9);
    const comps = D.comps.filter(c => c.traits.some(x => x.t === t && x.style >= 1)).sort((a, b) => rank(b) - rank(a));
    const close = next ? n / next : 1;
    return { t, ti, names, n, lv, next, active, add, comps, score: n * 2 + close + (comps.length ? 0.5 : 0) };
  }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 6);
}

const nameChip = (n, cls = '') => `<span class="mini ${cls}">${nameIco(n)}${esc(n)}</span>`;

function dirCard(r) {
  let status;
  if (r.ti.kind === 'stars') status = `${r.n} 隻（這個羈絆看星級合計：${r.lv.join('／')}）`;
  else if (!r.lv.length) status = `${r.n} 隻`;
  else if (!r.next) status = `已達最高 ${r.active}`;
  else if (r.active) status = `已啟動 ${r.active}，再 ${r.next - r.n} 隻到 ${r.next}`;
  else status = `再 ${r.next - r.n} 隻就啟動`;
  return `<div class="card dir">
    <div class="dir-head">${traitIco(r.t)}<b>${esc(r.ti.name)}</b>
      ${r.ti.kind === 'count' && r.lv.length ? `<span class="lvs">${r.lv.map(l => `<i class="${l <= r.n ? 'on' : ''}">${l}</i>`).join('')}</span>` : ''}
      <span class="dir-status">${status}</span></div>
    <div class="dir-line"><span class="need-label">你有</span>${r.names.map(n => nameChip(n, 'have')).join('')}</div>
    ${r.add.length ? `<div class="dir-line"><span class="need-label">可以補</span>${r.add.slice(0, 8).map(n => nameChip(n)).join('')}</div>` : ''}
    ${r.comps.length ? `<div class="dir-line"><span class="need-label">相關陣容</span>${r.comps.slice(0, 4).map(c => `<span class="mini"><i class="tier-mini t-${esc(c.tier)}">${esc(TIER_TXT(c.tier))}</i>${esc(c.name)}${c.reroll === true ? '<i class="star">Reroll</i>' : ''}</span>`).join('')}${r.comps.length > 4 ? `<span class="muted">等 ${r.comps.length} 套</span>` : ''}</div>` : ''}
  </div>`;
}

const partsTxt = id => ((D.items[id] || {}).recipe || []).join('＋');
const wantTxt = w => `${itemSpan(w.item)}<span class="to">→ ${champIco(w.champ)}${esc(cn(w.champ))}</span>`;

function recCard(r, rank) {
  const { c, it, un } = r;
  const open = state.recOpen.has(c.id);
  const sKey = c.boards[STAGE_BOARD[my.stage]] ? STAGE_BOARD[my.stage] : 'final';
  const sb = c.boards[sKey];
  const why = [];
  const want = STAGE_BOARD[my.stage];
  const label = sKey === want
    ? `${STAGE_NAME[sKey]}${sb.level && sKey !== 'final' ? ` ${sb.level} 級` : ''}先放：`
    : `${isT(c) ? 'TFT Academy' : 'OP.GG'} 沒給這套的${STAGE_NAME[want]}盤面，成形是：`;
  why.push(`<li><span class="ok-mark">▦</span>${label}${sb.units.map(u => nameChip(cn(u.c), my.champs.includes(cn(u.c)) ? 'have' : '')).join('')}</li>`);
  if (isT(c) && c.main && sKey !== 'final') {
    why.push(`<li><span class="ok-mark">➜</span>之後轉：主C ${champIco(c.main)}<b>${esc(cn(c.main))}</b>${c.style ? `<span class="muted">（${esc(c.style)}）</span>` : ''}</li>`);
  }
  if (un.hits.length) {
    why.push(`<li><span class="ok-mark">✔</span>你有 ${un.hits.map(n => nameChip(n, 'have')).join('')}<span class="muted">（成形 ${un.finalSize} 隻）</span></li>`);
  }
  if (un.kin.length) {
    why.push(`<li><span class="half-mark">≈</span>同羈絆，可以先放著過渡：${un.kin.map(k => `${nameChip(k.n)}<span class="muted">（${esc((tinfo(k.t) || {}).name || '')}）</span>`).join('')}</li>`);
  }
  if (!un.hits.length && !un.kin.length && my.champs.length) {
    why.push('<li><span class="no-mark">✘</span>你手上的英雄這套都用不到</li>');
  }
  it.have.forEach(w => why.push(`<li><span class="ok-mark">✔</span>已有 ${wantTxt(w)}</li>`));
  it.built.forEach(w => why.push(`<li><span class="ok-mark">⚒</span>可以做 ${wantTxt(w)} <span class="muted nowrap">（${esc(partsTxt(w.item))}）</span></li>`));
  it.half.slice(0, 3).forEach(w => why.push(`<li><span class="half-mark">◐</span>差一個 ${itemIco(w.need)}<b>${esc(inm(w.need))}</b> 就能做 ${wantTxt(w)}</li>`));
  if (it.unused.length) {
    why.push(`<li><span class="no-mark">✘</span>這套用不到：${it.unused.map(([id, n]) => `${itemIco(id)}${esc(inm(id))}${n > 1 ? `×${n}` : ''}`).join(' ')}</li>`);
  }
  return `<article class="card rec ${open ? 'open' : ''}">
    <button type="button" class="comp-head" data-act="rtoggle" data-id="${c.id}" aria-expanded="${open}">
      <span class="rank">${rank}</span>
      <span class="tier t-${esc(c.tier)}">${esc(TIER_TXT(c.tier))}</span>
      <span class="comp-title"><b>${esc(c.name)}</b>
        <span class="stats">${statsLine(c)} ${srcTag(c)}</span>
        <span class="fit"><span class="fit-bar"><i style="width:${Math.round(r.score * 100)}%"></i></span>契合 ${Math.round(r.score * 100)}</span></span>
      <span class="chev">▾</span>
    </button>
    <ul class="why">${why.join('')}</ul>
    ${open ? compBody(c, sKey) : ''}
  </article>`;
}

function craftable() {
  // completed items the held components can make, with the champions that do best with them
  const ids = Object.keys(my.comp).filter(id => my.comp[id] > 0);
  const out = [];
  Object.entries(D.items).forEach(([id, it]) => {
    if (!it.parts || it.parts.length !== 2 || !['core', 'emblem'].includes(it.cat)) return;
    const [a, b] = it.parts;
    const ok = a === b ? (my.comp[a] || 0) >= 2 : ids.includes(a) && ids.includes(b);
    if (!ok) return;
    const rows = (D.itemBest[id] || []).slice().sort((x, y) => x[2] - y[2]);
    if (!rows.length) return;
    const mine = rows.filter(r => my.champs.includes(cn(r[0])));
    out.push({ id, rows: [...mine, ...rows.filter(r => !mine.includes(r))].slice(0, 4), best: rows[0][2] });
  });
  return out.sort((a, b) => a.best - b.best).slice(0, 10);
}

function champPick(n, k) {
  const inf = NAME_INFO[n] || {};
  const sub = [inf.role, traitTxt(n)].filter(Boolean).join('・');
  return `<button type="button" class="pick cp ${my.champs.includes(n) ? 'on' : ''}" data-act="hplus" data-name="${esc(n)}"`
    + ` data-search="${esc(`${n} ${sub}`)}" data-rank="${k}" data-cost="${inf.cost || 0}">${nameIco(n)}`
    + `<span class="cp-t"><span class="cp-n">${esc(n)}${lockMark(inf)}</span>${sub ? `<span class="cp-s">${esc(sub)}</span>` : ''}</span></button>`;
}

function viewRec() {
  const coreItems = Object.entries(D.items).filter(([, it]) => (it.cat === 'core' || it.cat === 'emblem') && it.parts.length)
    .sort((a, b) => a[1].name.localeCompare(b[1].name, 'zh-Hant'));
  const anything = nComp() || my.done.length || my.champs.length;
  const recs = recommend();
  const dirs = my.champs.length ? traitDirections() : [];
  const crafts = nComp() ? craftable() : [];
  const locked = my.champs.filter(n => (NAME_INFO[n] || {}).unlock);
  return `<p class="hint">選你現在<b>手上的散件和英雄</b>，下面會告訴你往哪個羈絆走、適合轉哪套陣容。選擇會自動記住，下一場按「清除全部」重來。</p>
  <div class="stage-row"><span class="need-label">現在大約</span><div class="seg">${STAGES.map(([k, l, s]) => `<button type="button" data-act="stage-me" data-v="${k}" class="${my.stage === k ? 'on' : ''}">${l} <small>${s}</small></button>`).join('')}</div>
    <button type="button" class="toggle ${my.reroll ? 'on' : ''}" data-act="pref-reroll" aria-pressed="${my.reroll}">${my.reroll ? '☑' : '☐'} 偏好 Reroll 陣容</button></div>
  <section class="card picker">
    <div class="picker-head"><h3>我的英雄 <span class="muted">${my.champs.length || ''}</span></h3>
      <button type="button" class="ghost small" data-act="clear">清除全部</button></div>
    ${my.champs.length ? `<div class="chips sel">${my.champs.map(n => `<button type="button" class="chip core" data-act="hminus" data-name="${esc(n)}">${nameIco(n)}${esc(n)} ✕</button>`).join('')}</div>` : ''}
    ${locked.length ? `<ul class="unlocks">${locked.map(n => `<li>🔒 <b>${esc(n)}</b> 解鎖條件：${esc(NAME_INFO[n].unlock)}</li>`).join('')}</ul>` : ''}
    <div class="seg costs">${COSTS.map(([k, l]) => `<button type="button" data-act="ctab" data-v="${k}" class="${state.costTab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <input class="search" id="myQ" type="search" placeholder="搜尋英雄、羈絆或定位（例如：燼、爵士樂、法師）" value="${esc(state.myQ)}">
    <div class="champ-grid" id="myGrid">${CHAMP_POP.map(([n], k) => champPick(n, k)).join('')}</div>
    <button type="button" class="ghost small more" id="moreChamps" data-act="allchamps">顯示全部 ${CHAMP_POP.length} 隻（目前依出場次數排前 30）</button>
  </section>
  <section class="card picker">
    <div class="picker-head"><h3>我的散件 <span class="muted">${nComp() || ''}</span></h3></div>
    <div class="comp-grid">${D.components.map(id => {
      const n = my.comp[id] || 0;
      return `<div class="stepper ${n ? 'has' : ''}">`
        + `<button type="button" class="st-btn minus" data-act="cminus" data-id="${id}" ${n ? '' : 'disabled'} aria-label="${esc(inm(id))} 減一個">−</button>`
        + `<button type="button" class="st-main" data-act="cplus" data-id="${id}" aria-label="${esc(inm(id))} 加一個"><span class="st-ico">${itemIco(id)}${n ? `<b class="badge">${n}</b>` : ''}</span><span class="st-name">${esc(inm(id))}</span></button>`
        + `<button type="button" class="st-btn plus" data-act="cplus" data-id="${id}" aria-label="${esc(inm(id))} 加一個">＋</button></div>`;
    }).join('')}</div>
    <details ${state.doneOpen ? 'open' : ''} id="doneBox"><summary>已經合成的裝備（選填）${my.done.length ? `：${my.done.map(inm).map(esc).join('、')}` : ''}</summary>
      ${my.done.length ? `<div class="chips sel">${my.done.map((id, k) => `<button type="button" class="chip core" data-act="dminus" data-k="${k}">${itemIco(id)}${esc(inm(id))} ✕</button>`).join('')}</div>` : ''}
      <input class="search" id="doneQ" type="search" placeholder="搜尋裝備" value="${esc(state.doneQ)}">
      <div class="grid-picks" id="doneGrid">${coreItems.map(([id, it]) => `<button type="button" class="pick" data-act="dplus" data-id="${id}" data-name="${esc(it.name)}">${itemIco(id)}${esc(it.name)}</button>`).join('')}</div>
    </details>
  </section>
  <div id="recs"></div>
  ${dirs.length ? `<h2 class="sec">你的羈絆方向</h2>
    <p class="hint">從你手上英雄的羈絆來看，往哪裡走最近。「可以補」是同羈絆、還沒拿到的英雄（便宜的排前面）。這部分看全部英雄，不限上面的陣容。</p>
    <div class="dir-list">${dirs.map(dirCard).join('')}</div>` : ''}
  <h2 class="sec">推薦陣容</h2>
  ${anything ? '' : '<p class="hint">還沒選任何東西，先照強度排。</p>'}
  <div class="comp-list">${recs.slice(0, state.recMore ? recs.length : 12).map((r, k) => recCard(r, k + 1)).join('')}</div>
  ${!state.recMore && recs.length > 12 ? `<button type="button" class="ghost small more" data-act="recmore">顯示全部 ${recs.length} 套</button>` : ''}
  <p class="hint">「契合」綜合：你的散件用得上多少（最重要）、你的英雄在不在這套（依你選的階段比對那時的盤面，同羈絆也算一部分）、這套本身多強（OP.GG 看平均名次，TFT Academy 看專家評級）${my.reroll ? '，並且加分給 Reroll 陣容' : ''}。陣容共 ${recs.length} 套：TFT Academy ${D.comps.filter(isT).length} 套＋OP.GG ${D.comps.filter(c => !isT(c)).length} 套。</p>
  ${crafts.length ? `<h2 class="sec">你的散件最適合做</h2>
    <p class="hint">每件裝備列出帶它平均名次最好的英雄（你手上有的排前面）。這部分看全部英雄，不限上面的陣容。</p>
    <div class="craft-list">${crafts.map(x => `<div class="card craft"><div class="craft-title">${itemIco(x.id)}<b>${esc(inm(x.id))}</b><span class="muted">${esc(partsTxt(x.id))}</span></div>
      <div class="craft-champs">${x.rows.map(r => `<span class="${my.champs.includes(cn(r[0])) ? 'gold' : ''}">${champIco(r[0])}${esc(cn(r[0]))} <span class="${avgCls(r[2])}">${r[2].toFixed(2)}</span></span>`).join('')}</div></div>`).join('')}</div>` : ''}
  ${anything ? '<button type="button" class="jump" data-act="jump">↓ 看結果</button>' : ''}`;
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

function filterMyGrid() {
  // a search looks at every champion (name, traits, role); otherwise the cost tab decides,
  // and 常用 shows the 30 most played until "顯示全部"
  const grid = $('#myGrid');
  if (!grid) return;
  const s = state.myQ.trim().toLowerCase();
  const tab = state.costTab;
  grid.querySelectorAll('[data-search]').forEach(el => {
    el.hidden = s ? !el.dataset.search.toLowerCase().includes(s)
      : tab === 'all' ? (!state.showAllChamps && Number(el.dataset.rank) >= 30)
        : el.dataset.cost !== tab;
  });
  const more = $('#moreChamps');
  if (more) more.hidden = !!s || tab !== 'all' || state.showAllChamps;
}

function render() {
  const views = { rec: viewRec, comps: viewComps, items: viewItems, augs: viewAugs };
  $('#view').innerHTML = (views[state.tab] || viewRec)();
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === state.tab));
  if (state.tab === 'items') { filterGrid('#champGrid', state.champQ); filterGrid('#itemGrid', state.itemQ); }
  if (state.tab === 'augs') filterGrid('#augGrid', state.augQ);
  if (state.tab === 'rec') {
    filterMyGrid();
    filterGrid('#doneGrid', state.doneQ);
    const box = $('#doneBox');
    if (box) box.addEventListener('toggle', () => { state.doneOpen = box.open; });
    updateJump();
  }
}

function go(tab) {
  state.tab = TABS.some(t => t[0] === tab) ? tab : 'rec';
  render();
  window.scrollTo(0, 0);
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act], [data-tab]');
  if (!b) return;
  if (b.dataset.tab) { location.hash = b.dataset.tab; return; }
  const { act, id, v } = b.dataset;
  if (act === 'jump') { $('#recs').scrollIntoView({ behavior: 'smooth' }); return; }
  if (act === 'toggle') { state.open.has(id) ? state.open.delete(id) : state.open.add(id); }
  else if (act === 'rtoggle') { state.recOpen.has(id) ? state.recOpen.delete(id) : state.recOpen.add(id); }
  else if (act === 'cplus') { my.comp[id] = (my.comp[id] || 0) + 1; saveMy(); }
  else if (act === 'cminus') { my.comp[id] = Math.max(0, (my.comp[id] || 0) - 1); if (!my.comp[id]) delete my.comp[id]; saveMy(); }
  else if (act === 'dplus') { my.done.push(id); saveMy(); }
  else if (act === 'dminus') { my.done.splice(Number(b.dataset.k), 1); saveMy(); }
  else if (act === 'hplus') {
    const n = b.dataset.name;
    my.champs = my.champs.includes(n) ? my.champs.filter(x => x !== n) : [...my.champs, n];
    saveMy();
  }
  else if (act === 'hminus') { my.champs = my.champs.filter(x => x !== b.dataset.name); saveMy(); }
  else if (act === 'allchamps') state.showAllChamps = true;
  else if (act === 'ctab') { state.costTab = v; state.myQ = ''; }
  else if (act === 'csrc') { state.compSrc = v; state.open.clear(); }
  else if (act === 'cstyle') state.compStyle = v;
  else if (act === 'recmore') state.recMore = true;
  else if (act === 'pref-reroll') { my.reroll = !my.reroll; saveMy(); }
  else if (act === 'astage') state.augStage = v;
  else if (act === 'stage-me') { my.stage = v; saveMy(); state.stage = {}; }
  else if (act === 'clear') {
    if (!confirm('清除所有已選的散件、裝備和英雄？')) return;
    my = { comp: {}, done: [], champs: [], stage: my.stage, reroll: my.reroll }; saveMy();
    state.myQ = ''; state.doneQ = ''; state.recOpen.clear();
  }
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
  if (t.id === 'doneQ') { state.doneQ = t.value; filterGrid('#doneGrid', t.value); }
  // no re-render while typing: it would break Chinese input (zhuyin / pinyin)
  if (t.id === 'myQ') { state.myQ = t.value; filterMyGrid(); }
});

window.addEventListener('hashchange', () => go(location.hash.slice(1)));

// the "看推薦" button disappears once the results are on screen
function updateJump() {
  const btn = $('.jump');
  const recs = $('#recs');
  if (btn && recs) btn.hidden = recs.getBoundingClientRect().top < window.innerHeight * 0.8;
}
window.addEventListener('scroll', updateJump, { passive: true });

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
  prepareRecommend();
  AUG_BY_ID = Object.fromEntries(D.augments.map(a => [a.id, a]));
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
    ($('#remember').checked ? localStorage : sessionStorage).setItem(KEY_STORE, JSON.stringify(jwk));
    start();
  } catch (err) {
    $('#gate-msg').textContent = `讀取資料失敗：${err.message}`;
    btn.disabled = false;
  }
});

// light / dark mode: 自動 follows the phone or computer setting
const THEME_STORE = 'tftg.theme';
const THEMES = [['auto', '◐ 自動'], ['light', '☀ 亮色'], ['dark', '☾ 暗色']];
let theme = localStorage.getItem(THEME_STORE) || 'auto';
const prefersLight = window.matchMedia('(prefers-color-scheme: light)');
function applyTheme() {
  const root = document.documentElement;
  if (theme === 'auto') delete root.dataset.theme; else root.dataset.theme = theme;
  $('#theme').textContent = (THEMES.find(t => t[0] === theme) || THEMES[0])[1];
  const light = theme === 'light' || (theme === 'auto' && prefersLight.matches);
  $('meta[name="theme-color"]').setAttribute('content', light ? '#f3f5f9' : '#0f1420');
}
$('#theme').addEventListener('click', () => {
  theme = THEMES[(THEMES.findIndex(t => t[0] === theme) + 1) % THEMES.length][0];
  localStorage.setItem(THEME_STORE, theme);
  applyTheme();
});
prefersLight.addEventListener('change', applyTheme);
applyTheme();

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
