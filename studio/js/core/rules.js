/*
 * ゲームのルール: コードなしで「きっかけ → 結果」の決まりを作る。
 *
 * - データは Rules コンポーネント { items: [rule, ...] }。ルールは付けたオブジェクトが主語。
 *   rule = { trigger, action, target, value, text, sound, seconds, distance, repeat, enabled }
 *   trigger: touch（他の物が触れたら）/ button（画面UIのボタンを押したら）/
 *            timer（時間が経ったら）/ start（始まったら）
 *   action : score（点が増える）/ hide（物が消える）/ show（物が出る）/
 *            open（扉が開く＝対象が回る）/ sound（音が鳴る）/ text（文字が変わる）/ bar（バーの割合が変わる）
 *   target : 結果の対象エンティティ id。null = このオブジェクト自身。
 *   value  : 点の増減 / バーの増減（割合）/ 開く角度（度）。
 *   text   : 文字が変わる、の新しい文字。{score} と書くと今の点に置き換わる。
 *   sound  : 音が鳴る、の内蔵音の種類（sounds.js）。
 *   seconds: timer の待ち時間。distance: touch とみなす近さ (m)。
 *   repeat : 何度でも起きるか（false = 1 回だけ）。
 * - RuleEngine は Play / 単体 HTML 共通の実行ランタイム。きっかけの判定だけを行い、
 *   結果の実行は呼び出し側（play-session）の onAction に任せる。
 *   触れた判定は物理の接触イベントと、近さ（distance 以内に入った瞬間）の両方で拾う。
 *   点（score）はエンジンが持ち、画面UIの文字の {score} 置換は呼び出し側が行う。
 * - このファイルはエンジンにも DOM にも依存しない。定義と判定は Node でテストできる。
 */
import { soundKind } from './sounds.js?v=2026-12-30-bootfix1';

const K = (id, name, icon) => ({ id, name, icon });

export const RULE_TRIGGERS = [
  K('touch', '触れたら', 'rule-touch'),
  K('button', 'ボタンを押したら', 'ui-button'),
  K('timer', '時間が経ったら', 'rule-timer'),
  K('start', '始まったら', 'play'),
];
export const RULE_TRIGGER_IDS = RULE_TRIGGERS.map(k => k.id);
export const ruleTrigger = id => RULE_TRIGGERS.find(k => k.id === id) || null;

export const RULE_ACTIONS = [
  K('score', '点が増える', 'rule-score'),
  K('hide', '物が消える', 'eye-off'),
  K('show', '物が出る', 'eye'),
  K('open', '扉が開く', 'rule-door'),
  K('sound', '音が鳴る', 'audio'),
  K('text', '文字が変わる', 'ui-text'),
  K('bar', 'バーの割合が変わる', 'ui-bar'),
];
export const RULE_ACTION_IDS = RULE_ACTIONS.map(k => k.id);
export const ruleAction = id => RULE_ACTIONS.find(k => k.id === id) || null;

const clampNum = (v, min, max, def) => (typeof v === 'number' && isFinite(v) ? Math.min(max, Math.max(min, v)) : def);

/** 1 件のルールを安全な形に整える。未知のきっかけ・結果は null。 */
export function sanitizeRuleItem(input) {
  if (!input || typeof input !== 'object') return null;
  const trigger = ruleTrigger(input.trigger); if (!trigger) return null;
  const action = ruleAction(input.action); if (!action) return null;
  return {
    trigger: trigger.id,
    action: action.id,
    target: typeof input.target === 'string' && input.target ? input.target : null,
    value: clampNum(input.value, -100000, 100000, action.id === 'open' ? 90 : action.id === 'bar' ? 0.1 : 1),
    text: typeof input.text === 'string' ? input.text.slice(0, 500) : '',
    sound: soundKind(input.sound) ? input.sound : 'success',
    seconds: clampNum(input.seconds, 0.05, 3600, 3),
    distance: clampNum(input.distance, 0.05, 100, 1.2),
    repeat: input.repeat !== false,
    enabled: input.enabled !== false,
  };
}

/** Rules コンポーネント全体を整える（不正な項目は落とす）。 */
export function normalizeRules(comp) {
  const items = [];
  for (const raw of (comp && Array.isArray(comp.items) ? comp.items : [])) {
    const item = sanitizeRuleItem(raw);
    if (item) items.push(item);
  }
  return { items };
}

export function defaultRuleItem(trigger = 'touch', action = 'score') {
  return sanitizeRuleItem({ trigger, action });
}
export function defaultRulesComponent() { return { items: [defaultRuleItem()] }; }

/** ルールの読みやすい一文（Inspector の見出し・ログ用）。targetName は対象の名前（無ければ「この物」）。 */
export function describeRule(rule, targetName) {
  const r = sanitizeRuleItem(rule); if (!r) return '';
  const t = ruleTrigger(r.trigger), a = ruleAction(r.action);
  const who = r.target ? '「' + (targetName || r.target) + '」' : 'この物';
  let when = t.name;
  if (r.trigger === 'timer') when = r.seconds + ' 秒経ったら';
  let what = a.name;
  if (r.action === 'score') what = '点が ' + (r.value >= 0 ? '+' : '') + r.value + ' になる';
  else if (r.action === 'hide') what = who + 'が消える';
  else if (r.action === 'show') what = who + 'が出る';
  else if (r.action === 'open') what = who + 'が開く（' + r.value + ' 度回る）';
  else if (r.action === 'sound') { const s = soundKind(r.sound); what = '音「' + (s ? s.name : r.sound) + '」が鳴る'; }
  else if (r.action === 'text') what = who + 'の文字が「' + (r.text || '') + '」になる';
  else if (r.action === 'bar') what = who + 'のバーが ' + (r.value >= 0 ? '+' : '') + r.value + ' 変わる';
  return when + ' → ' + what + (r.repeat ? '' : '（1 回だけ）');
}

