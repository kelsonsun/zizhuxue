// v1.13.0 核心 3650 词自适应学习规划界面（总览红勾网格 + 半天块速览网格 + 遮中文自测 + 本块速测 + 今日页入口）
import { $, $$, esc, go, toast, sheet, helpBtn, helpBody } from '../ui.js';
import { settings } from '../state.js';
import * as tts from '../tts.js';
import * as VP from '../vocabplan.js';

/** 今日页挂载：「核心 3650 词规划」入口卡片 */
export async function mountPlanCard(el) {
  if (!el) return;
  const plan = await VP.getPlan();
  if (!plan) {
    el.innerHTML = `<section class="card vp-home" id="vpHomeCard">
      <div class="row gap" style="margin:0 0 6px"><b style="font-size:17px">🎯 核心 3650 词规划</b><span class="tag okt">自适应</span></div>
      <p class="muted small" style="margin:0 0 10px">按词频分天（上午/下午）速览划红线，生词自动回流直到 3650 词全部熟悉掌握。</p>
      <div class="vp-pick3">
        <button class="btn" data-vp-start="7"><b>7天速攻</b><small>约261词/半天</small></button>
        <button class="btn primary" data-vp-start="10"><b>10天稳进</b><small>约183词/半天</small></button>
        <button class="btn" data-vp-start="15"><b>15天轻松</b><small>约122词/半天</small></button>
      </div>
    </section>`;
    $$('[data-vp-start]', el).forEach(b => b.addEventListener('click', async () => {
      const p = VP.createPlan(+b.dataset.vpStart);
      await VP.savePlan(p);
      toast(`已开启 ${p.targetDays} 天核心 3650 词规划`);
      go('#/plan');
    }));
    return;
  }
  const st = VP.planStats(plan);
  const nxt = VP.nextBlock(plan);
  el.innerHTML = `<section class="card vp-home" id="vpHomeCard">
    <div class="row gap" style="margin:0 0 6px"><b style="font-size:17px">🎯 核心 3650 词规划</b><span class="tag">${plan.targetDays}天节奏 · 预计${plan.estDays}天</span></div>
    <div class="vp-bar"><b style="width:${Math.min(100, st.pct)}%"></b></div>
    <div class="row gap wrap small" style="margin:6px 0 8px">
      <span>已熟悉掌握 <b>${st.familiar}</b> / ${st.total}</span>
      ${st.weak ? `<span class="vp-weak-txt">待巩固 ${st.weak}</span>` : ''}
      <span class="muted">已完成 ${st.doneBlocks}/${st.totalBlocks} 块</span>
    </div>
    <div class="row gap" style="margin:0">
      ${nxt ? `<a class="btn primary grow" href="#/plan/${esc(nxt.id)}" id="vpHomeGo">继续：${esc(VP.blockTitle(nxt))}（${VP.blockWordCount(nxt)}词）</a>`
        : `<a class="btn primary grow" href="#/plan" id="vpHomeGo">🎉 全部完成 · 查看总览</a>`}
      <a class="btn" href="#/plan" id="vpHomeAll">总览</a>
    </div>
  </section>`;
}

export async function render(root, args = []) {
  const blockId = args[0] || '';
  if (blockId) return renderBlock(root, blockId);
  return renderOverview(root);
}

