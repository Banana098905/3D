/*
 * 単体 HTML 書き出し用の最小バンドラ。
 * Studio ランタイムとエンジン（単一ファイル ESM）のモジュールを、
 * import/export をレジストリ形式へ変換して 1 つの <script> に束ねる。
 * 対象は Studio 自身のモジュール形式（名前付き import/export 中心）に限定し、
 * 変換できない形式は黙って壊さずエラーにする。
 */

export const HTML_FORMAT = 'massive-engine-studio-html';
export const HTML_VERSION = 1;
export const HTML_DATA_ID = 'massive-studio-scene-data';

const IDENT = '[A-Za-z_$][A-Za-z0-9_$]*';

/** export const A = ..., B = ...; の宣言名を、括弧・文字列を数えて取り出す。 */
function declaratorNames(src, start) {
  const names = [];
  let depth = 0, i = start, expectName = true;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (c === '/' && n === '/') { const e = src.indexOf('\n', i); i = e < 0 ? src.length : e; continue; }
    if (c === '/' && n === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 2; continue; }
    if (c === "'" || c === '"' || c === '`') {
      i++;
      while (i < src.length && src[i] !== c) { if (src[i] === '\\') i++; i++; }
      i++; continue;
    }
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (depth === 0 && c === ';') break;
    else if (depth === 0 && c === ',') expectName = true;
    else if (depth === 0 && expectName && /[A-Za-z_$]/.test(c)) {
      const m = new RegExp('^' + IDENT).exec(src.slice(i));
      if (m) { names.push(m[0]); i += m[0].length; expectName = false; continue; }
    }
    i++;
  }
  return names;
}

/**
 * ESM ソースをレジストリ形式へ変換する。
 * resolve(spec) は import 先モジュールのキー文字列を返す。
 * 戻り値 { code, deps }。code は function(__require, exports, module) の中身。
 */
export function transformModule(source, resolve) {
  const deps = [], exported = []; // [local, exportedName]
  let code = String(source);

  // export { a, b as c } from 'spec'
  code = code.replace(new RegExp('^export\\s*\\{([^}]*)\\}\\s*from\\s*[\'"]([^\'"]+)[\'"];?', 'gm'), (_, list, spec) => {
    const key = resolve(spec); deps.push(key);
    const tmp = '__re' + deps.length;
    const assigns = list.split(',').map(s => s.trim()).filter(Boolean).map(s => {
      const m = new RegExp('^(' + IDENT + ')(?:\\s+as\\s+(' + IDENT + '))?$').exec(s);
      if (!m) throw new Error('変換できない export 形式: ' + s);
      return 'exports.' + (m[2] || m[1]) + ' = ' + tmp + '.' + m[1] + ';';
    });
    return 'const ' + tmp + ' = __require(' + JSON.stringify(key) + '); ' + assigns.join(' ');
  });
  // export * from 'spec'
  code = code.replace(/^export\s*\*\s*from\s*['"]([^'"]+)['"];?/gm, (_, spec) => {
    const key = resolve(spec); deps.push(key);
    return 'Object.assign(exports, __require(' + JSON.stringify(key) + '));';
  });
  // import ...
  code = code.replace(/^\s*import\s+(?:([^'";]+?)\s+from\s+)?['"]([^'"]+)['"];?[ \t]*$/gm, (_, clause, spec) => {
    const key = resolve(spec); deps.push(key);
    const req = '__require(' + JSON.stringify(key) + ')';
    if (!clause) return req + ';';
    clause = clause.trim();
    const out = [];
    const brace = /\{([^}]*)\}/.exec(clause);
    if (brace) {
      const names = brace[1].split(',').map(s => s.trim()).filter(Boolean).map(s => {
        const m = new RegExp('^(' + IDENT + ')(?:\\s+as\\s+(' + IDENT + '))?$').exec(s);
        if (!m) throw new Error('変換できない import 形式: ' + s);
        return m[2] ? m[1] + ': ' + m[2] : m[1];
      });
      out.push('const { ' + names.join(', ') + ' } = ' + req + ';');
      clause = (clause.slice(0, brace.index) + clause.slice(brace.index + brace[0].length)).replace(/,\s*$/, '').trim();
    }
    const ns = new RegExp('^\\*\\s+as\\s+(' + IDENT + ')$').exec(clause);
    if (ns) out.push('const ' + ns[1] + ' = ' + req + ';');
    else if (clause) {
      if (!new RegExp('^' + IDENT + '$').test(clause)) throw new Error('変換できない import 形式: ' + clause);
      out.push('const ' + clause + ' = ' + req + '.default;');
    }
    return out.join('\n');
  });
  if (/^\s*import\s/m.test(code)) throw new Error('変換できない import 文が残っています（複数行 import 等）。');

  // export { a, b as c };
  code = code.replace(/^export\s*\{([^}]*)\};?/gm, (_, list) => {
    for (const s of list.split(',').map(x => x.trim()).filter(Boolean)) {
      const m = new RegExp('^(' + IDENT + ')(?:\\s+as\\s+(' + IDENT + '))?$').exec(s);
      if (!m) throw new Error('変換できない export 形式: ' + s);
      exported.push([m[1], m[2] || m[1]]);
    }
    return '';
  });
  // export default function/class NAME
  code = code.replace(new RegExp('^export\\s+default\\s+((?:async\\s+)?function|class)\\s+(' + IDENT + ')', 'gm'), (_, kind, name) => {
    exported.push([name, 'default']);
    return kind + ' ' + name;
  });
  // export default <式>;
  code = code.replace(/^export\s+default\s+/gm, 'exports.default = ');
  // export const/let/var A = ..., B = ...;
  code = code.replace(/^export\s+(const|let|var)\s+/gm, (whole, kind, offset) => {
    for (const name of declaratorNames(code, offset + whole.length)) exported.push([name, name]);
    return kind + ' ';
  });
  // export function/class NAME
  code = code.replace(new RegExp('^export\\s+((?:async\\s+)?function\\*?|class)\\s+(' + IDENT + ')', 'gm'), (_, kind, name) => {
    exported.push([name, name]);
    return kind + ' ' + name;
  });
  if (/^export\s/m.test(code)) throw new Error('変換できない export 文が残っています。');

  if (exported.length) {
    const props = exported.map(([local, name]) => JSON.stringify(name) + ': { enumerable: true, get: () => ' + local + ' }').join(', ');
    code += '\nObject.defineProperties(exports, { ' + props + ' });\n';
  }
  return { code, deps };
}

