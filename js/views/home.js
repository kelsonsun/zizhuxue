import * as db from '../db.js';
import { dailyQueue, dayNumber } from '../sm2.js';
import { settings, session, isNativeApp } from '../state.js';
import { $, esc, fmtDate, go, toast, sheet } from '../ui.js';

import * as inst from '../install.js';

export async function render(root) {
  if (session.quickQ) { go('#/lookup'); return; } // v1.12 分享来的词句：到「查询与翻译」页直接查
  const [mats, cards, revs] = await Promise.all([db.materials.all(), db.cards.all(), db.reviews.all()]);
  const q = dailyQueue(cards, { newLimit: settings.newLimit });
  const days = new Set(revs.map(r => r.day)).size;
  const real = mats.filter(m => !m.sample && !m.bookId);
  mats.sort((a, b) => b.updatedAt - a.updatedAt); const top = mats.filter(m => !m.bookId);
  const todayDone = revs.filter(r => r.day === dayNumber() && r.mode !== 'undo').length;
  const inApp = inst.isStandalone() ? '' : inst.inAppName();
  // v1.12 「今日」页自上而下四组：① 每日一句 ② 每日一课 ③ 打卡记录 ④ 其余原有内容（复习入口、导入入口、最近材料、安装提示）。
  // 顶栏只留标题（宣传语删掉，「反馈」入口在「我的」页右上角）；查词 / 翻译已搬到底部导航「查询与翻译」。
  root.innerHTML = `
  <header class="top hometop"><h1>自主学</h1></header>
  ${inApp ? `<div class="card warnbox" id="inAppTip"><b>⚠️ 请用浏览器打开</b><p>${esc(inst.howText())}</p><button class="btn primary" id="copyLink">复制链接</button></div>` : ''}
  <div id="dailyBox"></div>
  <div id="planBox"></div>
  <div id="licBox"></div>
  <section class="card hero">
    <div class="hero-n">${q.all.length}</div>
    <div class="hero-t">${q.all.length ? `今日待复习（到期 ${q.due.length} · 新卡 ${q.fresh.length}）` : (cards.length ? '今天的复习已经完成 🎉' : '还没有生词卡，先去学一段材料')}</div>
    ${q.all.length ? '<a class="btn primary big" href="#/review" id="startReview">开始复习</a>' : ''}
    <div class="muted small">今日已复习 ${todayDone} 次 · 累计学习 ${days} 天 · 卡片 ${cards.length} 张</div>
    <a class="btn" href="#/vocab" id="toVocab">📊 词汇量统计</a>
  </section>
  <h2>把真实内容变成教材</h2>
  <div class="quick">
    <a class="qbtn" href="#/import?m=paste"><b>📋 粘贴对话 / 字幕</b><span>中英文本、srt、vtt、txt、docx、pdf</span></a>
    <a class="qbtn" href="#/snap" id="toSnap"><b>📷 拍照即查</b><span>拍一张图，直接点图上的词：查词、翻译、做卡</span></a>
    <a class="qbtn" href="#/import?m=ocr"><b>📷 截图识别</b><span>手机截图里的英文，本地识别</span></a>
    <a class="qbtn" href="#/import?m=ai"><b>💬 描述实际情景</b><span>用中文说，生成英文对话（需AI）</span></a>
  </div>
  ${!real.length ? `<div class="note">你还没有自己的材料。上面任选一种导入，3 步就能开始：导入 → 拆句预览 → 听读。示例材料可在材料库里删除。</div>` : ''}
  <h2>最近的材料</h2>
  <div class="list">${top.slice(0, 4).map(m => `<a class="item" href="${m.kind === 'book' ? '#/book/' : '#/lesson/'}${m.id}"><b>${m.kind === 'book' ? '📖 ' : ''}${esc(m.title)}</b><span class="muted">${m.kind === 'book' ? mats.filter(x => x.bookId === m.id).length + ' 章' : m.sentences.length + ' 句'} · ${fmtDate(m.updatedAt)}${m.sample ? ' · 示例' : ''}</span></a>`).join('') || '<p class="muted">暂无材料</p>'}</div>
  <div id="installBox"></div>
  <p class="muted small privacy">🔒 你的内容只保存在这台设备的浏览器里。只有你主动使用 AI 或确认使用公共翻译时，相关句子才会发出去。</p>`;
  import('./unlock.js').then(U => U.mountBanner($('#licBox', root))).catch(e => console.warn('license', e)); // v1.9 试用剩余 / 到期提醒
  import('./daily.js').then(d => d.mountDaily($('#dailyBox', root))).catch(e => console.warn(e));
  import('./plan.js').then(P => P.mountPlanCard($('#planBox', root))).catch(e => console.warn(e));
  const box = $('#installBox', root);
  const draw = () => {
    if (inst.isStandalone() || inApp) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="card install"><b>📲 加到主屏幕，打开即用</b>
      <p class="muted" id="installHow">${esc(inst.howText())}</p>
      ${inst.canPrompt() ? '<button class="btn primary" id="doInstall">一键安装</button>' : ''}</div>`;
    $('#doInstall', box)?.addEventListener('click', async () => { if (await inst.prompt()) toast('已安装，以后从主屏幕/桌面打开即可'); draw(); });
  };
  $('#copyLink', root)?.addEventListener('click', async () => toast(await inst.copyLink() ? '链接已复制，到浏览器里粘贴打开' : '复制失败：请点右上角「···」选「在浏览器打开」', 4000));
  draw(); window.addEventListener('installready', draw, { once: true }); window.addEventListener('appinstalled', draw, { once: true });
}