/**
 * ルールの実行ランタイム。
 * @param {{onAction:Function}} o onAction({ ownerId, rule, score }) が結果の実行。
 * 使い方:
 *   const eng = new RuleEngine({ onAction });
 *   eng.sync(doc);                 // シーンからルールを集める（start はここで起きる）
 *   eng.update(dt, positions);     // 毎フレーム。positions: Map(id -> [x,y,z]) ワールド位置
 *   eng.contact(aId, bId);         // 物理の接触開始
 *   eng.button(buttonEntityId);    // 画面UIボタンが押された
 */
export class RuleEngine {
  constructor(o = {}) {
    this.onAction = o.onAction || (() => {});
    this.score = 0;
    this.records = []; // { ownerId, rule, fired, timer, touching:Set }
    this._started = false;
  }
  get active() { return this.records.some(r => r.rule.enabled && (r.rule.repeat || !r.fired)); }

  /** シーンデータからルールを集め直す。初めての sync で start のルールが起きる。 */
  sync(doc) {
    const prev = new Map(this.records.map(r => [r.ownerId + '|' + JSON.stringify(r.rule), r]));
    this.records = [];
    for (const e of Object.values((doc && doc.entities) || {})) {
      const comp = e.components && e.components.Rules; if (!comp) continue;
      for (const rule of normalizeRules(comp).items) {
        const old = prev.get(e.id + '|' + JSON.stringify(rule));
        this.records.push(old || { ownerId: e.id, rule, fired: false, timer: 0, touching: new Set() });
      }
    }
    if (!this._started) {
      this._started = true;
      for (const rec of this.records) if (rec.rule.trigger === 'start') this._fire(rec);
    }
  }

  _fire(rec) {
    if (!rec.rule.enabled) return false;
    if (!rec.rule.repeat && rec.fired) return false;
    rec.fired = true;
    if (rec.rule.action === 'score') this.score += rec.rule.value;
    this.onAction({ ownerId: rec.ownerId, rule: rec.rule, score: this.score });
    return true;
  }

  /** 物理の接触開始（a と b が触れた）。どちらかが主語の touch ルールが起きる。 */
  contact(aId, bId) {
    if (!aId || !bId || aId === bId) return;
    for (const rec of this.records) {
      if (rec.rule.trigger !== 'touch') continue;
      if (rec.ownerId === aId || rec.ownerId === bId) this._fire(rec);
    }
  }

  /** 画面UIボタンが押された。主語がそのボタン、または主語がボタンでないルールが起きる。 */
  button(buttonId, doc) {
    for (const rec of this.records) {
      if (rec.rule.trigger !== 'button') continue;
      const owner = doc && doc.entities[rec.ownerId];
      const ownerIsButton = !!(owner && owner.components && owner.components.ScreenUI && owner.components.ScreenUI.kind === 'button');
      if (ownerIsButton && rec.ownerId !== buttonId) continue;
      this._fire(rec);
    }
  }

  /**
   * 毎フレーム: timer を進め、touch の近さ判定をする。
   * positions は Map(id -> [x,y,z])。主語以外の物が distance 以内に入った瞬間に起きる
   * （入ったままでは繰り返さず、一度離れてからまた入ると起きる）。
   */
  update(dt, positions, doc) {
    const step = typeof dt === 'number' && isFinite(dt) && dt > 0 ? Math.min(dt, 1) : 0;
    for (const rec of this.records) {
      const rule = rec.rule;
      if (!rule.enabled) continue;
      if (rule.trigger === 'timer') {
        if (!rule.repeat && rec.fired) continue;
        rec.timer += step;
        if (rec.timer >= rule.seconds) { rec.timer = rule.repeat ? rec.timer - rule.seconds : rec.timer; this._fire(rec); }
      } else if (rule.trigger === 'touch' && positions) {
        const p = positions.get(rec.ownerId); if (!p) continue;
        const near = new Set();
        const related = id => { if (!doc) return false; for (let x = doc.entities[id]; x; x = x.parent ? doc.entities[x.parent] : null) if (x.parent === rec.ownerId) return true; for (let x = doc.entities[rec.ownerId]; x; x = x.parent ? doc.entities[x.parent] : null) if (x.parent === id) return true; return false; };
        for (const [id, q] of positions) {
          if (id === rec.ownerId || related(id)) continue;
          const dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2];
          if (dx * dx + dy * dy + dz * dz <= rule.distance * rule.distance) near.add(id);
        }
        let entered = false;
        for (const id of near) if (!rec.touching.has(id)) entered = true;
        rec.touching = near;
        if (entered) this._fire(rec);
      }
    }
  }

  reset() { this.records = []; this.score = 0; this._started = false; }
}
