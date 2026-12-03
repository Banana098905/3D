# MASSIVE ENGINE STUDIO API リファレンス

外部の AI・開発者が Studio の機能を理解し、制作作業（シーン生成・スクリプト作成・拡張の追加）を支援するためのリファレンスです。エンジン本体の API は [API.md](API.md)。保存形式の詳細は [PROJECT_FORMAT.md](PROJECT_FORMAT.md)、スクリプトの API は [SCRIPTING_GUIDE.md](SCRIPTING_GUIDE.md)。

- ソース: `studio/js/**`（ES モジュール、ビルド不要）。
- ブラウザの開発者ツールのコンソールから `window.MassiveStudio.studio`（`Studio`）と `window.MassiveStudio.app`（`App`）にアクセスできます。
- 以降、`studio` は `window.MassiveStudio.studio` を指します。

## 0. 外部 AI が制作を支援する 3 つの方法

| 方法 | 向いている作業 | 手順 |
|---|---|---|
| **A. データを生成して取り込む** | 大量のオブジェクト・レベル配置・初期シーン | [PROJECT_FORMAT.md](PROJECT_FORMAT.md) に従い、Studio 形式のシーン JSON（`format:"massive-engine-studio-scene"`）を作って File > インポート |
| **B. スクリプト/プラグインを書く** | ゲームロジック・編集ツール | ゲームロジックは [SCRIPTING_GUIDE.md](SCRIPTING_GUIDE.md) の `export default {…}`。エディター拡張は §7 のプラグイン |
| **C. コンソールで API を呼ぶ** | 単発の編集・検証 | §8 の例 |

シーン JSON の最小例（A）:

```json
{ "format": "massive-engine-studio-scene", "version": 1, "assets": {},
  "scene": { "id": "s_demo", "name": "Demo", "roots": ["e_1","e_2"], "editor": {"camera":{"target":[0,1,0],"distance":14,"yaw":0.68,"pitch":0.45}},
    "entities": {
      "e_1": { "id":"e_1","name":"Sun","parent":null,"children":[],"tag":"","layer":0,"visible":true,"locked":false,"expanded":true,"prefab":null,
               "position":[0,10,0],"rotation":[-50,-30,0],"scale":[1,1,1],
               "components": { "Light": { "kind":"directional","color":"#ffffff","intensity":0.9,"range":20,"castShadow":true,"shadowExtent":30,"shadowMapSize":2048,"shadowBias":0.0006,"shadowNormalBias":0.03,"cascades":1 } } },
      "e_2": { "id":"e_2","name":"Cube","parent":null,"children":[],"tag":"","layer":0,"visible":true,"locked":false,"expanded":true,"prefab":null,
               "position":[0,0.5,0],"rotation":[0,0,0],"scale":[1,1,1],
               "components": { "Mesh": {"primitive":"cube","params":{},"asset":null,"castShadow":true,"receiveShadow":true},
                               "Material": {"asset":null,"props":{"color":"#c8ccd4","emissive":"#000000","opacity":1,"map":null,"unlit":false,"specular":0.15,"shininess":32,"doubleSided":false,"alphaTest":0,"blending":"normal","vertexColors":false}} } } },
    "environment": {}, "terrain": {}, "physics": {} } }
```
`environment` / `terrain` / `physics` の最上位キーが欠けていれば読み込み時に既定値で補完されます。`entities` の `parent`/`children` は整合させてください（不整合は修復されて警告が出ます）。

## 1. Studio（`editor/studio.js`）

`class Studio extends Emitter`。

### プロパティ
| 名前 | 型 | 内容 |
|---|---|---|
| `project` | Project | 現在のプロジェクト（[PROJECT_FORMAT.md](PROJECT_FORMAT.md)） |
| `scene` | Scene | 編集中のシーン（`project.scenes[id]`） |
| `selection` | `string[]` | 選択中のエンティティ ID（最後が primary） |
| `primary` | `string\|null` | 最後に選択した ID |
| `selectedEntities` | `Entity[]` | |
| `assets` | `AssetLibrary` | §5 |
| `undo` | `UndoStack` | `canUndo`, `canRedo`, `undoName`, `redoName` |
| `log` | `ConsoleLog` | `info(text, source?, extra?)`, `warn`, `error`, `add(level,…)`, `clear()`, `entries`, `counts` |
| `prefs` | object | 設定（`theme`, `fontSize`, `autosave`, `snap{enabled,move,rotate,scale}`, `shortcuts`, `layout`, …） |
| `tool` / `space` | string | `'select'\|'move'\|'rotate'\|'scale'\|'transform'\|'terrain'\|'plugin:<id>'` / `'world'\|'local'` |
| `viewport` | `Viewport` | 編集ビュー（`instance`, `controls`, `terrain`, `engine`） |
| `dirty` | boolean | 未保存の変更 |
| `plugins` | `PluginManager` | §7 |

