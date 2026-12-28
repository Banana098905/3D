# 段階3+4 統合メモ（水・ガラス・鏡 × 空・雲・霧・雨）

統合日: 2026-12-28。GitHubへpushしていない。段階1（光）・段階2（素材）は未合流（返却待ち）。

## 入力
- 段階3: massive-engine-water-glass-mirror-RETURN.zip（576/576、実描画未確認）
- 段階4: massive-engine-sky-cloud-rain-RETURN.zip（576/576、実描画未確認）
- 共通土台: エンジン正本 P8 + Studio head 9c608ec（両キット同梱の土台で3方向マージ）

## 統合方法
土台・段階3・段階4の3方向でファイル単位に差分を取り、
片方だけが触ったファイルはそのまま採用、両方が触ったファイルは手で統合した。
生成物（engine/dist、massive-engine.js/.mjs、studio/vendor）は統合後に
npm run build と studio/tools/sync-engine.mjs で再生成した（手編集なし）。

## 共通ファイルの衝突一覧と解消
両方が変更していたのは9ファイル。うち実衝突（同じ場所への追記）は6ファイル9か所で、
すべて「両方を残す」形で解消した（片方で上書きした箇所はない）。

| ファイル | 衝突 | 解消 |
|---|---|---|
| engine/src/index.js | import追記が同じ場所／exportまわり | 段階3のimport・EXTRA・exportはそのまま、段階4のimport4行と SKY_CLOUD_RAIN ブロック（Object.assign(EXTRA,...)＋export）を追加。両APIとも公開・default API入りをNodeで確認 |
| engine/index.d.ts | 型追記が同じ場所（段階3 43行／段階4 137行） | 両ブロックを連続して残した |
| studio/js/core/document.js | import／defaultEnvironmentのsky・fog・water／validateSceneの補完（3か所） | import両方。既定値は sky.atmosphere＋fog.volumetric＋cloud/rain/snowAccumulation＋water（段階3設定込み）を全部入り。補完は normalizeSkyCloudRain の後に water 補完（前者は他キーを保持するので順序安全） |
| studio/js/core/environment.js | 先頭コメントのみ実衝突。本体は自動統合 | コメントを両対応に書き直し。下記の連携2点を新規追加 |
| studio/js/ui/create-menu.js | CREATE_ICONS の1行 | glass/mirror と fog-volume の両アイコン入り。メニュー項目は自動統合で両方あり |
| studio/js/editor/studio.js | makeEntity末尾の初期配置 | glass/mirror と fog-volume の両方を残した |
| studio/js/core/scene-builder.js | 衝突なし（自動統合） | surfaceType=glass/mirror 生成と FogVolume 生成の両方ありを確認 |
| studio/js/ui/inspector.js | 衝突なし（自動統合） | Materialの表面種類・ガラス/鏡項目と FogVolume 項目の両方ありを確認 |
| studio/js/ui/scene-panels.js | 衝突なし（自動統合） | 「空・雲・霧・雨」セクションと Water設定＋波紋試し打ちの両方ありを確認 |

片方だけが変更していた共通ファイル（そのまま採用）:
- 段階3のみ: engine/src/renderer.js（surface追加パス・透明ソート）、engine/src/shaders.js（SURFACE分岐）、studio/js/editor/actions.js（ガラス板・鏡の作成アクション）
  ※段階4は renderer/shaders を無改変だったため、ここは衝突なし。
- 段階4のみ: engine/FEATURE_MATRIX.md（付録C。統合時に付録D=段階3＋594件を追記）、
  studio/css/studio.css（1行）、studio/js/core/scene-code.js、studio/js/core/weather.js

新規ファイル（両方そのまま同梱）:
- 段階3: engine/src/{water,glass,mirror,transparent}.js、tests/unit/water-glass-mirror.test.js、
  docs/WATER_GLASS_MIRROR.md、examples/water-glass-mirror.html、studio/js/core/surfaces.js
- 段階4: engine/src/{sky-atmosphere,cloud,fog-volume,rain}.js、tests/unit/sky-cloud-rain.test.js、
  docs/SKY_CLOUD_RAIN.md、examples/sky-cloud-rain.html、studio/js/core/sky-cloud-rain.js
- engine/package-lock.json は段階4側のものを採用（ビルド依存の固定用。node_modulesはzipに入れていない）

## 重なりの確認（段階3×段階4）
1. 雨の波紋 × 段階3の波紋API:
   段階4の RainSystem は水たまり用の波紋リングを単体で持つ（renderOrder 72）。
   統合時に Studio の environment.js update へ連携を追加した:
   RainSystem 稼働中かつ水面がある間、0.15秒ごとに2個、段階3の
   RealisticWater.addRainRipples() で水面にも波紋を打つ（RippleField上限8個に配慮）。
   エンジン単体（examples）では未連携のまま（任意連携として残る）。
