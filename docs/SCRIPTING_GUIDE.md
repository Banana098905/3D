# スクリプティングガイド

MASSIVE ENGINE STUDIO のスクリプトは JavaScript です。**エディター本体とは別スレッド（Web Worker）** で動き、シーンのオブジェクトを「ミラー」経由で操作します。DOM・Studio の内部状態・エンジンのオブジェクトには直接触れません。

## 1. 最小のスクリプト

```js
export default {
  props: { speed: 45 },                     // Inspector から上書きできるパラメーター（省略可）

  onStart(self) { game.log('開始', self.name); },
  onUpdate(self, dt) { self.rotate(0, this.props.speed * dt, 0); }   // 毎フレーム。dt は秒
};
```

- `export default { ... }` を **1 つだけ** 書きます。`import` / 他の `export` は使えません（構文エラーになります）。
- `self` はこのスクリプトが付いたエンティティ、`game` はゲーム全体の API。どちらも引数/グローバルで使えます。
- `this` は、このスクリプトのインスタンス。`this.props` に Inspector で上書きした値が入ります。状態は `this.t = 0` のように `this` に持たせます（エンティティごとに別のインスタンス）。
- クラスも使えます: `export default class { onUpdate(self, dt) { ... } }`（`props` は `static`/インスタンスではなく、クラスの prototype または `this.props` で持たせます。Inspector に出すには `export default { props: {...} }` 形式が確実）。

### ライフサイクル

| フック | タイミング |
|---|---|
| `onStart(self)` | Play 開始後の最初のフレーム（`onUpdate` の前） |
| `onUpdate(self, dt)` | 毎フレーム |
| `onKeyDown(self, code)` | キーが押された瞬間（`code` は `KeyboardEvent.code` 例 `'KeyW'`, `'Space'`） |
| `onCollisionEnter(self, other)` / `onCollisionExit(self, other)` | 衝突の開始/終了（相手のエンティティ）。物理が有効で両者にボディがあるとき |
| `onTriggerEnter(self, other)` / `onTriggerExit(self, other)` | トリガー（Collider の「トリガー」）への進入/退出 |
| `onDestroy(self)` | `self.destroy()` された後 |

## 2. エンティティ API（`self` / `game.find()` の戻り値）

座標は **ワールド空間**、回転は **度**（X→Y→Z 順のオイラー角）です。

| メンバー | 内容 |
|---|---|
| `id`, `name`, `tag`, `layer`, `hasBody`, `isDestroyed` | 基本情報（読み取り） |
| `position` / `scale` | `{x,y,z}` 風オブジェクト。`self.position.x = 3` のように代入可。`.set(x,y,z)`, `.toArray()` |
| `rotation` | 度。`self.rotation.y += 10` のように代入可 |
| `forward` / `right` / `up` | 向きのベクトル `{x,y,z}`（読み取り） |
| `velocity` | 物理ボディの線形速度 `{x,y,z}`（読み取り。ボディが無ければ 0） |
| `visible` | 代入で表示/非表示 |
| `setPosition(x,y,z)` / `setRotation(x,y,z)` / `setScale(x,y,z)` | 引数は 3 数値か `{x,y,z}`/配列 |
| `translate(x,y,z)` | ワールド方向へ移動 |
| `moveLocal(x,y,z)` | 向いている方向基準で移動（前進は `moveLocal(0,0,-1)`） |
| `rotate(x,y,z)` | ローカル軸まわりに度で回転 |
| `lookAt(x,y,z)` | 指定点を向く（ピッチ・ヨーのみ。ロールは 0） |
| `distanceTo(other \| [x,y,z])` | 距離 |
| `setVelocity(x,y,z)` / `setAngularVelocity(x,y,z)` | 物理ボディの速度を設定 |
| `addForce(x,y,z)` / `addImpulse(x,y,z)` | 力・撃力（ワールド方向） |
| `setColor('#rrggbb')` | マテリアルの色を変更（Play 中のみ） |
| `destroy()` | このエンティティ（と子）を削除 |

