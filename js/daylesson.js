// v1.12 每日一课 + 自选复习的选题优先级（纯函数为主，便于单元测试）。
//  · 每日一课：从你最近学过的段落 / 文章里找出“不熟练”的句子，取同一材料里相邻的 8 句组成一课；
//    同一天这一课固定不变；第二天优先接着昨天那一课往后取，内容尽量上下连贯。
//  · 自选复习：选题分三级——① 做错的 / 不会的 → ② 学过的 → ③ 从未学过的。
import { paragraphs } from './structure.js';

export const LESSON_SIZE = 8;
const DAY = 86400000;

/** 最近一次学习这份材料的时间（progress.at；旧数据没有时取“学过的句子”里最晚的时间）；没学过返回 0 */
export function studiedAt(m) {
  const p = m?.progress || {}; let t = +p.at || 0;
  for (const v of Object.values(p.done || {})) if (+v > t) t = +v;
  return t;
}
/** 卡片属于哪一级：1 做错的 / 不会的；2 学过的；3 从未学过的 */
export function cardTier(c) {
  const s = c?.sch || {};
  if (!s.seen && !s.reps && s.lastQ == null && !s.lastChoice) return 3;
  if (s.lastChoice === 'dunno' || s.lastChoice === 'fuzzy' || s.lastCorrect === false || (s.lastQ != null && s.lastQ < 3) || (s.lapses > 0 && s.lastQ == null)) return 1;
  return 2;
}
export const TIER_LABEL = { 1: '① 做错的 / 不会的', 2: '② 学过的', 3: '③ 从未学过的' };

