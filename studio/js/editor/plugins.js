/*
 * 拡張機能（プラグイン）の仕組み。
 *   プラグイン = ES モジュール。`export default { id, name, version, activate(api) {...}, deactivate() {...} }`
 *   読み込み: studio/plugins/plugins.json の一覧（起動時に自動）、または Window > プラグインを読み込む（URL 指定）。
 *   ※ プラグインは Studio と同じ権限で動く（サンドボックスなし）。信頼できるコードだけを読み込むこと。
 * api: { studio, registerAction, addMenuItem, addPanel, registerTool, on, log }。詳細は docs/STUDIO_API_REFERENCE.md。
 */
import { h } from '../ui/dom.js?v=2026-12-30-bootfix3';

export class PluginManager {
  constructor(studio, app) { this.studio = studio; this.app = app; this.plugins = new Map(); this.menus = new Map(); this.tools = new Map(); this.activeToolId = null; studio.on('tool', () => { this.activeToolId = studio.tool.startsWith('plugin:') ? studio.tool.slice(7) : null; }); }
  get activeTool() { return this.activeToolId ? this.tools.get(this.activeToolId) : null; }
  menuItems(menu) { return (this.menus.get(menu) || []).slice(); }

  makeApi(id) {
    const st = this.studio, disposers = [], plugin = this.plugins.get(id);
    const api = {
      studio: st, app: this.app,
      registerAction: a => { const d = st.registerAction(Object.assign({ group: plugin.name }, a, { id: id + '.' + a.id })); disposers.push(d); return id + '.' + a.id; },
      addMenuItem: (menu, item) => { const list = this.menus.get(menu) || []; this.menus.set(menu, list); list.push(item); disposers.push(() => { const i = list.indexOf(item); if (i >= 0) list.splice(i, 1); }); this.app.rebuildMenus(); },
      /** パネルを追加: { id, title, dock:'left'|'right'|'bottom'|'center', render(container) } */
      addPanel: p => { const el = h('div.plugin-panel'); this.app.layout.register({ id: id + '.' + p.id, title: p.title, icon: p.icon, el, dock: p.dock || 'right' }); this.app.layout.finish(); try { p.render(el); } catch (e) { st.log.error('[' + id + '] パネル描画エラー: ' + e.message, 'plugin'); } return el; },
      /** ビューポートツール: { id, label, icon, onPointerDown(e, viewport) -> true でドラッグ開始, onPointerMove, onPointerUp } */
      registerTool: t => { this.tools.set(id + '.' + t.id, Object.assign({}, t, { id: id + '.' + t.id })); disposers.push(() => this.tools.delete(id + '.' + t.id)); this.app.rebuildToolbar(); return id + '.' + t.id; },
      on: (ev, fn) => { const off = st.on(ev, fn); disposers.push(off); return off; },
      log: { info: (m) => st.log.info(m, 'plugin:' + id), warn: (m) => st.log.warn(m, 'plugin:' + id), error: (m) => st.log.error(m, 'plugin:' + id) }
    };
    plugin.disposers = disposers; return api;
  }

  async loadModule(url, label) {
    const mod = await import(/* @vite-ignore */ url), def = mod.default || mod; if (!def || typeof def.activate !== 'function') throw new Error('activate(api) がありません: ' + url);
    const id = def.id || label || url; if (this.plugins.has(id)) throw new Error('同じ ID のプラグインが既に読み込まれています: ' + id);
    this.plugins.set(id, { id, name: def.name || id, version: def.version || '', def, url, disposers: [] });
    try { await def.activate(this.makeApi(id)); this.studio.log.info('プラグイン「' + (def.name || id) + '」を有効化しました。', 'plugin'); this.app.rebuildMenus(); }
    catch (e) { this.unload(id); throw e; }
  }
  unload(id) { const p = this.plugins.get(id); if (!p) return; try { p.def.deactivate && p.def.deactivate(); } catch (_) { /* 無視 */ } for (const d of p.disposers) { try { d(); } catch (_) { /* 無視 */ } } this.plugins.delete(id); this.app.rebuildMenus(); }
  async loadFromUrl(url) { return this.loadModule(new URL(url, location.href).href, url); }
  async loadManifest() {
    const base = new URL('../../plugins/', import.meta.url).href;
    let list = []; try { const r = await fetch(base + 'plugins.json', { cache: 'no-cache' }); if (r.ok) list = (await r.json()).plugins || []; } catch (_) { return; }
    for (const rel of list) { try { await this.loadModule(new URL(rel, base).href, rel); } catch (e) { this.studio.log.error('プラグイン読み込み失敗 (' + rel + '): ' + e.message, 'plugin'); } }
  }
}
