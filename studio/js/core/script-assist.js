/*
 * スクリプト補助: 補完候補・例（スニペット）・エラー表示・デバッグ用の純粋ロジック。
 *
 * API カタログは runtime/script-worker.js の実物（game / Entity / ライフサイクル）
 * から起こしたもの。ここに無い名前は補完にも出さない（推測で API を増やさない）。
 * DOM にも Worker にも依存しない（Node でテスト可能）。ユーザーコードは実行しない。
 */

const M = (name, detail, insert) => ({ name, kind: 'method', detail, insert: insert || name });
const P = (name, detail) => ({ name, kind: 'property', detail, insert: name });

/** game.*（script-worker.js の game オブジェクトと一致させる） */
export const GAME_API = [
  P('time', '開始からの秒数'), P('dt', '前フレームからの秒数'), P('frame', 'フレーム番号'),
  M('find', 'game.find(name) 名前で探す（無ければ null）', "find('')"),
  M('findAll', 'game.findAll(name) 同名を全部', "findAll('')"),
  M('findByTag', 'game.findByTag(tag) タグで探す', "findByTag('')"),
  M('get', 'game.get(id) ID で探す', "get('')"),
  M('spawn', "game.spawn('sphere', { position, scale, color, physics })", "spawn('sphere', { position: [0, 2, 0] })"),
  M('raycast', 'game.raycast(origin, dir, maxDist, cb)', 'raycast(self.position.toArray(), [0, -1, 0], 100, hit => {})'),
  P('input', '入力（game.input.*）'), P('physics', '物理（game.physics.*）'),
  P('audio', '音（game.audio.*）'), P('math', '計算の小道具（game.math.*）'),
  P('foundation', '基盤（game.foundation.* 名前付き数値・イベント）'),
  P('effect', '発生器の近道（game.effect.play(名前|entity)）'),
  P('anim', 'クリップの近道（game.anim.play(名前|entity)）'),
  M('loadScene', 'game.loadScene(name) シーンを切り替える', "loadScene('')"),
  M('log', 'game.log(...) Console に出す', 'log()'),
  M('warn', 'game.warn(...) 警告を出す', 'warn()'),
  M('error', 'game.error(...) エラーを出す', 'error()'),
];
export const GAME_INPUT_API = [
  M('isDown', "game.input.isDown('space') 押されている間 true", "isDown('space')"),
  M('pressed', "game.input.pressed('space') 押した瞬間だけ true", "pressed('space')"),
  M('released', "game.input.released('space') 離した瞬間だけ true", "released('space')"),
  P('mouse', 'マウス { x, y, dx, dy, buttons, wheel }'),
  M('axis', "game.input.axis('horizontal' | 'vertical') -1〜1", "axis('horizontal')"),
  M('lockPointer', 'game.input.lockPointer() マウスを固定する'),
  M('unlockPointer', 'game.input.unlockPointer() 固定を解く'),
];
export const GAME_PHYSICS_API = [M('setGravity', 'game.physics.setGravity(x, y, z)', 'setGravity(0, -9.81, 0)')];
export const GAME_AUDIO_API = [
  M('play', "game.audio.play(name) 音を鳴らす", "play('')"),
  M('stop', "game.audio.stop(name) 音を止める", "stop('')"),
];
export const GAME_MATH_API = [
  M('clamp', 'game.math.clamp(v, min, max)', 'clamp(v, 0, 1)'),
  M('lerp', 'game.math.lerp(a, b, t)', 'lerp(a, b, t)'),
  P('deg', 'ラジアン→度 の係数（180/π）'), P('rad', '度→ラジアン の係数（π/180）'),
  M('toDeg', 'game.math.toDeg(ラジアン) → 度', 'toDeg(r)'),
  M('toRad', 'game.math.toRad(度) → ラジアン', 'toRad(d)'),
  M('random', 'game.math.random(min, max)', 'random(0, 1)'),
];
export const GAME_FOUNDATION_API = [
  M('getValue', "game.foundation.getValue('power') 名前付き数値を読む", "getValue('power')"),
  M('setValue', "game.foundation.setValue('power', 1) 名前付き数値を書く", "setValue('power', 1)"),
  M('addValue', "game.foundation.addValue('score', 1) 足して新しい値を返す", "addValue('score', 1)"),
  M('values', 'game.foundation.values() 名前付き数値の一覧', 'values()'),
  M('fire', "game.foundation.fire('go') 状態グラフのイベント遷移を起こす", "fire('go')"),
  M('on', "game.foundation.on('名前', ev => {}) 基盤イベントを受ける（'*' で全部）", "on('event', ev => {})"),
  M('off', 'game.foundation.off(name, cb) 登録を外す', "off('event', cb)"),
];
export const GAME_EFFECT_API = [
  M('play', "game.effect.play('名前' | entity) 発生器を出す", "play('')"),
  M('stop', "game.effect.stop('名前' | entity) 発生器を止める", "stop('')"),
  M('burst', "game.effect.burst('名前' | entity, 30) 一気に粒を出す", "burst('', 30)"),
];
export const GAME_ANIM_API = [
  M('play', "game.anim.play('名前' | entity) クリップを再生", "play('')"),
  M('pause', "game.anim.pause('名前' | entity) 一時停止", "pause('')"),
  M('stop', "game.anim.stop('名前' | entity) 止めて最初へ", "stop('')"),
];
export const EMITTER_API = [
  P('exists', '発生器が付いているか'), P('enabled', '今出ているか'), P('rate', '発生数/秒'),
  M('play', 'self.emitter.play() 出す'), M('stop', 'self.emitter.stop() 止める'),
  M('burst', 'self.emitter.burst(30) 一気に粒を出す', 'burst(30)'),
  M('setRateMul', 'self.emitter.setRateMul(2) 発生数の倍率', 'setRateMul(1)'),
];
export const BEAM_API = [
  P('exists', 'ビームが付いているか'), P('enabled', '今出ているか'),
  M('play', 'self.beam.play() 出す'), M('stop', 'self.beam.stop() 止める'),
  M('restart', 'self.beam.restart() 出始めから'),
  M('setWidthMul', 'self.beam.setWidthMul(2) 太さの倍率', 'setWidthMul(1)'),
];
export const CLIP_API = [
  P('exists', 'クリップが付いているか'), P('playing', '再生中か'), P('time', '今の時刻（秒）'), P('duration', '長さ（秒）'),
  M('play', 'self.clip.play() 再生（true で最初から）', 'play()'),
  M('pause', 'self.clip.pause() 一時停止'), M('stop', 'self.clip.stop() 止めて最初へ'),
  M('seek', 'self.clip.seek(1.5) 時刻へ移動', 'seek(0)'),
  M('setSpeed', 'self.clip.setSpeed(2) 速さの倍率', 'setSpeed(1)'),
  M('setWeight', 'self.clip.setWeight(0.5) 効きの重み', 'setWeight(1)'),
];
export const STATE_API = [
  P('exists', '状態グラフが付いているか'), P('current', '今の状態名'), P('states', '状態名の一覧'),
  M('set', "self.state.set('歩く') 状態を変える", "set('')"),
];
/** self / other（script-worker.js の Entity クラスと一致させる） */
export const ENTITY_API = [
  P('id', 'エンティティ ID'), P('name', '名前'), P('tag', 'タグ'), P('layer', 'レイヤー'),
  P('hasBody', 'RigidBody があるか'), P('isDestroyed', '消されたか'),
  P('position', '位置 { x, y, z, set(), toArray() }'), P('rotation', '回転（度）{ x, y, z, set() }'),
  P('scale', '大きさ { x, y, z, set(), toArray() }'), P('visible', '表示するか（代入で切替）'),
  P('velocity', '速度 { x, y, z }'), P('forward', '前方ベクトル'), P('right', '右ベクトル'), P('up', '上ベクトル'),
  M('setPosition', 'self.setPosition(x, y, z)', 'setPosition(0, 0, 0)'),
  M('setRotation', 'self.setRotation(x, y, z) 度', 'setRotation(0, 0, 0)'),
  M('setScale', 'self.setScale(x, y, z)', 'setScale(1, 1, 1)'),
  M('translate', 'self.translate(x, y, z) ワールドで移動', 'translate(0, 0, 0)'),
  M('rotate', 'self.rotate(x, y, z) ローカル軸で回転（度）', 'rotate(0, 0, 0)'),
  M('moveLocal', 'self.moveLocal(x, y, z) 向いている方向へ移動', 'moveLocal(0, 0, -1)'),
  M('lookAt', 'self.lookAt(x, y, z) その点を見る', 'lookAt(0, 0, 0)'),
  M('distanceTo', 'self.distanceTo(other) 距離', 'distanceTo(other)'),
  M('setVelocity', 'self.setVelocity(x, y, z) 物理の速度', 'setVelocity(0, 0, 0)'),
  M('setAngularVelocity', 'self.setAngularVelocity(x, y, z)', 'setAngularVelocity(0, 0, 0)'),
  M('addForce', 'self.addForce(x, y, z)', 'addForce(0, 0, 0)'),
  M('addImpulse', 'self.addImpulse(x, y, z) 一瞬の力', 'addImpulse(0, 5, 0)'),
  M('setColor', "self.setColor('#ff7043') 色を変える", "setColor('#ff7043')"),
  P('emitter', '基盤の発生器（self.emitter.play() 等）'),
  P('beam', '基盤のビーム（self.beam.play() 等）'),
  P('clip', '基盤のクリップ（self.clip.play() 等）'),
  P('state', '基盤の状態グラフ（self.state.current / set()）'),
  M('destroy', 'self.destroy() 消す'),
];
export const VEC_API = [P('x', 'X 成分'), P('y', 'Y 成分'), P('z', 'Z 成分'), M('set', '.set(x, y, z)', 'set(0, 0, 0)'), M('toArray', '.toArray() → [x, y, z]')];
/** ライフサイクル（script-worker.js が実際に呼ぶものだけ） */
export const SCRIPT_LIFECYCLE = [
  { name: 'onStart', detail: 'onStart(self) 最初に 1 回', insert: 'onStart(self) {\n  \n},' },
  { name: 'onUpdate', detail: 'onUpdate(self, dt) 毎フレーム', insert: 'onUpdate(self, dt) {\n  \n},' },
  { name: 'onDestroy', detail: 'onDestroy(self) 消える直前', insert: 'onDestroy(self) {\n  \n},' },
  { name: 'onCollisionEnter', detail: 'onCollisionEnter(self, other) ぶつかった瞬間', insert: 'onCollisionEnter(self, other) {\n  \n},' },
  { name: 'onCollisionExit', detail: 'onCollisionExit(self, other) 離れた瞬間', insert: 'onCollisionExit(self, other) {\n  \n},' },
  { name: 'onTriggerEnter', detail: 'onTriggerEnter(self, other) トリガーに入った瞬間', insert: 'onTriggerEnter(self, other) {\n  \n},' },
  { name: 'onTriggerExit', detail: 'onTriggerExit(self, other) トリガーから出た瞬間', insert: 'onTriggerExit(self, other) {\n  \n},' },
  { name: 'onKeyDown', detail: 'onKeyDown(self, key) キーを押した瞬間', insert: 'onKeyDown(self, key) {\n  \n},' },
  { name: 'onUIButton', detail: 'onUIButton(self, target) UI ボタンが押された', insert: 'onUIButton(self, target) {\n  \n},' },
  { name: 'onFoundationEvent', detail: 'onFoundationEvent(self, ev) 基盤イベント（ev.name / ev.entity）', insert: 'onFoundationEvent(self, ev) {\n  game.log(ev.name);\n},' },
];

