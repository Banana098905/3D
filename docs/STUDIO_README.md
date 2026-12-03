# MASSIVE ENGINE STUDIO

MASSIVE ENGINE 3.x を中核にした、ブラウザ上の統合 3D 制作環境です。シーンを 3D ビューポートで直接編集し、スクリプトを書き、物理・地形・環境を設定して、そのまま Play で実行できます。

> **重要（検証状況）**: この Studio は静的な確認（構文解析・import/export の整合・未定義変数の lint・エンジン API との突き合わせ）のみ行っています。**ブラウザでの実行・動作確認はまだ行っていません。** 最初の起動時に不具合が見つかる可能性があります。確認してほしい項目は末尾の「最初に確認してほしいこと」を参照してください。

## 公開 URL と配置

```
https://banana098905.github.io/3D/             既存のサイト
https://banana098905.github.io/3D/studio/      ← Studio（studio/index.html）
```

リポジトリ直下に `studio/` を置くと、`/studio/` から直接開けます。既存のトップページ `index.html` にはリンクを追加していないため、必要なら任意でリンクを追加してください。

Studio は次の順でエンジンを探します（`studio/js/core/engine-loader.js`）。どれも **3.x であること** を確認し、古い 1.x のビルドは採用しません。

| 順 | 経路 | 場所 | 要点 |
|---|---|---|---|
| 1 | **esm**（ビルド済み ESM） | リポジトリ直下の `massive-engine.mjs` | `npm run build` で生成。1 ファイルで高速 |
| 2 | **src**（ソース直読み） | リポジトリ直下の `src/index.js` | **ビルド不要**。約 74 ファイルを個別に取得 |
| 3 | **vendor**（同梱ソース） | `studio/vendor/massive-engine-src/index.js` | 「エンジン同梱版 overlay」にだけ含まれる `src/` の複製 |

**配布 ZIP にはビルド生成物（`dist/`、ルートの `massive-engine.js` / `massive-engine.mjs`）が含まれません。** 既存サイトに残っている配布バンドルは 1.5.0 なので、Studio はそれを採用せず、`src/`（3.x）か同梱ソースで動きます。どの経路が使われたかは、Studio の Console の最初のログと Help > About に出ます。どれも使えない場合は、起動画面に **試した経路と対処** が表示されます。

- 配布と公開の手順: [DEPLOY.md](DEPLOY.md)（全体）、[STUDIO_DEPLOY.md](STUDIO_DEPLOY.md)（Studio だけを既存サイトへ追加する場合、Overlay の前提条件、Web プレイヤー出力）。
- 3 つの配布物: `MASSIVE-ENGINE-3.0-with-STUDIO.zip`（フル）、`STUDIO-overlay.zip`（追加のみ・3.x の `src/` が必要）、`STUDIO-overlay-with-engine-src.zip`（追加のみ・エンジンのソースを同梱）。

## できること

| 領域 | 内容 |
|---|---|
| ビューポート | 回転・パン・ズーム・WASD 飛行、グリッド/軸、スナップ、選択枠、矩形選択、ギズモ（移動/回転/拡縮/統合）、ワイヤーフレーム、カメラ視点、最大化 |
| Hierarchy | ツリー、親子付け替え（D&D）、グループ、複製、削除、名前変更、表示/ロック、検索、複数選択、仮想スクロール |
| Inspector | Transform と 11 種のコンポーネント（Mesh / Material / Light / Camera / RigidBody / Collider / Joint / Scripts / Audio / Particles / Scatter） |
| Project | フォルダ、インポート（glb/gltf/obj/画像/音声/js/json）、名前変更、移動、削除（参照チェック）、Prefab、マテリアル、物理マテリアル |
| Script | 複数タブのコードエディター（ハイライト・行番号・自動インデント・検索置換・エラー表示）、Worker で隔離実行、タイムアウトで強制停止 |
| 物理 | RigidBody、Box/Sphere/Capsule/Plane コライダー、トリガー、物理マテリアル、拘束 7 種、デバッグ表示 |
| 地形 | ストリーミング地形の作成、生成設定、ブラシ（盛り上げ/掘り下げ/平坦化）、LOD/Streaming 設定、島サイズ、保存/読み込み |
| 環境 | Sky、Fog、Water、Day/Night、Ambient、影、ポストエフェクト |
| 実行 | Play / Pause / Stop（編集シーンとは別のエンジン・別のシーンデータ） |
| 保存 | ブラウザ内保存（IndexedDB）、ZIP/JSON エクスポート・インポート、Web プレイヤー出力 |
| 編集履歴 | Undo / Redo（移動・回転・拡縮・追加・削除・名前・コンポーネント・マテリアル・地形・親子変更） |
| 拡張 | プラグイン API（メニュー・アクション・パネル・ビューポートツール） |

エンジンが対応していない機能（Spot ライト、メタリック/ラフネス等）は **編集欄を出さず、注記で明示** しています。一覧は [STUDIO_LIMITATIONS.md](STUDIO_LIMITATIONS.md)。

## ドキュメント

| ファイル | 内容 |
|---|---|
| [STUDIO_USER_GUIDE.md](STUDIO_USER_GUIDE.md) | 使い方（最初の 10 分、各パネル、ワークフロー） |
| [SCRIPTING_GUIDE.md](SCRIPTING_GUIDE.md) | ゲームスクリプトの書き方と API、実行環境の制限 |
| [STUDIO_API_REFERENCE.md](STUDIO_API_REFERENCE.md) | Studio / データ構造 / コマンド / プラグイン API（外部 AI・開発者向け） |
| [STUDIO_ARCHITECTURE.md](STUDIO_ARCHITECTURE.md) | 設計・責務分離・データの流れ |
| [PROJECT_FORMAT.md](PROJECT_FORMAT.md) | 保存形式（JSON / ZIP） |
| [EDITOR_SHORTCUTS.md](EDITOR_SHORTCUTS.md) | ショートカットとマウス操作 |
| [STUDIO_LIMITATIONS.md](STUDIO_LIMITATIONS.md) | 未対応機能・既知の制限・安全性の注意 |

エンジン本体の API は [API.md](API.md)。Studio はエンジン本体を **変更していません**（アダプターはすべて `studio/` 内）。

## 最初に確認してほしいこと

1. `studio/` を公開して開き、画面が出るか（ブラウザの開発者ツールの Console にエラーが無いか）。
2. 立方体を選択 → W で移動ギズモが出て、ドラッグで動くか。Ctrl+Z で戻るか。
3. Ctrl+Enter（または ▶）で Play → 立方体に RigidBody と Collider（地面側）を付けて落下するか。Stop で編集状態に戻るか。
4. Project でスクリプトを作成 → オブジェクトに割り当て → Play で動くか。無限ループ（`while(true){}`）を書いて Play しても Studio が固まらず、約 2 秒後に停止メッセージが出るか。
5. Terrain パネルで「地形を作成」→ ブラシツール（B）で左ドラッグして地形が変わるか。Undo できるか。
6. Ctrl+S で保存 → ページを再読み込みして復元されるか。File > エクスポート（ZIP）→ File > インポートで再読み込みできるか。
7. File > Web プレイヤーを出力 → 展開してローカルサーバー（`npx serve .`）で `index.html` を開いて動くか。
