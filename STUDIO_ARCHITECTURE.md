# MASSIVE ENGINE STUDIO アーキテクチャ

## 1. 設計原則

1. **エンジンを置き換えない・変更しない**。Studio は MASSIVE ENGINE 3.x の公開 API だけを呼び、不足分は `studio/` 内のアダプターで補う（エンジン本体のファイルは 1 つも変更していません）。
2. **データが主、3D は派生**。シーンは JSON 互換のデータ（`document.js`）が唯一の真実で、3D ノードは `SceneInstance` がそこから作る。編集ビューも Play も同じビルダーを使うので、見た目が一致する。
3. **編集と実行の完全分離**。Play は別の canvas・別のエンジン・シーンデータの複製で動く。
4. **すべての編集は Command**。Undo/Redo と変更通知を一箇所に集約。
5. **UI はデータの購読者**。パネルは `studio` のイベントを購読して表示を更新するだけで、互いを直接呼ばない。

## 2. レイヤーと依存方向

```
            ┌────────────────────────── ui/ ──────────────────────────┐
            │ dom fields layout hierarchy inspector assets-panel      │
            │ console-panel script-panel code-editor scene-panels     │
            │ dialogs create-menu                                     │
            └──────────────▲──────────────────────────────────────────┘
                           │ 購読（studio.on）/ 呼び出し（studio.xxx）
            ┌──────────────┴────────── editor/ ───────────────────────┐
            │ app（シェル）  studio（状態・操作）  viewport  gizmo     │
            │ actions  shortcuts  plugins  project-io  templates       │
            └──────▲───────────────────────▲──────────────────────────┘
                   │                       │
   ┌───────────────┴─── runtime/ ──┐  ┌─────┴──────────── core/ ────────────────┐
   │ play-session  script-host     │─▶│ document  commands  mathx  util         │
   │ script-worker player-main     │  │ assets  gltf  primitives  scatter       │
   └───────────────────────────────┘  │ scene-builder  environment              │
                                      │ terrain-system  physics-builder         │
                                      │ zip  store  engine-loader               │
                                      └──────────────────┬──────────────────────┘
                                                         ▼
                                         MASSIVE ENGINE 3.x（massive-engine.mjs / src/index.js / studio/vendor/…）
```

- `core/` は DOM に依存しない（`util.download`/`pickFiles` を除く）。`document.js`・`mathx.js`・`commands.js` はエンジンにも依存しない純ロジック。
- `runtime/` は `core/` だけに依存し、`editor/` と `ui/` を知らない。だから Web プレイヤー出力（`player-main.js`）でそのまま再利用できる。
- `editor/` と `ui/` の間は一方向（ui → editor の `Studio` を受け取って使う）。`ui/dialogs.js` は `editor/shortcuts.js` の関数だけを参照する。

## 3. データの流れ（編集）

```
ユーザー操作（Inspector 入力・ギズモ・Hierarchy D&D・メニュー…）
        │
        ▼
studio.setEntityPath() / execute(Command) / commitTransforms()
        │  Command.do(): データモデル（scene.entities…）を書き換え
        │  UndoStack.push()
        ▼
studio.notify(change)  ── change = {kind:'entities'|'structure'|'scene'|'asset'|'terrainEdit', …}
        │
        ├─▶ Viewport._onChange   SceneInstance.syncTransform / rebuildEntity / syncStructure
        │                         EnvironmentController.apply / TerrainSystem.sync
        ├─▶ HierarchyPanel       行の再描画（仮想スクロール）
        ├─▶ InspectorPanel       値の更新（Transform のみなら再構築せず値だけ更新）
        └─▶ App                  ステータス・タイトル・ツールバー
```

- ギズモのドラッグ中は Command を作らず、データを直接書き換えて通知だけ行い（滑らかさのため）、ドラッグ終了時に **前後の状態を持つ `TransformCommand`** を履歴に積む（`commitTransforms`）。
- 連続する同じ項目の変更（スライダー等）は `mergeKey` で 1 つの Undo にまとまる。
- 地形ブラシはジャーナル（追記のみ）なので、ストロークごとに「編集前の長さ n0 + 追加分」だけを持つ `TerrainEditCommand` にする。

### Undo/Redo の範囲（`core/commands.js`）