/** そのまま貼れる例。実 API だけを使う。 */
export const SCRIPT_SNIPPETS = [
  { name: '回転させる', detail: 'onUpdate で Y 軸回転', text: 'onUpdate(self, dt) {\n  self.rotate(0, 45 * dt, 0);\n},' },
  { name: '上下にふわふわ', detail: 'sin で位置を揺らす', text: 'onUpdate(self, dt) {\n  const p = self.position;\n  self.setPosition(p.x, 1 + Math.sin(game.time * 2) * 0.3, p.z);\n},' },
  { name: 'キーでジャンプ', detail: '物理があるとき', text: "onUpdate(self, dt) {\n  if (game.input.pressed('space') && self.hasBody) self.addImpulse(0, 5, 0);\n}," },
  { name: '相手を探して向く', detail: "game.find + lookAt", text: "onUpdate(self, dt) {\n  const t = game.find('Player');\n  if (t) self.lookAt(t.position.x, t.position.y, t.position.z);\n}," },
  { name: '球を出す', detail: 'game.spawn + 物理', text: "const p = self.position;\ngame.spawn('sphere', { position: [p.x, p.y + 2, p.z], scale: 0.5, color: '#ff7043', physics: { mass: 1, restitution: 0.3 } });" },
  { name: 'ぶつかったら消える', detail: 'onCollisionEnter + destroy', text: 'onCollisionEnter(self, other) {\n  game.log(self.name, \'が\', other.name, \'に衝突\');\n  self.destroy();\n},' },
  { name: '基盤の発生器を出す', detail: 'self.emitter.burst + play', text: 'onStart(self) {\n  self.emitter.play();\n  self.emitter.burst(40);\n},' },
  { name: '基盤の数値を増やす', detail: 'game.foundation.addValue', text: "const score = game.foundation.addValue('score', 1);\ngame.log('score', score);" },
  { name: '基盤イベントを受ける', detail: 'onFoundationEvent', text: "onFoundationEvent(self, ev) {\n  if (ev.name === 'go') self.clip.play(true);\n}," },
  { name: '別スクリプトを使う', detail: "import helper from 'helper'", text: "import helper from 'helper';\n// helper.js 側: export const speed = 2; / export default { ... }" },
  { name: 'デバッグ表示', detail: 'game.log で値を出す', text: "game.log('pos', self.position.x, self.position.y, self.position.z, 'time', game.time);" },
];

