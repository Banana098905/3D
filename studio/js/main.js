/* MASSIVE ENGINE STUDIO のエントリポイント。 */
import { App } from './editor/app.js';

const root = document.getElementById('app');
const app = new App(root);
app.start().catch(e => { console.error(e); app.fatal(e); });
