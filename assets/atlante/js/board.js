import { APP, set, openItem, isLit, chapterPos, ROMAN, isCI } from './main.js';
import { PLACES, MAP, WORLD, TONES } from './atlas.js';

const BASE = 100;
const SVG_NS = 'http://www.w3.org/2000/svg';

let boardEl, worldEl, cardsEl, labelsEl, threadsEl, tipEl;
const cards = new Map();
let lastPos = new Map();
const view = { k: 1, tx: 0, ty: 0 };
let fitBox = { x: 0, y: 0, w: WORLD.w, h: WORLD.h };
let suppressClick = false;
let piles = new Map();
let hands = new Map();
let openBox = null, openKExp = 1;
let openK = 1, busy = false;
let hand = null;
const pointer = { x: 0, y: 0 };
const OPEN_KMAX = 5;

function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0) / 4294967295;
}
const jitter = (key, amp) => (fnv(key) - 0.5) * 2 * amp;

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function svg(tag, attrs = {}, parent = null) {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

const byPlace = () => {
  const m = new Map(Object.keys(PLACES).map(k => [k, []]));
  for (const p of APP.items) m.get(p.localita)?.push(p);
  return m;
};

function buildMap() {
  const s = svg('svg', { class: 'map', viewBox: `0 0 ${WORLD.w} ${WORLD.h}`, width: WORLD.w, height: WORLD.h, 'aria-hidden': 'true' });
  const g = svg('g', {}, s);
  for (const d of MAP.lake) {
    svg('path', { class: 'map-lake-edge', d }, g);
    svg('path', { class: 'map-lake', d }, g);
  }
  for (const r of MAP.rivers) {
    svg('path', { class: 'map-river', d: r.d }, g);
    svg('text', { class: 'map-name', x: r.at[0], y: r.at[1] }, g).textContent = r.name;
  }
  MAP.roads.forEach((r, i) => {
    svg('path', { class: 'map-road', d: r.d, id: `map-road-${i}` }, g);
    const t = svg('text', { class: 'map-name map-name-small', dy: -7 }, g);
    const tp = svg('textPath', { href: `#map-road-${i}`, startOffset: '6%' }, t);
    tp.textContent = r.name;
  });
  for (const m of MAP.mountains) {
    svg('path', { class: 'map-mount', d: m.d }, g);
    svg('text', { class: 'map-name map-name-small', x: m.at[0], y: m.at[1], 'text-anchor': 'middle' }, g).textContent = m.name;
  }

  for (const [name, P] of Object.entries(PLACES)) {
    if (!P.far) continue;
    const c = svg('g', { class: 'map-cutout', transform: `rotate(-2.5 ${P.x} ${P.y + 30})` }, g);
    svg('rect', { class: 'map-cutout-paper', x: P.x - 125, y: P.y - 66, width: 250, height: 190, rx: 6 }, c);
    svg('rect', { class: 'map-tape', x: P.x - 140, y: P.y - 76, width: 54, height: 18, transform: `rotate(-32 ${P.x - 113} ${P.y - 67})` }, c);
    svg('rect', { class: 'map-tape', x: P.x + 86, y: P.y - 76, width: 54, height: 18, transform: `rotate(28 ${P.x + 113} ${P.y - 67})` }, c);
    svg('text', { class: 'map-name map-name-small', x: P.x, y: P.y + 112, 'text-anchor': 'middle' }, c).textContent = 'fuori mappa';
  }
  const w = MAP.walls;
  svg('circle', { class: 'map-walls', cx: w.cx, cy: w.cy, r: w.r }, g);
  svg('circle', { class: 'map-walls map-walls-inner', cx: w.cx, cy: w.cy, r: w.r - 7 }, g);
  svg('text', { class: 'map-note', x: 24, y: 36 }, g).textContent = MAP.note;
  worldEl.prepend(s);
}

function buildCards() {
  const frag = document.createDocumentFragment();
  for (const p of APP.items) {
    const b = document.createElement('button');
    b.className = 'card';
    b.dataset.id = p.id;
    b.setAttribute('aria-label', `${p.titolo}. ${p.localita}. Apri la tavola`);
    b.innerHTML = `<span class="card-face"><img src="${esc(p.thumbnail_square)}" alt="" width="100" height="100" decoding="async" draggable="false"></span>`;
    b.addEventListener('click', e => {
      if (suppressClick) { e.preventDefault(); return; }
      openItem(p, b);
    });
    b.addEventListener('mouseenter', () => showTip(p, b));
    b.addEventListener('mouseleave', hideTip);
    b.addEventListener('focus', () => showTip(p, b));
    b.addEventListener('blur', hideTip);
    cards.set(p.id, b);
    frag.appendChild(b);
  }
  cardsEl.appendChild(frag);
}

/* Distribuzione deterministica delle carte con una spirale. */
function heap(list, cx, cy, S, zBase, extra = {}) {
  const m = list.length;
  const R = S * 0.2 + S * 0.075 * Math.sqrt(m);
  const seed = fnv(String(list[0]?.id ?? '')) * 6.283;
  const out = new Map();
  list.forEach((p, k) => {
    const rr = R * Math.sqrt((k + 0.5) / m), a = k * 2.39996 + seed;
    out.set(p.id, {
      x: cx + Math.cos(a) * rr * 1.25 + jitter(p.id + 'hx', 4),
      y: cy + Math.sin(a) * rr * 0.8 + jitter(p.id + 'hy', 4),
      s: S, r: jitter(p.id + 'hr', 16), z: zBase + (m - k), stacked: true, ...extra,
    });
  });
  return out;
}

function layoutLuoghi() {
  const pos = new Map(), labels = [], next = new Map();
  for (const [place, list] of byPlace()) {
    if (!list.length) continue;
    const { x: cx, y: cy } = PLACES[place];
    const n = list.length;
    const big = n > 40;
    const S = big ? 92 : n > 6 ? 82 : 76;

    const lit = APP.filter ? list.filter(isLit) : [];
    const want = Math.min(n, big ? 9 : n > 20 ? 7 : n > 6 ? 5 : n > 2 ? 3 : n);
    let top = lit.length ? lit.slice(0, Math.max(want, Math.min(lit.length, 12))) : [];
    if (!top.length) {
      const step = n / want;
      top = Array.from({ length: want }, (_, i) => list[Math.floor(i * step + step / 2)]);
    }
    const topIds = new Set(top.map(p => p.id));
    const base = list.filter(p => !topIds.has(p.id));

    for (const [id, q] of heap(base, cx, cy + S * 0.12, S, 0)) pos.set(id, q);
    const lift = S * 0.1;
    const spread = S * (big ? 0.36 : 0.3);
    top.forEach((p, i) => {
      const a = i * 2.39996 + fnv(place) * 6.283;
      const rho = spread * Math.sqrt(i);
      const mid = (top.length - 1) / 2, d = i - mid;
      pos.set(p.id, {
        x: cx + Math.cos(a) * rho * 1.3,
        y: cy - lift + Math.sin(a) * rho * 0.7,
        s: S, r: jitter(p.id + 'tr', 8), z: 500 + top.length - i, stacked: true,
      });
    });

    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of list) {
      const q = pos.get(p.id), h = S * 0.56;
      x0 = Math.min(x0, q.x - h); x1 = Math.max(x1, q.x + h); y0 = Math.min(y0, q.y - h); y1 = Math.max(y1, q.y + h);
    }
    const hit = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, r: Math.max(x1 - x0, y1 - y0) / 2 };
    labels.push({ kind: 'pile', place, n, lit: lit.length, x: (x0 + x1) / 2, y: y1 + 8, hit });
    next.set(place, { place, list, S, cx, cy, hit });
  }
  piles = next;
  hands = piles;
  for (const P of piles.values()) P.box = placeBox(P);

  const open = APP.album && piles.get(APP.album);
  if (open) {
    const flow = chapterFlow(open.list, open.box);
    for (const [id, q] of flow.pos) pos.set(id, q);
    for (const l of flow.labels) labels.push({ kind: 'chapter-w', ...l });
    labels.push({ kind: 'head', place: open.place, n: open.n ?? open.list.length, list: open.list, x: open.box.x, y: open.box.y - flow.S * 0.2, size: Math.min(Math.max(flow.S * 0.9, 14), 44 / open.kExp), kExp: open.kExp });
    for (const l of labels) if (l.kind === 'pile') l.away = l.place !== open.place;
    for (const [id, q] of pos) if (!flow.pos.has(id)) pos.set(id, { ...q, away: true });
  }
  return { pos, labels, box: { x: 0, y: 0, w: WORLD.w, h: WORLD.h }, open: open?.box ?? null, kExp: open?.kExp };
}