const KEYWORDS = 'break case catch class const continue default delete do else export extends finally for function if in instanceof let new of return super switch this throw try typeof var void while async await static get set null true false undefined'.split(' ');
const GLOBALS = ['game', 'self', 'console', 'Math', 'JSON', 'Array', 'Object', 'Number', 'String', 'Boolean', 'Date', 'Map', 'Set', 'Promise'];

/** 文字列とコメントを空白に置き換える（行数・桁は保つ）。誤検出を減らすため。 */
export function stripStringsAndComments(src) {
  return String(src || '').replace(/\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|`(?:\\[\s\S]|[^`\\])*`?/g,
    m => m.replace(/[^\n]/g, ' '));
}

/** props: { ... } のキー一覧（this.props. の補完用）。 */
export function extractPropsKeys(src) {
  const clean = stripStringsAndComments(src);
  const m = /\bprops\s*:\s*\{/.exec(clean);
  if (!m) return [];
  let i = m.index + m[0].length, depth = 1, body = '';
  for (; i < clean.length && depth > 0; i++) {
    const c = clean[i];
    if (c === '{') depth++; else if (c === '}') { depth--; if (!depth) break; }
    if (depth === 1) body += c;
  }
  const keys = [];
  for (const part of body.split(',')) {
    const km = /^\s*([A-Za-z_$][\w$]*)\s*:/.exec(part);
    if (km && !keys.includes(km[1])) keys.push(km[1]);
  }
  return keys;
}

function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return dp[a.length][b.length];
}
/** 近い名前の候補（タイプミス提案用）。無ければ null。 */
export function nearestName(name, candidates) {
  let best = null, bestD = Infinity;
  for (const c of candidates) {
    const d = editDistance(String(name).toLowerCase(), String(c).toLowerCase());
    if (d < bestD) { bestD = d; best = c; }
  }
  return bestD <= Math.max(2, Math.floor(String(name).length / 3)) ? best : null;
}

const MEMBER_TABLES = [
  [/game\.foundation\.([\w$]*)$/, GAME_FOUNDATION_API, 'game.foundation'],
  [/game\.effect\.([\w$]*)$/, GAME_EFFECT_API, 'game.effect'],
  [/game\.anim\.([\w$]*)$/, GAME_ANIM_API, 'game.anim'],
  [/(?:self|other)\.emitter\.([\w$]*)$/, EMITTER_API, 'self.emitter'],
  [/(?:self|other)\.beam\.([\w$]*)$/, BEAM_API, 'self.beam'],
  [/(?:self|other)\.clip\.([\w$]*)$/, CLIP_API, 'self.clip'],
  [/(?:self|other)\.state\.([\w$]*)$/, STATE_API, 'self.state'],
  [/game\.input\.([\w$]*)$/, GAME_INPUT_API, 'game.input'],
  [/game\.physics\.([\w$]*)$/, GAME_PHYSICS_API, 'game.physics'],
  [/game\.audio\.([\w$]*)$/, GAME_AUDIO_API, 'game.audio'],
  [/game\.math\.([\w$]*)$/, GAME_MATH_API, 'game.math'],
  [/game\.([\w$]*)$/, GAME_API, 'game'],
  [/(?:self|other)\.(?:position|rotation|scale|velocity|forward|right|up)\.([\w$]*)$/, VEC_API, 'ベクトル'],
  [/(?:self|other)\.([\w$]*)$/, ENTITY_API, 'self'],
];

/**
 * カーソル位置の補完候補。
 * 返り値: { prefix, replaceFrom, items:[{name,kind,detail,insert}] }
 * game. / self. / this.props. の直後はメンバー候補、それ以外は
 * キーワード・グローバル・ライフサイクル・ファイル内の識別子。
 */
export function completionsAt(src, cursor) {
  const text = String(src || ''), pos = Math.max(0, Math.min(text.length, cursor == null ? text.length : cursor));
  const before = text.slice(0, pos);
  const word = /[\w$]*$/.exec(before)[0];
  const replaceFrom = pos - word.length;
  const filter = items => items.filter(it => !word || it.name.toLowerCase().startsWith(word.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
  const propsM = /this\.props\.([\w$]*)$/.exec(before);
  if (propsM) {
    const items = extractPropsKeys(text).map(k => P(k, 'this.props.' + k + '（props で定義）'));
    return { prefix: word, replaceFrom, context: 'this.props', items: filter(items) };
  }
  for (const [re, table, ctx] of MEMBER_TABLES) {
    if (re.test(before)) return { prefix: word, replaceFrom, context: ctx, items: filter(table.map(it => ({ ...it }))) };
  }
  if (!word) return { prefix: '', replaceFrom: pos, context: null, items: [] };
  const idents = new Set();
  for (const m of stripStringsAndComments(text).matchAll(/\b[A-Za-z_$][\w$]*\b/g)) idents.add(m[0]);
  const items = [
    ...SCRIPT_LIFECYCLE.filter(h => h.name !== word).map(h => ({ name: h.name, kind: 'lifecycle', detail: h.detail, insert: h.insert })),
    ...GLOBALS.map(g => P(g, '組み込み')),
    ...KEYWORDS.map(k => ({ name: k, kind: 'keyword', detail: 'キーワード', insert: k })),
    ...Array.from(idents).filter(id => id !== word && !GLOBALS.includes(id) && !KEYWORDS.includes(id))
      .map(id => ({ name: id, kind: 'identifier', detail: 'このファイルで使われている名前', insert: id })),
  ];
  const seen = new Set();
  return { prefix: word, replaceFrom, context: null, items: filter(items).filter(it => !seen.has(it.name) && seen.add(it.name)).slice(0, 40) };
}

/* ------------------------------------------------------------------ 構文・静的チェック */

/** 構文チェック（コンパイルのみ・実行しない）。問題なければ null。 */
export function checkScriptSyntax(src) {
  const s = String(src || '');
  const clean = stripStringsAndComments(s);
  if (/\bimport\s*\(/.test(clean)) {
    return { message: 'import() は使えません。import x from \'スクリプト名\' の形で、プロジェクト内のスクリプトを使ってください。', line: lineOfIndex(clean, clean.search(/\bimport\s*\(/)) };
  }
  // Worker 側 transformModule と同じ形を、実行せず構文だけ確かめるために写す
  let replaced = s
    .replace(/(^|[\n;])[ \t]*import\s+([^'";\n]+?)\s+from\s*['"][^'"]+['"];?/g, (m, pre, clause) => {
      const names = clause.replace(/\*\s+as\s+/, '').replace(/[{}]/g, ' ').split(',').map(x => x.trim().split(/\s+as\s+/).pop()).filter(Boolean);
      return pre + names.map(n => 'const ' + n + ' = undefined;').join(' ');
    })
    .replace(/(^|[\n;])[ \t]*import\s*['"][^'"]+['"];?/g, '$1')
    .replace(/(^|[\n;])[ \t]*export\s+default\b/, '$1module.exports.default =')
    .replace(/(^|[\n;])[ \t]*export\s+(const|let|var|function|class)\s+/g, '$1$2 ')
    .replace(/(^|[\n;])[ \t]*export\s*\{[^}]*\};?/g, '$1');
  if (/(^|\n)[ \t]*(import|export)\s/.test(stripStringsAndComments(replaced))) {
    return { message: 'この import / export の形は使えません。import x from \'スクリプト名\' / export const 名前 / export default { ... } の形を使ってください。', line: lineOfIndex(clean, clean.search(/(^|\n)\s*(import|export)\s/)) };
  }
  try { new Function('module', 'exports', 'game', 'console', replaced); return null; }
  catch (e) {
    let line = e.lineNumber ? Math.max(1, e.lineNumber - 2) : null;
    if (!line && e.stack) { const m = /<anonymous>:(\d+):(\d+)/.exec(e.stack); if (m) line = Math.max(1, +m[1] - 2); }
    return { message: e.name + ': ' + e.message, line, hint: explainScriptError(e.message) };
  }
}
function lineOfIndex(text, idx) { return idx < 0 ? null : text.slice(0, idx).split('\n').length; }

/** よくあるエラーメッセージを日本語のヒントに変える。分からなければ ''。 */
export function explainScriptError(message) {
  const m = String(message || '');
  if (/Unexpected token|Unexpected end|Unexpected identifier/.test(m)) return '括弧 { } ( ) やカンマ , の付け忘れ・付け過ぎがよくある原因です。エラー行の前後を見てください。';
  if (/is not defined/.test(m)) return 'その名前は定義されていません。タイプミスか、const / let で作る前の使用かを確認してください（game と self は最初から使えます）。';
  if (/is not a function/.test(m)) return 'その名前は関数ではありません。game. / self. の後に付けられる名前は補完（Ctrl+Space）で確認できます。';
  if (/Cannot read propert/.test(m)) return 'null / undefined の中身を読もうとしています。game.find(...) は見つからないと null になるので、if (t) { ... } で守ってください。';
  if (/Assignment to constant/.test(m)) return 'const で作った変数には代入できません。変えたい値は let にしてください。';
  if (/Missing initializer|Invalid or unexpected/.test(m)) return '宣言の書き方が途中で切れている可能性があります。';
  return '';
}

/**
 * 静的チェック（実行しない）。返り値: [{ level:'error'|'warn', message, line, hint }]
 * 構文エラー、export default の欠落、知らない game./self. メンバー（近い名前を提案）、
 * 知らない onXxx ハンドラ、Worker で使えない document / window を拾う。
 */
export function lintScript(src) {
  const text = String(src || ''), clean = stripStringsAndComments(text), out = [];
  const syntax = checkScriptSyntax(text);
  if (syntax) out.push({ level: 'error', message: syntax.message, line: syntax.line, hint: syntax.hint || '' });
  if (!/\bexport\s+(default|const|let|var|function|class|\{)/.test(clean)) {
    out.push({ level: 'error', message: 'export がありません。物に付けるスクリプトは export default { ... }、部品用は export const 名前 の形にしてください。', line: 1, hint: '例: export default { onUpdate(self, dt) { } };' });
  }
  const tables = [
    [/\bgame\.foundation\.([A-Za-z_$][\w$]*)/g, GAME_FOUNDATION_API, 'game.foundation'],
    [/\bgame\.effect\.([A-Za-z_$][\w$]*)/g, GAME_EFFECT_API, 'game.effect'],
    [/\bgame\.anim\.([A-Za-z_$][\w$]*)/g, GAME_ANIM_API, 'game.anim'],
    [/\b(?:self|other)\.emitter\.([A-Za-z_$][\w$]*)/g, EMITTER_API, 'self.emitter'],
    [/\b(?:self|other)\.beam\.([A-Za-z_$][\w$]*)/g, BEAM_API, 'self.beam'],
    [/\b(?:self|other)\.clip\.([A-Za-z_$][\w$]*)/g, CLIP_API, 'self.clip'],
    [/\b(?:self|other)\.state\.([A-Za-z_$][\w$]*)/g, STATE_API, 'self.state'],
    [/\bgame\.input\.([A-Za-z_$][\w$]*)/g, GAME_INPUT_API, 'game.input'],
    [/\bgame\.physics\.([A-Za-z_$][\w$]*)/g, GAME_PHYSICS_API, 'game.physics'],
    [/\bgame\.audio\.([A-Za-z_$][\w$]*)/g, GAME_AUDIO_API, 'game.audio'],
    [/\bgame\.math\.([A-Za-z_$][\w$]*)/g, GAME_MATH_API, 'game.math'],
    [/\bgame\.([A-Za-z_$][\w$]*)/g, GAME_API, 'game'],
    [/\b(?:self|other)\.([A-Za-z_$][\w$]*)/g, ENTITY_API, 'self'],
  ];
  const reported = new Set();
  for (const [re, table, ctx] of tables) {
    const names = table.map(it => it.name);
    for (const m of clean.matchAll(re)) {
      const name = m[1];
      if (ctx === 'game' && ['input', 'physics', 'audio', 'math', 'foundation', 'effect', 'anim'].includes(name)) continue;
      if (ctx === 'self' && ['emitter', 'beam', 'clip', 'state', 'position', 'rotation', 'scale', 'velocity', 'forward', 'right', 'up'].includes(name)) continue;
      if (names.includes(name)) continue;
      const key = ctx + '.' + name + '@' + lineOfIndex(clean, m.index);
      if (reported.has(key)) continue; reported.add(key);
      const near = nearestName(name, names);
      out.push({
        level: 'warn', line: lineOfIndex(clean, m.index),
        message: ctx + '.' + name + ' はありません。' + (near ? 'もしかして ' + ctx + '.' + near + ' ？' : ''),
        hint: '使える名前は補完（Ctrl+Space）で確認できます。',
      });
    }
  }
  const hookNames = SCRIPT_LIFECYCLE.map(h => h.name);
  for (const m of clean.matchAll(/(^|[\n{,])\s*(on[A-Z][\w$]*)\s*\(/g)) {
    if (hookNames.includes(m[2])) continue;
    const near = nearestName(m[2], hookNames);
    out.push({
      level: 'warn', line: lineOfIndex(clean, m.index),
      message: m[2] + ' は呼ばれるハンドラではありません（書いても実行されません）。' + (near ? 'もしかして ' + near + ' ？' : ''),
      hint: '使えるのは ' + hookNames.join(' / ') + ' です。',
    });
  }
  for (const m of clean.matchAll(/\b(document|window|localStorage)\b/g)) {
    out.push({ level: 'warn', line: lineOfIndex(clean, m.index), message: m[1] + ' はスクリプト（Worker）では使えません。', hint: '画面や保存は Studio 側の機能を使ってください。' });
  }
  return out.sort((a, b) => (a.line || 0) - (b.line || 0));
}
