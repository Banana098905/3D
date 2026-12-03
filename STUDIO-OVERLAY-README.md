# MASSIVE ENGINE STUDIO — Overlay（追加専用）

この ZIP は、**既存の MASSIVE ENGINE サイトに MASSIVE ENGINE STUDIO を「追加」する**ためのものです。既存ファイル（`index.html`、`README.md`、`CHANGELOG.md`、`docs/API.md`、`massive-engine.js` など）は **1 つも含まれておらず、上書きしません。**

> 検証状況: ビルド・ブラウザ表示・GitHub Pages への公開は未実行です（設計とソース読解、静的解析のみ）。

## 含まれるもの
- `studio/` … Studio 本体（HTML / CSS / ES モジュール。ビルド不要）、サンプルプラグイン
- `docs/STUDIO_README.md` `STUDIO_USER_GUIDE.md` `STUDIO_API_REFERENCE.md` `STUDIO_ARCHITECTURE.md` `STUDIO_LIMITATIONS.md` `STUDIO_DEPLOY.md` `SCRIPTING_GUIDE.md` `PROJECT_FORMAT.md` `EDITOR_SHORTCUTS.md`
- `studio/OVERLAY-FILES.txt`（含まれる全ファイルの一覧）、`studio/OPTIONAL-index-link.txt`（任意: index.html に足すリンクのスニペット）
- `studio/vendor/massive-engine-src/` … **MASSIVE ENGINE 3.0.0 の `src/` の複製**（76 ファイル。無改変。`VENDORED.md` 参照）

## 含まれないもの
- ビルド生成物（`dist/`、ルートの `massive-engine.js` / `massive-engine.mjs`）
- 既存サイトのファイルの変更（`index.html` のナビへのリンクは **任意の手動作業**）
- `docs/DEPLOY.md`（既存名のため含めていません。最新版はフル ZIP の `docs/DEPLOY.md`）

## 前提条件
- 追加のエンジン準備は不要です（同梱の `studio/vendor/massive-engine-src/` を使います）。
- ルートに 3.x の `massive-engine.mjs` / `src/` がある場合は **そちらが優先**されます（順: esm → src → vendor）。ルートに 1.x があっても、バージョン確認で弾いて同梱ソースへ進みます。
- 同梱ソースは `src/` の複製です。ルートの `src/` を更新しても自動では追従しません。

## 適用手順（既存サイトを維持）
1. 既存リポジトリで作業ブランチを作る（例: `git switch -c add-studio`）。
2. このZIPを **リポジトリのルート**（`index.html` と `docs/` がある場所）に、**上書きしない設定で**展開する。
   - コマンド例: `unzip -n <この ZIP>`（`-n` = 既存ファイルを上書きしない）。
   - OS の展開で「同名ファイルを置き換えますか」と出たら **中止**して、`studio/OVERLAY-FILES.txt` と照合する。
3. `git status` で、**modified（変更）が 0 件で、新規（untracked）だけ**であることを確認する。
4. （任意）`studio/OPTIONAL-index-link.txt` を見て、`index.html` のナビに Studio へのリンクを足す。これは既存ファイルの変更です。不要なら省略（`/studio/` を直接開けます）。
5. commit → push → `main` へ反映。Pages の設定は変更不要。
6. `https://banana098905.github.io/3D/studio/` を開く。Console に「MASSIVE ENGINE 3.x を読み込みました（経路: …）」が出ること、エラーが無いことを確認。反映されないときは強制再読み込み。

## 戻し方
追加した `studio/` と `docs/STUDIO_*.md` など（`studio/OVERLAY-FILES.txt` の一覧）を削除して commit する。既存ファイルは触っていないので、それで元に戻ります。

## 注意
- `studio/` は **サイトのルート直下**に置くこと（別の階層へ移すと、エンジンへの相対パスが合いません）。
- `file://` では動きません。HTTP(S) で配信してください（`node tools/serve.mjs` など）。
- Studio のデータ（設定・保存したプロジェクト）は公開オリジンの localStorage / IndexedDB に保存されます。
- 詳細: `docs/STUDIO_DEPLOY.md`（エンジン読み込み経路の違い、Web プレイヤー出力）
