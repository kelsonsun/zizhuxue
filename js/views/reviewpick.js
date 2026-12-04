// v1.12 「自选复习内容」：自己选范围（全部 / 某个文件夹 / 某份材料）、内容（生词 / 句子）、题数；
// 选题按三级优先：① 做错的 / 不会的 → ② 学过的 → ③ 从未学过的（daylesson.customPool 排好序）。
import * as db from '../db.js';
import * as DL from '../daylesson.js';
import * as F from '../folders.js';
import { dayNumber } from '../sm2.js';
import { session } from '../state.js';
import { $, $$, esc, sheet, go, toast } from '../ui.js';

const NS = [10, 15, 20, 30];
export async function openPicker({ scope: scope0 = 'all' } = {}) {
  const [mats, cards] = await Promise.all([db.materials.all(), db.cards.all()]);
  const folders = await F.all(mats);
  const tops = mats.filter(m => !m.bookId).sort((a, b) => DL.studiedAt(b) - DL.studiedAt(a) || (b.created || 0) - (a.created || 0));
  const st = { scope: scope0, types: 'all', withSents: true, n: 15 };
  const sh = sheet(`<h3>自选复习内容</h3>
    <div class="field"><label for="cpScope">范围</label><select id="cpScope">
      <option value="all">全部材料和卡片</option>
      ${folders.length ? `<optgroup label="文件夹">${folders.map(f => `<option value="f:${esc(f.id)}">📁 ${esc(f.name)}（${F.countIn(mats, f.id)} 份）</option>`).join('')}</optgroup>` : ''}
      <optgroup label="材料">${tops.map(m => `<option value="m:${esc(m.id)}">${m.kind === 'book' ? '📖 ' : ''}${esc(m.title.length > 26 ? m.title.slice(0, 25) + '…' : m.title)}</option>`).join('')}</optgroup>
    </select></div>
    <div class="seg" id="cpTypes" role="tablist" aria-label="练什么"><a role="tab" data-ty="all" class="on">生词和句子</a><a role="tab" data-ty="word">只练生词</a><a role="tab" data-ty="sentence">只练句子</a></div>
    <label class="check"><input type="checkbox" id="cpSents" checked> 材料里还没做成卡片的句子也一起选（练过会收进句子卡）</label>
    <div class="row gap wrap cpn"><span class="muted small">题数</span>${NS.map(n => `<button class="chip ${n === st.n ? 'on' : ''}" data-n="${n}">${n}</button>`).join('')}</div>
    <div id="cpSum" class="cpsum" role="status"></div>
    <ol id="cpList" class="cplist"></ol>
    <button class="btn primary big" id="cpGo">开始练习</button>`);
  const el = sh.el; $('#cpScope', el).value = st.scope; if ($('#cpScope', el).value !== st.scope) st.scope = 'all';
  let pool = [];
  const mids = () => st.scope === 'all' ? null : st.scope.startsWith('f:') ? mats.filter(m => !m.bookId && F.folderOf(m)?.id === st.scope.slice(2)).map(m => m.id) : [st.scope.slice(2)];
  const draw = () => {
    pool = DL.customPool(mats, cards, { mids: mids(), withSents: st.withSents, types: st.types === 'all' ? null : [st.types], today: dayNumber() });
    const k = DL.tierCounts(pool); const pick = pool.slice(0, st.n);
    $('#cpSum', el).innerHTML = `<span class="tier t1">${DL.TIER_LABEL[1]} <b>${k[1]}</b></span><span class="tier t2">${DL.TIER_LABEL[2]} <b>${k[2]}</b></span><span class="tier t3">${DL.TIER_LABEL[3]} <b>${k[3]}</b></span>`;
    $('#cpList', el).innerHTML = pick.map(x => `<li class="cpi" data-tier="${x.tier}"><span class="tier t${x.tier}">${'①②③'[x.tier - 1]}</span><span class="grow">${esc(x.label.length > 60 ? x.label.slice(0, 59) + '…' : x.label)}</span><span class="muted small">${x.kind === 'card' ? (x.card.type === 'sentence' ? '句子卡' : '生词卡') : '材料句'}</span></li>`).join('') || '<p class="muted">这个范围里没有可练的内容。换个范围，或先去学一段材料。</p>';
    const b = $('#cpGo', el); b.disabled = !pick.length; b.textContent = pick.length ? `开始练习（${pick.length} 题）` : '没有可练的内容';
  };
  $('#cpScope', el).onchange = e => { st.scope = e.target.value; draw(); };
  $$('[data-ty]', el).forEach(a => a.onclick = () => { st.types = a.dataset.ty; $$('[data-ty]', el).forEach(x => x.classList.toggle('on', x === a)); draw(); });
  $('#cpSents', el).onchange = e => { st.withSents = e.target.checked; draw(); };
  $$('[data-n]', el).forEach(b => b.onclick = () => { st.n = +b.dataset.n; $$('[data-n]', el).forEach(x => x.classList.toggle('on', x === b)); draw(); });
  $('#cpGo', el).onclick = () => {
    const items = pool.slice(0, st.n); if (!items.length) return toast('没有可练的内容');
    const label = $('#cpScope', el).selectedOptions[0]?.textContent || '';
    session.reviewPick = { kind: 'custom', title: '自选复习 · ' + label.replace(/（\d+ 份）$/, ''), items };
    sh.close(); go('#/review?custom=1');
  };
  draw();
  return sh;
}
