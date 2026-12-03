/* スクリプト雛形とサンプル。API の詳細は docs/SCRIPTING_GUIDE.md。 */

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
