/*
 * QR コード生成（自前実装・外部参照なし）。
 * 対応範囲（正直な制限）:
 *   - バイトモード（UTF-8）/ 誤り訂正レベル M / バージョン 1〜10（最大 213 バイト）
 *   - それより長い文字列は黙って切り捨てず QrTooLongError を投げる。
 *     遊べるリンク全体を入れる用途ではなく、公開済み URL のような短いリンク用。
 * 仕様は QR Code 2005 (ISO/IEC 18004) の通常手順:
 *   ビット列 → Reed-Solomon 誤り訂正 → インターリーブ → 配置 → マスク評価。
 * DOM に依存しない（SVG 文字列を返すだけ）。Node でテストできる。
 */

/* バージョン 1〜10 / EC レベル M: [ECコードワード数/ブロック, [[ブロック数, データCW数], ...]] */
const EC_TABLE_M = [
  null,
  [10, [[1, 16]]],
  [16, [[1, 28]]],
  [26, [[1, 44]]],
  [18, [[2, 32]]],
  [24, [[2, 43]]],
  [16, [[4, 27]]],
  [18, [[4, 31]]],
  [22, [[2, 38], [2, 39]]],
  [22, [[3, 36], [2, 37]]],
  [26, [[4, 43], [1, 44]]]
];
const ALIGNMENT_CENTERS = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const REMAINDER_BITS = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0];
export const QR_MAX_VERSION = 10;

export class QrTooLongError extends Error {
  constructor(bytes, maxBytes) {
    super('QR に入る長さを超えています（' + bytes + ' バイト / 上限 ' + maxBytes + ' バイト）。公開先の短い URL を使うか、リンクをコピーして渡してください。');
    this.name = 'QrTooLongError'; this.bytes = bytes; this.maxBytes = maxBytes;
  }
}

function dataCodewords(version) {
  return EC_TABLE_M[version][1].reduce((n, [count, len]) => n + count * len, 0);
}
/** そのバージョンでバイトモードに入る最大バイト数。 */
export function qrCapacityBytes(version = QR_MAX_VERSION) {
  const lenBits = version <= 9 ? 8 : 16;
  return Math.floor((dataCodewords(version) * 8 - 4 - lenBits) / 8);
}

/* ---- GF(256)（原始多項式 x^8+x^4+x^3+x^2+1 = 0x11d） ---- */
const GF_EXP = new Uint8Array(512), GF_LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { GF_EXP[i] = x; GF_LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
const gfMul = (a, b) => (a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0);

/** Reed-Solomon 生成多項式の係数（最高次を除く）。 */
function rsDivisor(degree) {
  const result = new Array(degree).fill(0); result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return result;
}
function rsRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift(); result.push(0);
    for (let i = 0; i < divisor.length; i++) result[i] ^= gfMul(divisor[i], factor);
  }
  return result;
}

/* ---- ビット列 ---- */
class BitBuffer {
  constructor() { this.bits = []; }
  push(value, length) { for (let i = length - 1; i >= 0; i--) this.bits.push((value >>> i) & 1); }
  get length() { return this.bits.length; }
  toBytes() {
    const out = [];
    for (let i = 0; i < this.bits.length; i += 8) {
      let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | (this.bits[i + j] || 0);
      out.push(b);
    }
    return out;
  }
}

