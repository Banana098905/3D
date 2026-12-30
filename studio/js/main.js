/* MASSIVE ENGINE STUDIO のエントリポイント。 */
import { App } from './editor/app.js?v=2026-12-30-bootfix1';

const root = document.getElementById('app');
const safeBoot = !!window.__STUDIO_SAFE_BOOT;
const app = new App(root, { safeBoot });
app.start().then(() => {
  window.__STUDIO_BOOTED = true;
  if (window.__STUDIO_BOOT_DONE) window.__STUDIO_BOOT_DONE();
}).catch(e => { console.error(e); app.fatal(e); });
