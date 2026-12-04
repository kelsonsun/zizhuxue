// v1.7 首页“今日打卡”：连续天数、每日目标进度、最近 7 天，以及从你自己的材料里挑的“每日一句”。
// v1.12 拆成自上而下三组：① 每日一句 ② 每日一课（最近学过的内容里不熟练的 8 句，同一天固定）③ 打卡记录；解释文字都收进 ❓「说明」，默认折叠。
import * as db from '../db.js';
import * as tts from '../tts.js';
import * as K from '../streak.js';
import * as P from '../progress.js';
import * as RW from '../rewards.js';
import { dayNumber } from '../sm2.js';
import { settings, saveSettings, makeCard } from '../state.js';
import { $, $$, esc, toast, helpBtn, helpBody, go } from '../ui.js';
import * as DL from '../daylesson.js';
import { session } from '../state.js';

const WD = ['日', '一', '二', '三', '四', '五', '六'];
const wdOf = day => WD[new Date(day * 86400000).getUTCDay()];
export const dailyLog = () => db.meta.get('dailyLog', {});
export const lessonLog = () => db.meta.get('dailyLesson', {});
/** 今天的每日一课：同一天固定；第一次算出来就记下（只留最近 60 天） */
export async function todayLesson(mats, cards) {
  const today = dayNumber(); const log = await lessonLog();
  const { lesson, fresh } = DL.lessonFor(log, today, mats, cards);
  if (lesson && fresh) { log[today] = lesson; for (const d of Object.keys(log)) if (+d < today - 60) delete log[d]; await db.meta.set('dailyLesson', log); }
  return lesson;
}
export async function markLessonDone() { const today = dayNumber(); const log = await lessonLog(); if (log[today]) { log[today].done = true; await db.meta.set('dailyLesson', log); } }
/** 所有可选的句子（按材料、句序），带标题和是否示例 */
export function allSents(mats) {
  const out = []; for (const m of mats) { if (m.kind === 'book') continue; (m.sentences || []).forEach((s, i) => out.push({ id: s.id, en: s.en, zh: s.zh || '', t0: s.t0, t1: s.t1, materialId: m.id, title: m.title, idx: i, sample: !!m.sample, audioId: m.audioId || (m.source === 'audio' ? m.id : null) })); }
  return out;
}
/** 今天的每日一句：已定过就沿用（同一天不变），否则从材料里挑一句并记下 */
export async function todaySentence(mats, { change = false } = {}) {
  const today = dayNumber(); const log = await dailyLog(); const sents = allSents(mats); const cur = log[today];
  // 已定的一句沿用；但如果定的是示例材料、而现在有了自己的材料（且还没读完），改从自己的材料挑
  if (cur && !change) { const s = sents.find(x => x.id === cur.id && x.materialId === cur.mid); if (s && (cur.done || !s.sample || !sents.some(x => !x.sample))) return { s, done: !!cur.done }; }
  const recent = Object.entries(log).filter(([d]) => +d > today - 30).map(([, x]) => x.id).concat(cur ? [cur.id] : []);
  const s = K.pickDaily(sents, today + (change ? (cur?.n || 0) + 1 : 0), recent); if (!s) return null;
  log[today] = { id: s.id, mid: s.materialId, done: false, n: change ? (cur?.n || 0) + 1 : 0 }; await db.meta.set('dailyLog', log);
  return { s, done: false };
}