function encodeDataCodewords(bytes, version) {
  const capacityBits = dataCodewords(version) * 8;
  const bb = new BitBuffer();
  bb.push(0x4, 4);                                  // バイトモード
  bb.push(bytes.length, version <= 9 ? 8 : 16);     // 文字数（バイト数）
  for (const b of bytes) bb.push(b, 8);
  bb.push(0, Math.min(4, capacityBits - bb.length)); // 終端
  while (bb.length % 8) bb.push(0, 1);
  const out = bb.toBytes();
  for (let pad = 0xec; out.length < dataCodewords(version); pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

function interleaveWithEc(data, version) {
  const [ecLen, groups] = EC_TABLE_M[version];
  const divisor = rsDivisor(ecLen), blocks = [];
  let offset = 0;
  for (const [count, len] of groups) for (let i = 0; i < count; i++) {
    const block = data.slice(offset, offset + len); offset += len;
    blocks.push({ data: block, ec: rsRemainder(block, divisor) });
  }
  const out = [], maxData = Math.max(...blocks.map(b => b.data.length));
  for (let i = 0; i < maxData; i++) for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
  for (let i = 0; i < ecLen; i++) for (const b of blocks) out.push(b.ec[i]);
  return out;
}

/* ---- モジュール配置 ---- */
function blankMatrix(version) {
  const size = version * 4 + 17;
  return {
    size,
    modules: Array.from({ length: size }, () => new Array(size).fill(false)),
    isFunction: Array.from({ length: size }, () => new Array(size).fill(false))
  };
}
function setFunction(m, x, y, dark) {
  if (x < 0 || y < 0 || x >= m.size || y >= m.size) return;
  m.modules[y][x] = !!dark; m.isFunction[y][x] = true;
}
function drawFunctionPatterns(m, version) {
  const size = m.size;
  // タイミングパターン
  for (let i = 0; i < size; i++) {
    setFunction(m, 6, i, i % 2 === 0);
    setFunction(m, i, 6, i % 2 === 0);
  }
  // ファインダーパターン（左上・右上・左下）
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      setFunction(m, cx + dx, cy + dy, dist !== 2 && dist !== 4);
    }
  };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  // アライメントパターン
  const centers = ALIGNMENT_CENTERS[version];
  for (const cy of centers) for (const cx of centers) {
    const overlapsFinder = (cx <= 8 && cy <= 8) || (cx >= size - 9 && cy <= 8) || (cx <= 8 && cy >= size - 9);
    if (overlapsFinder) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++)
      setFunction(m, cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  // 形式情報の予約（後で drawFormatBits が書く）。ダークモジュールもここ。
  for (let i = 0; i < 6; i++) { setFunction(m, 8, i, false); setFunction(m, i, 8, false); }
  setFunction(m, 8, 7, false); setFunction(m, 8, 8, false); setFunction(m, 7, 8, false);
  for (let i = 0; i < 8; i++) { setFunction(m, size - 1 - i, 8, false); setFunction(m, 8, size - 1 - i, false); }
  setFunction(m, 8, size - 8, true); // 常に黒
  // バージョン情報（v7 以上）
  if (version >= 7) for (let i = 0; i < 18; i++) {
    setFunction(m, size - 11 + (i % 3), Math.floor(i / 3), false);
    setFunction(m, Math.floor(i / 3), size - 11 + (i % 3), false);
  }
}
function drawVersionBits(m, version) {
  if (version < 7) return;
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  const bits = (version << 12) | rem;
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) !== 0;
    setFunction(m, m.size - 11 + (i % 3), Math.floor(i / 3), dark);
    setFunction(m, Math.floor(i / 3), m.size - 11 + (i % 3), dark);
  }
}
function formatBitsValue(mask) {
  const data = (0b00 << 3) | mask; // EC レベル M の指示子は 00
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}
function drawFormatBits(m, mask) {
  const bits = formatBitsValue(mask), size = m.size;
  const get = i => ((bits >>> i) & 1) !== 0;
  for (let i = 0; i <= 5; i++) setFunction(m, 8, i, get(i));
  setFunction(m, 8, 7, get(6)); setFunction(m, 8, 8, get(7)); setFunction(m, 7, 8, get(8));
  for (let i = 9; i < 15; i++) setFunction(m, 14 - i, 8, get(i));
  for (let i = 0; i < 8; i++) setFunction(m, size - 1 - i, 8, get(i));
  for (let i = 8; i < 15; i++) setFunction(m, 8, size - 15 + i, get(i));
  setFunction(m, 8, size - 8, true);
}
const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0
];
function placeData(m, codewords, version) {
  const bits = [];
  for (const b of codewords) for (let i = 7; i >= 0; i--) bits.push((b >>> i) & 1);
  for (let i = 0; i < REMAINDER_BITS[version]; i++) bits.push(0);
  let idx = 0;
  for (let right = m.size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // 縦タイミング列を飛ばす
    for (let vert = 0; vert < m.size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? m.size - 1 - vert : vert;
        if (!m.isFunction[y][x]) {
          m.modules[y][x] = idx < bits.length ? bits[idx] === 1 : false;
          idx++;
        }
      }
    }
  }
  return idx;
}
function applyMask(m, mask) {
  for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++)
    if (!m.isFunction[y][x] && MASKS[mask](x, y)) m.modules[y][x] = !m.modules[y][x];
}
/** マスク評価（仕様の4規則。N1=3, N2=3, N3=40, N4=10）。 */
function penaltyScore(modules) {
  const size = modules.length;
  let score = 0, dark = 0;
  const runPenalty = line => {
    let s = 0, runColor = line[0], runLen = 1;
    for (let i = 1; i <= line.length; i++) {
      if (i < line.length && line[i] === runColor) runLen++;
      else { if (runLen >= 5) s += 3 + (runLen - 5); if (i < line.length) { runColor = line[i]; runLen = 1; } }
    }
    const text = line.map(v => (v ? '1' : '0')).join('');
    for (const pat of ['10111010000', '00001011101']) {
      let at = text.indexOf(pat);
      while (at >= 0) { s += 40; at = text.indexOf(pat, at + 1); }
    }
    return s;
  };
  for (let y = 0; y < size; y++) {
    score += runPenalty(modules[y]);
    score += runPenalty(modules.map(row => row[y]));
    for (let x = 0; x < size; x++) {
      if (modules[y][x]) dark++;
      if (x + 1 < size && y + 1 < size && modules[y][x] === modules[y][x + 1] && modules[y][x] === modules[y + 1][x] && modules[y][x] === modules[y + 1][x + 1]) score += 3;
    }
  }
  const total = size * size;
  const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
  if (k > 0) score += k * 10;
  return score;
}