物理ボディを持つエンティティの `position`/`rotation` を書き換えると、ボディがテレポートします。**スケール変更はコライダーには反映されません**（見た目だけ）。

## 3. game API

| API | 内容 |
|---|---|
| `game.time`, `game.dt`, `game.frame` | 経過秒、前フレームからの秒、フレーム番号 |
| `game.find(name)` / `findAll(name)` / `findByTag(tag)` / `get(id)` | エンティティ検索 |
| `game.spawn(kind, opts)` | 生成して即座にエンティティを返す。`kind` = `'cube' 'sphere' 'plane' 'cylinder' 'cone' 'capsule' 'torus'` または **Prefab アセットの名前**。`opts`: `position`, `rotation`(度), `scale`(数値/配列), `color`, `name`, `tag`, `parent`(エンティティ), `physics`(`true` か `{type, mass, restitution, friction}`) |
| `game.raycast(origin, dir, maxDist, cb)` | レイキャスト。結果は **次のフレーム** に `cb({entity, distance, point, normal} \| null)` で届く |
| `game.input.isDown(k)` / `pressed(k)` / `released(k)` | キー状態。`k` は `'KeyW'` か別名（`'w' 'a' 's' 'd' 'q' 'e' 'r' 'f' 'space' 'shift' 'ctrl' 'up' 'down' 'left' 'right' 'enter' 'escape'`） |
| `game.input.axis('horizontal' \| 'vertical')` | WASD/矢印から -1〜1 |
| `game.input.mouse` | `{x, y, dx, dy, buttons, wheel}`（ゲーム画面内の座標） |
| `game.input.lockPointer()` / `unlockPointer()` | ポインターロック（ユーザー操作の直後のみ有効） |
| `game.physics.setGravity(x,y,z)` | 重力を変更 |
| `game.audio.play(name, {volume, loop, rate, position})` / `stop()` | プロジェクトの音声アセット名で再生 |
| `game.loadScene(name)` | 別のシーンへ切り替え（実行環境を作り直す） |
| `game.log` / `warn` / `error`、`console.*` | Console パネルへ出力（発生元は `script:名前@エンティティ`） |
| `game.math` | `clamp`, `lerp`, `deg`, `rad`, `random(a,b)` |

## 4. 実行モデル（理解しておくと詰まらない点）

1. 毎フレーム、本体は **全エンティティの変換（位置・回転・スケール・速度）** を Worker に送り、Worker が全スクリプトの `onUpdate` を実行し、**変更をまとめて返します**。本体はそれを受け取ってシーンと物理に反映します。
2. したがって、スクリプトからの変更が物理シミュレーションに反映されるまで **約 1 フレームの遅れ** があります。
3. Worker が前フレームの処理を終えていない間、新しいフレームは送られません（スキップ）。重い処理があると、スクリプトのフレームレートだけが落ちます。
4. `game.spawn()` が返すエンティティは即座に使えますが、実体のノード・物理ボディは次のフレームで作られます。`spawn` した直後の `position` 等の設定は反映されます。
5. 物理で動くオブジェクトを `position` で毎フレーム上書きすると、物理と喧嘩します。動かしたいだけなら Kinematic か `setVelocity`/`addForce` を使ってください。
6. 親子関係: Dynamic / Kinematic のボディを持つエンティティは Play 開始時に親から切り離され、物理に従います（その子は付いてきます）。それ以外（ボディ無し・Static）は親の変換に従います。
7. `setTimeout` / `setInterval` は使えますが、実時間で動きます（Pause・Stop と連動しません）。ゲーム内の時間は `game.time` / `dt` を数えてください。

## 5. 安全性・時間制限