export async function mountDaily(box) {
  let au = null;
  const draw = async (change = false) => {
    const [mats, cards] = await Promise.all([db.materials.all(), db.cards.all()]);
    const ds = await todaySentence(mats, { change });
    const today = dayNumber(); const sn = await P.streakNow(); const info = sn.info; const fr = sn.freeze;
    const [wal, note] = await Promise.all([P.getWallet(), db.meta.get('freezeNote', null)]);
    const rem = RW.reminder(new Date().getHours(), info, today);
    const pct = Math.min(100, Math.round(100 * info.today / info.goal)); const s = ds?.s;
    const starred = s && cards.some(c => c.type === 'sentence' && c.sentenceId === s.id);
    const lesson = await todayLesson(mats, cards); const ls = DL.lessonSentences(lesson, mats);
    box.innerHTML = `<section class="card daily dsentcard" id="dailySent" aria-label="每日一句">
      <div class="remind ${rem.tone}" id="remind" data-tone="${rem.tone}">${esc(rem.text)}</div>
      ${s ? `<div class="dsent" data-sid="${esc(s.id)}"><div class="dhead"><b>📅 每日一句</b><span class="muted small grow">《${esc(s.title)}》${s.sample ? ' · 示例' : ''}</span>${helpBtn('hDaily')}</div>
        ${helpBody('hDaily', `每天从你自己的材料里挑一句。中文先模糊，点一下才显示；读完点「读完了，打卡 +1」算今日目标 1 题。「换一句」可以换掉今天这句。${s.sample ? '<br>现在用的是示例材料：导入你自己的内容后，改从你的材料里挑。' : ''}`)}
        <div class="den">${esc(s.en)}</div><div class="dzh ${ds.done ? '' : 'blur'}" id="dzh" title="点一下看中文">${esc(s.zh || '（这句还没有中文）')}</div>
        <div class="row gap wrap"><button class="btn" id="dSay">🔊 听</button><a class="btn" id="dGo" href="#/lesson/${esc(s.materialId)}?lv=sent&si=${s.idx}">去学这句</a>
          <button class="btn ${starred ? 'on' : ''}" id="dStar" ${starred ? 'disabled' : ''}>${starred ? '★ 已收藏' : '☆ 收藏成卡'}</button>
          ${ds.done ? '<span class="tag okt" id="dDone">✅ 今天这句已完成</span>' : '<button class="btn primary" id="dDone">✅ 读完了，打卡 +1</button>'}${ds.done ? '' : '<button class="mini" id="dNext">换一句</button>'}</div></div>`
        : '<div class="dhead"><b>📅 每日一句</b></div><div class="note small">导入一段你自己的材料后，这里每天挑一句。</div>'}
    </section>
    <section class="card dlesson" id="dailyLesson" aria-label="每日一课">
      <div class="dhead"><b>📘 每日一课</b>${lesson ? `<span class="muted small grow" id="lsTitle">《${esc(lesson.title)}》· ${ls.length} 句</span>` : '<span class="grow"></span>'}${helpBtn('hLesson')}</div>
      ${helpBody('hLesson', '从你最近学过的段落 / 文章里，找出还不熟练的句子（复习时选了「不会 / 模糊」、答错的、测验没过的段落、没学完的句子），取同一材料里相邻的 8 句组成一课。同一天这一课不变；第二天优先接着往后取，内容尽量上下连贯。「练这一课」用复习的方式逐句练，练过的句子会收进句子卡，以后按遗忘曲线复习。')}
      ${lesson ? `<ol class="lslist" id="lsList">${ls.map((x, i) => `<li data-sid="${esc(x.id)}"><button class="lsrow" data-ls="${i}" aria-label="朗读第 ${i + 1} 句：${esc(x.en)}"><span class="lst"><span class="lsen">${esc(x.en)}</span>${x.zh ? `<span class="lszh muted small" hidden>${esc(x.zh)}</span>` : ''}</span><span class="lsi" aria-hidden="true">🔊</span></button></li>`).join('')}</ol>
        <div class="row gap wrap"><button class="btn" id="lsPlay">▶ 连听 ${ls.length} 句</button><button class="btn" id="lsZh" aria-pressed="false">显示中文</button><a class="btn" id="lsGo" href="#/lesson/${esc(ls[0]?.mid || '')}?lv=sent&si=${ls[0]?.idx || 0}">📖 去原文</a>
          ${lesson.done ? '<span class="tag okt" id="lsDone">✅ 今天这一课已完成</span>' : `<button class="btn primary" id="lsPractice">🎯 练这一课</button>`}</div>`
        : '<div class="note small" id="lsEmpty">学过一段材料后，这里每天给你一课（8 句）。</div>'}
    </section>
    <section class="card daily" id="dailyCard" aria-label="打卡记录">
      <div class="dhead"><b>🔥 打卡记录</b><span class="grow"></span>${helpBtn('hStreak')}</div>
      ${helpBody('hStreak', '每复习 / 测验答一题算 1，完成每日一句算 1；达到每日目标这天就算打卡。🧊 冰块（连胜冻结）：断一天时自动用掉一个，连续天数保住。目标可以在下面改。')}
      ${note?.day === today && note.used?.length ? `<div class="note small frznote" id="frzNote">🧊 ${note.used.length === 1 ? '昨天' : `有 ${note.used.length} 天`}没打卡，自动用了 ${note.used.length} 个冰块，连续天数保住了！还剩 ${fr.freezes} 个。</div>` : ''}
      <div class="dtop"><div class="streak ${info.streak ? 'on' : ''}"><b id="streakN">${info.streak}</b><span>天连续打卡 🔥</span><span class="frz" id="frzN" title="连胜冻结：断一天时自动用掉一个">🧊×${fr.freezes}</span></div>
        <div class="goal"><div class="muted small">今日目标 <b id="goalTxt">${info.today} / ${info.goal}</b>${info.met ? ' · <b class="okt">已打卡 ✅</b>' : ` · 还差 ${info.left}`}</div>
          <div class="gbar" role="progressbar" aria-valuemin="0" aria-valuemax="${info.goal}" aria-valuenow="${info.today}" aria-label="今日目标进度"><i style="width:${pct}%"></i></div>
          <div class="week" aria-label="最近 7 天">${info.week.map(w => `<span class="wd ${w.met ? 'met' : w.frozen ? 'frozen' : w.n ? 'some' : ''} ${w.day === today ? 'today' : ''}" title="${w.frozen ? '用冰块保住' : w.n + ' 题'}"><i>${w.met ? '✓' : w.frozen ? '🧊' : ''}</i>${w.day === today ? '今' : wdOf(w.day)}</span>`).join('')}</div></div></div>
      <a href="#/achieve" id="toAch" class="walletln">⭐ <b id="wStars">${wal.stars}</b> 星星 · 💎 <b id="wDia">${wal.diamonds}</b> 钻石 · 🏆 成就 ›</a>
      <div class="muted small">最长连续 ${info.best} 天 · 累计打卡 ${info.total} 天 ·
        目标 ${K.GOALS.map(g => `<button class="chip ${g === info.goal ? 'on' : ''}" data-goal="${g}">${g}</button>`).join('')}</div>
    </section>`;
    bindLesson(lesson, ls);
    $$('[data-goal]', box).forEach(b => b.onclick = async () => { await saveSettings({ dailyGoal: +b.dataset.goal }); draw(); });
    if (!s) return;
    $('#dzh', box).onclick = e => e.currentTarget.classList.remove('blur');
    $('#dSay', box).onclick = async () => {
      tts.cancel(); au?.pause();
      if (s.audioId && s.t0 != null && s.t1 != null) {
        const b = await db.blobs.get('audio:' + s.audioId).catch(() => null);
        if (b) { au = new Audio(URL.createObjectURL(b.blob)); au.currentTime = s.t0; try { await au.play(); const fn = () => { if (au.currentTime >= s.t1) { au.pause(); au.removeEventListener('timeupdate', fn); } }; au.addEventListener('timeupdate', fn); return; } catch (e) { /* 放不了原声就朗读 */ } }
      }
      tts.speak(s.en, { rate: settings.rate }).catch(e => toast(e.message));
    };
    $('#dStar', box).onclick = async () => { await db.cards.save(makeCard({ type: 'sentence', term: s.en, zh: s.zh, sentence: { en: s.en, zh: s.zh }, material: s.materialId, sentenceId: s.id, source: 'daily' })); toast('已收藏句子，会进入每日复习'); draw(); };
    $('button#dDone', box)?.addEventListener('click', async () => { if ((await (await import('../license.js')).info()).locked) { location.hash = '#/unlock'; return; } // v1.9 试用用完不能打卡学习
 const log = await dailyLog(); const t = dayNumber(); log[t] = { ...(log[t] || { id: s.id, mid: s.materialId }), done: true }; await db.meta.set('dailyLog', log); toast('每日一句完成，打卡进度 +1'); await draw(); import('../celebrate.js').then(C => C.checkProgress()).then(a => { if (a?.goalGot) draw(); }).catch(() => { }); });
    $('#dNext', box)?.addEventListener('click', () => draw(true));
  };
  let playTok = 0;
  const bindLesson = (lesson, ls) => {
    if (!lesson) return;
    const say = x => tts.speak(x.en, { rate: settings.rate });
    $$('[data-ls]', box).forEach(b => b.onclick = () => { playTok++; tts.cancel(); say(ls[+b.dataset.ls]).catch(e => toast(e.message)); });
    $('#lsPlay', box).onclick = async () => { const my = ++playTok; tts.cancel(); for (let i = 0; i < ls.length && my === playTok; i++) { const li = $$('#lsList li', box)[i]; li?.classList.add('on'); try { await say(ls[i]); } catch (e) { toast(e.message); break; } finally { li?.classList.remove('on'); } } };
    $('#lsZh', box).onclick = e => { const on = e.currentTarget.getAttribute('aria-pressed') !== 'true'; e.currentTarget.setAttribute('aria-pressed', String(on)); e.currentTarget.textContent = on ? '隐藏中文' : '显示中文'; $$('.lszh', box).forEach(z => { z.hidden = !on; }); };
    $('#lsPractice', box)?.addEventListener('click', () => { playTok++; tts.cancel(); session.reviewPick = { kind: 'lesson', title: '每日一课 · 《' + lesson.title + '》', items: ls.map(x => ({ kind: 'sent', sent: { mid: x.mid, sid: x.id, en: x.en, zh: x.zh || '', title: x.title, idx: x.idx } })) }; go('#/review?custom=lesson'); });
  };
  onDestroy(() => { au?.pause(); playTok++; });
  await draw();
  // 别的途径达标（比如另一台设备同步过来）时也补发达标奖 / 里程碑
  import('../celebrate.js').then(C => C.checkProgress()).then(a => { if ((a?.goalGot || a?.milestone) && box.isConnected) draw(); }).catch(() => { });
}
function onDestroy(fn) { addEventListener('hashchange', fn, { once: true }); }
