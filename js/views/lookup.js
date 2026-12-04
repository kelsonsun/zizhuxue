// v1.12 底部主导航「查询与翻译」独立页：原来在「今日」页的查词 / 翻译框整块迁到这里（功能不变：离线词典、中文反查、机器翻译、查询历史、一键做卡）。
import { session } from '../state.js';
import { $ } from '../ui.js';

export async function render(root) {
  root.innerHTML = `<header class="top"><h1>查询与翻译</h1></header>
  <div id="quickBox"></div>`;
  const q = await import('./quickbox.js');
  const qb = await q.mountQuick($('#quickBox', root));
  // 分享进来的词句 / 别处带过来的查询：直接查
  if (session.quickQ) { const t = session.quickQ; session.quickQ = null; qb.run(t); }
  else if (matchMedia?.('(pointer:fine)').matches) $('#qkIn', root)?.focus();
}
