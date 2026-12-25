// v1.13.0 核心 3650 词自适应学习规划（纯逻辑 + 本地存储 + 生词卡同步）
// 借鉴「按词频 + 分天上下午 + 紧凑网格 + 红线红勾」做法，并补齐去重、发音、自测、动态回流与顺延/提速/清零。
import * as db from './db.js';
import { dayNumber, newSchedule } from './sm2.js';
import { makeCard } from './state.js';
import { scheduleChoice } from './practice.js';

export const PLAN_KEY = 'vocab_plan_v1';
export const DAYS_OPTIONS = [7, 10, 15];
export const TOTAL_CORE = 3650;

let cachedWords = null, loadingWords = null;

/** 解析 core3650.tsv：每行 word\tphonetic\tshort_zh\tfull_zh */
export function parseCoreWords(tsv) {
  const out = [];
  for (const line of String(tsv || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [w, ph = '', sz = '', fz = ''] = line.split('\t');
    if (!w) continue;
    out.push({ i: out.length, w: w.trim(), ph: ph.trim(), sz: sz.trim(), fz: fz.trim() || sz.trim() });
  }
  return out;
}

export function setCoreWordsCache(list) { cachedWords = list; }

export async function loadCoreWords() {
  if (cachedWords) return cachedWords;
  if (loadingWords) return loadingWords;
  loadingWords = (async () => {
    const r = await fetch('data/core3650.tsv');
    if (!r.ok) throw new Error('核心词表加载失败');
    cachedWords = parseCoreWords(await r.text());
    return cachedWords;
  })();
  try { return await loadingWords; } finally { loadingWords = null; }
}

export const baseBlockSize = (targetDays, total = TOTAL_CORE) => Math.ceil(total / (targetDays * 2));
export const maxBlockLoad = (targetDays, total = TOTAL_CORE) => Math.round(baseBlockSize(targetDays, total) * 1.35);

/** 统计整份规划的进度 */
export function planStats(plan) {
  const total = plan?.totalWords || TOTAL_CORE;
  let known = 0, mastered = 0, fuzzy = 0, unknown = 0;
  const ws = plan?.words || {};
  for (const k of Object.keys(ws)) {
    const s = ws[k]?.s;
    if (s === 'mastered') mastered++;
    else if (s === 'known') known++;
    else if (s === 'fuzzy') fuzzy++;
    else if (s === 'unknown') unknown++;
  }
  const familiar = known + mastered;
  const weak = fuzzy + unknown;
  const unseen = Math.max(0, total - familiar - weak);
  const blocks = plan?.blocks || [];
  const doneBlocks = blocks.filter(b => b.done).length;
  return {
    total, known, mastered, familiar, fuzzy, unknown, weak, unseen,
    pct: total ? Math.round((familiar / total) * 1000) / 10 : 0,
    doneBlocks, totalBlocks: blocks.length,
    allFamiliar: familiar >= total && weak === 0,
  };
}

/** 获取某个词的状态对象 */
export function wordState(plan, idx) {
  return plan?.words?.[idx] || { s: 'unseen', everWeak: false, seen: 0, ok: 0, bad: 0, lastAt: 0 };
}

/** 创建新规划（7 / 10 / 15 天） */
export function createPlan(targetDays = 10, { totalWords = TOTAL_CORE, today = dayNumber(), now = Date.now() } = {}) {
  const days = DAYS_OPTIONS.includes(targetDays) ? targetDays : 10;
  const numBlocks = days * 2;
  const blocks = [];
  const base = Math.floor(totalWords / numBlocks);
  const rem = totalWords % numBlocks;
  let cur = 0;
  for (let bi = 0; bi < numBlocks; bi++) {
    const cnt = base + (bi < rem ? 1 : 0);
    const newIds = [];
    for (let k = 0; k < cnt; k++) newIds.push(cur++);
    const day = Math.floor(bi / 2) + 1;
    const slot = bi % 2 === 0 ? 'am' : 'pm';
    blocks.push({ id: `b_d${day}_${slot}`, day, slot, kind: 'main', newIds, reviewIds: [], done: false, doneAt: null, stats: null });
  }
  return {
    v: 1, targetDays: days, estDays: days, startDay: today, createdAt: now, updatedAt: now,
    totalWords, words: {}, blocks, lastAdjust: null, adjustLog: [],
  };
}

/** 更新单个词的掌握状态（不可变更新在 plan 上生效）
 * action: 'known' | 'fuzzy' | 'unknown' | 'unseen'
 * opts.isRetest: 在回流巩固区或本块速测中答对 → 升级为 mastered
 */
export function markWord(plan, idx, action, { isRetest = false, now = Date.now() } = {}) {
  if (!plan.words) plan.words = {};
  const prev = wordState(plan, idx);
  const next = { ...prev, lastAt: now };
  if (action === 'unseen') {
    next.s = 'unseen';
  } else if (action === 'unknown') {
    next.s = 'unknown'; next.everWeak = true; next.seen = (prev.seen || 0) + 1; next.bad = (prev.bad || 0) + 1;
  } else if (action === 'fuzzy') {
    next.s = 'fuzzy'; next.everWeak = true; next.seen = (prev.seen || 0) + 1; next.bad = (prev.bad || 0) + 1;
  } else if (action === 'known') {
    next.seen = (prev.seen || 0) + 1; next.ok = (prev.ok || 0) + 1;
    if (isRetest) {
      next.s = 'mastered';
    } else if (prev.s === 'mastered') {
      next.s = 'mastered';
    } else if (prev.everWeak && (prev.s === 'fuzzy' || prev.s === 'unknown')) {
      // 曾经标过模糊/不会，再次标熟（若在非速测里直接改标）先记为 known，待回流/速测通过后升 mastered
      next.s = 'known';
    } else {
      next.s = 'known';
    }
  }
  plan.words[idx] = next;
  plan.updatedAt = now;
  return next;
}

/** 批量将一组词标为认识（用于「整行划过」） */
export function markRowKnown(plan, idxs, { isRetest = false, onlyUnseen = true, now = Date.now() } = {}) {
  let n = 0;
  for (const idx of idxs) {
    const cur = wordState(plan, idx).s;
    if (onlyUnseen && cur !== 'unseen') continue;
    markWord(plan, idx, 'known', { isRetest, now });
    n++;
  }
  return n;
}

/** 取得当前推荐学习的半天块（第一个未完成块） */
export function nextBlock(plan) {
  return (plan?.blocks || []).find(b => !b.done) || null;
}

/** 给指定块追加回流词（去重） */
function addReflow(block, id, from, reason) {
  if (!block.reviewIds) block.reviewIds = [];
  const ex = block.reviewIds.find(r => r.id === id);
  if (ex) { if (reason === 'unknown') ex.reason = 'unknown'; ex.from = from; return; }
  block.reviewIds.push({ id, from, reason });
}

/** 确保存在第 bi 个块（从 0 起），不存在则按天顺延创建 */
function ensureBlockAt(plan, bi, kind = 'main') {
  while (plan.blocks.length <= bi) {
    const i = plan.blocks.length;
    const day = Math.floor(i / 2) + 1;
    const slot = i % 2 === 0 ? 'am' : 'pm';
    const prefix = kind === 'clear' ? 'c' : 'd';
    plan.blocks.push({ id: `b_${prefix}${day}_${slot}_${i}`, day, slot, kind, newIds: [], reviewIds: [], done: false, doneAt: null, stats: null });
  }
  return plan.blocks[bi];
}

function recordAdjust(plan, adj) {
  plan.lastAdjust = adj;
  plan.adjustLog = [adj, ...(plan.adjustLog || [])].slice(0, 10);
}

/**
 * 重排所有未完成的后续块：
 * - 控制单块负载 ≤ 基准块词数 × 1.35（高错率时再降速到 0.85 倍新词以利消化）
 * - 如果原定天数装不下，自动顺延天数
 * - 如果所有新词已分配完，但仍有 fuzzy/unknown，自动生成「巩固清零」块
 */
export function rebalanceUpcoming(plan, { fromIndex = 0, slowDown = false, speedUp = false, reasonText = '', adjType = 'replan', now = Date.now() } = {}) {
  const base = baseBlockSize(plan.targetDays, plan.totalWords);
  const cap = maxBlockLoad(plan.targetDays, plan.totalWords);
  const prevEst = plan.estDays || plan.targetDays;

  // 1. 保留 fromIndex 之前（含已完成）的所有块；收集 fromIndex 及之后未完成块的新词与回流词
  const donePrefix = [];
  const pendingNew = [];
  const pendingReflowByOffset = new Map(); // offset(0,1,2...) -> [{id,from,reason}]

  const seenNew = new Set();
  for (let i = 0; i < plan.blocks.length; i++) {
    const b = plan.blocks[i];
    if (i < fromIndex || b.done) {
      donePrefix.push(b);
      for (const id of b.newIds || []) seenNew.add(id);
    } else {
      const off = i - fromIndex;
      for (const r of b.reviewIds || []) {
        const s = wordState(plan, r.id).s;
        if (s === 'fuzzy' || s === 'unknown') {
          if (!pendingReflowByOffset.has(off)) pendingReflowByOffset.set(off, []);
          pendingReflowByOffset.get(off).push(r);
        }
      }
      for (const id of b.newIds || []) {
        if (!seenNew.has(id) && wordState(plan, id).s === 'unseen') {
          seenNew.add(id);
          pendingNew.push(id);
        }
      }
    }
  }

  // 把完全遗漏的 unseen 词也补进 pendingNew（防御性）
  for (let id = 0; id < plan.totalWords; id++) {
    if (!seenNew.has(id) && wordState(plan, id).s === 'unseen') {
      seenNew.add(id);
      pendingNew.push(id);
    }
  }

  // 2. 重建未完成块
  const future = [];
  const targetNewPerBlock = slowDown ? Math.max(20, Math.round(base * 0.8)) : speedUp ? Math.min(cap, Math.round(base * 1.18)) : base;
  const maxOffset = pendingReflowByOffset.size ? Math.max(...pendingReflowByOffset.keys()) : -1;

  // 若还有新词，按块填充（优先保留已有回流词，再填新词，总负载 ≤ cap）
  let cursor = 0;
  let off = 0;
  const origFutureCount = Math.max(0, plan.targetDays * 2 - donePrefix.length);

  while (cursor < pendingNew.length || off <= maxOffset) {
    const reviews = [];
    const seenR = new Set();
    for (const r of pendingReflowByOffset.get(off) || []) {
      if (!seenR.has(r.id)) { seenR.add(r.id); reviews.push(r); }
    }
    const remainingSlots = Math.max(1, origFutureCount - off);
    const remainNew = pendingNew.length - cursor;
    let takeNew = 0;
    if (remainNew > 0) {
      const evenShare = Math.ceil(remainNew / remainingSlots);
      const want = slowDown ? Math.min(evenShare, targetNewPerBlock) : speedUp ? Math.max(evenShare, targetNewPerBlock) : evenShare;
      const room = Math.max(0, cap - reviews.length);
      takeNew = Math.min(remainNew, room, want);
      // 若 room 为 0（回流词极多），本块专注回流，新词顺延到下一块
    }
    const newIds = pendingNew.slice(cursor, cursor + takeNew);
    cursor += takeNew;

    if (!newIds.length && !reviews.length) { off++; continue; }
    const idx = donePrefix.length + future.length;
    const day = Math.floor(idx / 2) + 1;
    const slot = idx % 2 === 0 ? 'am' : 'pm';
    const kind = newIds.length ? 'main' : 'clear';
    future.push({
      id: `b_${kind === 'clear' ? 'c' : 'd'}${day}_${slot}${idx >= plan.targetDays * 2 ? '_' + idx : ''}`,
      day, slot, kind, newIds, reviewIds: reviews, done: false, doneAt: null, stats: null,
    });
    off++;
    if (off > 200) break; // 防御死循环
  }

  // 3. 若所有新词都已排完/学完，检查是否还有未入队的 fuzzy / unknown 词 → 生成「巩固清零」块
  const scheduledReview = new Set();
  for (const b of future) for (const r of b.reviewIds || []) scheduledReview.add(r.id);
  const leftoverWeak = [];
  for (let id = 0; id < plan.totalWords; id++) {
    const s = wordState(plan, id).s;
    if ((s === 'unknown' || s === 'fuzzy') && !scheduledReview.has(id)) {
      leftoverWeak.push({ id, from: 'clear', reason: s });
    }
  }
  if (leftoverWeak.length) {
    // unknown 在前，fuzzy 在后
    leftoverWeak.sort((a, b) => (a.reason === b.reason ? a.id - b.id : a.reason === 'unknown' ? -1 : 1));
    const clearCap = Math.min(cap, Math.max(40, Math.round(base * 0.7)));
    for (let k = 0; k < leftoverWeak.length; k += clearCap) {
      const slice = leftoverWeak.slice(k, k + clearCap);
      const idx = donePrefix.length + future.length;
      const day = Math.floor(idx / 2) + 1;
      const slot = idx % 2 === 0 ? 'am' : 'pm';
      future.push({
        id: `b_c${day}_${slot}_${idx}`, day, slot, kind: 'clear',
        newIds: [], reviewIds: slice, done: false, doneAt: null, stats: null,
      });
    }
  }

  plan.blocks = [...donePrefix, ...future];
  plan.estDays = Math.max(1, Math.ceil(plan.blocks.length / 2));
  plan.updatedAt = now;

  const deltaDays = plan.estDays - prevEst;
  if (reasonText) {
    recordAdjust(plan, { at: now, type: adjType, deltaDays, estDays: plan.estDays, text: reasonText });
  }
  return { deltaDays, estDays: plan.estDays };
}

/**
 * 完成一个半天块并触发自适应调整：
 * 1. 本块未标记的 newIds 默认记为 known；回流词里未改标为 fuzzy/unknown 的若已点熟则升 mastered
 * 2. 本块 unknown → 下一个半天块回流；fuzzy → 下一天上午（后两个半天块）回流
 * 3. 按错误率 (>35%) / 逾期 / 单块负载 (>1.35x) 自动顺延；按连续高标熟率 (>=90%) 提速
 * 4. 全部新词学完后，若仍有待巩固词，自动生成「巩固清零」块直到 3650/3650 全熟
 */
export function completeBlock(plan, blockId, { today = dayNumber(), now = Date.now(), autoKnownUnseen = true } = {}) {
  const bi = plan.blocks.findIndex(b => b.id === blockId);
  if (bi < 0) throw new Error('找不到该学习块');
  const b = plan.blocks[bi];

  // 1. 结算本块词状态
  const allIds = [...(b.reviewIds || []).map(r => r.id), ...(b.newIds || [])];
  const reviewSet = new Set((b.reviewIds || []).map(r => r.id));
  const uniqIds = [...new Set(allIds)];

  if (autoKnownUnseen) {
    for (const id of b.newIds || []) {
      if (wordState(plan, id).s === 'unseen') markWord(plan, id, 'known', { isRetest: false, now });
    }
  }

  let known = 0, mastered = 0, fuzzy = 0, unknown = 0;
  const unknowns = [], fuzzies = [];
  for (const id of uniqIds) {
    const st = wordState(plan, id);
    if (st.s === 'unknown') { unknown++; unknowns.push(id); }
    else if (st.s === 'fuzzy') { fuzzy++; fuzzies.push(id); }
    else if (st.s === 'mastered') mastered++;
    else if (st.s === 'known') {
      // 如果是在回流/清零块里标熟，升级为 mastered
      if (reviewSet.has(id) || b.kind === 'clear') {
        markWord(plan, id, 'known', { isRetest: true, now });
        mastered++;
      } else {
        known++;
      }
    }
  }
  const total = uniqIds.length || 1;
  const weakCount = unknown + fuzzy;
  const weakRate = weakCount / total;
  b.done = true;
  b.doneAt = now;
  b.stats = { total: uniqIds.length, known, mastered, fuzzy, unknown, weakRate: Math.round(weakRate * 1000) / 1000 };

  // 2. 排入回流巩固词
  if (unknowns.length) {
    const nextB = ensureBlockAt(plan, bi + 1, b.kind === 'clear' ? 'clear' : 'main');
    for (const id of unknowns) addReflow(nextB, id, b.id, 'unknown');
  }
  if (fuzzies.length) {
    // 下一天上午（当前是上午 → +2，当前是下午 → +1 即明天上午；为了与 unknown 错开且符合「下一天上午或后两块」，取 +2 更从容）
    const off = b.slot === 'am' ? 2 : 2;
    const targetB = ensureBlockAt(plan, bi + off, b.kind === 'clear' ? 'clear' : 'main');
    for (const id of fuzzies) addReflow(targetB, id, b.id, 'fuzzy');
  }

  // 3. 判断是否需要降速顺延 / 提速 / 清零
  const prevEst = plan.estDays || plan.targetDays;
  const elapsedBlocks = Math.max(0, (today - plan.startDay) * 2);
  const overdueCount = plan.blocks.filter((x, i) => !x.done && i < elapsedBlocks).length;
  const cap = maxBlockLoad(plan.targetDays, plan.totalWords);
  const anyOverload = plan.blocks.some((x, i) => i > bi && !x.done && ((x.newIds?.length || 0) + (x.reviewIds?.length || 0)) > cap);

  const recentDone = plan.blocks.filter(x => x.done && x.stats).slice(-2);
  const highMastery = recentDone.length >= 2 && recentDone.every(x => (x.stats.weakRate ?? 1) <= 0.10);

  const slowDown = weakRate > 0.35 || overdueCount >= 2;
  const speedUp = !slowDown && highMastery && !anyOverload;

  const { deltaDays, estDays } = rebalanceUpcoming(plan, {
    fromIndex: bi + 1, slowDown, speedUp, now,
  });

  // 4. 生成清晰的中文调整说明
  const stAll = planStats(plan);
  let text = '';
  let adjType = 'reflow';
  if (stAll.allFamiliar) {
    adjType = 'done';
    text = `🎉 恭喜！全部 ${stAll.total} 个核心词已熟悉掌握，全盘红勾达成！`;
  } else if (stAll.unseen === 0 && stAll.weak > 0) {
    adjType = 'clear';
    text = `全部新词已过完！已为剩余 ${stAll.weak} 个待巩固词生成「巩固清零」块，集中攻克后即可 100% 掌握。`;
  } else if (slowDown || deltaDays > 0) {
    adjType = 'extend';
    const pctStr = Math.round(weakRate * 100);
    text = deltaDays > 0
      ? `因本块待巩固词较多（${pctStr}%，${weakCount} 词），已排入后续回流复习，并将计划自动顺延 ${deltaDays} 天（预计 ${estDays} 天）以保证消化。`
      : `已将 ${weakCount} 个待巩固词排入回流复习，并平滑下调后续每块新词量，确保单块不超负荷。`;
  } else if (speedUp) {
    adjType = 'speedup';
    const okPct = Math.round((1 - weakRate) * 100);
    text = deltaDays < 0
      ? `连续 2 块掌握率 ≥90%（本块 ${okPct}%）！已适当提速，预计可提前 ${Math.abs(deltaDays)} 天完成（共 ${estDays} 天），可随时解锁下一块。`
      : `连续掌握率 ≥90%（本块 ${okPct}%）！状态很稳，可以直接解锁下一块继续推进。`;
  } else if (weakCount > 0) {
    adjType = 'reflow';
    const parts = [];
    if (unknowns.length) parts.push(`${unknowns.length} 个不认识词已排入下一半天块`);
    if (fuzzies.length) parts.push(`${fuzzies.length} 个模糊词已排入后两块回流`);
    text = `本块已完成 ✓！${parts.join('，')}。`;
  } else {
    adjType = 'ok';
    text = `本块 ${uniqIds.length} 词全部通过 ✓！继续保持这个节奏。`;
  }

  recordAdjust(plan, { at: now, type: adjType, deltaDays, estDays, weakCount, text });
  return { stats: b.stats, adjust: plan.lastAdjust, planStats: stAll };
}

/** 切换周期（7 / 10 / 15 天）或手动重排：保留已学进度与状态，仅重排剩余词 */
export function switchCycle(plan, newTargetDays, { today = dayNumber(), now = Date.now() } = {}) {
  const days = DAYS_OPTIONS.includes(newTargetDays) ? newTargetDays : plan.targetDays;
  const changed = days !== plan.targetDays;
  plan.targetDays = days;
  const doneCount = plan.blocks.filter(b => b.done).length;
  // 把未完成的块移到末尾后统一重排
  const doneBlocks = plan.blocks.filter(b => b.done);
  const undoneBlocks = plan.blocks.filter(b => !b.done);
  plan.blocks = [...doneBlocks, ...undoneBlocks];

  const { estDays } = rebalanceUpcoming(plan, { fromIndex: doneCount, now });
  const st = planStats(plan);
  const text = changed
    ? `已切换为 ${days} 天节奏（保留已掌握 ${st.familiar} 词），剩余 ${st.unseen} 新词与 ${st.weak} 待巩固词已重排，预计总计 ${estDays} 天。`
    : `已根据当前进度重新规划：已掌握 ${st.familiar} 词，剩余 ${st.unseen} 新词与 ${st.weak} 待巩固词已平滑分配，预计总计 ${estDays} 天。`;
  recordAdjust(plan, { at: now, type: changed ? 'switch' : 'replan', deltaDays: 0, estDays, text });
  return plan;
}

/** 将一批核心词的掌握情况同步到 cards 表（支持原有复习页和云同步） */
export async function syncWordsToCards(wordsList, idxs, plan, now = Date.now()) {
  if (!wordsList?.length || !idxs?.length) return 0;
  const existing = await db.cards.all();
  const byTerm = new Map();
  for (const c of existing) if (c.type !== 'sentence' && c.term) byTerm.set(c.term.trim().toLowerCase(), c);

  let touched = 0;
  for (const idx of idxs) {
    const item = wordsList[idx]; if (!item) continue;
    const st = wordState(plan, idx);
    if (st.s === 'unseen') continue;
    // 只把「模糊 / 不认识」以及曾经弱过或已通过复测的词写入生词卡，避免一口气灌入 3650 张已知基础词把原有复习队列淹没
    if (st.s === 'known' && !st.everWeak) continue;

    const key = item.w.toLowerCase();
    let card = byTerm.get(key);
    if (!card) {
      card = makeCard({ type: 'word', term: item.w, zh: item.fz || item.sz, phonetic: item.ph || '', source: 'vocabplan', note: '核心3650词规划' });
      byTerm.set(key, card);
    }
    if (st.s === 'unknown') {
      card.sch = scheduleChoice(card.sch || newSchedule(now), 'dunno', false, now).sch;
    } else if (st.s === 'fuzzy') {
      card.sch = scheduleChoice(card.sch || newSchedule(now), 'fuzzy', false, now).sch;
    } else if (st.s === 'mastered') {
      card.sch = scheduleChoice(card.sch || newSchedule(now), 'master', true, now).sch;
    } else if (st.s === 'known' && st.everWeak) {
      card.sch = scheduleChoice(card.sch || newSchedule(now), 'know', true, now).sch;
    }
    await db.cards.save(card);
    touched++;
  }
  return touched;
}

/** 本地存储读写 */
export async function getPlan() { return db.meta.get(PLAN_KEY, null); }
export async function savePlan(plan) { return db.meta.set(PLAN_KEY, plan); }
export async function resetPlan() { return db.meta.set(PLAN_KEY, null); }

/** 获取某块的标题文案 */
export function blockTitle(b) {
  const slotZh = b.slot === 'am' ? '上午' : '下午';
  return b.kind === 'clear' ? `巩固清零 · 第${b.day}天 ${slotZh}` : `第${b.day}天 · ${slotZh}`;
}
export function blockWordCount(b) {
  const s = new Set([...(b.reviewIds || []).map(r => r.id), ...(b.newIds || [])]);
  return s.size;
}