function placeBox(P) {
  let dmin = Infinity;
  for (const Q of piles.values()) if (Q !== P) dmin = Math.min(dmin, Math.hypot(Q.cx - P.cx, Q.cy - P.cy) - Q.hit.r);
  const u = usable(), aspect = Math.min(2.4, Math.max(0.6, u.width / Math.max(u.height, 1)));
  const walls = MAP.walls.cx === P.cx && MAP.walls.cy === P.cy;
  let hw = walls ? MAP.walls.r * 0.9 : Math.min(190, Math.max(70, dmin * 0.6)), hh = hw / aspect;
  if (walls && Math.hypot(hw, hh) > MAP.walls.r) { const f = MAP.walls.r / Math.hypot(hw, hh); hw *= f; hh *= f; }
  P.kExp = Math.min((u.width - 56) / (hw * 2), (u.height - 56) / (hh * 2.28));
  return { x: P.cx - hw, y: P.cy - hh, w: hw * 2, h: hh * 2 };
}

function chapterFlow(list, box) {
  const chapters = new Map();
  for (const p of list) { const k = chapterPos(p) ?? 999; if (!chapters.has(k)) chapters.set(k, []); chapters.get(k).push(p); }
  const keys = [...chapters.keys()].sort((a, b) => a - b);
  const W = box.w, H = box.h;
  const flow = (S, rpb) => {
    const g = S * 0.09, colW = S + g, band = S * 0.46, rowH = rpb * colW + band, gapB = S * 0.32, rows = [[]];
    let x = 0;
    for (const k of keys) {
      const bw = Math.ceil(chapters.get(k).length / rpb) * colW - g;
      if (x + bw > W && rows.at(-1).length) { rows.push([]); x = 0; }
      rows.at(-1).push({ k, bw, x }); x += bw + gapB;
    }
    const fits = rows.length * rowH <= H && rows.every(r => r.at(-1).x + r.at(-1).bw <= W);
    return { rows, fits, colW, rowH, band };
  };
  let best = null;
  search: for (let S = 90; S >= 4; S -= 0.5) for (let rpb = 2; rpb <= 7; rpb++) { const f = flow(S, rpb); if (f.fits) { best = { S, rpb, ...f }; break search; } }
  if (!best) best = { S: 4, rpb: 7, ...flow(4, 7) };
  const { S, rpb, rows, colW, rowH, band } = best;
  const pos = new Map(), labels = [];
  const top = box.y + (H - rows.length * rowH) / 2;
  rows.forEach((row, ri) => {
    const rowW = row.at(-1).x + row.at(-1).bw, left = box.x + (W - rowW) / 2;
    row.forEach(({ k, x }) => {
      const bx = left + x, by = top + ri * rowH + band;
      labels.push({ text: k === 999 ? 's.c.' : k >= 39 ? (k === 39 ? 'CI intr.' : `CI ${ROMAN[k - 39]}`) : (k === 0 ? 'Intr.' : ROMAN[k]), x: bx, y: by - S * 0.08, size: S * 0.4, ci: k >= 39 });
      chapters.get(k).forEach((p, i) => {
        const col = Math.floor(i / rpb), r = i % rpb;
        pos.set(p.id, { x: bx + col * colW + S / 2, y: by + r * colW + S / 2, s: S, r: 0, z: 10 });
      });
    });
  });
  return { pos, labels, S };
}

