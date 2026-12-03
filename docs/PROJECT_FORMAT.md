# プロジェクト形式（PROJECT_FORMAT）

Studio のプロジェクトは **構造化 JSON** で、アセットのバイナリは別ファイルです。シーン・オブジェクト・コンポーネント・参照関係はすべて ID で復元できます。現在の形式バージョンは **1**（`FORMAT_VERSION`）。

実装: `studio/js/core/document.js`（データモデルと検証）、`studio/js/editor/project-io.js`（入出力）、`studio/js/core/store.js`（ブラウザ内保存）。

## 1. ファイル構成

### ZIP（File > エクスポート > ZIP）
```
<name>.massive-studio.zip
├─ project.json                     プロジェクト本体（下記）
└─ assets/<assetId>/<ファイル名>    storage:'blob' のアセット実体（モデル/画像/音声/その他）
```
- ZIP は無圧縮（store）。読み込みは store と deflate に対応。ZIP64・暗号化は非対応。
- 読み込み時、プロジェクト ID は **新しく振り直し**、名前に ` (imported)` が付きます（既存プロジェクトを上書きしないため）。

### ブラウザ内保存（IndexedDB）
データベース `massive-engine-studio`: `projects`（`{id, name, modifiedAt, …, json}`）と `blobs`（キー `<projectId>/<assetId>` → `{type, buffer}`）。

### Web プレイヤー出力
`index.html`、`project.json`、`assets/<assetId>/<ファイル名>`、`.nojekyll`、`web-player-manifest.json`（出力内容の記録。`format: "massive-engine-studio-web-player"`）、`README.txt`、`studio/js/…`（実行に必要な 16 モジュールのみ。import をたどって収集）、そして **Studio が実際に使った経路のエンジン 1 種**: `massive-engine.mjs`（esm）／`src/**`（src）／`studio/vendor/massive-engine-src/**`（vendor）。収録した `engine-loader.js` の候補はその 1 経路だけに書き換えられます。詳細は [STUDIO_DEPLOY.md](STUDIO_DEPLOY.md) §5。

## 2. project.json

```jsonc
{
  "format": "massive-engine-studio-project",
  "version": 1,
  "id": "p_…", "name": "My Project", "createdAt": 0, "modifiedAt": 0,
  "engineVersion": "3.0.0",               // 保存した Studio が使っていたエンジンのバージョン
  "settings": {
    "startScene": "s_…",                   // Web プレイヤーが最初に開くシーン
    "playerTitle": "…", "playerBackground": "#000000", "showStats": false,
    "scriptTimeoutMs": 2000                // スクリプト応答タイムアウト（任意）
  },
  "scenes": { "s_…": { /* Scene */ } },
  "sceneOrder": ["s_…"],
  "assets": { "a_…": { /* Asset */ } },
  "folders": ["Models/Trees"]              // ユーザー作成フォルダ（標準フォルダは暗黙）
}
```

## 3. Scene

```jsonc
{
  "id": "s_…", "name": "Main",
  "entities": { "e_…": { /* Entity */ } },   // ID → エンティティ（平坦な辞書）
  "roots": ["e_…"],                           // ルートの順序
  "environment": { … }, "terrain": { … }, "physics": { … },
  "editor": { "camera": { "target": [0,1,0], "distance": 14, "yaw": 0.68, "pitch": 0.45 } }  // 編集カメラの記憶
}
```

### Entity
```jsonc
{
  "id": "e_…", "name": "Cube", "parent": null | "e_…", "children": ["e_…"],   // 親子は parent と children の両方を持つ
  "tag": "", "layer": 0, "visible": true, "locked": false, "expanded": true,
  "prefab": null | "a_…",                      // どの Prefab から作ったか（情報のみ。リンクはしない）
  "position": [0,0,0], "rotation": [0,0,0], "scale": [1,1,1],   // 親からのローカル値。回転は度、X→Y→Z 順オイラー
  "components": { "Mesh": {…}, "Material": {…}, … }              // 種類ごとに最大 1 つ
}
```
`parent`/`children` の整合は読み込み時に検証・修復されます（§7）。