### イベント（`studio.on(name, fn)` → 解除関数を返す）
`change`(change), `structure`, `selection`, `scene`, `project`, `tool`, `play`(state), `prefs`(key), `dirty`, `assets`, `undo`, `actions`, `openScript`({id,line?,col?}), `showPanel`(id), `viewshow`(key), `viewportContext`({x,y,entityId}), `assetDropOnEntity`({assetId,entityId}), `playDebug`。

`change` の形: `{kind:'entities', ids, aspects:['transform'|'meta'|'component']}` / `{kind:'structure'}` / `{kind:'scene', path}` / `{kind:'asset', id}` / `{kind:'terrainEdit'}`。

### 編集（すべて Undo 可）
```js
studio.setEntityPath(ids, path, value, {name, mergeKey})   // 例: studio.setEntityPath([id], 'components.RigidBody.mass', 5)
studio.setScenePath(path, value, opts)                     // 例: studio.setScenePath('environment.fog.enabled', true)
studio.setAssetPath(assetId, path, value, opts)            // 例: studio.setAssetPath(matId, 'data.color', '#ff0000')
studio.execute(command)                                    // Command を実行して履歴へ
studio.commitExecuted(command)                             // 既に適用済みの操作を履歴にだけ積む
studio.doUndo(); studio.doRedo();
```
`path` は `.` 区切り（配列は添字: `position.1`, `components.Scripts.items.0.enabled`）。同じ値なら何もしません。`mergeKey` を同じにすると 1.5 秒以内の連続変更が 1 つの履歴になります。

### 選択
`select(ids, mode='set'|'add'|'toggle')`、`topLevelSelection(ids?)`（祖先が選択済みの子を除く）、`isLocked(id)`。

### 作成・削除・複製
```js
studio.create(kind, {position, parent, asset, name})   // kind: 'cube' 'sphere' 'plane' 'cylinder' 'cone' 'capsule' 'torus'
                                                       //       'empty' 'group' 'directional' 'point' 'camera' 'audio' 'particles' 'scatter' 'model'(asset必須)
                                                       // 作成して選択し、エンティティを返す
studio.makeEntity(kind, opts)                          // 挿入せずエンティティだけ作る
studio.instantiatePrefab(assetId, {position, parent})
studio.createPrefabFromSelection()                     // primary を Prefab アセットにする
studio.deleteSelection(); studio.duplicateSelection(); studio.copySelection(); studio.paste();
studio.groupSelection(); studio.ungroupSelection();
studio.reparent(ids, newParentId|null, index=-1)       // ワールド変換を保って付け替え
studio.rename(id, name); studio.toggleVisible(id); studio.toggleLocked(id);
studio.addComponent(type, ids?); studio.removeComponent(type, ids?)   // type: Mesh Material Light Camera RigidBody Collider Joint Scripts Audio Particles Scatter
```

### 変形
```js
const before = studio.snapshotTransforms(ids);   // Map(id → {position, rotation, scale})
/* …entity.position などを直接書き換え… */
studio.notify({kind:'entities', ids, aspects:['transform']});
studio.commitTransforms(before, '名前');          // 差分があれば TransformCommand を履歴へ
```

### プロジェクト・シーン
`newProject(name, 'basic'|'empty'|'terrain')`、`openProject(id)`（IndexedDB）、`saveProject({silent})`、`renameProject(name)`、`openScene(id)`、`addScene(name, template)`、`renameScene(id,name)`、`duplicateScene(id)`、`deleteScene(id)`。エクスポート/インポートは `editor/project-io.js`（§6）。

### アクション・ツール・表示
`registerAction({id,label,group,run,enabled?,hidden?})` → 解除関数、`runAction(id)`、`setTool(t)`、`setSpace(s)`、`setSnap({enabled,move,rotate,scale})`、`focusSelection()`、`viewport.setShow(key, bool)`（`grid axes icons localAxes colliders joints bodyInfo wireframe sceneLights stats`）、`viewport.setView('persp'|'top'|'front'|'right'|'back'|'left'|'bottom')`、`viewport.focusEntities(ids)`、`viewport.placementPoint()`。

## 2. データモデル（`core/document.js`）

エンジン非依存の純粋関数群。第 1 引数は `scene`（Scene データ）。