function layoutCapitoli() {
  const chapters = new Map();
  for (const p of APP.items) {
    const c = chapterPos(p);
    const key = c ?? 999;
    if (!chapters.has(key)) chapters.set(key, []);
    chapters.get(key).push(p);
  }
  const keys = [...chapters.keys()].sort((a, b) => a - b);

  const u = usable();
  const HW = Math.round(WORLD.w * Math.min(1.6, Math.max(0.45, u.height / Math.max(u.width, 1))));
  const M = 40, W = WORLD.w - 2 * M, H = HW - 2 * M;

  const flow = (S, rpb) => {
    const colW = S + 5, rowH = rpb * colW + 30, rows = [[]];
    let xCur = 0;
    for (const k of keys) {
      const bw = Math.ceil(chapters.get(k).length / rpb) * colW;
      if (xCur + bw > W && rows.at(-1).length) { rows.push([]); xCur = 0; }
      rows.at(-1).push({ k, bw, x: xCur }); xCur += bw + 22;
    }
    return { rows, fits: rows.length * rowH <= H };
  };
  let S = 30, rowsPerBlock = 7, rows = flow(30, 7).rows;
  search:
  for (let s = 96; s > 30; s -= 2) {
    for (let rpb = 3; rpb <= 7; rpb++) {
      const r = flow(s, rpb);
      if (r.fits) { S = s; rowsPerBlock = rpb; rows = r.rows; break search; }
    }
  }

  const pos = new Map(), labels = [];
  const g = 5, colW = S + g, rowH = rowsPerBlock * colW + 30;
  const top = M + (H - rows.length * rowH) / 2;
  rows.forEach((row, ri) => {
    const rowW = row.at(-1).x + row.at(-1).bw;
    const left = M + (W - rowW) / 2;
    row.forEach(({ k, x }) => {
      const list = chapters.get(k);
      const bx = left + x, by = top + ri * rowH + 26;
      labels.push({ kind: 'chapter', text: k === 999 ? 's.c.' : k >= 39 ? (k === 39 ? 'CI intr.' : `CI ${ROMAN[k - 39]}`) : (k === 0 ? 'Intr.' : ROMAN[k]), x: bx, y: by - 8, ci: k >= 39 });
      list.forEach((p, i) => {
        const col = Math.floor(i / rowsPerBlock), r = i % rowsPerBlock;
        pos.set(p.id, { x: bx + col * colW + S / 2, y: by + r * colW + S / 2, s: S, r: 0, z: 10 });
      });
    });
  });
  return { pos, labels, box: { x: 0, y: 0, w: WORLD.w, h: HW } };
}

function runsOf(name) {
  const runs = [];
  for (const p of APP.items) {
    if (!p.personaggi.includes(name)) continue;
    const last = runs.at(-1);
    if (last && last.place === p.localita) last.items.push(p); else runs.push({ place: p.localita, items: [p] });
  }
  return runs;
}

function layoutPersonaggi() {
  const base = layoutLuoghi();
  if (!APP.chars.length) return { ...base, empty: true };

  const runs = [];
  APP.chars.forEach((name, ci) => runsOf(name).forEach((run, ri) => runs.push({ ...run, name, ci, step: ri + 1, tone: TONES[ci], id: runs.length })));
  const parent = runs.map((_, i) => i);
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const owner = new Map();
  for (const r of runs) {
    if (owner.has(r.place)) parent[find(r.id)] = find(owner.get(r.place)); else owner.set(r.place, r.id);
  }
  const groups = new Map(), order = [];
  for (const r of runs) {
    const g = find(r.id);
    if (!groups.has(g)) { groups.set(g, { members: [], items: new Map() }); order.push(groups.get(g)); }
    groups.get(g).members.push(r);
    for (const p of r.items) groups.get(g).items.set(p.id, p);
  }

  const S = 62, pos = new Map(), labels = [], placed = [], visited = new Set(), stops = new Map(), centerOf = new Map();
  const overlap = (c) => placed.reduce((sum, o) => sum + Math.max(0, c.r + o.r + 18 - Math.hypot(c.x - o.x, c.y - o.y)), 0);

  order.forEach((G, gi) => {
    const lead = G.members[0];
    const list = [...G.items.values()].sort((a, b) => a.n - b.n);
    const n = list.length;
    visited.add(lead.place);
    const T = Math.min(n, n > 8 ? 5 : n > 3 ? 4 : n);
    const heapR = n > T ? (S * 0.2 + S * 0.075 * Math.sqrt(n - T)) * 1.25 + S * 0.45 : 0;
    const r = Math.max(S * 0.62 + (T > 1 ? S * 0.32 * Math.sqrt(T) : 0), heapR);
    const A = PLACES[lead.place];

    let best = { x: A.x, y: A.y, r }, score = overlap(best);
    for (let t = 1; t < 60 && score > 0; t++) {
      const a = t * 2.39996 + lead.ci * 1.3, rad = 22 * Math.sqrt(t) * 1.9;
      const c = { x: A.x + Math.cos(a) * rad, y: A.y + Math.sin(a) * rad * 0.8, r };
      const sc = overlap(c) * 4 + rad * 0.6;
      if (sc < score) { best = c; score = sc; }
    }
    placed.push(best);
    const key = `stop-${gi}`;

    const tones = new Map(list.map(p => [p.id, [...new Set(G.members.filter(m => m.items.includes(p)).sort((a, b) => a.ci - b.ci).map(m => m.tone))]]));

    const step = n / T;
    const top = Array.from({ length: T }, (_, i) => list[Math.floor(i * step + step / 2)]);
    const topIds = new Set(top.map(p => p.id));
    for (const [id, q] of heap(list.filter(p => !topIds.has(p.id)), best.x, best.y + S * 0.12, S, 700)) pos.set(id, q);
    const lift = S * 0.1;
    top.forEach((p, i) => {
      const a = i * 2.39996 + lead.step, rho = S * 0.32 * Math.sqrt(i);
      const tt = tones.get(p.id);
      pos.set(p.id, {
        x: best.x + Math.cos(a) * rho * 1.3, y: best.y - lift + Math.sin(a) * rho * 0.7,
        s: S, r: jitter(p.id + 'tr', 7), z: 900 + T - i, stacked: true, tone: tt[0], tones: tt,
      });
    });

    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of list) {
      const q = pos.get(p.id), h = S * 0.56;
      x0 = Math.min(x0, q.x - h); x1 = Math.max(x1, q.x + h); y0 = Math.min(y0, q.y - h); y1 = Math.max(y1, q.y + h);
    }
    const hit = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, r: Math.max(x1 - x0, y1 - y0) / 2 };
    const c = { x: best.x, y: best.y - lift / 2 };
    for (const m of G.members) centerOf.set(m.id, c);
    const members = [...G.members].sort((a, b) => a.ci - b.ci || a.step - b.step)
      .map(m => ({ name: m.name, ci: m.ci, tone: m.tone, step: m.step, n: m.items.length, first: m.items[0] }));
    const stop = { key, place: lead.place, list, S, cx: best.x, cy: best.y, r, hit, members, tones, shared: new Set(members.map(m => m.ci)).size > 1 };
    stops.set(key, stop);
    labels.push({ kind: 'stop', key, place: lead.place, n, x: c.x, y: c.y, r, hit, members, shared: stop.shared, first: list[0] });
  });
  hands = stops;

  const threads = APP.chars.map((name, ci) => ({ name, ci, tone: TONES[ci], way: runs.filter(r => r.ci === ci).map(r => centerOf.get(r.id)) }));

  for (const [id, b] of base.pos) if (!pos.has(id)) pos.set(id, { ...b, s: b.s * 0.72, dim: true });
  const pileLabels = base.labels.filter(l => !visited.has(l.place)).map(l => ({ ...l, dim: true }));

  const open = APP.stop && [...stops.values()].find(s => s.list.some(p => p.id === APP.stop.ids[0]));
  let box = null;
  if (open) {
    box = stopBox(open);
    const flow = chapterFlow(open.list, box);
    for (const [id, q] of flow.pos) { const tt = open.tones.get(id); pos.set(id, { ...q, z: 1500, tone: tt[0], tones: tt }); }
    for (const l of flow.labels) labels.push({ kind: 'chapter-w', ...l });
    const who = open.members.map(m => `${m.name}, tappa ${m.step}`).join(' · ');
    labels.push({ kind: 'head', place: open.place, n: open.list.length, list: open.list, meta: `${who} · per capitolo, in ordine di lettura`, x: box.x, y: box.y - flow.S * 0.2, size: Math.min(Math.max(flow.S * 0.9, 14), 44 / open.kExp), kExp: open.kExp });
    for (const l of labels) if (l.kind === 'stop') { l.away = l.key !== open.key; l.open = l.key === open.key; }
    for (const [id, q] of pos) if (!flow.pos.has(id) && !q.dim) pos.set(id, { ...q, away: true });
  }
  return { pos, labels: [...pileLabels, ...labels], threads, box: { x: 0, y: 0, w: WORLD.w, h: WORLD.h }, open: box, kExp: open?.kExp };
}