| 操作 | Command |
|---|---|
| 値・コンポーネントの変更、名前、表示/ロック、マテリアル/アセット値、シーン設定 | `SetPathCommand`（パス指定。複数対象は `GroupCommand`） |
| 移動・回転・拡縮 | `TransformCommand` |
| 追加・複製・貼り付け・Prefab 配置 | `AddEntitiesCommand`（部分木のスナップショット） |
| 削除 | `RemoveEntitiesCommand` |
| 親子関係の変更 | `ReparentCommand`（ワールド変換を保ったローカル値も記録） |
| 地形編集 | `TerrainEditCommand` |
| グループ化・解除 | `GroupCommand` でまとめる |

履歴はシーンごとに保持（シーン切替で退避/復元）。アセットの追加/削除/移動、シーンの追加/削除/名前変更は履歴に積まない（制限）。

## 4. SceneInstance（データ → エンジンのノード）

`core/scene-builder.js`。`entity` ごとに `Group`（Transform と親子）を作り、その下に内容ノードを置く。

```
SceneRoot(Group)
 └ Group[e_a]  (userData.studioId = 'e_a')
     ├ Mesh / InstancedMesh(Scatter) / DirectionalLight / PointLight   … 内容（userData.studioId）
     └ Group[e_b] …（子エンティティ）
```

- 差分更新: `syncStructure()`（追加・削除・親子）、`syncTransform(id)`、`syncVisibility(id)`、`rebuildEntity(id)`（コンポーネント変更時）。
- 方向光はエンジンのライトが「ワールド方向ベクトル」を持つため、エンティティのワールド -Z から毎回計算して同期（`syncLightDirection`）。
- ワイヤーフレーム: エンジンにワイヤーフレームのマテリアルが無いので、三角形の辺から線分ジオメトリを作って重ね、元メッシュは不可視（ピッキング用）にする。
- ピッキング: `engine.pick(..., {filter})` で `userData.studioId` を持つメッシュだけを対象にする（地形・空・水・グリッドは対象外）。

## 5. 編集ビューポート

- エンジン 1 インスタンス＋ 2D オーバーレイ canvas。カメラはエンジンの `OrbitControls` を **detach して自前で駆動**（Studio が入力を解釈）。
- グリッド・ワールド軸は 3D のライン（エンジンのノード）。ギズモ・選択枠・ライト/カメラのアイコン・ローカル軸・コライダー/Joint 表示は **オーバーレイに描画**（`viewProjection` で投影）。オーバーレイは変更があったときだけ再描画する。
- ギズモ（`editor/gizmo.js`）: ハンドルは画面座標でヒット判定し、ドラッグ量は「マウスレイと軸/平面の幾何学的交点」で求める。親子関係はワールド行列経由でローカル値へ戻す。
- 編集ビューには **物理世界を作らない**。コライダー表示は `PhysicsBinding.shapeFor` と同じ算出をデータから行って描くだけ。
- Play 中は編集エンジンを `stop()` して GPU を空ける（Scene タブに戻ると再開）。

## 6. Play（実行環境）

```
Play ▶
  └ PlaySession（runtime/play-session.js）
      ├ 新しい canvas + 新しいエンジン（controls は Camera の有無で決定）
      ├ シーンデータを clone → validateScene
      ├ PhysicsBinding   RigidBodyWorld、RigidBody/Collider/Joint の登録、接触イベント
      ├ TerrainSystem    StreamingWorld（rigid を渡し高さ場コライダーを登録）
      ├ SceneInstance    mode:'play'
      ├ EnvironmentController
      ├ ParticleSystem / AudioSystem
      └ ScriptHost ── Web Worker（script-worker.js）
Stop ⏹ → ScriptHost.stop（terminate）→ 地形/物理/環境/ノードを破棄 → engine.dispose() → 編集エンジン再開
```

- 編集データは参照のみ（開始時に複製）。実行中の spawn/destroy/物理は編集データに触れない。
- 時間・入力: `engine.input.keys` と canvas のポインターを毎フレーム Worker へ送る。
- カメラ: 最初の `primary` な Camera エンティティのワールド変換を `beforeRender` で `engine.camera` へ反映。

### スクリプトの隔離実行

```
main thread                           Worker（script-worker.js）
  tick: 全エンティティの変換(Float64Array)  ─▶  ミラーを更新 → onStart/onUpdate/衝突/キー を実行
        入力・衝突イベント・レイ結果      ─▶                      ↓
  ◀─ frameDone {commands, logs, ms}  ◀─  変更点をコマンドにして返す（xf/vel/force/spawn/destroy/raycast…）
  コマンドを適用（ノード・物理ボディ）
  監視タイマー: 応答が timeoutMs を超えたら worker.terminate() → エラー表示 → Play 停止
```

