/* 光の見本シーンを「新しいシーン」として追加する。既存のシーンは上書きしない。 */
import { confirmDialog, toast } from '../ui/dom.js?v=2026-12-30-bootfix2';
import { createLightSampleScene } from '../core/light-sample.js?v=2026-12-30-bootfix2';
import { uniqueName } from '../core/util.js?v=2026-12-30-bootfix2';

export async function openLightSample(studio) {
  if (!await confirmDialog('光の見本シーンを追加', '新しいシーン「光の見本」を追加して開きます。今あるシーンは変わりません。不要になったら削除できます。', { okLabel: '追加して開く' })) return null;
  const names = Object.values(studio.project.scenes).map(s => s.name);
  const s = createLightSampleScene(uniqueName('光の見本', n => names.includes(n)));
  studio.project.scenes[s.id] = s; studio.project.sceneOrder.push(s.id); studio.markDirty(); studio.openScene(s.id); studio.emit('project');
  toast('「' + s.name + '」を追加しました');
  return s;
}
