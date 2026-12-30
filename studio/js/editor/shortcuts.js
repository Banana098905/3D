/*
 * ショートカット管理。アクション（studio.registerAction）とキーの対応を管理し、設定（prefs.shortcuts）で上書きできる。
 * ブラウザ標準操作との衝突を避けるため、保存=Ctrl+S（preventDefault）、新規=Ctrl+Alt+N、Play=Ctrl+Enter などを選んでいる。
 * テキスト入力中は、allowInInput が付いたアクション（保存・Play・パレット）以外は無効。
 */
import { isMac } from '../core/util.js?v=2026-12-30-bootfix1';

export const DEFAULT_COMBOS = {
  'file.save': ['Ctrl+S'], 'file.new': ['Ctrl+Alt+N'], 'file.open': ['Ctrl+O'], 'file.exportZip': ['Ctrl+Shift+E'],
  'edit.undo': ['Ctrl+Z'], 'edit.redo': ['Ctrl+Shift+Z', 'Ctrl+Y'], 'edit.delete': ['Delete', 'Backspace'], 'edit.duplicate': ['Ctrl+D'], 'edit.copy': ['Ctrl+C'], 'edit.paste': ['Ctrl+V'], 'edit.selectAll': ['Ctrl+A'], 'edit.deselect': ['Escape'], 'edit.group': ['Ctrl+G'], 'edit.rename': ['F2'],
  'tool.select': ['Q'], 'tool.move': ['W'], 'tool.rotate': ['E'], 'tool.scale': ['R'], 'tool.transform': ['T'], 'tool.terrain': ['B'], 'tool.space': ['X'], 'tool.snap': ['Shift+G'],
  'view.focus': ['F'], 'view.maximize': ['Shift+Space'], 'view.wireframe': ['Shift+Z'], 'view.top': ['Numpad7'], 'view.front': ['Numpad1'], 'view.right': ['Numpad3'], 'view.persp': ['Numpad5'], 'view.cameraView': ['Numpad0'],
  'play.toggle': ['Ctrl+Enter'], 'play.pause': ['Ctrl+Shift+Enter'], 'help.shortcuts': ['F1'], 'app.palette': ['Ctrl+K']
};
export const ALLOW_IN_INPUT = new Set(['file.save', 'play.toggle', 'play.pause', 'app.palette', 'file.exportZip']);

export function prettyCombo(c) { return isMac ? c.replace(/Ctrl/g, '⌘').replace(/Alt/g, '⌥').replace(/Shift/g, '⇧').replace(/\+/g, '') : c; }

export class ShortcutManager {
  constructor(studio) { this.studio = studio; this.map = new Map(); this.blocked = () => false; this.rebuild(); }
  rebuild() {
    this.map.clear(); const over = this.studio.prefs.shortcuts || {};
    for (const id of new Set([...Object.keys(DEFAULT_COMBOS), ...Object.keys(over)])) for (const c of (over[id] || DEFAULT_COMBOS[id] || [])) this.map.set(c, id);
  }
  combosFor(id) { const out = []; for (const [c, a] of this.map) if (a === id) out.push(c); return out; }
  listActions() { return Array.from(this.studio.actions.values()).filter(a => !a.hidden); }
  assign(id, combo) {
    const o = Object.assign({}, this.studio.prefs.shortcuts || {});
    for (const [c, a] of this.map) if (c === combo && a !== id) o[a] = this.combosFor(a).filter(x => x !== combo);
    o[id] = [combo]; this.studio.prefs.shortcuts = o; this.studio.savePrefs(); this.rebuild();
  }
  reset(id) { const o = Object.assign({}, this.studio.prefs.shortcuts || {}); delete o[id]; this.studio.prefs.shortcuts = o; this.studio.savePrefs(); this.rebuild(); }
  resetAll() { this.studio.prefs.shortcuts = {}; this.studio.savePrefs(); this.rebuild(); }
  comboFromEvent(e) {
    const p = []; if (e.ctrlKey || e.metaKey) p.push('Ctrl'); if (e.altKey) p.push('Alt'); if (e.shiftKey) p.push('Shift');
    let k = e.code; if (/^Key[A-Z]$/.test(k)) k = k.slice(3); else if (/^Digit\d$/.test(k)) k = k.slice(5);
    p.push(k); return p.join('+');
  }
  attach() {
    window.addEventListener('keydown', e => {
      if (e.repeat && !['Delete', 'Backspace'].includes(e.code)) return; if (['ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'].includes(e.code)) return;
      if (document.querySelector('.modal-backdrop')) return;
      const id = this.map.get(this.comboFromEvent(e)); if (!id) return;
      const t = e.target, inInput = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (inInput && !ALLOW_IN_INPUT.has(id)) return;
      if (this.blocked() && !['play.toggle', 'play.pause'].includes(id)) return;
      e.preventDefault(); this.studio.runAction(id);
    });
  }
}
