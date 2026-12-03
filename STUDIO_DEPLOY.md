# MASSIVE ENGINE STUDIO の配布と公開（Studio 向け）

エンジン全体の配布は [DEPLOY.md](DEPLOY.md)。ここでは **Studio を既存サイトへ追加する場合** と、**Studio がエンジンを読み込む仕組み・Web プレイヤー出力** を説明します。

> 検証状況: 以下は設計とソースの読解にもとづき、ブラウザでの実行・公開は **未確認** です。収録ファイルの範囲だけは、出力処理と同じ正規表現でディスク上のファイルを静的に解析して確認しました（§5）。

## 1. 配布物の種類

| ファイル | 中身 | 想定 |
|---|---|---|
| `MASSIVE-ENGINE-3.0-with-STUDIO.zip` | リポジトリ全体（3.0.0 のソース + Studio + ドキュメント + サンプル + ビルド/テスト用スクリプト）。**ビルド生成物は含まない**（`dist/`、ルートの `massive-engine.js` / `massive-engine.mjs`） | 新規に展開して使う、またはリポジトリを丸ごと置き換える |
| `STUDIO-overlay.zip` | **追加ファイルのみ**（`studio/`、`docs/STUDIO_*.md` 等）。エンジンは含まない | 既存サイトの `src/` がすでに **3.x** のとき |
| `STUDIO-overlay-with-engine-src.zip` | 上に加えて、`studio/vendor/massive-engine-src/`（3.0.0 の `src/` の複製、76 ファイル） | 既存サイトの `src/` が無い・古い（1.x）とき。**迷ったらこちら** |

どの overlay も、**既存ファイルを上書きしません**（`index.html`・`README.md`・`CHANGELOG.md`・`docs/API.md` など既存名のファイルは含まれません）。含まれるファイルの一覧は ZIP 内の `OVERLAY-FILES.txt`。

## 2. Overlay を適用するための前提条件

### 共通
- 展開先は、`index.html` と `docs/` がある **リポジトリのルート**（公開 URL でいう `https://banana098905.github.io/3D/`）。展開すると `studio/` が `…/3D/studio/` になります（**`studio/` はルート直下であること**。別の階層へ移すと、エンジンの相対パスが合わなくなります）。
- **上書きしない展開**を使う（`unzip -n`）。同名ファイルの上書き確認が出たら止めて、衝突を調べる。
- ブラウザ: WebGL2・ES モジュール・Web Worker・IndexedDB（最近の Chrome / Edge / Firefox / Safari）。HTTP(S) で配信されること（`file://` 不可）。`.js` / `.mjs` を `text/javascript` で返すサーバー（GitHub Pages は可）。

### `STUDIO-overlay.zip`（軽量版）に必要なもの — **3.x の `src/`**
次の **どちらか** が、サイトのルートに公開されている必要があります。

1. **3.x の `src/`**（`src/index.js` が `version` として `3.x` をエクスポートしていること。76 ファイル、`src/generated/` を含む）。
2. `npm run build` で生成した **3.x の `massive-engine.mjs`**。

既存サイトに `src/` が無い、または 1.x のままなら、軽量版では Studio は起動せず、画面に **試した経路とエラー** が表示されます。その場合は同梱版を使うか、上のどちらかを用意してください。

### `STUDIO-overlay-with-engine-src.zip`（エンジン同梱版）
- 追加の前提はありません（`studio/vendor/massive-engine-src/` を使う）。
- ただし、ルートの `massive-engine.mjs` / `src/` が **3.x なら そちらが優先** されます（経路の順: esm → src → vendor）。ルートに別バージョン（1.x）があっても、バージョン確認で弾いて vendor に進みます。

## 3. Studio のエンジン読み込み経路（ビルド済み ESM とソース直読みの違い）

`studio/js/core/engine-loader.js` が、次の順に試して最初に使えたものを採用します。**Studio 起動後は Console の最初のログ（「MASSIVE ENGINE 3.x を読み込みました（経路: …）」）と Help > About で、どれが使われたか確認できます。**

| | **esm**（ビルド済み ESM） | **src**（ソース直読み） | **vendor**（同梱ソース） |
|---|---|---|---|
| 場所 | `/massive-engine.mjs` | `/src/index.js` | `/studio/vendor/massive-engine-src/index.js` |
| 生成 | `npm run build`（esbuild）。`dist/massive-engine.esm.js` のコピー | 不要（リポジトリの `src/` そのもの） | 不要（`src/` の複製。同梱版 overlay にのみ存在） |
| ファイル数 | 1 | 74（実行時に必要な分。ビルド用の入口 2 ファイルは不要） | 74 |
| 初回読み込み | 速い | 遅い（ファイルごとの HTTP リクエスト。HTTP/2 の GitHub Pages では実用的な見込みだが未計測） | 同 src |
| ワーカー（物理・地形） | ビルド時に文字列として埋め込み済み | `src/generated/*.js`（ビルド時に生成された文字列）を使う。**この生成物の鮮度は未確認**（§6） | 同 src |
| 更新の手間 | `src/` を直したら再ビルド | 直したらそのまま反映 | 複製なので **ルートの `src/` と別物**（二重管理になる） |
| 向いている場合 | 通常の公開（ビルドできる環境がある） | ビルドせずに公開したい／開発中 | 既存サイトに触れずに Studio を足したい |