/** 规划总览页（#/plan） */
async function renderOverview(root) {
  const plan = await VP.getPlan();
  if (!plan) {
    root.innerHTML = `<header class="top"><a class="back" href="#/" aria-label="返回">‹</a><h1>核心 3650 词规划</h1></header>
      <section class="card">
        <h2 style="margin-top:0">选择你的起步节奏</h2>
        <p class="muted small">3650 个高频核心词按词频从易到难排列，每天拆成「上午 / 下午」两块。学习过程中会根据你的生词率和完成进度<b>自动回流、顺延或提速</b>，直到全部熟悉掌握。</p>
        <div class="vp-pick3" style="margin-top:12px">
          <button class="btn" data-vp-new="7"><b>7 天速攻</b><small>约 261 词 / 半天</small></button>
          <button class="btn primary" data-vp-new="10"><b>10 天稳进</b><small>约 183 词 / 半天</small></button>
          <button class="btn" data-vp-new="15"><b>15 天轻松</b><small>约 122 词 / 半天</small></button>
        </div>
      </section>`;
    $$('[data-vp-new]', root).forEach(b => b.addEventListener('click', async () => {
      const p = VP.createPlan(+b.dataset.vpNew);
      await VP.savePlan(p);
      toast(`已生成 ${p.targetDays} 天规划`);
      renderOverview(root);
    }));
    return;
  }

  const st = VP.planStats(plan);
  const nxt = VP.nextBlock(plan);
  // 按天分组
  const byDay = new Map();
  for (const b of plan.blocks) {
    if (!byDay.has(b.day)) byDay.set(b.day, []);
    byDay.get(b.day).push(b);
  }
  const dayCards = [...byDay.entries()].map(([day, bs]) => {
    const isClearDay = bs.every(b => b.kind === 'clear');
    return `<div class="vp-day">
      <div class="vp-day-h"><b>第 ${day} 天</b>${isClearDay ? '<span class="tag vp-clear-tag">巩固清零</span>' : ''}</div>
      <div class="vp-day-pair">${bs.map(b => {
        const cnt = VP.blockWordCount(b);
        const isCur = nxt && nxt.id === b.id;
        const revN = (b.reviewIds || []).length;
        return `<a class="vp-thumb ${b.done ? 'done' : ''} ${isCur ? 'cur' : ''} ${b.kind === 'clear' ? 'clear' : ''}" href="#/plan/${esc(b.id)}" data-bid="${esc(b.id)}">
          <div class="vp-th-top"><span>${b.slot === 'am' ? '上午' : '下午'}</span><b>${cnt} 词</b></div>
          <div class="vp-th-lines" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
          <div class="vp-th-meta">${b.done ? '<span class="vp-done-lbl">已完成</span>' : isCur ? '<span class="vp-cur-lbl">当前</span>' : revN ? `<span class="vp-rev-lbl">回流 ${revN}</span>` : '<span class="muted">待学</span>'}</div>
          ${b.done ? '<span class="vp-chk" aria-label="已完成">✓</span>' : ''}
        </a>`;
      }).join('')}</div>
    </div>`;
  }).join('');

  root.innerHTML = `<header class="top">
      <a class="back" href="#/" aria-label="返回">‹</a>
      <h1>核心 3650 词规划 ${helpBtn('hVp')}</h1>
      <span class="muted">${plan.targetDays} 天节奏 · 动态预计 ${plan.estDays} 天 · 已完成 ${st.doneBlocks}/${st.totalBlocks} 块</span>
    </header>
    ${helpBody('hVp', '把 3650 个核心高频词拆成「上午 / 下午」半天块，逐行速览划红线。标为<b>不会</b>的词会自动排进下一半天块回流；标为<b>模糊</b>的词会排进后两块回流；生词较多时自动降速顺延，掌握率高时自动提速；全部新词过完后自动生成<b>巩固清零块</b>，直到 3650 词全部熟悉掌握。待巩固词会同步进「复习」页生词卡。')}
    <section class="card vp-sum">
      <div class="vp-bar big"><b style="width:${Math.min(100, st.pct)}%"></b></div>
      <div class="vp-kpis">
        <div class="vp-kpi ok"><b>${st.familiar}</b><span>熟悉掌握 / ${st.total}</span></div>
        <div class="vp-kpi weak"><b>${st.weak}</b><span>待巩固（模糊${st.fuzzy}·不会${st.unknown}）</span></div>
        <div class="vp-kpi"><b>${st.unseen}</b><span>剩余新词</span></div>
      </div>
      ${plan.lastAdjust ? `<div class="vp-adj" id="vpAdj">🔄 ${esc(plan.lastAdjust.text)}</div>` : ''}
      <div class="row gap wrap" style="margin:10px 0 6px">
        ${nxt ? `<a class="btn primary grow" href="#/plan/${esc(nxt.id)}" id="vpGoNext">▶ 继续：${esc(VP.blockTitle(nxt))}（${VP.blockWordCount(nxt)}词）</a>`
          : `<div class="tag okt" style="padding:8px 12px;font-size:14px">🎉 全部 3650 词已熟悉掌握！</div>`}
      </div>
      <div class="row gap wrap" style="margin:6px 0 0">
        <span class="muted small">切换周期：</span>
        ${VP.DAYS_OPTIONS.map(d => `<button class="chip ${plan.targetDays === d ? 'on' : ''}" data-vp-cyc="${d}">${d}天</button>`).join('')}
        <button class="btn mini" id="vpReplan">🔄 重新规划</button>
      </div>
    </section>
    <h2>分天红勾总览</h2>
    <div class="vp-grid-ov" id="vpOvGrid">${dayCards}</div>`;

  $$('[data-vp-cyc]', root).forEach(b => b.addEventListener('click', async () => {
    const days = +b.dataset.vpCyc;
    if (days === plan.targetDays) return;
    VP.switchCycle(plan, days);
    await VP.savePlan(plan);
    toast(`已切换为 ${days} 天节奏`);
    renderOverview(root);
  }));
  $('#vpReplan', root)?.addEventListener('click', async () => {
    VP.switchCycle(plan, plan.targetDays);
    await VP.savePlan(plan);
    toast('已根据当前进度重新规划');
    renderOverview(root);
  });
}

