// v1.14.0 内置可选课程：总览/筛选/预览/加入材料库 + 短语 100 题专项刷题 + 50 介词默写自测
import * as C from '../courses.js';
import * as tts from '../tts.js';
import { $, $$, esc, go, toast, sheet } from '../ui.js';

let activeSeries = 'all';

const KIND_LABEL = {
  sentences: '句子 / 句型',
  vocab: '词汇',
  prep: '介词默写',
  quiz: '专项测验',
};

const fmtSize = b => b >= 1024 * 1024 ? (b / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';

export async function render(root, args = []) {
  const [sub, id] = args;
  if (sub === 'quiz' && id) return renderQuiz(root, id);
  if (sub === 'prep' && id) return renderPrep(root, id);
  return renderCatalog(root);
}

async function renderCatalog(root) {
  root.innerHTML = `<header class="top"><a class="back" href="#/library" aria-label="返回">‹</a><h1>✨ 可选课程</h1><span class="muted">按需加入材料库，离线也能学</span></header><div class="empty"><p>正在加载课程目录…</p></div>`;
  let cat;
  try { cat = await C.loadCatalog(); } catch (e) {
    root.innerHTML = `<header class="top"><a class="back" href="#/library">‹</a><h1>✨ 可选课程</h1></header><div class="empty"><p>${esc(e.message)}</p><a class="btn" href="#/library">回材料库</a></div>`;
    return;
  }
  const draw = async () => {
    const imported = await C.importedCourseIds();
    const list = activeSeries === 'all' ? cat.courses : cat.courses.filter(c => c.series === activeSeries);
    const seriesMap = new Map(cat.series.map(s => [s.id, s]));
    const curS = seriesMap.get(activeSeries);

    root.innerHTML = `
    <header class="top">
      <a class="back" href="#/library" aria-label="返回材料库">‹</a>
      <h1>✨ 可选课程</h1>
      <span class="muted">${cat.series.length} 大系列 · ${cat.courses.length} 门课 · 已加入 ${imported.size} 门</span>
    </header>
    <div class="crs-pills" role="tablist" aria-label="课程系列筛选">
      <button class="chip ${activeSeries === 'all' ? 'on' : ''}" data-s="all">全部 (${cat.courses.length})</button>
      ${cat.series.map(s => `<button class="chip ${activeSeries === s.id ? 'on' : ''}" data-s="${esc(s.id)}">${esc(s.name)}</button>`).join('')}
    </div>
    ${curS ? `<p class="muted small crs-sdesc">${esc(curS.desc)}</p>` : '<p class="muted small crs-sdesc">选一门你需要的课程加入材料库（自动归入「可选课程」文件夹），支持逐句听读、查词与加入复习。</p>'}
    <div class="list crs-list" id="crsList">
      ${list.map(c => {
        const has = imported.has(c.id);
        const sName = seriesMap.get(c.series)?.name || '';
        return `
        <article class="card crs-card" data-cid="${esc(c.id)}">
          <div class="crs-head">
            <b class="crs-title">${esc(c.title)}</b>
            <span class="tag ${c.kind === 'quiz' ? 'okt' : ''}">${esc(KIND_LABEL[c.kind] || '课程')}</span>
          </div>
          <p class="muted small crs-desc">${esc(c.desc)}</p>
          <div class="crs-meta muted small">
            <span>${esc(sName)}</span>
            <span>· ${esc(c.countLabel)}</span>
            ${c.units > 1 ? `<span>· ${c.units} 单元</span>` : ''}
            <span>· 约 ${fmtSize(c.sizeBytes || 0)}</span>
          </div>
          <div class="row gap crs-act">
            <button class="btn sm" data-prev="${esc(c.id)}">👀 预览</button>
            ${c.kind === 'quiz' ? `<a class="btn sm" href="#/courses/quiz/${esc(c.id)}" data-try="${esc(c.id)}">📝 直接刷题</a>` : ''}
            ${c.kind === 'prep' ? `<a class="btn sm" href="#/courses/prep/${esc(c.id)}" data-try="${esc(c.id)}">✍️ 默写自测</a>` : ''}
            ${has
              ? `<a class="btn primary sm grow" href="${C.studyRouteOf(c)}" data-open="${esc(c.id)}">✓ 已加入 · 去学习</a>`
              : `<button class="btn primary sm grow" data-add="${esc(c.id)}">＋ 加入材料库</button>`}
          </div>
        </article>`;
      }).join('')}
    </div>`;

    $$('[data-s]', root).forEach(b => b.onclick = () => { activeSeries = b.dataset.s; draw(); });

    $$('[data-prev]', root).forEach(b => b.onclick = () => {
      const c = cat.courses.find(x => x.id === b.dataset.prev);
      if (!c) return;
      const has = imported.has(c.id);
      const sh = sheet(`
        <h3>${esc(c.title)}</h3>
        <p class="muted small">${esc(c.desc)}</p>
        <div class="crs-meta muted small" style="margin-bottom:10px">
          <span>${esc(KIND_LABEL[c.kind] || '课程')}</span> · <span>${esc(c.countLabel)}</span>${c.units > 1 ? ` · <span>${c.units} 单元</span>` : ''} · <span>约 ${fmtSize(c.sizeBytes || 0)}</span>
        </div>
        <div class="crs-prev-list">
          ${(c.preview || []).map((p, idx) => `
            <div class="crs-prev-item">
              <div class="en"><b>${idx + 1}.</b> ${esc(p.en)}</div>
              <div class="zh muted small">${esc(p.zh)}</div>
            </div>`).join('')}
        </div>
        <div class="row gap" style="margin-top:12px">
          <button class="btn" data-close>关闭</button>
          ${has
            ? `<a class="btn primary grow" href="${C.studyRouteOf(c)}" data-close>✓ 已加入 · 去学习</a>`
            : `<button class="btn primary grow" id="prevAdd">＋ 加入材料库</button>`}
        </div>
      `, { cls: 'small' });
      $('#prevAdd', sh.el)?.addEventListener('click', async e => {
        const btn = e.currentTarget; btn.disabled = true; btn.textContent = '正在加入…';
        try {
          const r = await C.importCourse(c.id, c);
          sh.close();
          toast(r.already ? '这门课已经在你的材料库里了' : `已加入材料库「可选课程」`);
          draw();
        } catch (err) {
          btn.disabled = false; btn.textContent = '＋ 加入材料库';
          toast(err.message);
        }
      });
    });

    $$('[data-add]', root).forEach(b => b.onclick = async () => {
      const cid = b.dataset.add;
      const c = cat.courses.find(x => x.id === cid);
      if (!c) return;
      b.disabled = true; b.textContent = '正在加入…';
      try {
        const r = await C.importCourse(cid, c);
        toast(r.already ? '这门课已在材料库中' : `已加入「${c.title}」到可选课程文件夹`);
        draw();
      } catch (err) {
        b.disabled = false; b.textContent = '＋ 加入材料库';
        toast(err.message);
      }
    });
  };
  await draw();
}

/* ==================== 专项四选一刷题视图（如 phrase-100） ==================== */
async function renderQuiz(root, id) {
  root.innerHTML = `<header class="top"><a class="back" href="#/courses">‹</a><h1>专项刷题</h1></header><div class="empty"><p>正在加载题库…</p></div>`;
  let data;
  try { data = await C.loadCourse(id); } catch (e) {
    root.innerHTML = `<header class="top"><a class="back" href="#/courses">‹</a><h1>专项刷题</h1></header><div class="empty"><p>${esc(e.message)}</p><a class="btn" href="#/courses">返回可选课程</a></div>`;
    return;
  }
  const items = data.items || [];
  const answers = new Map(); // no -> chosenIdx
  const addedCards = new Set();
  let idx = 0;
  let onlyWrong = false;

  const visibleIndices = () => {
    if (!onlyWrong) return items.map((_, i) => i);
    return items.map((it, i) => (answers.has(it.no) && answers.get(it.no) !== it.ans) ? i : -1).filter(i => i >= 0);
  };

  const draw = () => {
    const vis = visibleIndices();
    if (!vis.length && onlyWrong) { onlyWrong = false; return draw(); }
    if (idx >= vis.length) idx = Math.max(0, vis.length - 1);
    const realIdx = vis[idx] ?? 0;
    const it = items[realIdx];
    const chosen = answers.get(it.no);
    const answered = chosen !== undefined;
    const correct = answered && chosen === it.ans;

    let doneN = 0, okN = 0, wrongItems = [];
    for (const q of items) {
      if (answers.has(q.no)) {
        doneN++;
        if (answers.get(q.no) === q.ans) okN++;
        else wrongItems.push(q);
      }
    }
    const pct = items.length ? Math.round(100 * doneN / items.length) : 0;
    const LABELS = ['A', 'B', 'C', 'D'];

    root.innerHTML = `
    <header class="top">
      <a class="back" href="#/courses" aria-label="返回可选课程">‹</a>
      <h1>📝 ${esc(data.title)}</h1>
      <span class="muted">已答 ${doneN}/${items.length} · 答对 ${okN}${wrongItems.length ? ` · 错题 ${wrongItems.length}` : ''}</span>
    </header>
    <div class="bar"><i style="width:${pct}%"></i></div>
    <div class="row gap wrap crs-qbar">
      <span class="muted small">第 ${it.no} / ${items.length} 题</span>
      <button class="chip ${onlyWrong ? 'on' : ''}" id="qWrongOnly" ${wrongItems.length ? '' : 'disabled'}>只看错题 (${wrongItems.length})</button>
      ${wrongItems.length ? `<button class="btn sm" id="qAddAllWrong">＋ 错题全部入复习</button>` : ''}
    </div>
    <section class="card crs-qcard" id="qCard">
      <p class="crs-qstem" lang="en">${esc(it.no + '. ' + it.q)}</p>
      <div class="list crs-opts">
        ${it.options.map((opt, oi) => {
          let cls = 'item crs-opt';
          if (answered) {
            if (oi === it.ans) cls += ' is-ok';
            else if (oi === chosen) cls += ' is-bad';
          }
          return `<button class="${cls}" data-opt="${oi}" ${answered ? 'disabled' : ''}><b>${LABELS[oi]}.</b> <span lang="en">${esc(opt)}</span></button>`;
        }).join('')}
      </div>
      ${answered ? `
        <div class="crs-exp ${correct ? 'ok' : 'bad'}" id="qExp">
          <div><b>${correct ? '✓ 回答正确' : `✕ 正确答案：${LABELS[it.ans]}. ${esc(it.options[it.ans])}`}</b></div>
          <div class="small" style="margin-top:4px"><b>考点：</b>${esc(it.phrase)}（${esc(it.zh)}）</div>
          <div class="small muted" style="margin-top:2px">${esc(it.explain)}</div>
          <div class="row gap" style="margin-top:8px">
            <button class="btn sm" id="qSay">🔊 朗读完整句</button>
            <button class="btn sm ${addedCards.has(it.phrase) ? '' : 'primary'}" id="qAddCard">${addedCards.has(it.phrase) ? '✓ 已在复习卡' : '＋ 加入复习'}</button>
          </div>
        </div>` : ''}
    </section>
    <div class="row gap crs-qnav">
      <button class="btn" id="qPrev" ${idx <= 0 ? 'disabled' : ''}>← 上一题</button>
      <button class="btn primary grow" id="qNext" ${idx >= vis.length - 1 ? 'disabled' : ''}>下一题 →</button>
    </div>`;

    $$('[data-opt]', root).forEach(b => b.onclick = () => {
      answers.set(it.no, +b.dataset.opt);
      draw();
    });
    $('#qPrev', root)?.addEventListener('click', () => { if (idx > 0) { idx--; draw(); } });
    $('#qNext', root)?.addEventListener('click', () => { if (idx < vis.length - 1) { idx++; draw(); } });
    $('#qWrongOnly', root)?.addEventListener('click', () => { onlyWrong = !onlyWrong; idx = 0; draw(); });
    $('#qSay', root)?.addEventListener('click', () => {
      const full = it.q.replace(/_{2,}/, it.options[it.ans]);
      tts.speak(full).catch(e => toast(e.message));
    });
    $('#qAddCard', root)?.addEventListener('click', async () => {
      const full = it.q.replace(/_{2,}/, it.options[it.ans]);
      const r = await C.addItemToReview({ term: it.phrase, zh: it.zh, en: full, zhSent: it.explain, courseId: id });
      addedCards.add(it.phrase);
      toast(r.added ? `已将「${it.phrase}」加入复习` : `「${it.phrase}」已在你的复习卡中`);
      draw();
    });
    $('#qAddAllWrong', root)?.addEventListener('click', async () => {
      let n = 0;
      for (const w of wrongItems) {
        const full = w.q.replace(/_{2,}/, w.options[w.ans]);
        const r = await C.addItemToReview({ term: w.phrase, zh: w.zh, en: full, zhSent: w.explain, courseId: id });
        addedCards.add(w.phrase);
        if (r.added) n++;
      }
      toast(n ? `已把 ${n} 道错题加入复习` : '所有错题都已在复习卡中');
      draw();
    });
  };
  draw();
}

/* ==================== 50 介词默写 / 遮词自测视图（prep-50） ==================== */
async function renderPrep(root, id) {
  root.innerHTML = `<header class="top"><a class="back" href="#/courses">‹</a><h1>介词默写自测</h1></header><div class="empty"><p>正在加载介词表…</p></div>`;
  let data;
  try { data = await C.loadCourse(id); } catch (e) {
    root.innerHTML = `<header class="top"><a class="back" href="#/courses">‹</a><h1>介词默写自测</h1></header><div class="empty"><p>${esc(e.message)}</p><a class="btn" href="#/courses">返回可选课程</a></div>`;
    return;
  }
  const items = data.units?.[0]?.items || [];
  let maskMode = true;
  const revealed = new Set();
  const checked = new Map(); // idx -> true/false

  const blankWord = (sent, word) => {
    const base = word.replace(/\(s\)/g, 's?');
    return sent.replace(new RegExp(`\\b${base}\\b`, 'i'), '______');
  };

  const draw = () => {
    root.innerHTML = `
    <header class="top">
      <a class="back" href="#/courses" aria-label="返回可选课程">‹</a>
      <h1>✍️ ${esc(data.title)}</h1>
      <span class="muted">共 ${items.length} 个核心介词 · 可默写或遮词自测</span>
    </header>
    <div class="row gap wrap crs-qbar">
      <button class="btn sm tog ${maskMode ? 'on' : ''}" id="pMask">${maskMode ? '🙈 遮词默写：开' : '👀 遮词默写：关'}</button>
      <button class="btn sm" id="pRevealAll">全部显示</button>
      <button class="btn sm" id="pReset">重新遮盖</button>
    </div>
    <div class="list" id="prepList">
      ${items.map((it, i) => {
        const show = !maskMode || revealed.has(i) || checked.get(i) === true;
        const st = checked.get(i);
        return `
        <article class="card crs-pcard" data-pi="${i}">
          <div class="row gap">
            <b class="crs-pword" lang="en">${show ? esc(it.word) : '______'}</b>
            <span class="muted small">${show ? esc(it.phonetic) : ''} ${esc(it.pos)}</span>
            <span class="grow"></span>
            <button class="mini" data-psay="${i}" aria-label="朗读">🔊</button>
            <button class="mini" data-padd="${i}">＋ 复习</button>
          </div>
          <div class="small" style="margin-top:4px">${esc(it.zh)}</div>
          <div class="muted small" style="margin-top:4px" lang="en">${show ? esc(it.en) : esc(blankWord(it.en, it.word))}</div>
          <div class="muted small">${esc(it.zhSent)}</div>
          ${!show ? `
            <div class="row gap" style="margin-top:8px">
              <input class="crs-pin" data-pin="${i}" placeholder="输入介词默写…" autocomplete="off" autocapitalize="none">
              <button class="btn sm primary" data-pchk="${i}">核对</button>
              <button class="btn sm" data-pshow="${i}">看答案</button>
            </div>
            ${st === false ? '<div class="warn small" style="margin-top:4px">拼写不太对，再试一次或点「看答案」</div>' : ''}` : (st === true ? '<div class="small" style="color:var(--ok,#15803d);margin-top:4px">✓ 默写正确</div>' : '')}
        </article>`;
      }).join('')}
    </div>`;

    $('#pMask', root).onclick = () => { maskMode = !maskMode; draw(); };
    $('#pRevealAll', root).onclick = () => { items.forEach((_, i) => revealed.add(i)); draw(); };
    $('#pReset', root).onclick = () => { revealed.clear(); checked.clear(); maskMode = true; draw(); };
    $$('[data-pshow]', root).forEach(b => b.onclick = () => { revealed.add(+b.dataset.pshow); draw(); });
    $$('[data-pchk]', root).forEach(b => b.onclick = () => {
      const i = +b.dataset.pchk;
      const val = ($(`[data-pin="${i}"]`, root)?.value || '').trim().toLowerCase();
      const target = items[i].word.toLowerCase();
      const ok = val === target || (target === 'toward(s)' && (val === 'toward' || val === 'towards'));
      checked.set(i, ok);
      if (ok) revealed.add(i);
      draw();
    });
    $$('[data-psay]', root).forEach(b => b.onclick = () => {
      const it = items[+b.dataset.psay];
      tts.speak(it.en).catch(e => toast(e.message));
    });
    $$('[data-padd]', root).forEach(b => b.onclick = async () => {
      const it = items[+b.dataset.padd];
      const r = await C.addItemToReview({ term: it.word, zh: `${it.pos} ${it.zh}`, phonetic: it.phonetic, en: it.en, zhSent: it.zhSent, courseId: id });
      toast(r.added ? `已将「${it.word}」加入复习` : `「${it.word}」已在复习卡中`);
    });
  };
  draw();
}