### コンポーネント

| 種類 | フィールド（既定値） |
|---|---|
| `Mesh` | `primitive`: `cube sphere plane cylinder cone capsule torus model`、`params`: `{segments, tube}`、`asset`: モデルアセット ID（`model` のとき）、`castShadow`(true)、`receiveShadow`(true) |
| `Material` | `asset`: マテリアルアセット ID または `null`、`props`: `{color:'#c8ccd4', emissive:'#000000', opacity:1, map:テクスチャ ID\|null, unlit:false, specular:0.15, shininess:32, doubleSided:false, alphaTest:0, blending:'normal'\|'additive', vertexColors:false}`（`asset` があればアセットの値が優先） |
| `Light` | `kind`: `directional`\|`point`、`color`, `intensity`, `range`(point), `castShadow`, `shadowExtent`, `shadowMapSize`, `shadowBias`, `shadowNormalBias`, `cascades`。方向光の向き=オブジェクトの -Z |
| `Camera` | `fov`(50), `near`(0.1), `far`(2000), `primary`(true) |
| `RigidBody` | `type`: `dynamic kinematic static`、`mass`, `restitution`, `friction`, `linearDamping`, `angularDamping`, `gravityScale`, `lockRotation`, `ccd`: `'auto'\|true\|false`, `allowSleep`, `group`, `mask`, `velocity`[3], `angularVelocity`[3] |
| `Collider` | `shape`: `auto box sphere capsule plane`、`size`[3]（box の全寸、ローカル）、`radius`, `halfLength`, `isTrigger`, `physMaterial`: 物理マテリアル ID\|null。コライダー寸法はオブジェクトのワールドスケールを掛けて使う |
| `Joint` | `type`: `fixed hinge spring ball distance slider cone`、`connected`: エンティティ ID\|null、`anchorA`/`anchorB`[3]、`axisA`[3]、`beta`、`limitEnabled`, `lowerLimit`, `upperLimit`（hinge は度、slider は m）、`motorEnabled`, `motorSpeed`, `maxMotor`、`stiffness`, `damping`, `length`, `maxAngle` |
| `Scripts` | `items`: `[{script: スクリプトアセット ID, enabled: true, props: {…}}]` |
| `Audio` | `asset`, `volume`, `loop`, `playOnStart`, `spatial` |
| `Particles` | `capacity`, `rate`, `speed`, `spread`, `life`, `size`, `color`, `glow`, `gravity`[3], `drag`, `playOnStart`, `sizeOverLife`, `direction`[3], `radius` |
| `Scatter` | `count`, `shape`: `rect`\|`circle`, `size`[2], `seed`, `scaleMin`, `scaleMax`, `randomYaw`, `tiltDeg`, `snapToTerrain`, `yOffset`, `colorVariation`, `maxDistance`。**行列は保存せず、シードから決定的に再生成** |

### environment
`background`, `ambient{color,intensity}`, `sky{enabled,topColor,horizonColor,nightColor,stars,starCount}`, `fog{enabled,color,density,near,far,heightFalloff,baseHeight}`, `water{enabled,height,size,color,opacity,waveAmplitude,waveFrequency,waveLength,segments}`, `dayNight{enabled,time,dayLength,animate}`, `shadows{enabled,mapSize}`, `quality`(`low medium high ultra`), `post{enabled, posterize, dithering, outline, pixelation}`。

### terrain
`enabled`, 生成: `seed, heightScale, frequency, seaLevel, octaves, treeDensity, rockDensity, warp`、島: `size`(0=無限), `edgeHeight`, `edgeMargin`、ストリーミング/LOD: `chunkSize, cells, loadRadius, unloadRadius, maxLoadedChunks, physicsRadius, lodBias, lodHysteresis, geomorph, props, castShadow, cacheChunks, memoryBudgetMB, workers`、見た目: `tint, specular`、`brush{mode,radius,strength,targetHeight}`、そして **`edits`: 地形編集ジャーナル**（`[{x,z,radius,mode,strength,targetHeight}, …]`。追記のみ。これが地形編集の唯一の保存データで、地形の再生成時に順に再適用される）。