```js
createProject(name, template='basic') / createScene(name, template) / createEntity({name, parent, position, rotation, scale, components, …})
defaultComponent(type) / defaultMaterialProps() / defaultEnvironment() / defaultTerrain() / defaultPhysics()
addEntity(scene, entity, parentId=null, index=-1) / removeEntity(scene, id) / moveEntity(scene, id, newParent, index)
getEntity(scene,id) / subtreeIds(scene,id) / descendants(scene,id) / isAncestor(scene, ancestorId, id) / siblingsOf(scene,id) / forEachEntity(scene, fn(e, depth))
snapshotSubtree(scene,id) / restoreSubtree(scene, snap)               // Undo 用
cloneSubtree(scene,id) → {entities, rootId, idMap} / insertClone(scene, cl, parentId, index, {renameRoot})
makePrefabData(scene,id) / instantiatePrefabData(data) → {entities, rootId, idMap}
worldMatrix(scene,id) / worldTRS(scene,id) / setWorldMatrix(scene,id,m) / localMatrix(entity)
validateScene(scene, assets?) → string[]   // 修復し、警告を返す
```
行列は列優先 `number[16]`、クォータニオンは `[x,y,z,w]`、データ上の回転はオイラー角（度、X→Y→Z 順）。数学関数は `core/mathx.js`（`eulerToQuat`, `quatToEuler`, `mCompose`, `mDecompose`, `mMul`, `mInvert`, `rotateVec`, …）。

## 3. コマンド（`core/commands.js`）

```js
class Command { name; do(studio); undo(studio); /* 任意: mergeKey, tryMerge(other) */ }
SetPathCommand(target, path, oldValue, newValue, {name, mergeKey})      // target: {kind:'entity', id} | {kind:'scene'} | {kind:'asset', id} | {kind:'project'}
GroupCommand(commands, name) / TransformCommand(items, name) / AddEntitiesCommand(snaps, name) / RemoveEntitiesCommand(scene, ids, name)
ReparentCommand(items, name) / TerrainEditCommand(n0, added, name) / FnCommand(name, doFn, undoFn)
```
独自の編集を履歴に載せる最小例:
```js
import('/3D/studio/js/core/commands.js').then(({FnCommand}) => {
  const e = studio.scene.entities[studio.primary], old = e.position.slice();
  studio.execute(new FnCommand('X を +1', s => { e.position[0] = old[0] + 1; s.notify({kind:'entities', ids:[e.id], aspects:['transform']}); },
                                         s => { e.position = old.slice();     s.notify({kind:'entities', ids:[e.id], aspects:['transform']}); }));
});
```
Command の `do` / `undo` は **データを書き換えたあと必ず `studio.notify()`** してください（ビューポート・パネルが更新されます）。

## 4. ビルダー・アダプター（`core/`）

| クラス | 役割 | 主な API |
|---|---|---|
| `SceneInstance` | シーンデータ → エンジンのノード | `new SceneInstance({engine, scene, assets, mode, wireframe, heightAt, onWarn}).build()` / `syncStructure()` / `syncTransform(id)` / `rebuildEntity(id)` / `getNode(id)` / `localBounds(id)` / `entityIdFromNode(node)` / `dispose()` |
| `EnvironmentController` | environment → Sky/Fog/Water/DayNight/Post | `new EnvironmentController(engine, instance)`, `apply(env)`, `update(dt)`, `dispose()` |
| `TerrainSystem` | terrain → `StreamingWorld` | `sync()`, `update(center, camera)`, `applyBrush(x,z,brush,invert)`, `setJournal(edits)`, `heightAt(x,z)`, `raycast(origin,dir)`, `stats()` |
| `PhysicsBinding` | RigidBody/Collider/Joint → `RigidBodyWorld` | `buildAll()`, `addEntities(ids)`, `removeEntity(id)`, `shapeFor(entity)`, `setVelocity/applyForce/…` |
| `AssetLibrary` | アセット管理 | §5 |
| `buildScatter(sc, W, heightAt)` | Scatter の行列生成 | `{matrices, colors, count}` |

## 5. AssetLibrary（`core/assets.js`、`studio.assets`）

```js
assets.list(type?) / get(id) / blob(id) / objectUrl(id) / texture(id) / materialProps(id) / physMaterial(id) / scriptSource(id)
await assets.importFile(file, {folder})         // type は拡張子から判定。model は取り込み時に検証パース
assets.addScript(name, text, {folder}) / addMaterial(name, props, {folder}) / addPhysMaterial(name, data, {folder}) / addPrefab(name, data, {folder})
assets.rename(id,name) / move(ids, folder) / remove(ids) / setScript(id, text)
assets.model(id) → Promise<{parts:[{name, geometry, material}], warnings}>   // glTF/GLB/OBJ
assets.usages(id, scenes) → string[]            // 参照している箇所（削除前の警告用）
```
モデルの読み込みは `core/gltf.js`（`parseGLTF`, `parseModelFile(ext, buffer, name)`）。

## 6. 入出力（`editor/project-io.js`）