/** 半天块速览页（#/plan/<blockId>） */
async function renderBlock(root, blockId) {
  const [plan, words] = await Promise.all([VP.getPlan(), VP.loadCoreWords()]);
  if (!plan) { go('#/plan'); return; }
  const block = plan.blocks.find(b => b.id === blockId);
  if (!block) { toast('未找到该学习块'); go('#/plan'); return; }

  let maskZh = false;
  let dirtySave = null;
  const scheduleSave = () => {
    clearTimeout(dirtySave);
    dirtySave = setTimeout(() => VP.savePlan(plan).catch(() => {}), 250);
  };

  const isWide = () => window.innerWidth >= 640;
  const colsPerRow = () => (isWide() ? 6 : 3);
  const reviewItems = block.reviewIds || [];
  const reviewSet = new Set(reviewItems.map(r => r.id));
  const newIds = (block.newIds || []).filter(id => !reviewSet.has(id));
  const allBlockIds = [...new Set([...reviewItems.map(r => r.id), ...newIds])];

  const blockProgress = () => {
    let known = 0, fuzzy = 0, unknown = 0, unseen = 0;
    for (const id of allBlockIds) {
      const s = VP.wordState(plan, id).s;
      if (s === 'known' || s === 'mastered') known++;
      else if (s === 'fuzzy') fuzzy++;
      else if (s === 'unknown') unknown++;
      else unseen++;
    }
    return { total: allBlockIds.length, known, fuzzy, unknown, unseen, marked: allBlockIds.length - unseen };
  };

  const chunkRows = (ids, n) => {
    const rows = [];
    for (let i = 0; i < ids.length; i += n) rows.push(ids.slice(i, i + n));
    return rows;
  };

  const renderRowsHtml = (ids, sec) => {
    const cols = colsPerRow();
    const rows = chunkRows(ids, cols);
    return rows.map((rowIds, ri) => {
      const allMarked = rowIds.every(id => { const s = VP.wordState(plan, id).s; return s === 'known' || s === 'mastered'; });
      return `<div class="vp-wrow" data-sec="${sec}" data-ri="${ri}">
        <div class="vp-wcells cols-${cols}">${rowIds.map(id => {
          const item = words[id]; if (!item) return '';
          const st = VP.wordState(plan, id);
          return `<div class="vp-cell st-${st.s}" data-wid="${id}" data-sec="${sec}" role="button" tabindex="0">
            <div class="vp-en-row"><span class="vp-en">${esc(item.w)}</span><button type="button" class="vp-spk" data-spk="${id}" aria-label="朗读 ${esc(item.w)}">🔊</button></div>
            <div class="vp-zh ${maskZh ? 'masked' : ''}">${esc(item.sz)}</div>
          </div>`;
        }).join('')}</div>
        <button type="button" class="vp-rowbtn ${allMarked ? 'done' : ''}" data-sweep="${sec}:${ri}" data-ids="${rowIds.join(',')}" title="整行标为认识并划红线" aria-label="划过本行">${allMarked ? '✓' : '划'}</button>
      </div>`;
    }).join('');
  };

  const fromLabel = () => {
    const froms = [...new Set(reviewItems.map(r => r.from).filter(Boolean))];
    if (!froms.length) return '';
    const labels = froms.slice(0, 2).map(fid => {
      const fb = plan.blocks.find(x => x.id === fid);
      return fb ? VP.blockTitle(fb) : '前序块';
    });
    return `来自 ${labels.join('、')}${froms.length > 2 ? ' 等' : ''}`;
  };

  const draw = () => {
    const pr = blockProgress();
    root.innerHTML = `<header class="top vp-btop">
        <a class="back" href="#/plan" aria-label="返回总览">‹</a>
        <h1>${esc(VP.blockTitle(block))} · ${pr.total}词</h1>
        <span class="muted" id="vpBStat">已标 ${pr.marked}/${pr.total} · 认识 ${pr.known} · 模糊 ${pr.fuzzy} · 不会 ${pr.unknown}</span>
      </header>
      <div class="vp-toolbar">
        <button class="btn mini tog ${maskZh ? 'on' : ''}" id="vpMask" aria-pressed="${maskZh}">🙈 遮中文自测</button>
        <button class="btn mini" id="vpSweepRest">🖍 整块划过未标</button>
        <button class="btn mini primary" id="vpQuiz">⚡ 本块速测</button>
      </div>
      <div class="vp-legend small muted">点1下认识(红线) · 点2下模糊(黄) · 点3下不会(红) · 点🔊听发音 · 点右边「划」整行划过</div>
      ${reviewItems.length ? `<section class="card vp-reflow" id="vpReflowSec">
        <div class="row gap" style="margin:0 0 6px"><b>🔁 回流巩固（${reviewItems.length} 词）</b><span class="muted small">${esc(fromLabel())}</span></div>
        <div class="vp-sheet">${renderRowsHtml(reviewItems.map(r => r.id), 'rev')}</div>
      </section>` : ''}
      ${newIds.length ? `<section class="card vp-mainsec" id="vpMainSec">
        <div class="row gap" style="margin:0 0 6px"><b>📖 本块核心词（${newIds.length} 词）</b><span class="muted small">按词频排序</span></div>
        <div class="vp-sheet">${renderRowsHtml(newIds, 'new')}</div>
      </section>` : ''}
      <div class="vp-footbar">
        <button class="btn primary big" id="vpFinish">${block.done ? '✓ 重新结算本块并调整计划' : '✓ 完成本块并自动调整计划'}</button>
      </div>`;

    bindEvents();
  };

  const updateHeaderStat = () => {
    const pr = blockProgress();
    const el = $('#vpBStat', root);
    if (el) el.textContent = `已标 ${pr.marked}/${pr.total} · 认识 ${pr.known} · 模糊 ${pr.fuzzy} · 不会 ${pr.unknown}`;
  };

  const updateCellEl = (cell, id) => {
    const st = VP.wordState(plan, id);
    cell.className = `vp-cell st-${st.s}`;
    const rowEl = cell.closest('.vp-wrow');
    if (rowEl) {
      const btn = $('[data-sweep]', rowEl);
      if (btn) {
        const rids = btn.dataset.ids.split(',').map(Number);
        const allM = rids.every(x => { const s = VP.wordState(plan, x).s; return s === 'known' || s === 'mastered'; });
        btn.classList.toggle('done', allM);
        btn.textContent = allM ? '✓' : '划';
      }
    }
    updateHeaderStat();
  };

  const showWordDetail = (id) => {
    const item = words[id]; if (!item) return;
    const st = VP.wordState(plan, id);
    const sh = sheet(`<h3 style="margin:0 0 6px">${esc(item.w)} ${item.ph ? `<span class="muted small">/${esc(item.ph)}/</span>` : ''}</h3>
      <p style="margin:6px 0 12px">${esc(item.fz)}</p>
      <div class="row gap wrap">
        <button class="btn" id="wdSay">🔊 听发音</button>
        <button class="btn ${st.s === 'known' || st.s === 'mastered' ? 'primary' : ''}" data-wd="known">✓ 认识</button>
        <button class="btn ${st.s === 'fuzzy' ? 'primary' : ''}" data-wd="fuzzy">🤔 模糊</button>
        <button class="btn ${st.s === 'unknown' ? 'danger' : ''}" data-wd="unknown">✗ 不会</button>
      </div>`);
    $('#wdSay', sh.el).onclick = () => tts.speak(item.w, { rate: settings.rate }).catch(() => {});
    $$('[data-wd]', sh.el).forEach(b => b.onclick = () => {
      VP.markWord(plan, id, b.dataset.wd, { isRetest: reviewSet.has(id) || block.kind === 'clear' });
      scheduleSave();
      const cell = $(`.vp-cell[data-wid="${id}"]`, root);
      if (cell) updateCellEl(cell, id);
      sh.close();
    });
  };

  const openQuickQuiz = () => {
    // 优先测本块中的 unknown / fuzzy 词；若没有则抽本块前 12 词
    const weakIds = allBlockIds.filter(id => { const s = VP.wordState(plan, id).s; return s === 'unknown' || s === 'fuzzy'; });
    const pool = weakIds.length ? weakIds.slice(0, 20) : allBlockIds.slice(0, 12);
    if (!pool.length) return toast('本块没有可测单词');
    let qi = 0, revealed = false, okN = 0;
    const sh = sheet(`<h3 style="margin:0 0 8px">⚡ 本块速测（${pool.length} 词）</h3><div id="vpQzBody"></div>`);
    const renderQ = () => {
      const box = $('#vpQzBody', sh.el);
      if (qi >= pool.length) {
        VP.savePlan(plan).catch(() => {});
        VP.syncWordsToCards(words, pool, plan).catch(() => {});
        box.innerHTML = `<div class="empty" style="padding:18px 8px">
          <div style="font-size:40px">🎉</div>
          <p><b>本块速测完成</b>：认识 ${okN} / ${pool.length}</p>
          <p class="muted small">答对的待巩固词已升为「彻底掌握」，未通过的词会继续回流巩固。</p>
          <button class="btn primary big" id="vpQzDone">返回速览网格</button>
        </div>`;
        $('#vpQzDone', box).onclick = () => { sh.close(); draw(); };
        return;
      }
      const id = pool[qi], item = words[id];
      revealed = false;
      box.innerHTML = `<div class="vp-qcard">
        <div class="muted small">${qi + 1} / ${pool.length}</div>
        <div class="vp-qw">${esc(item.w)}</div>
        ${item.ph ? `<div class="muted small">/${esc(item.ph)}/</div>` : ''}
        <button class="btn mini" id="vpQzSay" style="margin:8px 0">🔊 发音</button>
        <div class="vp-qzh ${revealed ? '' : 'hide'}" id="vpQzZh"><b>${esc(item.sz)}</b><div class="muted small" style="margin-top:4px">${esc(item.fz)}</div></div>
        <div id="vpQzAct" style="margin-top:12px">
          <button class="btn big" id="vpQzShow">👀 看释义核对</button>
          <div class="row gap" style="margin-top:10px">
            <button class="btn danger grow" data-qz="unknown">✗ 不会</button>
            <button class="btn grow" data-qz="fuzzy">🤔 模糊</button>
            <button class="btn primary grow" data-qz="known">✓ 认识</button>
          </div>
        </div>
      </div>`;
      tts.speak(item.w, { rate: settings.rate }).catch(() => {});
      $('#vpQzSay', box).onclick = () => tts.speak(item.w, { rate: settings.rate }).catch(() => {});
      $('#vpQzShow', box).onclick = () => { $('#vpQzZh', box).classList.remove('hide'); $('#vpQzShow', box).classList.add('hide'); };
      $$('[data-qz]', box).forEach(b => b.onclick = () => {
        const act = b.dataset.qz;
        if (act === 'known') okN++;
        VP.markWord(plan, id, act, { isRetest: true });
        qi++;
        renderQ();
      });
    };
    renderQ();
  };

  const bindEvents = () => {
    $('#vpMask', root)?.addEventListener('click', () => {
      maskZh = !maskZh;
      const b = $('#vpMask', root);
      b.classList.toggle('on', maskZh);
      b.setAttribute('aria-pressed', String(maskZh));
      $$('.vp-zh', root).forEach(z => z.classList.toggle('masked', maskZh));
    });

    $('#vpSweepRest', root)?.addEventListener('click', () => {
      const n = VP.markRowKnown(plan, allBlockIds, { isRetest: block.kind === 'clear', onlyUnseen: true });
      scheduleSave();
      draw();
      toast(n ? `已将本块其余 ${n} 词划为认识` : '本块所有词都已标记');
    });

    $('#vpQuiz', root)?.addEventListener('click', openQuickQuiz);

    // 单元格交互：单击循环 unseen → known → fuzzy → unknown → unseen；点 🔊 只朗读；长按看完整释义
    $$('.vp-cell', root).forEach(cell => {
      const id = +cell.dataset.wid;
      const isRev = cell.dataset.sec === 'rev' || block.kind === 'clear';
      let pressTimer = null, longPressed = false;
      cell.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.vp-spk')) return;
        longPressed = false;
        pressTimer = setTimeout(() => { longPressed = true; showWordDetail(id); }, 550);
      });
      cell.addEventListener('pointerup', () => clearTimeout(pressTimer));
      cell.addEventListener('pointercancel', () => clearTimeout(pressTimer));
      cell.addEventListener('contextmenu', (e) => { e.preventDefault(); showWordDetail(id); });
      cell.addEventListener('click', (e) => {
        if (e.target.closest('.vp-spk')) {
          e.stopPropagation();
          const item = words[id];
          if (item) tts.speak(item.w, { rate: settings.rate }).catch(() => {});
          return;
        }
        if (longPressed) { longPressed = false; return; }
        // 若开启遮中文且当前这格还遮着，先翻开中文方便核对，再点切换状态
        const zhEl = $('.vp-zh', cell);
        if (maskZh && zhEl && zhEl.classList.contains('masked')) {
          zhEl.classList.remove('masked');
          const item = words[id];
          if (item) tts.speak(item.w, { rate: settings.rate }).catch(() => {});
          return;
        }
        const cur = VP.wordState(plan, id).s;
        const nextAct = cur === 'unseen' ? 'known' : (cur === 'known' || cur === 'mastered') ? 'fuzzy' : cur === 'fuzzy' ? 'unknown' : 'unseen';
        VP.markWord(plan, id, nextAct, { isRetest: isRev });
        scheduleSave();
        updateCellEl(cell, id);
        if (nextAct === 'known') {
          const item = words[id];
          if (item) tts.speak(item.w, { rate: settings.rate }).catch(() => {});
        }
      });
    });

    // 整行红笔划过按钮
    $$('[data-sweep]', root).forEach(btn => btn.addEventListener('click', () => {
      const rids = btn.dataset.ids.split(',').map(Number);
      const isRev = btn.dataset.sweep.startsWith('rev:') || block.kind === 'clear';
      const n = VP.markRowKnown(plan, rids, { isRetest: isRev, onlyUnseen: true });
      if (!n) {
        // 如果全行都标过但还没全 known，一键把整行都设为 known
        VP.markRowKnown(plan, rids, { isRetest: isRev, onlyUnseen: false });
      }
      scheduleSave();
      const rowEl = btn.closest('.vp-wrow');
      $$('.vp-cell', rowEl).forEach(c => updateCellEl(c, +c.dataset.wid));
    }));

    // 完成本块并自动调整计划
    $('#vpFinish', root)?.addEventListener('click', async () => {
      clearTimeout(dirtySave);
      const res = VP.completeBlock(plan, block.id);
      await VP.savePlan(plan);
      // 同步生词/待巩固词到 cards 表（进入原有复习页并支持云同步）
      await VP.syncWordsToCards(words, allBlockIds, plan).catch(() => {});
      const nxt = VP.nextBlock(plan);
      const sh = sheet(`<h3 style="margin:0 0 8px;text-align:center">✓ 本块已完成</h3>
        <div class="vp-done-box">
          <div class="vp-big-chk">✓</div>
          <p class="vp-adj-pop" id="vpAdjPop">${esc(res.adjust.text)}</p>
          <p class="muted small">总进度：熟悉掌握 <b>${res.planStats.familiar}</b> / ${res.planStats.total}${res.planStats.weak ? ` · 待巩固 ${res.planStats.weak}` : ''}</p>
          <div class="row gap" style="margin-top:14px">
            <button class="btn grow" id="vpToOv">看红勾总览</button>
            ${nxt ? `<button class="btn primary grow" id="vpToNxt">下一块：${esc(VP.blockTitle(nxt))}</button>` : ''}
          </div>
        </div>`);
      $('#vpToOv', sh.el).onclick = () => { sh.close(); go('#/plan'); };
      $('#vpToNxt', sh.el)?.addEventListener('click', () => { sh.close(); go('#/plan/' + nxt.id); });
    });
  };

  draw();
}