- **隔離**: スクリプトは Web Worker で動きます。DOM・`window`・Studio の状態・エンジンのオブジェクトにアクセスできません。
- **API 制御**: Worker 内で `fetch`、`XMLHttpRequest`、`WebSocket`、`importScripts`、`indexedDB`、`Worker` などを無効化しています（ベストエフォート）。
- **時間制限**: 1 フレームの処理が **2000 ms**（プロジェクト設定の「スクリプト応答タイムアウト」）を超えて応答しないと、Worker を **強制終了**し、Play を停止して Console にエラーを出します。`while (true) {}` を書いても Studio 本体は固まりません。
- **エラー隔離**: フック内で例外が出ても他のスクリプトは動き続けます。同じスクリプトのエラーが 10 回に達すると、そのスクリプトだけ無効化されます。
- Inspector に `props` を表示するため、スクリプトのトップレベルを **使い捨ての Worker** で 1 度評価します（1.5 秒で打ち切り）。トップレベルでは副作用のある処理をしないでください。

> ⚠ これは「誤って壊さない」ための隔離であり、**悪意のあるコードへのセキュリティ境界ではありません**。Worker 内からは `globalThis` 経由で一部の API に到達できる可能性があります。信頼できないスクリプトは実行しないでください。

## 6. デバッグ

- `console.log(...)` / `game.log(...)` → Console パネル。
- エラーは Console に赤で出ます。**スクリプト名・エンティティ・フック名・行番号**（Chrome 系ブラウザのみ。他は行なし）を含み、クリックでエディターの該当行へ移動します。
- 構文エラーは、エディターを書いている最中に下部のステータスに出ます（行番号は Firefox のみ取得できることがあります）。

## 7. サンプル

### 回転（Rotate.js）
```js
export default {
  props: { speed: 45 },
  onUpdate(self, dt) { self.rotate(0, this.props.speed * dt, 0); }
};
```

### WASD で動く（物理あり/なし両対応）
```js
export default {
  props: { speed: 5, jump: 6 },
  onUpdate(self, dt) {
    const x = game.input.axis('horizontal'), z = -game.input.axis('vertical');
    if (self.hasBody) {
      const v = self.velocity;
      self.setVelocity(x * this.props.speed, v.y, z * this.props.speed);
      if (game.input.pressed('space') && Math.abs(v.y) < 0.05) self.setVelocity(v.x, this.props.jump, v.z);
    } else self.translate(x * this.props.speed * dt, 0, z * this.props.speed * dt);
  }
};
```

### 衝突でオブジェクトを消す
```js
export default {
  onCollisionEnter(self, other) {
    if (other.name === 'Player') { game.log('取得!'); self.destroy(); }
  }
};
```

### 一定間隔で物理つきの球を落とす
```js
export default {
  props: { interval: 0.5, color: '#ff7043' },
  onStart() { this.t = 0; },
  onUpdate(self, dt) {
    this.t += dt; if (this.t < this.props.interval) return; this.t = 0;
    const p = self.position;
    game.spawn('sphere', { position: [p.x, p.y, p.z], scale: 0.5, color: this.props.color, physics: { mass: 1, restitution: 0.3 } });
  }
};
```

### レイキャスト（足元の地面を調べる）
```js
export default {
  onUpdate(self) {
    const p = self.position;
    game.raycast([p.x, p.y, p.z], [0, -1, 0], 2, hit => { this.grounded = !!hit; });   // 結果は次フレーム
  }
};
```

## 8. 未対応・制限

- `async/await`・Promise は使えますが、ゲームの時間とは連動しません。
- モジュール（`import`）、外部ライブラリの読み込みは不可。
- エンティティの `tag`・`name` の代入は他へ同期されません（読み取り専用として扱ってください）。
- 他のスクリプトの関数を直接呼ぶことはできません（エンティティの `props` 共有は未対応）。共有したい状態は `game` に置くか、規約付きの名前で `game.find()` して値を読み取る形にしてください。
- 非常に多くのエンティティ（数千〜）があると、毎フレームの変換コピーがボトルネックになります。大量のオブジェクトは Scatter（スクリプトから参照されません）に任せるのがお勧めです。
