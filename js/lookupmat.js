import { isDeleted } from './syncmerge.js';
// v1.12.1 查询与翻译 → 立即学习 / 加入复习：查到的内容（单词、短语、一句、多句；英译中或中译英）自动存成一份材料（来源「查询与翻译」），
// 英文部分是学习对象，中文作释义；同一内容重复查不重复建（材料 id 由英文内容算出，换设备查同一句也是同一份，走现有材料云同步）。
import * as db from './db.js';
import { makeCard } from './state.js';
import { splitEnglish, splitChinese } from './textproc.js';

export const FOLDER = { id: 'f_lookup', name: '查询与翻译' };
const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
function hash(s) { let h1 = 0x811c9dc5, h2 = 0x1505; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = (Math.imul(h2, 33) + c) >>> 0; } return h1.toString(36) + h2.toString(36); }
const brief = zh => norm(String(zh || '').split(/\s*\|\s*|\n/).slice(0, 3).join('；'));

/** 查询结果 → 学习行 [{en, zh}]（英文是学习对象，中文是释义）；没有英文时返回 [] */
export function rowsOf(r) {
  if (!r) return [];
  if (r.word) return [{ en: r.word.w, zh: brief(r.word.zh), phonetic: r.word.phonetic || '' }];
  if (r.rev?.length) { const x = r.rev[0]; return [{ en: x.w, zh: norm(r.q) + (x.zh ? '（' + brief(x.zh) + '）' : '') }]; }
  if (!r.tr) return [];
  const en = norm(r.dir === 'en2zh' ? r.q : r.tr), zh = norm(r.dir === 'en2zh' ? r.tr : r.q); if (!en) return [];
  const es = splitEnglish(en).map(norm).filter(Boolean), zs = splitChinese(zh).map(norm).filter(Boolean);
  if (es.length > 1 && es.length === zs.length) return es.map((e, i) => ({ en: e, zh: zs[i] }));
  if (es.length > 1) return es.map((e, i) => ({ en: e, zh: i === 0 ? zh : '' })); // 句数对不上：整段中文放在第一句
  return [{ en, zh }];
}
export const keyOf = rows => rows.map(x => norm(x.en).toLowerCase()).join(' ');
export const idOf = rows => 'lk_' + hash(keyOf(rows));

/** 生成 / 找到对应的材料（不重复建）。返回 {m, created} */
export async function ensureMaterial(r) {
  const rows = rowsOf(r); if (!rows.length) throw new Error('这条结果没有英文，没法学');
  const id = idOf(rows); const old = await db.materials.get(id);
  if (old && !isDeleted(old)) return { m: old, created: false }; // 删掉过的：重新保存会清掉删除标记，材料复活
  const title = rows[0].en.length > 30 ? rows[0].en.slice(0, 29).replace(/\s+\S*$/, '') + '…' : rows[0].en;
  const m = { id, title, source: 'lookup', tags: [], folder: { ...FOLDER }, lookup: { q: norm(r.q), dir: r.dir || (r.rev ? 'zh2en' : 'en2zh'), prov: r.prov || '' },
    sentences: rows.map((x, i) => ({ id: id + '-s' + i, en: x.en, zh: x.zh || '', speaker: '' })), progress: { done: {}, last: null, quiz: {} } };
  await db.materials.save(m);
  const reg = await db.meta.get('libFolders', []); if (!reg.some(f => f.id === FOLDER.id)) await db.meta.set('libFolders', [...reg, { ...FOLDER, created: Date.now() }]);
  return { m, created: true };
}
const isWordish = en => { const n = (en.match(/[A-Za-z][A-Za-z'’-]*/g) || []).length; return n >= 1 && n <= 4 && !/[.!?]$/.test(en.trim()); };
/** 给材料的每一句建复习卡（已有同样内容的卡就不重复建）；返回新建张数 */
export async function ensureCards(m, { phonetic = '' } = {}) {
  const cards = await db.cards.all(); let n = 0;
  for (const s of m.sentences || []) {
    if (!s.en) continue; const w = isWordish(s.en); const term = w ? s.en.trim() : s.en.trim();
    if (cards.some(c => c.sentenceId === s.id || c.term.trim().toLowerCase() === term.toLowerCase())) continue;
    const c = makeCard({ type: w ? (/\s/.test(term) ? 'phrase' : 'word') : 'sentence', term, zh: s.zh || '', phonetic: w ? phonetic : '', sentence: w ? null : { en: s.en, zh: s.zh || '' }, material: m.id, sentenceId: s.id, source: 'lookup' });
    await db.cards.save(c); cards.push(c); n++;
  }
  return n;
}