選択の基準:
- すでに `npm run build` できる → **esm** が最短（ただしルートの `massive-engine.js` / `.mjs` が 3.0 になる点は [DEPLOY.md](DEPLOY.md) §1）。
- ビルドしたくない → **src**（リポジトリの `src/` を公開）。
- 既存サイトを一切変えたくない → **vendor**（同梱版 overlay）。

> 既存サイトにある 1.5.0 の `massive-engine.mjs` は、経路 1 として読み込まれますが、バージョン確認で弾かれて次の経路に進みます（読み込みの通信が 1 回余計に発生します）。

## 4. 公開手順（既存サイトを維持）

[DEPLOY.md §3 の A](DEPLOY.md) を参照してください（要約）。

1. 作業ブランチを作る。
2. 適切な overlay を、リポジトリ直下に **上書きしないで** 展開する（§2 の前提を確認）。
3. `git status` で「変更 0・新規のみ」を確認。
4. commit → push → `main` へ反映（Pages の設定は変更不要）。
5. `https://banana098905.github.io/3D/studio/` を開き、Console に「経路: …」が出て、エラーが無いことを確認。

## 5. Web プレイヤー出力と、必要ファイルの収録

File > **Web プレイヤーを出力（ZIP）**。`studio/js/editor/project-io.js` の `exportWebPlayer()` が作ります。

### 収録されるもの（Studio が実際に読み込んだエンジン経路ごと）

| 共通 | `index.html`、`project.json`、`assets/<id>/<ファイル名>`、`.nojekyll`、`web-player-manifest.json`、`README.txt`、`studio/js/` の実行用モジュール 16 ファイル（`runtime/` 4、`core/` 12。**エディター（`editor/`・`ui/`）は含まない**） |
|---|---|
| **esm** で起動していた | `massive-engine.mjs` |
| **src** で起動していた | `src/**`（`index.js` から import をたどった 74 ファイル。`src/generated/worker-source.js` と `terrain-worker-source.js` を含む） |
| **vendor** で起動していた | `studio/vendor/massive-engine-src/**`（同 74 ファイル） |

### 設計上の保証（ソース調査の結果）
- 収集は、`player-main.js`（と、経路 src/vendor ではエンジンの `index.js`）から **静的な import / export をたどる**方式です。出力と同じ正規表現をディスク上のファイルに適用して確認したところ、`player-main.js` から **16 ファイル、未解決の import は 0 件、`editor/`・`ui/` の混入は 0 件**。`src/index.js` から **74 ファイル、未解決 0 件**で、`src/generated/` の 2 ファイルが含まれ、収集されない 2 ファイル（`src/physics-worker-entry.js`、`src/world/terrain-worker-entry.js`）は **ビルド専用の入口で、実行時には不要** です（ワーカーは生成済み文字列から Blob で起動）。
- 変数を使った動的 import（`engine-loader.js` のエンジン読み込み）は収集対象外ですが、出力時に **使った 1 経路のパスを `engine-loader.js` に書き込む**ので、プレイヤーでも同じ相対位置で読み込まれます。他の経路への余計な 404 や、別バージョンの取り違えも起きません。
- 出力前に **必須ファイルの有無を検査**します（`player-main.js`、`play-session.js`、`script-worker.js`、`engine-loader.js`、エンジンの入口、src/vendor 経路では `generated/` の 2 ファイル）。欠けていれば、不足ファイル名を示して出力を中止します。

### 今回の調査で直した点
- 旧実装は経路の判定を **拡張子（`.mjs`）** で行い、プレイヤーにも 3 つの候補（存在しない経路を含む）が残っていました → 経路の種別（`esm` / `src` / `vendor`）で判定し、使った 1 経路だけを残すようにしました。
- 必須ファイルの事前検査、`.nojekyll`、`web-player-manifest.json`（出力内容の記録）、起動に失敗したときの画面表示（複数行）、詳しい `README.txt` を追加しました。

### 制限・未確認
- Web プレイヤーを **実際に出力して開く検証は未実施**です。
- HTTP(S) で配信してください（`file://` 不可）。
- 出力は、Studio を配信しているサイトのファイルを **fetch で取得**して作るので、Studio のページから見える状態のファイルが収録されます（サイトに置いたものと同一でないといけない、という意味です）。
- `src` / `vendor` 経路で出力した場合、プレイヤーは初回に約 90 ファイル（エンジン 74 + 実行用モジュール 16）を読み込みます。
- 出力にはスクリプトとアセットがそのまま含まれます（秘匿されません）。

## 6. 未確認事項（Studio の配布に関するもの）

- `src/generated/*.js`（物理・地形ワーカーのソース文字列）は、ZIP に含まれていた生成物を使っています。3.0.0 のソースから再生成したものか確認できていません。静的な突き合わせ（`terrain.js` / `terrain-job.js` / `physics.js` の文字列定数が生成物に含まれるか）では食い違いは見つかりませんでしたが、確証ではありません。経路 src/vendor で地形の読み込みや物理で不具合が出たら、`npm run build` で再生成した `src/generated/` に差し替えてください。
- 既存サイトの `src/` / `massive-engine.mjs` の現状（バージョン）は、こちらからは確認できません。
- GitHub Pages 上での初回読み込み時間（src 経路）は未計測です。