function stopBox(P) {
  const u = usable(), aspect = Math.min(2.4, Math.max(0.6, u.width / Math.max(u.height, 1)));
  const hw = Math.min(210, Math.max(80, 26 * Math.sqrt(P.list.length) + 50)), hh = hw / aspect;
  P.kExp = Math.min((u.width - 56) / (hw * 2), (u.height - 56) / (hh * 2.28));
  return { x: P.cx - hw, y: P.cy - hh, w: hw * 2, h: hh * 2 };
}

function labelScale(k = kFit()) {
  return narrowView() ? Math.min(Math.max(0.6 / k, 1), 1.35) : Math.min(Math.max(0.82 / k, 1), 2.2);
}
const narrowView = () => usable().width < 700 || window.matchMedia('(max-width: 760px)').matches;
const kFit = () => (usable().width < 700 ? Math.max(kMin(), 0.47) : kMin());
const overArea = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
const boxAt = (cx, cy, w, h, pad = 0) => ({ x0: cx - w / 2 - pad, x1: cx + w / 2 + pad, y0: cy - h / 2 - pad, y1: cy + h / 2 + pad });
const circleBox = (c, f = 0.8) => ({ x0: c.x - c.r * f, x1: c.x + c.r * f, y0: c.y - c.r * f, y1: c.y + c.r * f });
const LABEL_DIRS = [90, 60, 120, 0, 180, 30, 150, 270, 300, 240, 330, 210].map(d => d * Math.PI / 180);

function placeLabels(items, piles, fixed) {
  const placed = [...fixed], pileBoxes = piles.map(p => ({ p, b: circleBox(p, 0.78) })), out = [];
  for (const it of items) {
    const { w, h, anchor: A } = it;
    let best = null;
    LABEL_DIRS.forEach((th, di) => {
      for (const ring of [0, 22, 54, 96]) {
        const R = (th > 0.2 && th < 2.95 ? A.r * 0.55 + 6 : A.r * 0.72) + ring;
        const cx = A.x + Math.cos(th) * (R + w / 2 * Math.abs(Math.cos(th)));
        const cy = A.y + Math.sin(th) * (R + h / 2 * Math.abs(Math.sin(th)));
        const b = boxAt(cx, cy, w, h, 3);
        let cost = di * 6 + ring * 1.2;
        for (const o of placed) cost += overArea(b, o) / (w * h) * 1400;
        for (const { p, b: pb } of pileBoxes) cost += overArea(b, pb) / (w * h) * (p === A ? (di === 0 ? 0 : 160) : 900);
        if (b.x0 < -40 || b.y0 < -40 || b.x1 > WORLD.w + 40 || b.y1 > WORLD.h + 40) cost += 400;
        if (!best || cost < best.cost) best = { cx, cy, cost, b, moved: di !== 0 || ring > 0 };
      }
    });
    placed.push(best.b);
    it.el.style.left = `${best.cx.toFixed(1)}px`; it.el.style.top = `${best.cy.toFixed(1)}px`;
    out.push(best);
  }
  return out;
}

