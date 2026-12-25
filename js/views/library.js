import * as db from '../db.js';
import * as tts from '../tts.js';
import { CARD_TYPE, settings, saveSettings } from '../state.js';
import { deleteMaterials } from '../matdelete.js';
import { $, $$, esc, fmtDate, toast, sheet, confirmDlg, hilite, relDay } from '../ui.js';
import * as F from '../folders.js';
import { studiedAt } from '../daylesson.js';
import { isDue, isNew, dayNumber } from '../sm2.js';
import { isMastered, restorePractice } from '../practice.js';
import { mountRootBox } from '../rootbox.js';
import { progressOf } from '../structure.js';

const bookPct = chs => { let d = 0, t = 0; for (const c of chs) { const p = progressOf(c); d += p.done; t += p.total; } return t ? Math.round(100 * d / t) : 0; };
let tab = 'mat', q = '', fold = '', ctype = '', selMode = false; const picked = new Set(); // fold：'' 全部 · '_none' 未归类 · 文件夹 id
// 排序：选择记在设置里；“手动”顺序是材料 id 的列表（新导入、还没排过的放最前）
export const SORTS = { progress: '学习进度', recent: '最近学习', created: '导入时间', title: '标题', manual: '手动排序' };
export const DEFAULT_SORT = 'progress'; // v1.12 默认按进度排
export function sortMats(list, key, { pct = () => 0, order = [] } = {}) {
  const a = [...list]; const rec = m => studiedAt(m) || m.created || 0; // v1.12「最近学习」按真正学习的时间（以前按任意修改时间）
  if (key === 'created') return a.sort((x, y) => (y.created || 0) - (x.created || 0));
  if (key === 'title') return a.sort((x, y) => String(x.title).localeCompare(String(y.title), 'zh-Hans-CN', { numeric: true }));
  if (key === 'progress') return a.sort((x, y) => pct(y) - pct(x) || rec(y) - rec(x));
  if (key === 'manual') { const pos = new Map(order.map((id, i) => [id, i])); return a.sort((x, y) => (pos.has(x.id) ? pos.get(x.id) : -1) - (pos.has(y.id) ? pos.get(y.id) : -1) || (y.created || 0) - (x.created || 0)); }
  return a.sort((x, y) => rec(y) - rec(x) || (y.created || 0) - (x.created || 0)); // 同一毫秒保存的：按导入时间，顺序稳定
}
/** 把“可见列表的新顺序”写回完整顺序：可见项占用的位置不变，只在这些位置之间重排 */
export function mergeOrder(full, visibleNew) {
  const vis = new Set(visibleNew); const slots = full.map((id, i) => vis.has(id) ? i : -1).filter(i => i >= 0); const out = [...full];
  slots.forEach((slot, k) => { out[slot] = visibleNew[k]; }); return out;
}
/** 输入文件夹名（新建 / 改名）：submit(name) 出错（如重名）时在框里提示、不关框；成功返回 submit 的结果，取消返回 null */
function askName(title, val, submit) {
  return new Promise(res => {
    let done = false; const fin = v => { if (done) return; done = true; res(v); };
    const sh = sheet(`<h3>${esc(title)}</h3><form id="fnForm"><div class="field"><label for="fnIn">文件夹名</label><input id="fnIn" maxlength="30" value="${esc(val)}" placeholder="例如：看病、工作、美剧" autocomplete="off"></div><div class="warn small" id="fnErr" role="alert"></div><div class="row gap"><button type="button" class="btn" data-close>取消</button><button class="btn primary grow" id="fnOk">确定</button></div></form>`, { cls: 'small', onClose: () => fin(null) });
    const inp = $('#fnIn', sh.el); setTimeout(() => inp.focus(), 50);
    $('#fnForm', sh.el).onsubmit = async e => {
      e.preventDefault(); const v = inp.value.trim(); if (!v) { $('#fnErr', sh.el).textContent = '请输入文件夹名'; return; }
      try { const r = await submit(v); fin(r); sh.close(); } catch (err) { $('#fnErr', sh.el).textContent = err.message; toast(err.message); }
    };
  });
}
export async function render(root) {
  /** 把材料放进文件夹 / 移出文件夹（一份或多份） */
  const moveTo = async ids => {
    const mats = await db.materials.all(); const folders = await F.all(mats); const one = ids.length === 1 ? mats.find(m => m.id === ids[0]) : null; const cur = one ? F.folderOf(one)?.id || null : undefined;
    const sh = sheet(`<h3>${one ? `把「${esc(one.title)}」放进` : `把所选 ${ids.length} 份放进`}</h3><div class="list" id="fmList">${folders.map(f => `<button class="item ${cur === f.id ? 'on' : ''}" data-to="${esc(f.id)}"><b>📁 ${esc(f.name)}</b><span class="muted small">${F.countIn(mats, f.id)} 份${cur === f.id ? ' · 现在在这里' : ''}</span></button>`).join('') || '<p class="muted">还没有文件夹。</p>'}
      <button class="item" data-to="_new"><b>＋ 新建文件夹并放进去</b></button>${cur !== null ? '<button class="item" data-to="_none"><b>移出文件夹（未归类）</b></button>' : ''}</div>`, { cls: 'small' });
    $$('[data-to]', sh.el).forEach(b => b.onclick = async () => {
      let to = b.dataset.to; sh.close();
      try {
        if (to === '_new') { const nf = await askName('新建文件夹', '', F.create); if (!nf) return; to = nf.id; }
        const k = await F.move(ids, to === '_none' ? null : to); const name = to === '_none' ? '未归类' : (await F.all()).find(f => f.id === to)?.name;
        toast(k ? `已把 ${k} 份放进「${name}」` : '没有变化'); if (selMode) { picked.clear(); selMode = false; } draw();
      } catch (e) { toast(e.message); }
    });
  };
  const draw = async () => {
    const [mats, cards] = await Promise.all([db.materials.all(), db.cards.all()]);
    const byId = new Map(mats.map(m => [m.id, m]));
    const folders = await F.all(mats);
    if (fold && fold !== '_none' && !folders.some(f => f.id === fold)) fold = '';
    const sortKey = SORTS[settings.libSort] ? settings.libSort : DEFAULT_SORT;
    const pctOf = m => m.kind === 'book' ? bookPct(mats.filter(x => x.bookId === m.id)) : progressOf(m).pct;
    const lastOf = m => m.kind === 'book' ? Math.max(0, ...mats.filter(x => x.bookId === m.id).map(studiedAt)) : studiedAt(m);
    const inFold = m => { const top = m.bookId ? byId.get(m.bookId) || m : m; const f = F.folderOf(top); return !fold || (fold === '_none' ? !f : f?.id === fold); };
    const hay = m => (m.title + ' ' + (m.tags || []).join(' ') + ' ' + (m.sentences || []).map(s => s.en + s.zh).join(' ')).toLowerCase(); // 旧标签仍能搜到
    const shown = mats.filter(m => (!m.bookId || q) && inFold(m) && (!q || hay(m).includes(q.toLowerCase())));
    const fullOrder = sortMats(mats.filter(m => !m.bookId), 'manual', { order: settings.libOrder || [] }).map(m => m.id);
    const vis = sortMats(shown, sortKey, { pct: pctOf, order: fullOrder }).map(m => m.kind === 'book' ? m : m);
    for (const id of [...picked]) if (!byId.has(id)) picked.delete(id);
    const tops = mats.filter(m => !m.bookId); const curF = folders.find(f => f.id === fold);
    root.innerHTML = `
    <header class="top"><h1>个人材料库</h1><a class="btn" href="#/roots" id="toRoots">🌳 词根地图</a><span class="muted">${tops.length} 份材料/书 · ${cards.length} 张卡片</span></header>
    <a class="crs-banner" href="#/courses" id="toCourses"><div><b>✨ 内置可选课程</b><span class="muted small">5 大系列 · 15 门现成课程，按需加入离线学</span></div><span class="crs-arrow">逛逛 ›</span></a>
    <div class="seg"><a href="#" data-tab="mat" class="${tab === 'mat' ? 'on' : ''}">材料</a><a href="#" data-tab="card" class="${tab === 'card' ? 'on' : ''}">生词本 / 卡片</a></div>
    <div class="searchrow"><input id="q" type="search" placeholder="搜索${tab === 'mat' ? '标题、句子' : '词、释义、原句'}" value="${esc(q)}" aria-label="搜索">${tab === 'mat' ? `<select id="msort" aria-label="材料排序">${Object.entries(SORTS).map(([k, v]) => `<option value="${k}" ${sortKey === k ? 'selected' : ''}>${v}</option>`).join('')}</select>` : ''}</div>
    ${tab === 'mat' ? `
      ${folders.length ? `<div class="fbar" id="fbar" role="tablist" aria-label="文件夹"><button class="chip ${!fold ? 'on' : ''}" data-f="">全部 ${tops.length}</button>${folders.map(f => `<button class="chip fchip ${fold === f.id ? 'on' : ''}" data-f="${esc(f.id)}">📁 ${esc(f.name)} ${F.countIn(mats, f.id)}</button>`).join('')}${folders.length ? `<button class="chip ${fold === '_none' ? 'on' : ''}" data-f="_none">未归类 ${tops.filter(m => !F.folderOf(m)).length}</button>` : ''}</div>` : ''}
      ${curF ? `<div class="row gap fcur"><b class="grow">📁 ${esc(curF.name)}</b><button class="btn" id="fren">改名</button><button class="btn danger" id="fdel">删除文件夹</button></div>` : ''}
      <div class="row gap wrap libbar"><button class="btn" id="msel" aria-pressed="${selMode}">${selMode ? '完成' : '🗑 选择 / 删除'}</button>${selMode ? '' : '<button class="btn fnew" id="fnew">＋ 新建文件夹</button>'}</div>
      ${sortKey === 'manual' && !selMode ? '<p class="muted small">按住右边 ≡ 拖动，或点 ↑ ↓ 调整顺序，会自动记住。</p>' : ''}
      <div class="list" id="mlist">${vis.map(m => {
        const book = m.kind === 'book'; const parent = m.bookId ? byId.get(m.bookId) : null; const chs = book ? mats.filter(x => x.bookId === m.id) : [];
        const pct = pctOf(m);
        const fo = F.folderOf(book || !parent ? m : parent); const last = lastOf(m);
        return `<div class="mrow ${picked.has(m.id) ? 'picked' : ''}" data-id="${m.id}">${selMode ? `<label class="check mpick"><input type="checkbox" data-pick="${m.id}" ${picked.has(m.id) ? 'checked' : ''} aria-label="选择「${esc(m.title)}」"></label>` : ''}<a class="item grow" href="${book ? '#/book/' + m.id : '#/lesson/' + m.id}"><b>${book ? '📖 ' : ''}${esc(m.title)}</b><span class="muted small mmeta">${book ? `${chs.length} 章 · ${chs.reduce((a, c) => a + c.sentences.length, 0)} 句 · ${m.pages || '?'} 页` : `${parent ? '《' + esc(parent.title) + '》第 ' + m.chapterNo + ' 章 · ' : ''}${m.sentences.length} 句`}${fo && !fold ? ` · 📁 ${esc(fo.name)}` : ''}</span>
        <span class="mstat"><span class="mpct">进度 <strong>${pct}%</strong></span><span>最近学习 <strong class="mlast">${last ? relDay(last) : '未学'}</strong></span><span>导入 <strong class="mcreated">${fmtDate(m.created || m.updatedAt || Date.now())}</strong></span></span><i class="pbar" aria-hidden="true"><i style="width:${pct}%"></i></i></a>${selMode ? `<button class="btn danger mdel1" data-del="${m.id}" aria-label="删除「${esc(m.title)}」">🗑</button>` : sortKey === 'manual' ? `<div class="mctl"><button class="btn mv" data-up="${m.id}" aria-label="上移">↑</button><button class="btn mv" data-down="${m.id}" aria-label="下移">↓</button></div><span class="drag" data-drag role="button" aria-label="拖动排序" tabindex="-1">≡</span>` : (m.bookId ? '' : `<button class="mini mfold" data-mv="${m.id}" aria-label="把「${esc(m.title)}」放进文件夹" title="放进文件夹">📁</button>`)}</div>`; }).join('') || '<div class="empty"><p>没有符合的材料。</p><a class="btn primary" href="#/import">导入第一份材料</a></div>'}</div>
      ${selMode ? `<div class="selbar"><button class="btn" id="mall">${vis.length && vis.every(m => picked.has(m.id)) ? '全不选' : '全选'}</button><span class="grow muted">已选 ${[...picked].filter(id => byId.has(id)).length} 份</span><button class="btn" id="mmove" ${picked.size ? '' : 'disabled'}>📁 移到…</button><button class="btn danger" id="mdel" ${picked.size ? '' : 'disabled'}>删除所选</button></div>` : ''}` : `
      <div class="chips"><button class="chip ${!ctype ? 'on' : ''}" data-ct="">全部</button>${Object.entries(CARD_TYPE).map(([k, v]) => `<button class="chip ${ctype === k ? 'on' : ''}" data-ct="${k}">${v}</button>`).join('')}${cards.some(isMastered) ? `<button class="chip ${ctype === 'mastered' ? 'on' : ''}" data-ct="mastered">⭐ 已熟练 ${cards.filter(isMastered).length}</button>` : ''}</div>
      <div class="list">${cards.filter(c => (!ctype || (ctype === 'mastered' ? isMastered(c) : c.type === ctype)) && (!q || (c.term + c.zh + (c.sentence?.en || '')).toLowerCase().includes(q.toLowerCase()))).sort((a, b) => b.created - a.created).map(c => `
        <div class="item card-item" data-c="${c.id}"><div class="row"><b class="grow">${esc(c.term)}</b><span class="tag">${(CARD_TYPE[c.type] || '词')}</span><button class="mini" data-say aria-label="朗读">🔊</button></div>
          ${c.phonetic ? `<span class="muted">/${esc(c.phonetic)}/</span>` : ''}
          <div class="zhline">${esc(c.zh) || '<span class="warn">（释义为空，点这里补充）</span>'}</div>
          ${c.sentence?.en && c.type !== 'sentence' ? `<div class="muted small">原句：${hilite(c.sentence.en, c.term)}</div>` : ''}
          ${isMastered(c) ? `<div class="row gap mrow2"><span class="tag mastered">⭐ 已熟练 · 不再出现</span><button class="btn restore" data-restore="${c.id}">↩︎ 恢复练习</button></div>` : `<div class="muted small">${isNew(c) ? '新卡' : isDue(c) ? '今天到期' : '下次复习 ' + (c.sch.due - dayNumber()) + ' 天后'}</div>`}</div>`).join('') || '<div class="empty"><p>还没有卡片。在材料里点一个词，或点 ☆ 收藏句子。</p></div>'}</div>`}`;
    bind(cards, vis, fullOrder);
  };
  const bind = (cards, vis, fullOrder) => {
    const saveOrder = visIds => saveSettings({ libOrder: mergeOrder(fullOrder, visIds.filter(id => fullOrder.includes(id))) });
    $('#msort', root)?.addEventListener('change', async e => { await saveSettings({ libSort: e.target.value }); if (e.target.value === 'manual' && !(settings.libOrder || []).length) { const cur = vis.filter(m => !m.bookId).map(m => m.id); await saveSettings({ libOrder: [...cur, ...fullOrder.filter(id => !cur.includes(id))] }); } draw(); });
    $('#msel', root)?.addEventListener('click', () => { selMode = !selMode; picked.clear(); draw(); });
    const updSel = () => { const n = vis.filter(m => picked.has(m.id)).length; const sb = $('.selbar', root); if (!sb) return; sb.querySelector('span').textContent = `已选 ${n} 份`; $('#mdel', root).disabled = !n; $('#mmove', root).disabled = !n; $('#mall', root).textContent = vis.length && n === vis.length ? '全不选' : '全选'; };
    $$('[data-pick]', root).forEach(cb => cb.onchange = () => { cb.checked ? picked.add(cb.dataset.pick) : picked.delete(cb.dataset.pick); cb.closest('.mrow').classList.toggle('picked', cb.checked); updSel(); });
    $('#mall', root)?.addEventListener('click', () => { const all = vis.every(m => picked.has(m.id)); vis.forEach(m => all ? picked.delete(m.id) : picked.add(m.id)); draw(); });
    const del = async ids => { if (await deleteMaterials(ids, { onChange: () => { ids.forEach(id => picked.delete(id)); return draw(); } })) { if (!picked.size) selMode = false; draw(); } };
    $('#mdel', root)?.addEventListener('click', () => del([...picked]));
    $$('[data-del]', root).forEach(b => b.onclick = () => del([b.dataset.del]));
    // 手动排序：↑ ↓
    const ids = vis.map(m => m.id);
    $$('[data-up],[data-down]', root).forEach(b => b.onclick = async () => {
      const id = b.dataset.up || b.dataset.down; const i = ids.indexOf(id); const j = b.dataset.up ? i - 1 : i + 1; if (j < 0 || j >= ids.length) return;
      const n = [...ids]; [n[i], n[j]] = [n[j], n[i]]; await saveOrder(n); await draw(); $(`[data-id="${id}"] [data-${b.dataset.up ? 'up' : 'down'}]`, root)?.focus();
    });
    // 手动排序：按住 ≡ 拖动（手机触摸 / 鼠标都可以）
    $$('[data-drag]', root).forEach(h => h.onpointerdown = e => {
      e.preventDefault(); const row = h.closest('.mrow'), list = $('#mlist', root); h.setPointerCapture?.(e.pointerId); row.classList.add('dragging');
      const move = ev => { const y = ev.clientY; const rows = $$('.mrow:not(.dragging)', list); const after = rows.find(r => { const bb = r.getBoundingClientRect(); return y < bb.top + bb.height / 2; }); list.insertBefore(row, after || null);
        if (y < 80) scrollBy(0, -12); else if (y > innerHeight - 120) scrollBy(0, 12); };
      const up = async () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); row.classList.remove('dragging');
        const n = $$('.mrow', list).map(r => r.dataset.id); if (n.join() !== ids.join()) { await saveOrder(n); toast('顺序已保存'); } draw(); };
      addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
    });
    $$('[data-tab]', root).forEach(a => a.onclick = e => { e.preventDefault(); tab = a.dataset.tab; q = ''; draw(); });
    $('#q', root).oninput = e => { q = e.target.value; const pos = e.target.selectionStart; draw().then(() => { const el = $('#q', root); el.focus(); el.setSelectionRange(pos, pos); }); };
    // v1.12 文件夹：切换、新建、改名、删除（材料不删）、移动
    $$('[data-f]', root).forEach(b => b.onclick = () => { fold = b.dataset.f; draw(); });
    $('#fnew', root)?.addEventListener('click', async () => { const nf = await askName('新建文件夹', '', F.create); if (!nf) return; toast(`已新建文件夹「${nf.name}」`); fold = nf.id; draw(); });
    $('#fren', root)?.addEventListener('click', async () => { const cur = (await F.all()).find(x => x.id === fold); if (!cur) return; const r = await askName('文件夹改名', cur.name, n => n === cur.name ? cur : F.rename(cur.id, n)); if (!r) return; toast('已改名'); draw(); });
    $('#fdel', root)?.addEventListener('click', async () => { const cur = (await F.all()).find(x => x.id === fold); if (!cur) return; if (!(await confirmDlg(`删除文件夹「${cur.name}」？里面的材料不会删除，会回到“未归类”。`, { ok: '删除文件夹', danger: true }))) return; const n = await F.remove(cur.id); fold = ''; toast(`已删除文件夹${n ? `，${n} 份材料回到未归类` : ''}`); draw(); });
    $$('[data-mv]', root).forEach(b => b.onclick = () => moveTo([b.dataset.mv]));
    $('#mmove', root)?.addEventListener('click', () => moveTo([...picked]));
    $$('[data-ct]', root).forEach(b => b.onclick = () => { ctype = b.dataset.ct; draw(); });
    $$('.card-item', root).forEach(el => el.onclick = (e) => {
      const c = cards.find(x => x.id === el.dataset.c);
      if (e.target.closest('[data-restore]')) { c.sch = restorePractice(c.sch); return db.cards.save(c).then(() => { toast('已恢复练习，今天就会出现在复习里'); draw(); }); }
      if (e.target.closest('[data-say]')) return tts.speak(c.type === 'sentence' ? c.term : c.term).catch(x => toast(x.message));
      const sh = sheet(`<h3>${esc(c.term)}</h3>
        <div class="field"><label for="ez">中文释义</label><textarea id="ez" rows="2">${esc(c.zh)}</textarea></div>
        ${c.type !== 'sentence' && !/\s/.test(c.term.trim()) ? '<div id="eroot"></div>' : ''}
        <div class="field"><label for="ep">音标</label><input id="ep" value="${esc(c.phonetic || '')}"></div>
        <div class="field"><label for="en">备注</label><input id="en" value="${esc(c.note || '')}"></div>
        ${c.sentence?.en ? `<div class="muted small">原句：${hilite(c.sentence.en, c.term)}${c.sentence.zh ? '<br>' + esc(c.sentence.zh) : ''}</div>` : ''}
        <div class="row gap"><button class="btn danger" id="edel">删除</button><button class="btn primary grow" id="esave">保存</button></div>`, { cls: 'small' });
      if ($('#eroot', sh.el)) mountRootBox($('#eroot', sh.el), c.term.trim(), { onSaved: () => draw() });
      $('#esave', sh.el).onclick = async () => { c.zh = $('#ez', sh.el).value.trim(); c.phonetic = $('#ep', sh.el).value.trim(); c.note = $('#en', sh.el).value.trim(); await db.cards.save(c); sh.close(); draw(); };
      $('#edel', sh.el).onclick = async () => { sh.close(); if (await confirmDlg('删除这张卡片？', { ok: '删除', danger: true })) { await db.cards.remove(c.id); draw(); } };
    });
  };
  await draw();
}