/**
 * 文字列を QR モジュール行列にする。
 * 戻り値 { version, size, mask, modules: boolean[][] }（modules[y][x]、true=黒）。
 * 静粛帯（余白）は含まない。描画側で 4 モジュール分の余白を付けること。
 */
export function qrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text));
  let version = 0;
  for (let v = 1; v <= QR_MAX_VERSION; v++) if (bytes.length <= qrCapacityBytes(v)) { version = v; break; }
  if (!version) throw new QrTooLongError(bytes.length, qrCapacityBytes(QR_MAX_VERSION));
  const codewords = interleaveWithEc(encodeDataCodewords(bytes, version), version);
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const m = blankMatrix(version);
    drawFunctionPatterns(m, version);
    placeData(m, codewords, version);
    applyMask(m, mask);
    drawFormatBits(m, mask);
    drawVersionBits(m, version);
    const score = penaltyScore(m.modules);
    if (!best || score < best.score) best = { version, size: m.size, mask, modules: m.modules, score };
  }
  return { version: best.version, size: best.size, mask: best.mask, modules: best.modules };
}

/** QR を SVG 文字列にする（余白 margin モジュール込み）。外部参照なし。 */
export function qrSvg(text, { margin = 4, fg = '#000000', bg = '#ffffff' } = {}) {
  const { size, modules } = qrMatrix(text);
  const dim = size + margin * 2;
  let path = '';
  for (let y = 0; y < size; y++) {
    let x = 0;
    while (x < size) {
      if (!modules[y][x]) { x++; continue; }
      let run = 1; while (x + run < size && modules[y][x + run]) run++;
      path += 'M' + (x + margin) + ' ' + (y + margin) + 'h' + run + 'v1h-' + run + 'z';
      x += run;
    }
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + dim + ' ' + dim + '" role="img" aria-label="QRコード">'
    + '<rect width="' + dim + '" height="' + dim + '" fill="' + bg + '"/>'
    + '<path d="' + path + '" fill="' + fg + '"/></svg>';
}

/** QR を canvas に描く（ブラウザ用）。canvas は呼び出し側が用意する。 */
export function drawQrToCanvas(canvas, text, { scale = 8, margin = 4, fg = '#000000', bg = '#ffffff' } = {}) {
  const { size, modules } = qrMatrix(text);
  const dim = (size + margin * 2) * scale;
  canvas.width = dim; canvas.height = dim;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, dim, dim);
  ctx.fillStyle = fg;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++)
    if (modules[y][x]) ctx.fillRect((x + margin) * scale, (y + margin) * scale, scale, scale);
  return canvas;
}