function placeStopLabels(pending) {
  if (!pending.length) return;
  const sc = labelScale();
  const piles = pending.map(({ l }) => ({ x: l.x, y: l.y, r: l.r, key: l.key }));
  const byKey = new Map(piles.map(p => [p.key, p]));
  const mapNames = [...worldEl.querySelectorAll('.map text.map-name:not(:has(textPath))')].map(el => {
    const b = el.getBBox(); return { x0: b.x - 4, x1: b.x + b.width + 4, y0: b.y - 2, y1: b.y + b.height + 2 };
  });
  const items = [...pending].sort((a, b) => b.l.members.length - a.l.members.length)
    .map(({ el, l }) => ({ el, w: el.offsetWidth * sc, h: el.offsetHeight * sc, anchor: byKey.get(l.key) }));
  const res = placeLabels(items, piles, mapNames);

  const s = svg('svg', { class: 'leaders', viewBox: `0 0 ${WORLD.w} ${WORLD.h}`, width: WORLD.w, height: WORLD.h, 'aria-hidden': 'true' });
  res.forEach((r, i) => {
    if (!r.moved) return;
    const to = items[i].anchor, from = r.b;
    const fx = Math.min(Math.max(to.x, from.x0), from.x1), fy = Math.min(Math.max(to.y, from.y0), from.y1);
    const dx = fx - to.x, dy = fy - to.y, d = Math.hypot(dx, dy) || 1, rr = to.r * 0.62;
    if (d > rr + 4) svg('path', { d: `M ${fx.toFixed(1)} ${fy.toFixed(1)} L ${(to.x + dx / d * rr).toFixed(1)} ${(to.y + dy / d * rr).toFixed(1)}` }, s);
  });
  labelsEl.prepend(s);

  const k = kFit(), dsc = narrowView() ? Math.min(Math.max(0.6 / k, 1), 1.35) : Math.min(Math.max(0.82 / k, 1), 2.6);
  for (const el of labelsEl.querySelectorAll('.pile-label.is-dim')) {
    const w = el.offsetWidth * dsc, h = el.offsetHeight * dsc, x = parseFloat(el.style.left), y = parseFloat(el.style.top);
    const b = { x0: x - w / 2, x1: x + w / 2, y0: y, y1: y + h };
    el.classList.toggle('is-covered', res.some(r => overArea(b, r.b) > 0) || piles.some(p => overArea(b, circleBox(p, 0.85)) > 0));
  }
}

function render(animate = true) {
  if (hand) releaseHand();
  const L = APP.layout === 'capitoli' ? layoutCapitoli() : APP.layout === 'personaggi' ? layoutPersonaggi() : layoutLuoghi();
  boardEl.classList.toggle('is-empty-chars', !!L.empty);
  boardEl.classList.toggle('is-open', !!L.open);
  fitBox = L.threads?.length ? contentBox(L.pos) : L.box;
  openBox = L.open ?? null; openKExp = L.kExp ?? 1;

  APP.items.forEach(p => {
    const el = cards.get(p.id), q = L.pos.get(p.id);
    if (!el || !q) return;
    const prev = lastPos.get(p.id);
    const moved = !prev || prev.x !== q.x || prev.y !== q.y || prev.s !== q.s;
    el.style.transitionDelay = animate && moved ? `${Math.min(p.n * 2.2, 420)}ms` : '0ms';
    place(el, q);
    el.style.zIndex = q.z;
    el.style.setProperty('--s', q.s);
    el.classList.toggle('is-stacked', !!q.stacked);
    el.classList.toggle('is-away', !!q.away);
    el.classList.toggle('is-dim', !!q.dim);
    el.classList.toggle('is-off', !isLit(p) && !q.dim);
    el.classList.toggle('is-current', APP.item?.id === p.id);
    el.style.setProperty('--tone', q.tone ?? 'transparent');
    el.classList.toggle('has-tone', !!q.tone);
    el.style.setProperty('--tone2', q.tones?.[1] ?? 'transparent');
    el.style.setProperty('--tone3', q.tones?.[2] ?? 'transparent');
    el.dataset.tones = q.tones?.length ?? 0;
    el.tabIndex = q.stacked || q.dim ? -1 : 0;
    if (L.open && !q.stacked && !q.away && !el.dataset.hi && p.thumbnail_medium) { el.dataset.hi = '1'; el.querySelector('img').src = p.thumbnail_medium; }
    lastPos.set(p.id, q);
  });

  renderLabels(L.labels);
  renderThreads(L.threads ?? []);
  boardEl.classList.toggle('no-anim', !animate);
}

function place(el, q) {
  el.style.transform = `translate(${(q.x - BASE / 2).toFixed(1)}px, ${(q.y - BASE / 2).toFixed(1)}px) rotate(${q.r.toFixed(2)}deg) scale(${(q.s / BASE).toFixed(3)})`;
}

function handOver(name, wp) {
  const P = hands.get(name);
  if (!P) return;
  const R0 = P.S * 1.15;
  let best = null, bd = Infinity;
  for (const p of P.list) { const q = lastPos.get(p.id), d = Math.hypot(q.x - wp.x, q.y - wp.y); if (d < bd) { bd = d; best = p; } }
  if (!best || bd > P.S * 0.9) { releaseHand(); return; }
  if (hand && hand.place !== name) releaseHand();
  for (const p of P.list) {
    const el = cards.get(p.id), q = lastPos.get(p.id), d = Math.hypot(q.x - wp.x, q.y - wp.y);
    el.style.transitionDelay = '0ms';
    if (p === best) {
      const s = P.S * Math.min(2, Math.max(1.05, 150 / (P.S * view.k)));
      el.classList.add('is-live'); el.classList.remove('is-dodge');
      el.style.zIndex = 2600; el.style.setProperty('--s', s);
      place(el, { x: q.x, y: q.y - 4, s, r: q.r * 0.15 });
    } else if (d < R0) {
      const push = (1 - d / R0) * P.S * 0.62, ux = (q.x - wp.x) / (d || 1), uy = (q.y - wp.y) / (d || 1);
      el.classList.add('is-dodge'); el.classList.remove('is-live');
      el.style.zIndex = q.z; el.style.setProperty('--s', q.s);
      place(el, { ...q, x: q.x + ux * push, y: q.y + uy * push });
    } else if (el.classList.contains('is-dodge') || el.classList.contains('is-live')) restoreCard(p.id);
  }
  hand = { place: name, id: best.id };
  showTip(best, cards.get(best.id), true);
}

function restoreCard(id) {
  const el = cards.get(id), q = lastPos.get(id);
  if (!el || !q) return;
  el.classList.remove('is-live', 'is-dodge');
  el.style.zIndex = q.z; el.style.setProperty('--s', q.s);
  place(el, q);
}

function releaseHand() {
  if (!hand) return;
  const P = hands.get(hand.place);
  if (P) for (const p of P.list) restoreCard(p.id);
  hand = null;
  hideTip();
}

function handKeys(name, e) {
  const P = hands.get(name);
  if (!P) return;
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (APP.layout === 'personaggi') openStop(name); else openPlace(name); return; }
  const d = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!d) return;
  e.preventDefault();
  const i = hand?.place === name ? P.list.findIndex(p => p.id === hand.id) : -1;
  const p = P.list[((i + d) % P.list.length + P.list.length) % P.list.length], q = lastPos.get(p.id);
  handOver(name, { x: q.x, y: q.y });
}

