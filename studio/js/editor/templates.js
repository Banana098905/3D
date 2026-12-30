/* スクリプト雛形とサンプル。API の詳細は docs/SCRIPTING_GUIDE.md。 */
import { createScene, createEntity, addEntity, defaultComponent, defaultMaterialProps } from '../core/document.js?v=2026-12-30-bootfix1';

export const SCRIPT_TEMPLATE = `// Studio スクリプト（Worker 内で実行されます。DOM やエディターには触れません）
// self = このスクリプトが付いたエンティティ、game = ゲーム全体の API
export default {
  // インスペクターから上書きできるパラメーター
  props: { speed: 45 },

  onStart(self) {
    game.log('開始:', self.name);
  },

  // 毎フレーム。dt は秒
  onUpdate(self, dt) {
    self.rotate(0, this.props.speed * dt, 0); // ローカル Y 軸まわりに度で回転
  },

  // 衝突・トリガー（物理が有効で RigidBody / Collider があるとき）
  onCollisionEnter(self, other) { game.log(self.name, 'が', other.name, 'に衝突'); },
  onTriggerEnter(self, other) {},
};
`;

export const SCRIPT_EXAMPLES = {
  'Rotate.js': SCRIPT_TEMPLATE,
  'PlayerMove.js': `// WASD / 矢印キーで移動。RigidBody（動的）が付いていれば物理で、無ければ直接動かします。
export default {
  props: { speed: 5, jump: 6 },
  onUpdate(self, dt) {
    const x = game.input.axis('horizontal'), z = -game.input.axis('vertical');
    if (self.hasBody) {
      const v = self.velocity;
      self.setVelocity(x * this.props.speed, v.y, z * this.props.speed);
      if (game.input.pressed('space') && Math.abs(v.y) < 0.05) self.setVelocity(v.x, this.props.jump, v.z);
    } else {
      self.translate(x * this.props.speed * dt, 0, z * this.props.speed * dt);
    }
  },
};
`,
  'FollowCamera.js': `// 対象（name）を後方上から追いかけるカメラ。Camera コンポーネントのあるエンティティに付けます。
export default {
  props: { target: 'Player', distance: 8, height: 4, smooth: 4 },
  onUpdate(self, dt) {
    const t = game.find(this.props.target); if (!t) return;
    const k = Math.min(1, this.props.smooth * dt);
    const p = self.position;
    self.setPosition(p.x + (t.position.x - p.x) * k, p.y + (t.position.y + this.props.height - p.y) * k, p.z + (t.position.z + this.props.distance - p.z) * k);
    self.lookAt(t.position.x, t.position.y, t.position.z);
  },
};
`,
  'Spawner.js': `// 一定間隔で物理つきの球を落とす。
export default {
  props: { interval: 0.5, color: '#ff7043' },
  onStart() { this.t = 0; },
  onUpdate(self, dt) {
    this.t += dt;
    if (this.t < this.props.interval) return;
    this.t = 0;
    const p = self.position;
    const s = game.spawn('sphere', { position: [p.x + (Math.random() - 0.5) * 2, p.y, p.z + (Math.random() - 0.5) * 2], scale: 0.5, color: this.props.color, physics: { mass: 1, restitution: 0.3 } });
    void s;
  },
};
`
};

/* ------------------------------------------------------------------ 見本 scene
 * 「作り方の案内」用の見本。普通のシーンなので、追加後に自由に編集・削除できる。
 * 既存シーンは上書きせず、新しいシーンとして追加する前提（呼び出し側）。
 * 光の見本は既存の createLightSampleScene（core/light-sample.js）が担当し、ここには入れない。
 */
function sampleHelpers(scene) {
  const mat = o => Object.assign(defaultComponent('Material'), { props: Object.assign(defaultMaterialProps(), o) });
  const add = (name, primitive, position, scale, material, extra = {}) => addEntity(scene, createEntity({
    name, position, scale, rotation: extra.rotation,
    components: Object.assign({
      Mesh: Object.assign(defaultComponent('Mesh'), { primitive }),
      Material: mat(material)
    }, extra.components || {})
  }), extra.parent || null);
  return { mat, add };
}

