export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const go = h => { if (location.hash === h) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = h; };

let tt;
export function toast(msg, ms = 2600) {
  let el = $('#toast'); if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = msg; el.classList.add('show'); clearTimeout(tt); tt = setTimeout(() => el.classList.remove('show'), ms);
}
/** 底部弹层。返回 {el, close}。 */
export function sheet(inner, { onClose, cls = '' } = {}) {
  const back = document.createElement('div'); back.className = 'backdrop';
  back.innerHTML = `<div class="sheet ${cls}" role="dialog" aria-modal="true"><button class="sheet-x" data-close aria-label="关闭">✕</button><div class="sheet-body">${inner}</div></div>`;
  document.body.appendChild(back);
  document.body.classList.add('noscroll');
  const close = () => { back.remove(); if (!$('.backdrop')) document.body.classList.remove('noscroll'); onClose?.(); };
  back.addEventListener('click', e => { if (e.target === back || e.target.closest('[data-close]')) close(); });
  return { el: $('.sheet-body', back), close };
}
export function confirmDlg(msg, { ok = '确定', cancel = '取消', danger = false } = {}) {
  return new Promise(res => {
    const s = sheet(`<p class="confirm-msg">${esc(msg)}</p><div class="row gap"><button class="btn" data-no>${esc(cancel)}</button><button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${esc(ok)}</button></div>`, { cls: 'small', onClose: () => res(false) });
    s.el.querySelector('[data-yes]').onclick = () => { res(true); s.close(); };
    s.el.querySelector('[data-no]').onclick = () => s.close();
  });
}
export async function download(name, text, type = 'application/json') {
  const blob = text instanceof Blob ? text : new Blob([text], { type });
  // v1.8 安卓 App 的 WebView 不支持 <a download>：交给原生插件存进手机的「下载」文件夹
  const SI = globalThis.Capacitor?.isNativePlatform?.() && globalThis.Capacitor?.Plugins?.ShareIn;
  if (SI?.save) {
    const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
    const r = await SI.save({ name, type, data: b64 }); toast(`已保存到手机的「下载」文件夹：${r?.name || name}`, 4000); return r;
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
export const fmtDate = ts => new Date(ts).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
/** 高亮句子中的词/短语 */
export function hilite(sentence, term) {
  const i = sentence.toLowerCase().indexOf(String(term).toLowerCase());
  if (i < 0 || !term) return esc(sentence);
  return esc(sentence.slice(0, i)) + '<mark>' + esc(sentence.slice(i, i + term.length)) + '</mark>' + esc(sentence.slice(i + term.length));
}
export function wordsHtml(en) {
  let k = 0;
  return en.split(/([A-Za-z][A-Za-z'’-]*)/).map(p => /^[A-Za-z]/.test(p) ? `<span class="w" data-w data-k="${k++}">${esc(p)}</span>` : esc(p)).join('');
}
export const tokensOf = en => en.match(/[A-Za-z][A-Za-z'’-]*/g) || [];
// v1.12 “说明”折叠：标题旁放一个 ❓ 图标按钮，默认收起，点开才显示解释文字（再点收起）。
// 用法：`${helpBtn('hRv')}` 放在标题旁，`${helpBody('hRv', html)}` 放在要显示的位置；点击由下面的全局委托处理。
export const helpBtn = (id, label = '说明') => `<button type="button" class="helpbtn" data-help="${id}" aria-expanded="false" aria-controls="${id}" aria-label="${label}" title="${label}"><span aria-hidden="true">?</span></button>`;
export const helpBody = (id, html) => `<div class="helpbody note small" id="${id}" hidden>${html}</div>`;
if (typeof document !== 'undefined') document.addEventListener('click', e => {
  const b = e.target.closest?.('[data-help]'); if (!b) return;
  const el = document.getElementById(b.dataset.help); if (!el) return;
  el.hidden = !el.hidden; b.setAttribute('aria-expanded', String(!el.hidden)); b.classList.toggle('on', !el.hidden);
});
/** 相对时间：今天 / 昨天 / N 天前 / 月日 */
export function relDay(ts, now = Date.now()) {
  if (!ts) return '';
  const d0 = new Date(now); d0.setHours(0, 0, 0, 0); const d = new Date(ts); d.setHours(0, 0, 0, 0);
  const n = Math.round((d0 - d) / 86400000);
  return n <= 0 ? '今天' : n === 1 ? '昨天' : n < 7 ? n + ' 天前' : fmtDate(ts);
}