function openPlace(name) {
  releaseHand();
  set({ album: name, item: null });
}

function openStop(key) {
  const P = hands.get(key);
  if (!P) return;
  releaseHand();
  set({ stop: { key, place: P.place, ids: P.list.map(p => p.id), members: P.members.map(m => ({ name: m.name, step: m.step, n: m.n })) }, item: null });
}

const isOpen = () => (APP.layout === 'luoghi' && !!APP.album) || (APP.layout === 'personaggi' && !!APP.stop);
const closeOpen = () => set(APP.layout === 'luoghi' ? { album: null } : { stop: null });

function contentBox(pos) {
  let x0 = 0, y0 = 0, x1 = WORLD.w, y1 = WORLD.h;
  for (const q of pos.values()) {
    if (q.dim) continue;
    x0 = Math.min(x0, q.x - q.s); y0 = Math.min(y0, q.y - q.s - 30);
    x1 = Math.max(x1, q.x + q.s); y1 = Math.max(y1, q.y + q.s);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function renderLabels(list) {
  labelsEl.innerHTML = '';
  cardsEl.querySelectorAll('.pile-hit').forEach(h => h.remove());
  const stopLabels = [];
  for (const l of list) {
    if (l.kind === 'pile') {
      if (APP.layout === 'luoghi' && l.place === APP.album) continue;
      /* Mantiene l’area interattiva fra i livelli delle carte. */
      const hit = document.createElement('button');
      hit.className = `pile-hit${l.dim ? ' is-dim' : ''}${l.away ? ' is-away' : ''}`;
      hit.style.cssText = `left:${l.hit.x - l.hit.r}px;top:${l.hit.y - l.hit.r}px;width:${l.hit.r * 2}px;height:${l.hit.r * 2}px`;
      hit.setAttribute('aria-label', `${l.place}: ${l.n} ${l.n === 1 ? 'tavola' : 'tavole'}${APP.filter ? `, ${l.lit} nel filtro` : ''}. Invio apre il luogo sul tavolo; frecce scorrono le tavole`);
      hit.tabIndex = l.dim ? -1 : 0;
      hit.addEventListener('click', () => { if (!suppressClick) openPlace(l.place); });
      if (!l.dim) {
        hit.addEventListener('pointermove', e => { if (!APP.album) handOver(l.place, toWorld(e.clientX, e.clientY)); });
        hit.addEventListener('pointerleave', e => { if (!e.relatedTarget?.closest?.('.pile-label')) releaseHand(); });
        hit.addEventListener('blur', releaseHand);
        hit.addEventListener('keydown', e => handKeys(l.place, e));
      }
      cardsEl.appendChild(hit);

      const b = document.createElement('button');
      b.className = `pile-label${l.dim ? ' is-dim' : ''}${l.away ? ' is-away' : ''}${PLACES[l.place].far ? ' is-far' : ''}`;
      b.style.left = `${l.x}px`; b.style.top = `${l.y}px`;
      const count = APP.filter ? `${l.lit} / ${l.n}` : l.n;
      b.innerHTML = `<span class="pile-name">${esc(l.place)}</span><span class="pile-count">${count}</span>`;
      if (l.dim) b.setAttribute('aria-label', `${l.place}: ${l.n} ${l.n === 1 ? 'tavola' : 'tavole'}. Apri l'album`);
      else { b.tabIndex = -1; b.setAttribute('aria-hidden', 'true'); }
      b.addEventListener('click', () => { if (!suppressClick) openPlace(l.place); });
      b.addEventListener('pointerleave', e => { if (!e.relatedTarget?.closest?.('.pile-hit')) releaseHand(); });
      labelsEl.appendChild(b);
    } else if (l.kind === 'chapter-w') {
      const s = document.createElement('span');
      s.className = `chapter-label-w${l.ci ? ' is-ci' : ''}`;
      const kExp = openKExp;
      s.style.cssText = `left:${l.x}px;top:${l.y}px;font-size:min(${Math.min(l.size, 24 / kExp).toFixed(2)}px, calc(24px / var(--k)))`;
      s.textContent = l.text;
      labelsEl.appendChild(s);
    } else if (l.kind === 'head') {
      const h = document.createElement('div');
      h.className = 'place-head-w';
      h.style.cssText = `left:${l.x}px;top:${l.y}px;font-size:min(${l.size.toFixed(2)}px, calc(44px / var(--k)))`;
      const lit = APP.filter ? l.list.filter(isLit).length : null;
      h.innerHTML = `<span class="place-name">${esc(l.place)}</span><span class="place-meta">${l.n} ${l.n === 1 ? 'tavola' : 'tavole'}${lit !== null ? ` · ${lit} nel filtro` : ''} · ${esc(l.meta ?? 'per capitolo, in ordine di lettura')}</span>`;
      labelsEl.appendChild(h);
    } else if (l.kind === 'chapter') {
      const s = document.createElement('span');
      s.className = `chapter-label${l.ci ? ' is-ci' : ''}`;
      s.style.left = `${l.x}px`; s.style.top = `${l.y}px`;
      s.textContent = l.text;
      labelsEl.appendChild(s);
    } else if (l.kind === 'stop') {
      if (l.open) continue;
      const plural = (n) => `${n} ${n === 1 ? 'tavola' : 'tavole'}`;
      const who = l.members.map(m => `${m.name}, tappa ${m.step}`).join('; ');
      const hit = document.createElement('button');
      hit.className = `pile-hit${l.away ? ' is-away' : ''}`;
      hit.style.cssText = `left:${l.hit.x - l.hit.r}px;top:${l.hit.y - l.hit.r}px;width:${l.hit.r * 2}px;height:${l.hit.r * 2}px;z-index:850`;
      hit.setAttribute('aria-label', `${l.place}, ${plural(l.n)}: ${who}. Invio apre la tappa sul tavolo; frecce scorrono le tavole`);
      hit.addEventListener('click', () => { if (!suppressClick) openStop(l.key); });
      hit.addEventListener('pointermove', e => { if (!APP.stop) handOver(l.key, toWorld(e.clientX, e.clientY)); });
      hit.addEventListener('pointerleave', e => { if (!e.relatedTarget?.closest?.('.stop-label')) releaseHand(); });
      hit.addEventListener('blur', releaseHand);
      hit.addEventListener('keydown', e => handKeys(l.key, e));
      cardsEl.appendChild(hit);

      const el = document.createElement('div');
      el.className = `stop-label${l.shared ? ' is-shared' : ''}${l.away ? ' is-away' : ''}`;
      el.setAttribute('role', 'group');
      el.setAttribute('aria-label', `${l.place}: ${who}`);
      const tags = document.createElement('span');
      tags.className = 'stop-tags';
      const byChar = new Map();
      for (const m of l.members) { if (!byChar.has(m.ci)) byChar.set(m.ci, []); byChar.get(m.ci).push(m); }
      for (const ms of byChar.values()) {
        const b = document.createElement('button');
        b.className = 'step-tag';
        b.style.setProperty('--tone', ms[0].tone);
        b.textContent = ms.map(m => m.step).join('·');
        const n = ms.reduce((s, m) => s + m.n, 0);
        b.title = `${ms[0].name} · tappa ${ms.map(m => m.step).join(' e ')} · ${plural(n)}`;
        b.setAttribute('aria-label', `${ms[0].name}, tappa ${ms.map(m => m.step).join(' e ')}: ${l.place}, ${plural(n)}. Apri la prima`);
        b.addEventListener('click', () => { if (!suppressClick) openItem(ms[0].first, b); });
        tags.appendChild(b);
      }
      const name = document.createElement('button');
      name.className = 'stop-name';
      name.innerHTML = `${esc(l.place)}<span class="cluster-count">${l.n}</span>`;
      name.setAttribute('aria-label', `${l.place}, ${plural(l.n)}. Apri la tappa sul tavolo`);
      name.addEventListener('click', () => { if (!suppressClick) openStop(l.key); });
      el.append(tags, name);
      labelsEl.appendChild(el);
      stopLabels.push({ el, l });
    }
  }
  placeStopLabels(stopLabels);
}

function renderThreads(threads) {
  threadsEl.innerHTML = '';
  const LANE = 6.5, n = threads.length, paths = [];
  for (const t of threads) {
    const d0 = threadD(t.way);
    if (!d0) continue;
    const off = (t.ci - (n - 1) / 2) * LANE;
    paths.push({ t, d: off ? laneD(d0, off) : d0 });
  }
  for (const { d } of paths) svg('path', { class: 'thread-halo', d }, threadsEl);
  for (const { t, d } of paths) {
    const path = svg('path', { class: 'thread', d, style: `--tone:${t.tone}` }, threadsEl);
    const len = path.getTotalLength();
    path.style.strokeDasharray = `${len}`;
    path.style.strokeDashoffset = `${len}`;
    requestAnimationFrame(() => { path.style.strokeDashoffset = '0'; });
  }
}

function threadD(way) {
  const stops = way.filter(Boolean);
  if (stops.length < 2) return null;
  const pts = [stops[0]];
  for (let i = 1; i < stops.length; i++) {
    const p0 = stops[i - 1], p1 = stops[i];
    const dx = p1.x - p0.x, dy = p1.y - p0.y, len = Math.hypot(dx, dy);
    if (len > 60) {
      const bend = Math.min(90, len * 0.16) * (i % 2 ? 1 : -1);
      pts.push({ x: (p0.x + p1.x) / 2 - dy / len * bend, y: (p0.y + p1.y) / 2 + dx / len * bend });
    }
    pts.push(p1);
  }
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += ` C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function laneD(d, off) {
  const p = svg('path', { d }, threadsEl), L = p.getTotalLength(), pts = [];
  for (let s = 0; s <= L; s += 3) { const q = p.getPointAtLength(s); pts.push({ x: q.x, y: q.y }); }
  const e = p.getPointAtLength(L); pts.push({ x: e.x, y: e.y });
  p.remove();
  return 'M ' + pts.map((q, i) => {
    const a = pts[Math.max(0, i - 2)], b = pts[Math.min(pts.length - 1, i + 2)];
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
    return `${(q.x - dy / l * off).toFixed(1)} ${(q.y + dx / l * off).toFixed(1)}`;
  }).join(' L ');
}

function usable() {
  const r = boardEl.getBoundingClientRect();
  const side = APP.layout === 'personaggi' && r.width >= 760 ? 332 : 0;
  return { left: side, width: r.width - side, height: r.height, full: r };
}

function kMin() {
  const u = usable();
  return Math.min(u.width / fitBox.w, u.height / fitBox.h) * 0.96;
}

function applyView(animate = false) {
  worldEl.classList.toggle('is-gliding', animate);
  worldEl.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.k})`;
  worldEl.style.setProperty('--k', view.k.toFixed(4));
}

export function fit(animate = true) {
  const u = usable();
  const k = kMin();
  const narrow = u.width < 700;
  view.k = narrow ? Math.max(k, 0.47) : k;
  const focus = narrow && APP.layout === 'luoghi' ? { x: 520, y: 560 } : { x: fitBox.x + fitBox.w / 2, y: fitBox.y + fitBox.h / 2 };
  view.tx = u.left + u.width / 2 - focus.x * view.k;
  view.ty = u.height / 2 - focus.y * view.k;
  applyView(animate);
}

function zoomAt(factor, cx, cy, animate = false) {
  const kMax = isOpen() ? OPEN_KMAX : 3.4;
  const k = Math.min(Math.max(view.k * factor, kMin() * 0.9), kMax);
  view.tx = cx - (cx - view.tx) * (k / view.k);
  view.ty = cy - (cy - view.ty) * (k / view.k);
  view.k = k;
  applyView(animate);
  semanticZoom();
}

function flyTo(box, pad = 28, animate = true) {
  const u = usable();
  const k = Math.min(Math.max(Math.min((u.width - 2 * pad) / box.w, (u.height - 2 * pad) / box.h), kMin() * 0.9), OPEN_KMAX);
  view.k = k;
  view.tx = u.left + u.width / 2 - (box.x + box.w / 2) * k;
  view.ty = u.height / 2 - (box.y + box.h / 2) * k;
  applyView(animate);
}

function flyToPlace(animate = true) {
  const bx = openBox;
  if (!bx) return;
  busy = true;
  const top = APP.layout === 'personaggi' ? 0.34 : 0.14;
  flyTo({ x: bx.x, y: bx.y - bx.h * top, w: bx.w, h: bx.h * (1 + top) }, 28, animate);
  openK = view.k;
  setTimeout(() => { busy = false; }, 950);
}

function toWorld(clientX, clientY) {
  const r = boardEl.getBoundingClientRect();
  return { x: (clientX - r.left - view.tx) / view.k, y: (clientY - r.top - view.ty) / view.k };
}

function semanticZoom() {
  if (busy || APP.item) return;
  if (APP.layout !== 'luoghi' && !(APP.layout === 'personaggi' && APP.chars.length)) return;
  const open = APP.layout === 'luoghi' ? APP.album : APP.stop;
  if (!open && view.k >= 2.6) {
    const wp = toWorld(pointer.x, pointer.y);
    let best = null, bd = Infinity;
    for (const P of hands.values()) { const d = Math.hypot(P.hit.x - wp.x, P.hit.y - wp.y) - P.hit.r; if (d < bd) { bd = d; best = P; } }
    if (best && bd <= 0) { if (APP.layout === 'luoghi') openPlace(best.place); else openStop(best.key); }
  } else if (open && view.k <= Math.max(openK * 0.45, kMin() * 1.03)) {
    closeOpen();
  }
}

function wirePanZoom() {
  const pointers = new Map();
  let start = null, pinch = null;

  boardEl.addEventListener('wheel', e => {
    if (e.target.closest?.('.chars')) return;
    e.preventDefault();
    if (busy) return;
    const r = boardEl.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * 0.0016), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });

  boardEl.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) { start = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty, moved: false }; suppressClick = false; }
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: view.k };
    }
  });

  window.addEventListener('pointermove', e => {
    pointer.x = e.clientX; pointer.y = e.clientY;
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2 && pinch) {
      const [a, b] = [...pointers.values()];
      const r = boardEl.getBoundingClientRect();
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      zoomAt((pinch.k * d / pinch.d) / view.k, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
      suppressClick = true;
      return;
    }
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (!start.moved && Math.hypot(dx, dy) < 5) return;
    start.moved = true; suppressClick = true;
    boardEl.classList.add('is-dragging');
    view.tx = start.tx + dx; view.ty = start.ty + dy;
    applyView(false);
  });

  const end = e => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (!pointers.size) {
      boardEl.classList.remove('is-dragging');
      start = null;
      setTimeout(() => { suppressClick = false; }, 0);
    }
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);

  document.getElementById('zoom-in')?.addEventListener('click', () => {
    const r = boardEl.getBoundingClientRect(); zoomAt(1.4, r.width / 2, r.height / 2, true);
  });
  document.getElementById('zoom-out')?.addEventListener('click', () => {
    const r = boardEl.getBoundingClientRect(); zoomAt(1 / 1.4, r.width / 2, r.height / 2, true);
  });
  document.getElementById('zoom-fit')?.addEventListener('click', () => { if (isOpen()) closeOpen(); else fit(true); });
  boardEl.addEventListener('click', e => {
    if (suppressClick || !isOpen()) return;
    if (e.target === boardEl || e.target === worldEl || e.target.closest?.('.map')) closeOpen();
  });
}