/** <script> 内に安全に入れる（文字列中の </script 等を壊さない形で逃がす）。 */
export function escapeScript(code) {
  return String(code).replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
}

/**
 * 単体 HTML を組み立てる。
 * modules: [{ key, code }]（transformModule 済み）。boot: 起動コード（__require が使える）。
 * data: HTML_DATA_ID の JSON として埋め込む（Studio への再取り込み用）。
 */
export function buildStandaloneHtml({ title, background = '#000', data, modules, boot, description = '', helpText = '' }) {
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  const escAttr = s => String(s || '').replace(/[<>&"]/g, '');
  const desc = escAttr(description).slice(0, 300);
  const help = escAttr(helpText).slice(0, 300);
  const defs = modules.map(m =>
    '__define(' + JSON.stringify(m.key) + ', function (__require, exports, module) {\n' + escapeScript(m.code) + '\n});'
  ).join('\n');
  const safeTitle = String(title || 'MASSIVE ENGINE').replace(/[<>&"]/g, '');
  const safeBg = /^#[0-9a-fA-F]{3,8}$/.test(background) ? background : '#000';
  return '<!doctype html>\n<html lang="ja"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n' +
    (desc ? '<meta name="description" content="' + desc + '"><meta property="og:title" content="' + safeTitle + '"><meta property="og:description" content="' + desc + '">\n' : '') +
    '<title>' + safeTitle + '</title>\n' +
    '<style>html,body{margin:0;height:100%;background:' + safeBg + ';color:#fff;font-family:sans-serif}' +
    '#game{position:fixed;inset:0}#start{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;' +
    'font-size:22px;cursor:pointer;background:#000a;z-index:2;white-space:pre-wrap;text-align:center;padding:24px}</style></head>\n' +
    '<body><div id="game"></div><div id="start">クリックして開始' + (help ? '\n' + help : '') + '</div>' +
    '<noscript><div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center">JavaScript が必要です。</div></noscript>\n' +
    '<script type="application/json" id="' + HTML_DATA_ID + '">' + json + '</script>\n' +
    '<script>\n\'use strict\';\n' +
    'const __mods = {}, __cache = {};\n' +
    'function __define(k, f) { __mods[k] = f; }\n' +
    'function __require(k) { if (__cache[k]) return __cache[k].exports; const m = { exports: {} }; __cache[k] = m; ' +
    'if (!__mods[k]) throw new Error(\'module not found: \' + k); __mods[k](__require, m.exports, m); return m.exports; }\n' +
    defs + '\n' + escapeScript(boot) + '\n</script>\n</body></html>\n';
}
