# MASSIVE ENGINE 3.0.0 + STUDIO 統合レポート

## 統合内容
- ベース: MASSIVE ENGINE 3.0.0
- 追加: `STUDIO-overlay-with-engine-src.zip` の STUDIO 本体・関連ドキュメント・同梱エンジンソース
- STUDIO の起動ページ: `studio/index.html`
- バージョン: `VERSION` は 3.0.0 のまま

## 静的確認結果
- ベースZIPのファイル数: 175
- Overlay ZIPのファイル数: 135
- Overlayとの同名衝突: 0
- エンジン `src/` ファイル数: 76
- 同梱 vendor と一致したファイル: 76
- 内容が異なるファイル: 0
- vendor側に存在しないファイル: 0

## エンジン読み込み
`studio/js/core/engine-loader.js` は次の順に読み込みを試します。
1. `massive-engine.mjs`（ビルド済みESM。今回のZIPにはありません）
2. `src/index.js`（今回の3.0.0ソース）
3. `studio/vendor/massive-engine-src/index.js`（同梱フォールバック）

3.0.0 の `src/engine.js` は `VERSION = '3.0.0'` を定義し、`src/index.js` は `version`、`StreamingWorld`、`RigidBodyWorld` を公開しています。Studio loader が要求するバージョン・主要APIの条件に対応する静的な定義を確認しました。

## 変更していないもの
- エンジン本体の `src/` は変更していません。
- `VERSION` は 3.0.0 のままです。
- 既存のトップページ `index.html` は変更していません（Studioは `/studio/` から直接開けます）。
- ビルド済み `dist/` やルートの `massive-engine.js` / `massive-engine.mjs` は生成・変更していません。

## 未実施
テスト、ビルド、ブラウザ起動、デモ実行、ベンチマーク、動作検証は実施していません。STUDIOが実際に起動・動作するかは未確認です。

## 注意
HTTP(S)で配信してください。`file://` での直接起動には対応していません。