`exportProjectZip(studio)`, `exportSceneJSON(studio)`, `exportEngineSceneJSON(studio)`, `importProjectFile(studio, file)`, `exportWebPlayer(studio)`。ZIP は `core/zip.js`（`ZipWriter`, `readZip`）、ブラウザ内保存は `core/store.js`（`ProjectStore`）。

## 7. プラグイン API（`editor/plugins.js`）

プラグイン = ES モジュール。

```js
export default {
  id: 'my-plugin', name: 'My Plugin', version: '1.0.0',
  activate(api) { /* … */ },
  deactivate() { /* 任意 */ }
};
```

`api`:

| API | 内容 |
|---|---|
| `api.studio`, `api.app` | Studio / App |
| `api.registerAction({id, label, group?, run, enabled?, hidden?})` | アクション登録（ID は `<pluginId>.<id>`。ショートカット設定・コマンドパレットに現れる）。完全な ID を返す |
| `api.addMenuItem(menuName, item)` | メニュー項目を追加。`menuName` は `File Edit View GameObject Component Terrain Physics Script Window Help`。`item = {label, run, shortcut?, enabled?, checked?}` |
| `api.addPanel({id, title, icon?, dock?, render(container)})` | パネル追加（`dock`: `left right bottom center`）。`container` に DOM を描画 |
| `api.registerTool({id, label, icon?, onPointerDown(e, viewport), onPointerMove, onPointerUp})` | ビューポートツール（ツールバーにボタンが出る）。`onPointerDown` が `true` を返すとドラッグ扱い。`viewport.rayAt(clientX, clientY)` / `groundPoint(x,y)` / `pickAt(x,y)` が使える |
| `api.on(event, fn)` | Studio のイベント購読（プラグイン解除時に自動解除） |
| `api.log.info/warn/error(msg)` | Console へ |

読み込み: `studio/plugins/plugins.json` の `"plugins": ["examples/align-tools.js", …]`（`studio/plugins/` からの相対パス、起動時に自動）、または Window > プラグインを読み込む（URL）。サンプル: `studio/plugins/examples/align-tools.js`。**プラグインは Studio と同じ権限で動きます（サンドボックスなし）。** 履歴に載せるには `commitTransforms` か `execute(Command)` を使うこと。

## 8. コンソールからの操作例

```js
const s = MassiveStudio.studio;

// 立方体を 10 個並べる（1 つの操作として Undo できるよう GroupCommand でなく、個別に作る場合の例）
for (let i = 0; i < 10; i++) s.create('cube', { position: [i * 2, 0.5, 0] });

// 選択物に物理を付けて質量を変更
s.addComponent('RigidBody'); s.setEntityPath(s.selection, 'components.RigidBody.mass', 5);

// 霧を有効にして色を設定
s.setScenePath('environment.fog.enabled', true); s.setScenePath('environment.fog.color', '#9db4cc');

// 地形を作る
s.setScenePath('terrain.enabled', true); s.setScenePath('terrain.heightScale', 120);

// スクリプトを作って選択物に割り当て
const a = s.assets.addScript('Spin', "export default { onUpdate(self, dt) { self.rotate(0, 90*dt, 0); } };");
s.addComponent('Scripts'); const e = s.scene.entities[s.primary];
s.setEntityPath([e.id], 'components.Scripts.items', [{ script: a.id, enabled: true, props: {} }]);

// Play
MassiveStudio.app.startPlay();
```

## 9. Play セッション（`runtime/play-session.js`）

```js
const session = new PlaySession({ container, project, sceneId, assets, onLog(level, text, source, extra), onState(state), standalone });
await session.start(); session.pause(); session.resume(); session.stop();
session.setDebug({colliders, contacts, normals, velocity, angularVelocity, centerOfMass, aabb, joints}); session.stats(); await session.switchScene(name);
```
Web プレイヤーの `runtime/player-main.js` の `boot(container, startEl, opts)` も同じクラスを使います。

## 10. 拡張・保守のための手引き

- **新しいコンポーネントを足す**: ① `document.js` の `COMPONENT_TYPES` と `defaultComponent()` ② 見た目/物理に関わるなら `scene-builder.js`（`_makeContent`）または `play-session.js`/`physics-builder.js` ③ `ui/inspector.js` の `SCHEMA` と `COMP_LABEL`。保存形式は `PROJECT_FORMAT.md` に追記。
- **新しいシーン設定を足す**: `defaultEnvironment/Terrain/Physics` にキー追加 → `ui/scene-panels.js` に行を追加 → 反映は `environment.js` / `terrain-system.js` / `physics-builder.js`。
- **エンジンが新機能を足したら**: まずアダプター（`core/`）で包み、Inspector/パネルに出す。未対応のままの機能は UI に出さず `STUDIO_LIMITATIONS.md` に記録する。
