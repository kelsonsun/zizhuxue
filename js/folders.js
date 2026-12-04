// v1.12 材料库文件夹：用户自建、自命名、自由归类；不做预设分类。
// 数据：
//  · 文件夹清单存本机 meta「libFolders」：[{id, name, created}]（也跟着备份文件走）。
//  · 材料属于哪个文件夹记在材料自己的 folder 字段 {id, name}（材料是云同步记录，按字段合并，所以归类和文件夹名会同步到别的设备；
//    别的设备收到含新文件夹的材料时自动补进清单）。旧材料没有 folder 字段 = 未归类，不需要迁移，旧数据（含旧标签 tags）原样保留。
//  · 删除文件夹：只把里面的材料改回“未归类”，材料不删。
import * as db from './db.js';

export const KEY = 'libFolders';
const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 30);
export const folderOf = m => (m?.folder && m.folder.id ? m.folder : null);

/** 清单 ∪ 材料里引用到的文件夹（名字以材料里最新改的为准）。返回 {list, changed} */
export function reconcile(reg = [], mats = []) {
  const list = reg.map(f => ({ ...f })); const byId = new Map(list.map(f => [f.id, f])); let changed = false;
  const latest = new Map(); // id → {name, t}
  for (const m of mats) { const f = folderOf(m); if (!f) continue; const t = m._f?.folder || m.updatedAt || 0; const cur = latest.get(f.id); if (!cur || t > cur.t) latest.set(f.id, { name: clean(f.name) || '未命名文件夹', t }); }
  for (const [id, { name, t }] of latest) {
    const f = byId.get(id);
    if (!f) { const nf = { id, name, created: t || Date.now() }; list.push(nf); byId.set(id, nf); changed = true; }
    else if (f.name !== name && t > (f.renamedAt || 0)) { f.name = name; f.renamedAt = t; changed = true; }
  }
  return { list, changed };
}
export function validName(list, name, exceptId = null) {
  const n = clean(name); if (!n) return { ok: false, why: '请输入文件夹名' };
  if (list.some(f => f.id !== exceptId && f.name.toLowerCase() === n.toLowerCase())) return { ok: false, why: `已经有叫「${n}」的文件夹了` };
  return { ok: true, name: n };
}
export const countIn = (mats, id) => mats.filter(m => !m.bookId && folderOf(m)?.id === id).length;

// ---- 读写（本机 + 材料同步字段） ----
export async function all(mats) {
  const reg = await db.meta.get(KEY, []); const { list, changed } = reconcile(reg, mats || await db.materials.all());
  if (changed) await db.meta.set(KEY, list);
  return list;
}
export async function create(name) {
  const list = await all(); const v = validName(list, name); if (!v.ok) throw new Error(v.why);
  const f = { id: 'f_' + db.newId(), name: v.name, created: Date.now() }; await db.meta.set(KEY, [...list, f]); return f;
}
export async function rename(id, name) {
  const mats = await db.materials.all(); const list = await all(mats); const v = validName(list, name, id); if (!v.ok) throw new Error(v.why);
  const f = list.find(x => x.id === id); if (!f) throw new Error('文件夹不存在');
  f.name = v.name; f.renamedAt = Date.now(); await db.meta.set(KEY, list);
  for (const m of mats) if (folderOf(m)?.id === id) { m.folder = { id, name: v.name }; await db.materials.save(m); }
  return f;
}
/** 删除文件夹：里面的材料改回“未归类”（不删材料）；返回移出的材料数 */
export async function remove(id) {
  const mats = await db.materials.all(); const list = await all(mats); let n = 0;
  for (const m of mats) if (folderOf(m)?.id === id) { m.folder = null; await db.materials.save(m); n++; }
  await db.meta.set(KEY, list.filter(f => f.id !== id)); return n;
}
/** 把材料移到文件夹（folderId 为 null = 移出文件夹 / 未归类） */
export async function move(ids, folderId) {
  const list = await all(); const f = folderId ? list.find(x => x.id === folderId) : null; if (folderId && !f) throw new Error('文件夹不存在');
  let n = 0; for (const id of ids) { const m = await db.materials.get(id); if (!m) continue; if ((folderOf(m)?.id || null) === (f?.id || null)) continue; m.folder = f ? { id: f.id, name: f.name } : null; await db.materials.save(m); n++; }
  return n;
}