function showTip(p, el, force = false) {
  if (el.classList.contains('is-stacked') && !force) return;
  const r = el.getBoundingClientRect(), host = boardEl.getBoundingClientRect();
  const cap = chapterPos(p);
  const P = force && hand ? hands.get(hand.place) : null;
  const idx = P ? ` · ${P.list.indexOf(p) + 1} / ${P.list.length}` : '';
  tipEl.innerHTML = `<span class="tip-title">${esc(p.titolo)}</span><span class="tip-meta">${esc(p.localita)} · ${isCI(p) ? 'Colonna infame' : cap === 0 ? 'Introduzione' : `cap. ${ROMAN[cap] ?? ''}`} · p. ${esc(p.pagina)}${idx}</span>`;
  /* La didascalia resta fuori dall’ingombro della carta ingrandita. */
  const cy = r.top + r.height / 2 - host.top, reach = Math.max(r.height / 2, 100) + 12;
  const below = cy + reach + 70 < host.height;
  tipEl.style.left = `${Math.min(Math.max(r.left - host.left + r.width / 2, 160), host.width - 160)}px`;
  tipEl.style.top = `${below ? cy + reach : cy - reach}px`;
  tipEl.classList.toggle('is-below', below);
  tipEl.hidden = false;
}
function hideTip() { tipEl.hidden = true; }