function buildFirstRoom(name) {
  const s = createScene(name, 'empty');
  const { add } = sampleHelpers(s);
  add('床', 'cube', [0, -0.25, 0], [12, 0.5, 12], { color: '#8a7a5f' }, { components: { Collider: defaultComponent('Collider') } });
  add('奥の壁', 'cube', [0, 2, -5.8], [12, 4.5, 0.4], { color: '#cfd6d4' });
  add('左の壁', 'cube', [-5.8, 2, 0], [0.4, 4.5, 12], { color: '#bcc8c4' });
  add('机', 'cube', [-2.5, 0.75, -2], [3, 0.25, 1.6], { color: '#9a6a43' });
  add('机の脚', 'cube', [-2.5, 0.3, -2], [2.6, 0.6, 1.2], { color: '#7d5533' });
  const lamp = add('ランプ', 'sphere', [-3.6, 1.35, -2], [0.5, 0.5, 0.5], { color: '#ffd9a0', emissive: '#ffd9a0', unlit: true });
  addEntity(s, createEntity({
    name: 'ランプの光', position: [-3.6, 1.6, -2],
    components: { Light: Object.assign(defaultComponent('Light'), { kind: 'point', color: '#ffc27a', intensity: 1.2, range: 9 }) }
  }));
  const ball = add('さわれる球', 'sphere', [2.2, 0.6, 1], [1.2, 1.2, 1.2], { color: '#d9774a' }, {
    components: {
      Collider: defaultComponent('Collider'),
      Rules: { items: [{ trigger: 'touch', action: 'score', target: null, value: 1, text: '', sound: 'success', seconds: 3, distance: 1.6, repeat: true, enabled: true }] }
    }
  });
  void lamp; void ball;
  addEntity(s, createEntity({
    name: '案内テキスト', position: [0, 0, 0],
    components: { ScreenUI: Object.assign(defaultComponent('ScreenUI'), { kind: 'text', text: 'Play して球に近づくと点が増えます（点: {score}）', anchor: 'top-center', x: 0, y: 16, width: 420, height: 36, fontSize: 18 }) }
  }));
  s.editor.camera = { target: [0, 1, 0], distance: 16, yaw: 0.5, pitch: 0.42 };
  return s;
}

function buildPhysicsPlayground(name) {
  const s = createScene(name, 'empty');
  const { add } = sampleHelpers(s);
  add('地面', 'cube', [0, -0.5, 0], [24, 1, 24], { color: '#6b8a55' }, { components: { Collider: defaultComponent('Collider') } });
  add('坂', 'cube', [-4, 1.2, 0], [8, 0.4, 4], { color: '#9a9a94' }, {
    rotation: [0, 0, -18],
    components: { Collider: defaultComponent('Collider') }
  });
  const colors = ['#d9774a', '#4a90d9', '#4ad977', '#d94a90', '#d9c44a'];
  colors.forEach((color, i) => {
    add('転がる球 ' + (i + 1), 'sphere', [-6.5 + i * 0.2, 3.4 + i * 1.1, -1.2 + i * 0.6], [0.9, 0.9, 0.9], { color }, {
      components: {
        RigidBody: Object.assign(defaultComponent('RigidBody'), { type: 'dynamic', mass: 1, restitution: 0.45, friction: 0.4 }),
        Collider: Object.assign(defaultComponent('Collider'), { shape: 'sphere', radius: 0.45 })
      }
    });
  });
  for (let i = 0; i < 3; i++) {
    add('積み木 ' + (i + 1), 'cube', [3.5, 0.5 + i * 1.02, 0], [1, 1, 1], { color: colors[i] }, {
      components: {
        RigidBody: Object.assign(defaultComponent('RigidBody'), { type: 'dynamic', mass: 0.6, restitution: 0.1 }),
        Collider: defaultComponent('Collider')
      }
    });
  }
  s.editor.camera = { target: [0, 1.5, 0], distance: 20, yaw: 0.6, pitch: 0.4 };
  return s;
}

