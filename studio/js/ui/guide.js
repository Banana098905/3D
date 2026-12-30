/*
 * 初心者ガイド: 初めて開いた人が迷わず触れるよう、「置く → 動かす → 遊ぶ → 渡す」の
 * 4ステップだけを短く案内する。各ステップのボタンは実際にその操作を行うので、
 * 読むだけでなくその場で試せる。閉じたあとも Help > 初心者ガイド（ツールバーの
 * 「ガイド」ボタンでも可）からいつでも開き直せる。
 *
 * 自動表示は環境設定 prefs.guideAutoShow（既定 true）で制御する。ガイド内の
 * 「次からは自動で表示しない」を入れたまま閉じると false になる。
 */
import { h, dialog, toast } from './dom.js?v=2026-12-30-bootfix2';
import { icon } from './icons.js?v=2026-12-30-bootfix2';
import { SAMPLE_SCENES, MAKING_RECIPES } from '../editor/templates.js?v=2026-12-30-bootfix2';
import { shareDialog, addSampleScene } from './share-panel.js?v=2026-12-30-bootfix2';

export const GUIDE_STEPS = [
  {
    id: 'place', icon: 'cube', title: '置く',
    body: '上のツールバーの形のボタン（立方体・球・地形など）を押すと、真ん中の画面に物が置かれます。もっと増やしたいときは GameObject メニューから。',
    actionLabel: '立方体を置いてみる'
  },
  {
    id: 'move', icon: 'move', title: '動かす',
    body: '物をクリックして選ぶと矢印が出ます。矢印をドラッグで移動、W / E / R キーで移動・回転・大きさの切替。右側の Inspector で色・動き・音・ルールも付けられます。',
    actionLabel: '移動ツールにする'
  },
  {
    id: 'play', icon: 'play', title: '遊ぶ',
    body: '上の三角ボタン（Play、Ctrl+Enter）で今の世界をそのまま遊べます。止めると編集画面に戻り、Play 中の変化は元の世界に残りません。',
    actionLabel: 'Play してみる'
  },
  {
    id: 'share', icon: 'download', title: '渡す',
    body: 'Ctrl+S でブラウザ内に保存。友達に渡すときは共有パネルから単体 HTML（開くだけで遊べる）・遊べるリンク・QR・共有パッケージを選べます。版の控えと比較も同じ場所です。',
    actionLabel: '共有パネルを開く'
  }
];

/** 起動時にガイドを自動表示するか。prefs が無い・未設定なら表示する（初めての人向け）。 */
export function shouldAutoShowGuide(prefs) {
  return !prefs || prefs.guideAutoShow !== false;
}

/** ステップの「試す」操作。ガイドを閉じたあとに呼ばれる。 */
function runGuideAction(app, id) {
  const st = app.studio;
  if (id === 'place') {
    st.create('cube');
    toast('立方体を置きました。次は矢印をドラッグして動かしてみよう');
  } else if (id === 'move') {
    if (!st.selection.length) {
      const first = Object.values(st.scene.entities).find(e => e.components && e.components.Mesh);
      if (first) st.select([first.id]);
    }
    st.setTool('move');
    if (app.layout) app.layout.show('viewport');
    toast(st.selection.length ? '矢印をドラッグで移動できます（E で回転、R で大きさ）' : 'まず物をクリックして選んでね');
  } else if (id === 'play') {
    app.togglePlay();
  } else if (id === 'share') {
    shareDialog(app);
  }
}

/**
 * ガイドを開く。app は App インスタンス（studio / layout / togglePlay を使う）。
 * 閉じ方によらず、「次からは自動で表示しない」が入っていれば prefs に保存する。
 */
export async function beginnerGuideDialog(app) {
  const st = app.studio;
  let closeDlg = null;
  const dontShow = h('input', { type: 'checkbox' }); dontShow.checked = true;
  const cards = GUIDE_STEPS.map((s, i) => h('div.guide-card',
    h('div.guide-card-head', h('span.guide-num', String(i + 1)), icon(s.icon), h('span.guide-card-title', s.title)),
    h('p.guide-card-body', s.body),
    h('button.guide-try', {
      onclick: () => { if (closeDlg) closeDlg(true); runGuideAction(app, s.id); }
    }, icon(s.id === 'play' && app.session ? 'stop' : s.icon), ' ' + (s.id === 'play' && app.session ? 'Play を止めて編集に戻る' : s.actionLabel))));
  const body = h('div.guide',
    h('p.guide-lead', '作り方はこの4つだけ。順番に試すと、置いて・動かして・遊んで・渡すところまで行けます。'),
    h('div.guide-flow', GUIDE_STEPS.map((s, i) => [
      i ? h('span.guide-flow-arrow', icon('chevron-right')) : null,
      h('span.guide-flow-step', icon(s.icon), ' ' + s.title)
    ])),
    h('div.guide-grid', cards),
    h('p.guide-note.small', '間違えても Ctrl+Z で元に戻せます。視点は右ドラッグで回転、ホイールでズーム。迷ったら Help > 初心者ガイド でいつでも開き直せます（F1 でショートカット一覧）。'),
    h('div.guide-samples',
      h('p.guide-card-body', '見本 scene から始める（新しいシーンとして追加され、今のシーンは変わりません）:'),
      h('div.row', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } },
        SAMPLE_SCENES.map(sample => h('button.guide-try', {
          title: sample.description,
          onclick: () => { if (closeDlg) closeDlg(true); addSampleScene(st, sample.id); toast('見本「' + sample.title + '」を追加しました。自由に変えて大丈夫です'); }
        }, sample.title)),
        h('button.guide-try', { onclick: () => { if (closeDlg) closeDlg(true); st.runAction('file.lightSample'); } }, '光の見本'))),
    h('div.guide-recipes',
      h('p.guide-card-body', '作り方の案内:'),
      MAKING_RECIPES.map(recipe => h('details', h('summary.small', recipe.title),
        h('ol', { style: { margin: '4px 0 8px 18px', padding: 0 } }, recipe.steps.map(step => h('li.small', step)))))),
    h('label.guide-dontshow', dontShow, ' 次からは自動で表示しない'));
  await dialog({
    title: '初心者ガイド', body, width: 640,
    buttons: [{ label: '閉じて始める', primary: true, value: true }],
    onOpen: (box, done) => { closeDlg = done; }
  });
  if (dontShow.checked && st.prefs.guideAutoShow !== false) st.setPref('guideAutoShow', false);
}

/** 起動時の自動表示。設定で切られていれば何もしない。 */
export function maybeShowBeginnerGuide(app) {
  if (!shouldAutoShowGuide(app.studio.prefs)) return false;
  beginnerGuideDialog(app);
  return true;
}