export function initBoard() {
  boardEl = document.getElementById('board');
  worldEl = document.getElementById('world');
  cardsEl = document.getElementById('cards');
  labelsEl = document.getElementById('labels');
  tipEl = document.getElementById('card-tip');
  worldEl.style.width = `${WORLD.w}px`;
  worldEl.style.height = `${WORLD.h}px`;

  buildMap();
  threadsEl = svg('svg', { class: 'threads', viewBox: `0 0 ${WORLD.w} ${WORLD.h}`, width: WORLD.w, height: WORLD.h, 'aria-hidden': 'true' });
  worldEl.insertBefore(threadsEl, cardsEl);
  buildCards();
  wirePanZoom();

  render(false);
  fit(false);

  let prevLayout = APP.layout;
  document.addEventListener('atlante:change', e => {
    const keys = e.detail.keys;
    if (!keys.some(k => ['layout', 'chars', 'filter', 'item', 'album', 'stop'].includes(k))) return;
    const layoutChanged = APP.layout !== prevLayout;
    prevLayout = APP.layout;
    render(true);
    if (layoutChanged || (keys.includes('chars') && APP.layout === 'personaggi')) {
      if (isOpen()) flyToPlace(true); else fit(true);
    } else if ((keys.includes('album') && APP.layout === 'luoghi') || (keys.includes('stop') && APP.layout === 'personaggi')) {
      if (isOpen()) flyToPlace(true);
      else { busy = true; fit(true); setTimeout(() => { busy = false; }, 950); }
    }
  });

  new ResizeObserver(() => {
    if (APP.layout === 'capitoli' || APP.layout === 'personaggi' || (APP.layout === 'luoghi' && APP.album)) render(false);
    if (isOpen()) flyToPlace(false); else fit(false);
  }).observe(boardEl);
}