1 フレーム 1 往復（遅れたらスキップ）。メインスレッドは決してユーザーコードを実行しない（Inspector の `props` 取得も使い捨て Worker）。

## 7. 地形とオープンワールド

`core/terrain-system.js` が `scene.terrain`（データ）と `StreamingWorld`（エンジン）を結ぶ。

- 構造に関わる設定（シード・チャンクサイズ等）が変わったときだけ `StreamingWorld` を作り直し、ジャーナル（`terrain.edits`）を再適用する。
- 編集＝`editTerrain()`（エンジンのジャーナル）＋ `scene.terrain.edits` への追記。見た目・物理・保存データは **同じジャーナルから再現される** ので整合する（物理は `ChunkPhysics` が見た目と同じ高さ配列から高さ場コライダーを作る）。
- 地形サイズ `size>0` は Studio 側の `BoundedGenerator`（`TerrainGenerator` を継承し `heightAt` を境界でフェードさせる）。
- 大量配置は Scatter（InstancedMesh 1 つ、シードから決定的に生成、保存はパラメータのみ）。

## 8. アセット

`core/assets.js` の `AssetLibrary`。メタは `project.assets`、バイナリは `blobs: Map<assetId, Blob>`。テクスチャ（`Texture.fromURL(objectURL)`）とモデル（パース結果）は **遅延読み込み + キャッシュ**し、編集エンジンと実行エンジンで共有（Geometry/Texture は GPU 側がレンダラーごとの `_gpu` なので共有可）。モデルは `Mesh` が参照した時点で非同期にパースされ、完了後にそのエンティティだけ再構築される。

## 9. パフォーマンス

- Hierarchy: 仮想スクロール（見える行だけ DOM 化）。1 万行でも描画コストは一定。
- オーバーレイ: カメラ・選択・ホバー等に変化があったときだけ再描画。
- 差分同期: 変換変更はノードの TRS 更新だけ。コンポーネント変更はそのエンティティだけ再構築。
- Scatter: InstancedMesh（チャンク単位のカリング・LOD はエンジン）。保存はパラメータのみ。
- 地形: エンジンのストリーミング（ワーカー生成、LRU キャッシュ、メモリ予算）をそのまま利用。
- 実行と編集の分離: Play 中は編集エンジンを停止。
- 既知のボトルネック: スクリプト使用時、全エンティティの変換を毎フレーム Worker に送る（数千エンティティ以上で負荷）。

## 10. 拡張ポイント

| 拡張 | 方法 |
|---|---|
| アクション・メニュー・ショートカット | `studio.registerAction()`、プラグイン `api.addMenuItem()` |
| パネル | プラグイン `api.addPanel()`（ドックに配置） |
| ビューポートツール | プラグイン `api.registerTool()`（ポインター 3 イベント） |
| 新しい Command | `core/commands.js` を参考に `do/undo` を持つオブジェクトを `studio.execute()` |
| 新しいコンポーネント | `document.js`（既定値）・`scene-builder.js`/`play-session.js`（実体化）・`inspector.js`（SCHEMA）の 3 か所に追加 |
| 新しい保存項目 | `document.js` の既定値に追加 → 読み込み時に補完される |

詳細は [STUDIO_API_REFERENCE.md](STUDIO_API_REFERENCE.md)。

## 11. エンジン本体への変更

**なし**。ただし Studio は次の前提でエンジンを使っています。

- `src/index.js` の公開 API と、一部の内部プロパティ（`OrbitControls` のフィールド、`DirectionalLight.direction`、`InstancedMesh._gpuReset`、`Engine._time`）。内部名に依存しているのは **`InstancedMesh._gpuReset` と `Engine._time` の 2 つだけ**で、将来のエンジン更新で壊れる可能性があります（その場合はエンジン側に公開 API を追加するのが望ましい）。
- 配布 ZIP には **ビルド生成物（`dist/`、ルートの `massive-engine.js` / `massive-engine.mjs`）が含まれません**（既存の生成物は 1.5.0 でソースと不一致のため）。Studio は経路 esm（`massive-engine.mjs`）→ src（`src/index.js`）→ vendor（`studio/vendor/massive-engine-src/`、同梱版 overlay のみ）の順に 3.x を探し、バージョンが 3.x でないものは採用しません。違いと選び方は [STUDIO_DEPLOY.md](STUDIO_DEPLOY.md) §3。
- Web プレイヤー出力は、Studio が実際に使った経路のエンジンだけを収録し、収録した `engine-loader.js` の候補をその 1 経路に書き換えます（[STUDIO_DEPLOY.md](STUDIO_DEPLOY.md) §5）。
