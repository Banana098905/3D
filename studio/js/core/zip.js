/*
 * 最小 ZIP 実装。書き込みは「無圧縮(store)」、読み込みは store と deflate（DecompressionStream）に対応。
 * 制限: ZIP64（4GB 超 / 65535 ファイル超）、暗号化、マルチディスクは非対応。
 */
const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = TABLE[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

const enc = new TextEncoder(), dec = new TextDecoder('utf-8');
function dosDateTime(d = new Date()) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

export class ZipWriter {
  constructor() { this.parts = []; this.entries = []; this.offset = 0; this.dt = dosDateTime(); }
  /** data: string | Uint8Array | ArrayBuffer | Blob */
  async add(path, data) {
    let u8;
    if (typeof data === 'string') u8 = enc.encode(data);
    else if (data instanceof Uint8Array) u8 = data;
    else if (data instanceof ArrayBuffer) u8 = new Uint8Array(data);
    else if (typeof Blob !== 'undefined' && data instanceof Blob) u8 = new Uint8Array(await data.arrayBuffer());
    else throw new TypeError('ZipWriter.add: 未対応のデータ型: ' + path);
    const name = enc.encode(path.replace(/\\/g, '/').replace(/^\/+/, '')), crc = crc32(u8);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, this.dt.time, true); h.setUint16(12, this.dt.date, true); h.setUint32(14, crc, true);
    h.setUint32(18, u8.length, true); h.setUint32(22, u8.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    this.parts.push(h.buffer, name, u8);
    this.entries.push({ name, crc, size: u8.length, offset: this.offset });
    this.offset += 30 + name.length + u8.length;
    if (this.entries.length >= 65535) throw new Error('ZIP のファイル数が上限(65535)を超えました。');
  }
  finish() {
    const start = this.offset; let size = 0;
    for (const e of this.entries) {
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, this.dt.time, true); c.setUint16(14, this.dt.date, true); c.setUint32(16, e.crc, true); c.setUint32(20, e.size, true); c.setUint32(24, e.size, true);
      c.setUint16(28, e.name.length, true); c.setUint32(42, e.offset, true);
      this.parts.push(c.buffer, e.name); size += 46 + e.name.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, this.entries.length, true); end.setUint16(10, this.entries.length, true); end.setUint32(12, size, true); end.setUint32(16, start, true);
    this.parts.push(end.buffer);
    return new Blob(this.parts, { type: 'application/zip' });
  }
}

export async function readZip(buffer) {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('ZIP として読めません（終端レコードが見つかりません）。');
  const count = dv.getUint16(eocd + 10, true), cdOffset = dv.getUint32(eocd + 16, true);
  if (count === 0xFFFF || cdOffset === 0xFFFFFFFF) throw new Error('ZIP64 は未対応です。');
  const files = new Map(); let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('ZIP の中央ディレクトリが壊れています。');
    const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), size = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    if (flags & 1) throw new Error('暗号化された ZIP は未対応です: ' + name);
    files.set(name, { name, method, csize, size, off });
    p += 46 + nlen + elen + clen;
  }
  async function get(name) {
    const e = files.get(name); if (!e) return null;
    const nlen = dv.getUint16(e.off + 26, true), elen = dv.getUint16(e.off + 28, true), start = e.off + 30 + nlen + elen, raw = u8.subarray(start, start + e.csize);
    if (e.method === 0) return raw;
    if (e.method === 8) {
      if (typeof DecompressionStream === 'undefined') throw new Error('このブラウザは DecompressionStream 非対応のため圧縮 ZIP を展開できません: ' + name);
      const ds = new DecompressionStream('deflate-raw'), w = ds.writable.getWriter(); w.write(raw); w.close();
      return new Uint8Array(await new Response(ds.readable).arrayBuffer());
    }
    throw new Error('未対応の圧縮方式(' + e.method + '): ' + name);
  }
  return { names: Array.from(files.keys()), has: n => files.has(n), get, async text(name) { const d = await get(name); return d ? dec.decode(d) : null; } };
}