const words = en => (String(en).toLowerCase().match(/[a-z][a-z'’-]*/g) || []);

/** 每句的“不熟练分”（越高越该再学）；以及这份材料里“学过的段落”覆盖到的句子下标 */
export function weakness(m, cards = []) {
  const ss = m.sentences || []; const done = m.progress?.done || {}; const quiz = m.progress?.quiz || {};
  const paras = paragraphs(m); const studied = new Set();
  paras.forEach(g => { let any = false; for (let i = g.start; i <= g.end; i++) if (done[ss[i]?.id]) any = true; if (any) for (let i = g.start; i <= g.end; i++) studied.add(i); });
  // 没标过“学完”的句子、但打开学过（记了位置）：把读到的位置之前的段落算作学过
  const lastSi = m.progress?.last?.si;
  if (!studied.size && lastSi != null && ss.length) paras.forEach(g => { if (g.start <= lastSi) for (let i = g.start; i <= g.end; i++) studied.add(i); });
  const sentCard = new Map(), fromSent = new Map(), weakWords = new Set();
  for (const c of cards) {
    if (c.sch?.mastered) continue;
    if (c.type === 'sentence' && c.sentenceId) sentCard.set(c.sentenceId, c);
    else if (c.sentenceId) { if (!fromSent.has(c.sentenceId)) fromSent.set(c.sentenceId, []); fromSent.get(c.sentenceId).push(c); }
    if (c.type !== 'sentence' && cardTier(c) === 1) weakWords.add(String(c.term).toLowerCase().trim());
  }
  const paraOf = i => paras.findIndex(g => i >= g.start && i <= g.end);
  const w = ss.map((s, i) => {
    if (!s.en || !s.en.trim()) return -1;
    let x = 0; const sc = sentCard.get(s.id);
    if (sc) x += { 1: 3, 2: 0.5, 3: 1 }[cardTier(sc)];
    for (const c of fromSent.get(s.id) || []) x += { 1: 2, 2: 0.3, 3: 1 }[cardTier(c)];
    const ws = words(s.en); for (const t of weakWords) if (t && (/\s/.test(t) ? s.en.toLowerCase().includes(t) : ws.includes(t))) x += 1;
    const qs = quiz['para' + paraOf(i)]; if (qs != null && qs < 80) x += qs < 60 ? 1.5 : 1;
    if (studied.has(i) && !done[s.id]) x += 0.5; // 段落学过、这句还没学完
    return x;
  });
  return { w, studied };
}

/**
 * 选今天的一课：mats 全部材料；cards 全部卡片；prev 最近一次（昨天或更早）的一课 {items:[{mid,sid}]}。
 * 返回 {items:[{mid,sid}], mid, title, start, weak} 或 null（还没学过任何材料）。
 */
export function pickLesson(mats, cards = [], { prev = null, now = Date.now(), size = LESSON_SIZE } = {}) {
  let pool = mats.filter(m => m.kind !== 'book' && (m.sentences || []).length && studiedAt(m) > 0);
  if (pool.some(m => !m.sample)) pool = pool.filter(m => !m.sample);
  if (!pool.length) return null;
  pool.sort((a, b) => studiedAt(b) - studiedAt(a));
  const recent = pool.filter(m => now - studiedAt(m) <= 14 * DAY); const cand = (recent.length ? recent : pool).slice(0, 3);
  const pLast = prev?.items?.length ? prev.items[prev.items.length - 1] : null;
  let best = null;
  cand.forEach((m, rank) => {
    const ss = m.sentences; const { w, studied } = weakness(m, cards); const n = ss.length; const len = Math.min(size, n);
    const prevIdx = pLast && pLast.mid === m.id ? ss.findIndex(s => s.id === pLast.sid) : -1;
    const prevSet = new Set((prev?.items || []).filter(x => x.mid === m.id).map(x => x.sid));
    for (let st = 0; st + len <= n; st++) {
      let sum = 0, inReg = 0, valid = 0, rep = 0;
      for (let i = st; i < st + len; i++) { if (w[i] < 0) continue; valid++; sum += w[i]; if (studied.has(i)) inReg++; if (prevSet.has(ss[i].id)) rep++; }
      if (!valid || inReg === 0) continue;
      let score = sum + (2 - rank) * 0.8 + inReg * 0.2 - rep * 0.6;
      if (prevIdx >= 0 && st === prevIdx + 1) score += 2.5;  // 接着昨天那一课往下，内容连贯
      if (!best || score > best.score + 1e-9) best = { score, m, st, len, sum };
    }
  });
  if (!best) return null;
  const { m, st, len } = best;
  const items = m.sentences.slice(st, st + len).filter(s => s.en && s.en.trim()).map(s => ({ mid: m.id, sid: s.id }));
  // 材料不足 8 句：从下一份最近学过的材料里接着补（同一材料内仍相邻）
  if (items.length < size) for (const o of cand) {
    if (o.id === m.id || items.length >= size) continue;
    const { w, studied } = weakness(o, cards); let st2 = [...studied].sort((a, b) => a - b)[0] ?? 0; const need = size - items.length;
    let bestSum = -1; for (let s = 0; s + need <= o.sentences.length; s++) { let x = 0; for (let i = s; i < s + need; i++) x += Math.max(0, w[i]); if (x > bestSum) { bestSum = x; st2 = s; } }
    o.sentences.slice(st2, st2 + need).filter(s => s.en && s.en.trim()).forEach(s => items.push({ mid: o.id, sid: s.id }));
  }
  return { items, mid: m.id, title: m.title, start: st, weak: Math.round(best.sum * 10) / 10 };
}

/** 今天这一课：log = {day: {items, mid, title, done}}；同一天固定（句子被删了才重新选） */
export function lessonFor(log, day, mats, cards, { now = Date.now() } = {}) {
  const cur = log[day]; const byId = new Map(mats.map(m => [m.id, m]));
  const alive = x => byId.get(x.mid)?.sentences?.some(s => s.id === x.sid);
  if (cur?.items?.length && cur.items.every(alive)) return { lesson: cur, fresh: false };
  const prevDay = Object.keys(log).map(Number).filter(d => d < day).sort((a, b) => b - a)[0];
  const pick = pickLesson(mats, cards, { prev: prevDay != null ? log[prevDay] : null, now });
  if (!pick) return { lesson: null, fresh: false };
  return { lesson: { items: pick.items, mid: pick.mid, title: pick.title, done: false }, fresh: true };
}
/** 把一课的 {mid,sid} 展开成句子 */
export function lessonSentences(lesson, mats) {
  const byId = new Map(mats.map(m => [m.id, m])); const out = [];
  for (const x of lesson?.items || []) { const m = byId.get(x.mid); const i = m?.sentences?.findIndex(s => s.id === x.sid) ?? -1; if (i >= 0) out.push({ ...m.sentences[i], idx: i, mid: m.id, title: m.title, audioId: m.audioId || (m.source === 'audio' ? m.id : null) }); }
  return out;
}

/**
 * 自选复习的候选：scope = {mids: [...]}（null = 全部）；按 ① → ② → ③ 排好。
 * 每项 {key, tier, kind:'card'|'sent', card?, sent?: {mid, sid, en, zh, title}, label}
 *  · 卡片：按 cardTier；已「熟练」的不出现（和每日复习一致，可在生词本恢复）
 *  · 材料里还没做成卡片的句子（withSents）：段落测验没过（<60 分）→ ①；学过 → ②；没学过 → ③
 */
export function customPool(mats, cards, { mids = null, withSents = true, types = null, today = 0 } = {}) {
  const want = mids ? new Set(mids) : null; const byId = new Map(mats.map(m => [m.id, m]));
  const sentMat = new Map(); for (const m of mats) for (const s of m.sentences || []) sentMat.set(s.id, m.id);
  const inScope = c => !want || want.has(c.materialId) || want.has(sentMat.get(c.sentenceId)) || (c.materialId && want.has(byId.get(c.materialId)?.bookId));
  const out = []; const carded = new Set();
  for (const c of cards) {
    if (c.type === 'sentence' && c.sentenceId) carded.add(c.sentenceId);
    if (c.source === 'lookup' && c.sentenceId) carded.add(c.sentenceId); // v1.12.1 查询来的单词/短语卡本身就是那一句，不再重复列出材料句
    if (c.sch?.mastered || !inScope(c)) continue;
    if (types && !types.includes(c.type === 'sentence' ? 'sentence' : 'word')) continue;
    out.push({ key: 'c:' + c.id, tier: cardTier(c), kind: 'card', card: c, label: c.term, due: c.sch?.due ?? today, lastQ: c.sch?.lastQ ?? 9 });
  }
  if (withSents && (!types || types.includes('sentence'))) for (const m of mats) {
    if (m.kind === 'book') continue; if (want && !want.has(m.id) && !want.has(m.bookId)) continue;
    const ss = m.sentences || []; const done = m.progress?.done || {}; const quiz = m.progress?.quiz || {}; const paras = paragraphs(m);
    ss.forEach((s, i) => {
      if (!s.en || !s.en.trim() || carded.has(s.id)) return;
      const pi = paras.findIndex(g => i >= g.start && i <= g.end); const qs = quiz['para' + pi];
      const tier = qs != null && qs < 60 ? 1 : done[s.id] ? 2 : 3;
      out.push({ key: 's:' + m.id + ':' + s.id, tier, kind: 'sent', sent: { mid: m.id, sid: s.id, en: s.en, zh: s.zh || '', title: m.title, idx: i }, label: s.en, at: +done[s.id] || 0, idx: i, mid: m.id });
    });
  }
  // 同级内：① 最近答得最差的在前、到期早的在前；② 到期早的（快忘的）在前；③ 按材料原文顺序（先学前面的）
  const order = (a, b) => a.tier - b.tier || (a.tier === 1 ? (a.lastQ ?? 9) - (b.lastQ ?? 9) : 0) || (a.kind === b.kind ? 0 : a.kind === 'card' ? -1 : 1) || (a.kind === 'card' ? (a.due ?? 0) - (b.due ?? 0) : (a.mid === b.mid ? a.idx - b.idx : String(a.mid).localeCompare(String(b.mid))));
  return out.sort(order);
}
export const tierCounts = pool => ({ 1: pool.filter(x => x.tier === 1).length, 2: pool.filter(x => x.tier === 2).length, 3: pool.filter(x => x.tier === 3).length });
