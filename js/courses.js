// v1.14.0 内置可选课程：目录读取、按需加载课程包、幂等写入材料库（单课/整书）、错题加入复习卡
import * as db from './db.js';
import { makeCard, CARD_TYPE } from './state.js';

export const COURSE_FOLDER = { id: 'f_courses', name: '可选课程' };
export const materialIdOf = id => 'course_' + id;
export const chapterIdOf = (id, idx) => `course_${id}_u${idx + 1}`;

let catCache = null;
const courseCache = new Map();

export async function loadCatalog(fetchFn = globalThis.fetch) {
  if (catCache) return catCache;
  const r = await fetchFn('./data/courses/catalog.json');
  if (!r.ok) throw new Error('课程目录加载失败（' + r.status + '）');
  catCache = await r.json();
  return catCache;
}

export async function loadCourse(id, fetchFn = globalThis.fetch) {
  if (courseCache.has(id)) return courseCache.get(id);
  const r = await fetchFn(`./data/courses/${encodeURIComponent(id)}.json`);
  if (!r.ok) throw new Error('课程内容加载失败（' + r.status + '）');
  const d = await r.json();
  courseCache.set(id, d);
  return d;
}

/** 把单个单元的条目转成 lesson.js 可直接朗读/拆词/收藏的 sentences 数组 */
export function unitItemsToSentences(kind, items, unitIdx = 0) {
  return (items || []).map((it, i) => {
    const sid = `s${unitIdx}_${i}`;
    if (kind === 'vocab') {
      const en = it.ex ? `${it.word} — ${it.ex}` : it.word;
      const parts = [it.phonetic, it.zh, it.exZh || it.hint].filter(Boolean);
      return { id: sid, en, zh: parts.join(' · '), p: Math.floor(i / 5) };
    }
    if (kind === 'prep') {
      const en = `${it.word} (${it.colloc}) — ${it.en}`;
      const zh = `${it.phonetic ? it.phonetic + ' ' : ''}${it.pos || 'prep.'} ${it.zh}｜${it.zhSent}`;
      return { id: sid, en, zh, p: Math.floor(i / 5) };
    }
    return { id: sid, en: it.en || '', zh: it.zh || '', p: Math.floor(i / 5) };
  });
}

/** 纯函数：把课程 JSON 转换成待写入 materials 表的 { top, chapters } */
export function courseToMaterials(courseData, meta = {}) {
  const id = courseData.id;
  const matId = materialIdOf(id);
  const tags = Array.isArray(meta.tags) && meta.tags.length ? [...meta.tags] : ['可选课程'];
  const base = {
    source: 'course',
    courseId: id,
    courseKind: courseData.kind,
    folder: { ...COURSE_FOLDER },
    tags,
  };

  if (courseData.kind === 'quiz') {
    const sentences = (courseData.items || []).map((it, i) => {
      const ansText = (it.options || [])[it.ans] || it.phrase || '';
      const filled = String(it.q || '').replace(/_{2,}/, ansText);
      const zh = `【考点】${it.phrase}（${it.zh}）— ${it.explain}`;
      return { id: `q_${i}`, en: filled, zh, p: Math.floor(i / 5) };
    });
    return {
      top: { id: matId, title: courseData.title, ...base, sentences, progress: { done: {}, last: null, quiz: {} } },
      chapters: [],
    };
  }

  const units = courseData.units || [];
  if (units.length <= 1) {
    const sentences = unitItemsToSentences(courseData.kind, units[0]?.items || [], 0);
    return {
      top: { id: matId, title: courseData.title, ...base, sentences, progress: { done: {}, last: null, quiz: {} } },
      chapters: [],
    };
  }

  const chapters = units.map((u, idx) => ({
    id: chapterIdOf(id, idx),
    bookId: matId,
    chapterNo: idx + 1,
    title: u.title || `第 ${idx + 1} 单元`,
    source: 'course',
    courseId: id,
    courseKind: courseData.kind,
    sentences: unitItemsToSentences(courseData.kind, u.items || [], idx),
    progress: { done: {}, last: null, quiz: {} },
  }));
  const top = {
    id: matId,
    kind: 'book',
    title: courseData.title,
    ...base,
    chapters: chapters.map(c => c.id),
    progress: { lastChapter: chapters[0]?.id || null },
  };
  return { top, chapters };
}

/** 幂等导入课程到材料库（防重复导入） */
export async function importCourse(id, meta = {}, deps = {}) {
  const store = deps.db || db;
  const loader = deps.loadCourse || loadCourse;
  const matId = materialIdOf(id);
  const existing = await store.materials.get(matId);
  if (existing && !existing._del) {
    return { already: true, id: matId, mat: existing };
  }
  const data = await loader(id);
  const { top, chapters } = courseToMaterials(data, meta);
  for (const ch of chapters) await store.materials.save(ch);
  await store.materials.save(top);
  return { already: false, id: matId, mat: top, chaptersCount: chapters.length };
}

/** 返回当前材料库里已加入的课程 ID 集合 */
export async function importedCourseIds(store = db) {
  const mats = await store.materials.all();
  const set = new Set();
  for (const m of mats) {
    if (!m || m._del || m.bookId) continue;
    if (m.courseId) set.add(m.courseId);
    else if (typeof m.id === 'string' && m.id.startsWith('course_')) set.add(m.id.slice(7));
  }
  return set;
}

/** 计算已加入课程的学习入口路由 */
export function studyRouteOf(meta) {
  if (!meta) return '#/courses';
  const matId = materialIdOf(meta.id);
  if (meta.kind === 'quiz') return `#/courses/quiz/${encodeURIComponent(meta.id)}`;
  if (meta.units > 1) return `#/book/${encodeURIComponent(matId)}`;
  return `#/lesson/${encodeURIComponent(matId)}`;
}

/** 把错题/介词一键加入生词复习卡（按 term 去重） */
export async function addItemToReview({ term, zh, phonetic = '', en = '', zhSent = '', courseId = '' }, store = db) {
  const cleanTerm = String(term || '').trim();
  if (!cleanTerm) return { added: false };
  const all = await store.cards.all();
  const hit = all.find(c => !c._del && String(c.term || '').trim().toLowerCase() === cleanTerm.toLowerCase());
  if (hit) return { added: false, card: hit };
  const card = makeCard({
    type: cleanTerm.includes(' ') ? CARD_TYPE.phrase : CARD_TYPE.word,
    term: cleanTerm,
    zh: String(zh || '').trim(),
    phonetic: String(phonetic || '').trim(),
    sentence: en ? { en, zh: zhSent || '' } : null,
    materialId: courseId ? materialIdOf(courseId) : '',
    source: 'course',
  });
  await store.cards.save(card);
  return { added: true, card };
}