2. 空の色 × 水の反射・ガラスの環境:
   水面の skyColor が既定値 '#bfe3f2' のときだけ、Studio が空の horizonColor を
   反射の空色として渡す（手で変えた色は上書きしない。空色変更で水面を作り直す）。
   平面反射テクスチャ自体は空ドームを含むシーン再描画なので、空・雲も映る想定
   （実描画未確認）。ガラスは環境色の受け口を持たない（屈折は画面内シーン色）。
   AtmosphereSky の大気色は水・ガラスへ自動では渡していない（段階1の光と合わせる時に検討）。
3. 霧 × 透明ソート:
   透明ソートは renderOrder 優先→境界中心距離（段階3の sortTransparent）。
   描画順は 雲(-9000) → 雲影(1) → 濡れ(2) → 水たまり(3) → 雪(4) → 鏡(5) → 水面(10)
   → 局所霧(50+) → 光の筋(60+) → 雨(70〜72)。霧がガラス/水面の後に描かれるので
   「霧越しのガラス」は霧が上乗せされる見え方になる想定（実描画未確認）。
   距離霧（FOG）は SURFACE シェーダにも適用される分岐構成（GLSL実コンパイル未確認）。

## 検証結果（2026-12-28 実測）
- engine: npm test 594/594 合格（558 + 段階3新規18 + 段階4新規18）
- engine: npm run build 成功（dist 4ファイル、両段階のAPI入りをgrep確認）
- studio: sync-engine.mjs 同期後 --check → files 137 mismatch 0
- Studio JS＋engine src＋tests の node --check 全合格。絵文字0（studio/js・css・engine/src・新規docs）
- Nodeスモーク: 両段階APIのexport/default入り、defaultEnvironment に
  water.skyColor・cloud・rain・sky.atmosphere・fog.volumetric が全部あること、
  旧プロジェクト想定（段階3/4キー削除）→ validateScene で全部補完されること、
  FogVolumeコンポーネントと Material props（surfaceType/glass/mirror）の既定値を確認

## 未確認事項（正直に）
- 実描画スクリーンショット未達（両段階とも。偽画像は入れていない）。
  screenshots/README-NOT-VERIFIED.txt 参照。GLSL実コンパイル、スマホ390px実表示も未確認。
- 上記「重なりの確認」の見え方（反射に空・雲が映るか、霧とガラスの重なり、
  雨波紋の密度感）はコードと数値からの想定で、実描画での確認が要る。
- types:check（tsc）は未実行。index.d.ts は両ブロック併記までで、型の整合は未検証。
- AtmosphereSky有効時に既存SkySystemドームと二重になる件（段階4 CHANGES記載）は未解消のまま。

## 段階1・2が戻った時の合流手順（要点）
1. この統合版を新しい土台にする。段階1/2の返却zipを、同じP8土台との3方向差分で当てる
   （返却側だけが触ったファイルは採用、両方が触ったファイルは手統合）。
2. 衝突が予想される場所:
   - engine/src/renderer.js / shaders.js: 段階1（光・影・露出・ブルーム）が触る可能性が高い。
     段階3の SURFACE 分岐・追加パス・透明ソートを消さないこと。露出/ブルームはポスト側なので併用想定。
   - engine/src/index.js / index.d.ts: 追記のみの前提。段階3ブロック・段階4ブロックの後に足す形が安全。
   - studio/js/core/environment.js: 段階1が太陽・空・霧まわりを触る可能性。
     段階4の SKY_SYSTEMS 適用と、段階3+4連携（雨波紋・空色→水面）を消さないこと。
   - studio/js/core/document.js: environment の既定値・補完。段階1の light/sun/shadow/exposure/bloom、
     段階2の material/reflection キーは段階3/4と名前が重ならない設計（各CHANGES記載）。
   - studio/js/ui/scene-panels.js / inspector.js: パネル追記の衝突に注意（セクション単位で両方残す）。
3. 合流後は毎回: npm test（件数が 594+段階1新規+段階2新規 になるか）、npm run build、
   sync-engine.mjs 同期＋--check mismatch 0、Studio JS構文、絵文字0。
4. 実描画確認は合流のたびに未確認のまま積み上がっている。段階1・2合流時に
   examples 2本（water-glass-mirror / sky-cloud-rain）と Studio を実ブラウザで一度通して見るのがよい。

---

# 段階1+3+4 統合メモ（2026-12-28 追記）

段階1「光の土台」返却物（massive-studio-light-foundation-RETURN.zip、CHANGES-stage1.md、
screenshots-stage1/ に実描画10枚）を、この段階3+4統合版へ3方向マージした。
段階2（素材・映り込み）は未合流（返却待ち）。GitHubへpushしていない。

## 検証（合流前、実測）
- npm test 再実行 566/566 合格（土台558+新規8）、sync --check mismatch 0（130ファイル）
- 土台との差分は CHANGES 申告と過不足なく一致。段階2/3/4担当ファイルへの侵入なし
  （ibl.js/material.js/素材プリセット未変更、水/ガラス/鏡・空/雲/雨ファイルなし）
