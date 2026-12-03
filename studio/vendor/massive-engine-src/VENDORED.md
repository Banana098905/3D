# studio/vendor/massive-engine-src/

MASSIVE ENGINE **3.0.0** の `src/` を、**無改変でそのまま複製**したものです（76 ファイル。`generated/` を含む）。
Studio がエンジンを読み込む第 3 経路（vendor）として使います。ルートに 3.x の `massive-engine.mjs` または `src/` があれば、そちらが優先され、この複製は使われません。

- 編集しないでください（二重管理になります）。更新する場合は、リポジトリの `src/` を丸ごと差し替えてください。
- `generated/*.js`（物理・地形ワーカーのソース文字列）の鮮度は未確認です（docs/STUDIO_DEPLOY.md §6）。
