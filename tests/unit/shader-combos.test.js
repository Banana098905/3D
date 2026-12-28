// シェーダ生成の組み合わせ回帰テスト。
// 2026-12-28: SURFACE ブロックが main の外（グローバル領域）に重複挿入され、
// FOG|SHADOW_RECV|SURFACE で '{' syntax error になった。実描画なしで捕まえる。
import test from 'node:test';
import assert from 'node:assert/strict';
import { vertexSource, fragmentSource } from '../../src/shaders.js';
import { Scene, PerspectiveCamera } from '../../src/node.js';
import { AtmosphereSky } from '../../src/sky-atmosphere.js';

const FLAGS = ['INSTANCED','MAP','VCOLOR','UNLIT','ALPHATEST','SHADOW_RECV','CSM','MORPH','FADE','FOG','PBR','NORMALMAP','TANGENT','IBL','SURFACE','SPOT','LSHADOW','SUNDISC'];

function check(src, label) {
  // 波括弧・丸括弧の対応（コメント除去後）
  const code = src.replace(/\/\/[^\n]*/g, '');
  let brace = 0, paren = 0;
  for (const ch of code) {
    if (ch === '{') brace++;
    if (ch === '}') brace--;
    if (ch === '(') paren++;
    if (ch === ')') paren--;
    assert.ok(brace >= 0 && paren >= 0, `${label}: 括弧が閉じ過ぎ`);
  }
  assert.equal(brace, 0, `${label}: 波括弧が閉じていない`);
  assert.equal(paren, 0, `${label}: 丸括弧が閉じていない`);
  // main は1つだけ
  assert.equal((code.match(/void main\s*\(/g) || []).length, 1, `${label}: main が複数`);
  // uniform の二重宣言なし
  const uniforms = [...code.matchAll(/uniform\s+\w+\s+(\w+)\s*(?:\[[^\]]*\])?\s*;/g)].map(m => m[1]);
  assert.equal(new Set(uniforms).size, uniforms.length, `${label}: uniform 二重宣言 ${uniforms}`);
  // main の外に裸の文ブロック（行頭の { ）が無い
  const mainAt = code.indexOf('void main');
  const head = code.slice(0, mainAt);
  assert.ok(!/^\s*\{\s*$/m.test(head), `${label}: main の外に裸のブロック`);
  // main 内でしか使えない名前が main の外に無い
  for (const name of ['alpha', 'gl_FragCoord']) {
    assert.ok(!new RegExp('\\b' + name.replace(' =','') + '\\b').test(head), `${label}: ${name} が main の外にある`);
  }
}

test('シェーダ: 全フラグ単体・全ペア・問題の組み合わせが壊れない', () => {
  const combos = [{}];
  for (const a of FLAGS) combos.push({ [a]: true });
  for (let i = 0; i < FLAGS.length; i++) for (let j = i + 1; j < FLAGS.length; j++)
    combos.push({ [FLAGS[i]]: true, [FLAGS[j]]: true });
  combos.push({ FOG: true, SHADOW_RECV: true, SURFACE: true });
  combos.push(Object.fromEntries(FLAGS.map(f => [f, true])));
  combos.push({ DEPTH_ONLY: true }, { DEPTH_ONLY: true, SHADOW_RECV: true, SURFACE: true, FOG: true });
  for (const f of combos) {
    const label = Object.keys(f).join('|') || 'none';
    check(fragmentSource(f), 'frag ' + label);
    check(vertexSource(f), 'vert ' + label);
  }
});

test('シェーダ: 主要フラグ12個の全組み合わせ（4096通り）', () => {
  const core = ['FOG','SHADOW_RECV','CSM','SURFACE','PBR','IBL','SPOT','LSHADOW','UNLIT','MAP','NORMALMAP','SUNDISC'];
  for (let mask = 0; mask < (1 << core.length); mask++) {
    const f = {};
    core.forEach((name, i) => { if (mask & (1 << i)) f[name] = true; });
    check(fragmentSource(f), 'frag ' + Object.keys(f).join('|'));
  }
});

test('大気: Studio形式 update(dt, camera) で落ちず空がカメラに追従する', () => {
  const scene = new Scene();
  const sky = new AtmosphereSky(scene, { enabled: true });
  const cam = new PerspectiveCamera(50, 0.1, 100);
  cam.setPosition(3, 4, 5);
  sky.update(0.016, cam);           // Studio の呼び方（旧: dt が camera 扱いで例外）
  assert.deepEqual([...sky.mesh.position], [3, 4, 5]);
  sky.update(cam);                   // 従来形式も維持
  sky.update(0.016, { position: [7, 8, 9] }); // getWorldPosition 無しのカメラでも落ちない
  assert.deepEqual([...sky.mesh.position], [7, 8, 9]);
  sky.update(0.016);                 // カメラ無しでも落ちない
});