- vendor は engine/src と VENDORED.md 除き完全一致（直接編集なし）。
  ENGINE_SYNC.json の sourceZipSha256 は一時スナップショットzipのもので返却zip全体のSHAではない（申告済み）
- スクショ必須5枚（朝/昼/夕方/夜/ブルーム、1280x720、同じカメラ）実物確認:
  夕方は太陽円盤と長い影、ブルームは太陽のにじみ、夜は星と黒潰れなし。Chromium+SwiftShader描画で実GPUは未確認

## 衝突と解消（両方残す）
両方が触った15ファイルのうち実衝突は9ファイル18か所。
- engine/src/index.js: EXTRA/export の和集合（段階1 sun系6件＋段階3 28件＋段階4 SKY_CLOUD_RAIN）
- engine/src/renderer.js: _flagsFor に SURFACE＋SPOT/LSHADOW/SUNDISC。
  本パスは段階3の透明ソート・補助パスを採用し、段階1のMSAA解決を drawLists(false) 直後に接続。
  補助パス後の復帰先を msaa ? msaa.fbo : t.fbo に修正（HDR+MSAA時に本パスが消える問題）
- テクスチャユニット競合を修正: 段階3 u_reflectTex と段階1 u_localMap が両方 unit7 だったため
  u_localMap を unit8 へ移動（0=map,1=shadow,2=normal,4=env,5=アップロード,6=sceneColor,7=reflect,8=localMap。
  unit6 uAO・unit3 uBloom はポストパス別プログラム）
- studio/js/core/environment.js: update() は段階1 _applySun() を先に実行してから段階4 SKY_SYSTEMS
  （段階4が今フレームの太陽方向を読むため）。雨波紋・空色→水面の連携は残置
- document.js / scene-code.js: normalize 順序は段階4→段階3 water→段階1 light（他キー保持を確認）
- scene-panels.js: 「空・雲・霧・雨」→「太陽」→「影の質感/AO」→Water→Post拡張の全部入り
- actions/studio/create-menu: spot・glass/mirror・fog-volume・見本シーン全部入り
- 衝突なし自動統合: shaders.js、index.d.ts、FEATURE_MATRIX.md、css、scene-builder、inspector

## 合流後の検証（実測）
- npm test 602/602 合格（558+段階1新規8+段階3新規18+段階4新規18）
- npm run build 成功、sync-engine.mjs 同期後 --check files 138 mismatch 0
- studio/js・engine/src・engine/tests 全243ファイル node --check 合格、絵文字0
- defaultEnvironment に light/post.bloom/water/cloud/rain/sky.atmosphere 全部入りをスモーク確認

## 未確認・要判断（正直に）
- 統合後の実描画は未確認（段階1単体はSwiftShader実描画あり。SURFACE×LSHADOW×HDR MSAA同時有効、
  太陽円盤×AtmosphereSkyドーム二重、霧×ガラス重なりは要実機確認）
- 太陽連動の色が段階4系（AtmosphereSky/Cloud/FogVolume/Rain）に渡らない: 方向は追従するが色は素のenv色
- 水面の空色が二系統（反射skyColorは素のhorizonColor、連動色はL.skyHorizon）
- 天気プリセット優先軸が段階1と段階4で別々（太陽はプリセット、雲・雨は手動、があり得る）
- types:check は統合後未実行

## 段階2が来た時の注意
1. この統合版（stage1-3-4）を新しい土台にする。段階2返却を同じP8土台との3方向差分で当てる。
2. テクスチャユニット 6（sceneColor/AO）・7（reflect）・8（localMap）は占有済み。
   反射プローブは 3（ポスト専用と競合しないか確認）か 9以降を使うこと。4=envMap は既存。
3. shaders.js は IBLブロック直前に段階1 SPOTループ、SURFACE分岐あり。IBL書き換え時に消さないこと。
4. renderer.js の _flagsFor・透明ソート・補助パス・MSAA解決・影アトラスを消さないこと。
5. 合流後は npm test（602+段階2新規）、build、sync --check mismatch 0、構文、絵文字0。
   実描画は examples と Studio を実ブラウザで一度通して見ること。

---

# 段階5 ぼやけと仕上げ 統合メモ（2026-12-28 追記）

段階1+3+4統合版を土台に、段階5（AA・被写界深度・モーションブラー・ビネット・
色調整・ブルーム仕上げ）を直接実装して合流した。詳細は CHANGES-stage5.md。
段階2（素材・映り込み）は未合流（返却待ち）。GitHubへpushしていない。

- engine npm test 619/619（602+新規17）、build成功、types:check合格
- sync --check files 139 mismatch 0
- ポストパス内テクスチャ: source0 / depth1 / bloom3 / AO6（メインパス6/7/8とは別プログラム）
- 実描画スクショは未達（Chromium起動ポリシー）。見た目は NOT VERIFIED のまま積み上がっている。
  段階2合流時に examples/camera-finish.html と Studio を実ブラウザで通して見ること。
- 段階2が来たらこの統合版（stage1-3-4-5）を土台にし、npm test は 619+段階2新規が目安。
