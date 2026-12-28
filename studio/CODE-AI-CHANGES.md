# コード入出力とAI連携（2026-12-26）

## 使い方
File >「コードで書き出し／AIに渡す…」→「AIに渡す用にコピー」→ AIに貼り、末尾の依頼欄を書く
→ File >「AIの返事を取り込む／コード読み込み…」→ 貼り付け →「差分を確認」→「反映する」

## 変更ファイル
- 新規: js/core/scene-code.js, js/ui/code-io-dialog.js
- 変更: js/editor/actions.js（アクション2件・Fileメニュー）, OVERLAY-FILES.txt

## 形式
JSON（`massive-engine-studio-code` v1）。JSON.parse だけで読め、eval が不要なため。
既存 `massive-engine-studio-scene` v1 の scene との対応: entities の辞書→親子順の配列、
children / roots は parent と並び順から復元。environment / physics / terrain は同じ構造
（コードで省略した項目は現在値を維持）。editor（カメラ）とアセット本体は含まない。
反映先は「開いているシーン」で、entities は丸ごと置き換え（コードに無いものは削除。反映前に差分表示）。

## テスト結果（Chromium + SwiftShader）
- 往復: エンティティ13個（Light・色3種・回転・スケール・親子）で差分 0、再書き出しも文字列一致
- 壊れたコード3種（形式違い／途中切れ=行番号表示／型違い=項目名表示）: すべてエラー、シーン不変
- 説明文＋```json の返事: 追加1・削除1・変更1を表示して反映。Undo 1回で一致、Redoも一致
- 既存のシーンJSON・プロジェクトZIP: 書き出し→読み込みでエンティティ数 5→5（中身の全比較はしていない）
- sync-engine --check: files 129 mismatch 0
- Consoleエラー: PC往復テスト 0、390×844で取り込み画面を開いた時 0。横スクロール幅 390
- 390×844: File メニューのタップから取り込み画面が開く

## 未確認
- 実機（iOS Safari / Android）、実GPU、実際のAIサービスの返事
- コピーボタンのクリップボード動作、「ファイルに保存」「ファイルから読み込む」ボタン
- アセット参照・glTF・地形編集を含むシーンの往復
- タッチカメラ、ギズモ、PBRなど段階A〜C機能の再テスト（該当ファイルは無変更）
