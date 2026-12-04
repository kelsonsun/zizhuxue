// v1.12 「素材导入」页的「最近导入」：按导入时间倒序（示例材料、书的各章不单列，整本书算一条），分页往下翻。
export const PAGE = 15;
const cut = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s; };
export function recentImports(mats) {
  return mats.filter(m => !m.sample && !m.bookId).sort((a, b) => (b.created || 0) - (a.created || 0));
}
/** 一条的简要提炼：标题（没有就用第一句）+ 开头一句（和标题不重复时） */
export function brief(m, all = []) {
  const first = (m.sentences || []).find(s => (s.en || s.zh || '').trim()) || (m.kind === 'book' ? (all.filter(x => x.bookId === m.id).sort((a, b) => a.chapterNo - b.chapterNo)[0]?.sentences || []).find(s => (s.en || '').trim()) : null);
  const firstText = first ? (first.en || first.zh) : '';
  const title = String(m.title || '').trim() ? cut(m.title, 40) : cut(firstText || '（无标题）', 64);
  const t0 = String(m.title || '').trim() || firstText;
  const lead = firstText && !t0.startsWith(cut(firstText, 20).replace(/…$/, '')) ? cut(firstText, 64) : '';
  return { title, lead, zh: first?.zh ? cut(first.zh, 40) : '' };
}
export const pageOf = (list, page, size = PAGE) => ({ items: list.slice(0, (page + 1) * size), more: list.length > (page + 1) * size });
