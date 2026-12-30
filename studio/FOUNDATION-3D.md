# 基盤を scene で使える形にした記録（2026-12-30）

基盤ページ（`foundation.html`）を iframe で突っ込む形をやめ、基盤の機能を
Studio の scene の物として実装した。右パネル「基盤」タブはネイティブ編集で、
数値を変えると編集プレビューと Play の両方にそのまま効く。

## scene に置ける物（component）

- `Emitter` 発生器: 発生の形（点/球/箱/円錐/点から点へ）、発生数と式、バースト、
  遅れ・発生時間、寿命・初速・向き・広がり、重力・風・抵抗・渦・引力・粒の重さ、
  大きさ・回転・不透明度、ばらつき、色グラデーション、大きさ/透明度/回転の曲線、
  画像（透過・切り抜き）、発光。粒は自前シミュレーション（InstancedMesh 1つ）。
- `Beam` ビーム: 点と点（対象の物 or ずらし）、中間の点、太さ・芯・端の細り・揺れ・
  ギザギザ・分割、色グラデーション、太さ曲線、流れの帯、出る/出ている/消える時間、画像。
- `Clip` クリップ: トラック（対象×量×キー列）、緩急、補間、色キー、キーイベント
  （音・数値設定・条件）、長さ・繰り返し・速度・重み。関節は子オブジェクトそのもの。
  量は位置/回転/大きさ/マテリアル色・発光・不透明度・粗さ・金属度/光/視野角/
  発生数倍率/ビーム太さ倍率/表示/名前付き数値/ポスト。
- `Constraint` 接続と制約: 付いていく/距離/対象を見る/軸固定/範囲。描画直前に効く。
- `StateGraph` 状態と出来事: 状態ごとにクリップ・発生器・ビームと数値設定、
  遷移は入力/時間/数値/イベント。
- `CameraRig` カメラ基盤: 追従・注視・距離・回り込み・遅れ・揺れ・視野角・複数混合。
  Play では自動、編集では「カメラ追従プレビュー」で試せる。

## scene 全体の基盤（`scene.foundation`）

名前付き数値と式（四則・sin/cos/clamp/min/max/lerp・time）、入力の割り当て
（押した瞬間/押している間/長押し/二度押し＋試しボタン）、全体タイムライン、
ポスト（発光・周辺減光・コントラスト・彩度・暖かさ）、音のミキサー、
デバッグ表示（制約・発生範囲・ビーム・カメラ・音の範囲・Joint）、
重さの内訳（見積もり）、保存差分と履歴。

## 既存 component への基盤数値

- マテリアル: PBR・金属度・粗さ・法線画像と強さ・発光の強さ・切り抜き・合成。
  クリアコートと環境反射の強さは Studio の vendor エンジンに無いため出していない。
- 音: 外から追加が主役。グループ・届く範囲・ピッチばらつきは Play で効く。
  切り取り・フェード・音量曲線は数値として保存される（再生APIに開始位置指定が無い）。
- 地形: 材質レイヤー（高さ・斜度の範囲×重み）、水面、生成条件と作り直し。
  木や岩の飾りは置かない。
- 散らし: 最小間隔と除外円（置けない分は個数が減る）。
- 画面UI: 名前付き数値への接続と `{名前}` 差し込み。
- 合体: 形だけまとめ、色・マテリアルは部品ごとに残る。共通色は明示的操作のみ。
  描画回数はマテリアルの数だけ残る。くり抜き・重なりの形の演算は未実装。
- 部品化: Prefab 配置の差分上書きを記録し、部品を反映しても上書きが残る。切り離し可。

## 壊さないための約束

- 古いプロジェクト（`scene.foundation` 無し・新 component 無し）でも既定値で開ける。
- 未知フィールドは捨てない。壊れた参照は読み込み時に解除して警告する。
- 複製・Prefab 化で基盤の対象参照が張り替わる。
- データは書き換えず、姿勢・マテリアル・光への適用は描画直前にノードへだけ書く。

## 正直な制限

- 通常合成では粒ごとの透明度がエンジンに無いため、消え方は大きさ曲線で作る。
  発光（加算）では色の暗さで消える。
- ビームの画像は帯に貼れるが、画像そのもののスクロールは無く流れの帯で表す。
- カメラの壁寄せ、共同編集の同時通信、くり抜き/重なりの形の演算は未実装。
- 重さ表示は scene データからの見積もりで、実GPU計測ではない。
- 実描画・実音・スマホ実機・操作感は未確認。

## スクリプトから基盤を操作する（Play 中）

スクリプト（Worker）から基盤を操作できる。編集データは書き換えず、Play 中の上書きとして効く。
コマンドはフレーム終わりに本体へ渡るので、効くのは次のフレームから。現在値（enabled / time / current / 名前付き数値）は毎フレーム届く。

```js
export default {
  onStart(self) {
    self.emitter.play();          // 発生器を出す（stop / burst(30) / setRateMul(2)）
    self.beam.restart();          // ビーム（play / stop / setWidthMul(2)）
    self.clip.play(true);         // クリップ（pause / stop / seek(1.5) / setSpeed(2) / setWeight(0.5)）
    game.foundation.setValue('power', 1);
    game.foundation.fire('go');   // 状態グラフのイベント遷移
  },
  onUpdate(self, dt) {
    if (self.state.current === '歩く') game.foundation.addValue('score', dt);
    if (game.input.pressed('space')) game.effect.burst('爆発', 40); // 名前でも Entity でも可
  },
  onFoundationEvent(self, ev) {   // クリップ/タイムライン/状態のイベント
    if (ev.name === 'hit') self.emitter.burst(20);
  },
};
```

- `game.foundation.getValue / setValue / addValue / values / fire / on(name, cb) / off`
- `game.effect.play|stop|burst(名前|entity)`、`game.anim.play|pause|stop(名前|entity)`
- `self.emitter / self.beam / self.clip / self.state`（`exists` で付いているか分かる）
- `game.math.deg` はラジアン→度の係数（180/π）、`game.math.rad` は度→ラジアンの係数（π/180）。`toDeg(r)` / `toRad(d)` もある。

### スクリプト同士の import / export

プロジェクト内のスクリプトアセット同士で分割できる。外部URLやnpmは読み込めない。

```js
// helper.js
export const speed = 2;
export function clamp01(v) { return Math.max(0, Math.min(1, v)); }

// main.js
import { speed, clamp01 } from 'helper';
import helper from 'helper'; // default がある時
export default { onUpdate(self, dt) { self.rotate(0, speed * dt, 0); } };
```

循環 import はエラーになる。`import()` は使えない。

### 制限（正直に）

- スクリプトは Worker で動き、DOM・ネットワーク系APIは塞いであるが、悪意あるコードへの防御の保証ではない。知らない人のスクリプト入りプロジェクトは中身を見てから Play すること。
- Blob Worker が CSP で止まる環境では data: URL の Worker を試す。どちらも駄目な場合は理由を表示して止まる（メインスレッドでは実行しない）。