### physics
`enabled, gravity[3], fixedTimeStep, maxSubSteps, solverIterations, positionIterations, ccd, enableSleeping, frictionCombine, restitutionCombine, broadphase, interpolate`（エンジンの `RigidBodyWorld` オプションに対応）。

## 4. Asset

```jsonc
{ "id": "a_…", "name": "tree.glb", "type": "model", "folder": "Models", "storage": "blob" | "inline",
  "mime": "model/gltf-binary", "size": 12345, "ext": "glb", "createdAt": 0, "info": {"parts": 3, "triangles": 1200} }
```

| type | storage | 追加フィールド |
|---|---|---|
| `model`（glb/gltf/obj） | blob | `info` |
| `texture` / `audio` / `other` | blob | `mime` |
| `script` | inline | `text`: ソース |
| `material` | inline | `data`: Material.props と同形 |
| `physmaterial` | inline | `data`: `{friction, restitution}` |
| `prefab` | inline | `data`: `{rootId, entities:[Entity…]}`（根は原点に正規化。`parent` は根のみ null） |

## 5. 参照とIDの規則

- すべての ID は不変で、**名前・フォルダ・順序の変更では壊れません**。形式 `<種別接頭辞>_<12桁16進>`（`p` プロジェクト、`s` シーン、`e` エンティティ、`a` アセット）。
- 参照: `Mesh.asset`, `Material.asset`, `Material.props.map`, `Collider.physMaterial`, `Audio.asset`, `Scripts.items[].script`（いずれもアセット ID）、`Joint.connected`（エンティティ ID）、`Entity.prefab`。
- 複製・Prefab 配置・貼り付けではエンティティ ID を **新規に振り直し**、部分木の内部参照（`Joint.connected` 等）は新 ID に付け替えます。
- アセット削除時、参照が残る場合は警告します。削除を実行すると参照は「切れた参照」になります（読み込み時に §7 のとおり扱われる）。

## 6. エンジン形式のシーン JSON（参考）

File > エクスポート > シーン JSON（エンジン形式）は、`SceneRoot` 以下を MASSIVE ENGINE の `serializeScene()` で出力します（`format: "massive-engine-scene"`）。ノードの階層・メッシュ・マテリアル・ライトは入りますが、**Studio 固有のデータ（コンポーネント構成、スクリプト、物理、地形、環境）は入りません**。Studio へ読み込み直す形式ではなく、エンジンの `deserializeScene()` 用です。Studio に再読み込みできるのは ZIP と Studio 形式 JSON です。

## 7. 読み込み時の検証と修復（`validateScene`）

- `entities` / `roots` が無ければエラー（読み込み失敗）。
- ID の不一致、存在しない子の参照、存在しない親（→ルートへ移動）、ルート一覧に無いルートの追加、存在しない `Joint.connected`（→解除）、存在しないマテリアルアセット（→埋め込み値を使用）、存在しないスクリプト参照（→除去）を自動修復し、**修復内容を Console に警告として出力**します。
- 存在しないモデルアセットは、描画されない旨を警告します（データは残ります）。
- `environment` / `terrain` / `physics` の欠けた最上位キーは既定値で補完されます（深い階層の欠けは補完されません）。
- 新しい形式バージョン（`version` > 1）はエラーで拒否します。

## 8. バージョニング方針

- 後方互換を保つ変更（フィールド追加）では `version` を上げず、読み込み時に既定値で補完します。
- 互換性を壊す変更をするときは `version` を上げ、`project-io.js` の `checkProject()` に旧→新の移行処理を追加します。