function buildPartsShowcase(name) {
  const s = createScene(name, 'empty');
  const { add } = sampleHelpers(s);
  add('台', 'cube', [0, -0.25, 0], [14, 0.5, 8], { color: '#cfd6d4' });
  // 合体の見本: 色の違う部品を1つの親の下に（色・マテリアルは部品ごとに残る）
  const group = addEntity(s, createEntity({ name: '合体の見本（色を残す）', position: [-3.5, 0, 0] }));
  group.union = { colorMode: 'keep', op: 'union' };
  add('胴体', 'cube', [0, 1, 0], [1.6, 2, 1], { color: '#4a90d9', pbr: true, metallic: 0.4, roughness: 0.35 }, { parent: group.id });
  add('頭', 'sphere', [0, 2.7, 0], [1.1, 1.1, 1.1], { color: '#e9ecec' }, { parent: group.id });
  add('腕', 'cylinder', [1.15, 1.2, 0], [0.35, 1.6, 0.35], { color: '#d9774a' }, { parent: group.id, rotation: [0, 0, 24] });
  // 部品化の見本: 同じ形を色違いで並べる（部品化して差分上書きを試す材料）
  ['#d94a4a', '#4ad977', '#d9c44a'].forEach((color, i) => {
    add('部品の見本 ' + (i + 1), 'cone', [1.5 + i * 2.2, 0.9, 0.5], [1.2, 1.8, 1.2], { color });
  });
  addEntity(s, createEntity({
    name: '案内テキスト', position: [0, 0, 0],
    components: { ScreenUI: Object.assign(defaultComponent('ScreenUI'), { kind: 'text', text: '合体は色を残します。部品化すると色違いを差分上書きで保持できます', anchor: 'top-center', x: 0, y: 16, width: 560, height: 36, fontSize: 16 }) }
  }));
  s.editor.camera = { target: [0, 1.4, 0], distance: 15, yaw: 0.45, pitch: 0.38 };
  return s;
}

export const SAMPLE_SCENES = [
  { id: 'first-room', title: 'はじめての部屋', description: '床・壁・机・ランプと、近づくと点が増える球。置く→動かす→Play の練習用。', build: buildFirstRoom },
  { id: 'physics-playground', title: '物理あそび場', description: '坂を転がる球と積み木。RigidBody と Collider の効き方を見る用。', build: buildPhysicsPlayground },
  { id: 'parts-showcase', title: '合体と部品の見本', description: '色を残した合体と、色違いの部品候補。合体・部品化・差分上書きの練習用。', build: buildPartsShowcase }
];
export function createSampleScene(id, name) {
  const sample = SAMPLE_SCENES.find(s => s.id === id);
  if (!sample) throw new Error('未知の見本 scene です: ' + id);
  return sample.build(name || sample.title);
}

/** 作り方の案内（ガイドに表示する短いレシピ）。 */
export const MAKING_RECIPES = [
  { id: 'walk-room', title: '歩ける部屋を作る', steps: ['床（plane か薄い cube）に Collider を付ける', '壁を cube で並べる', 'Play して見回す。カメラは Main Camera の位置が基準'] },
  { id: 'score', title: '触ると点が増える物', steps: ['物に Rules を付ける', 'きっかけ「触れたら」→ 結果「点が増える」', '画面UIの文字に {score} と書くと点が表示される'] },
  { id: 'physics', title: '転がる・落ちる物', steps: ['物に RigidBody（動的）と Collider を付ける', '地面にも Collider を付ける', 'Play で落下と衝突を確認する'] },
  { id: 'share', title: '友達に渡す', steps: ['共有パネルで書き出し前検査を見る', '単体 HTML ならファイルを開くだけで遊べる', '公開先 URL があれば QR も作れる'] },
  { id: 'ai', title: 'AI に手伝ってもらう', steps: ['「AIに渡す用にコピー」を AI に貼る', '返事を「AIの返事を取り込む」に貼る', '差分を見てから反映する（Ctrl+Z で戻せる）'] },
  { id: 'backup', title: '版を残して戻れるようにする', steps: ['大きな変更の前にスナップショットを取る', '共有パネルの「版と復旧」で比較できる', '復旧は新しいシーンとして戻すと今の作業を消さない'] }
];
