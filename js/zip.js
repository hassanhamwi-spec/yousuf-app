// zip بسيط لنسخة الصور: كتابة بدون ضغط (الصور JPEG مضغوطة أصلاً)، وقراءة stored وdeflate
// (حتى نسخة الصور من تطبيق الأندرويد تنفتح هون). بدون مكتبات.
import { crc32, LedgerException, AttachmentRules } from './core.js';

const te = new TextEncoder(), td = new TextDecoder();

export function zipStore(entries) { // entries: [{name, data: Uint8Array}]
  const parts = [], central = [];
  let off = 0;
  for (const e of entries) {
    const name = te.encode(e.name), crc = crc32(e.data), size = e.data.length;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint32(14, crc, true); h.setUint32(18, size, true); h.setUint32(22, size, true); h.setUint16(26, name.length, true);
    parts.push(new Uint8Array(h.buffer), name, e.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint32(16, crc, true); c.setUint32(20, size, true); c.setUint32(24, size, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), name);
    off += 30 + name.length + size;
  }
  const csize = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, csize, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}

async function inflateRaw(data) {
  if (typeof DecompressionStream === 'undefined') throw new LedgerException('الجهاز ما بيدعم فك ضغط هالملف');
  const s = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

/**
 * يقرا كل الملفات المسموحة من zip (كل شي أو لا شي: أي خلل = خطأ وما بيرجع ولا صورة).
 * allowed: Map اسم ← الحجم المسجّل. بيرجع {files: [{name,data}], mismatch}.
 */
export async function unzipAllowed(buf, allowed) {
  const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (u8.length > AttachmentRules.MAX_ZIP_TOTAL) throw new LedgerException('ملف الصور أكبر من الحد المسموح');
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new LedgerException('ملف الصور تالف أو مو zip؛ ما رجعت ولا صورة');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  if (count === 0) throw new LedgerException('الملف مو نسخة صور (zip)؛ ما رجعت ولا صورة');
  if (count > AttachmentRules.MAX_ZIP_ENTRIES) throw new LedgerException('الملف فيه ملفات كتير، مو نسخة صور');
  const files = []; let mismatch = 0, grand = 0;
  try {
    for (let k = 0; k < count; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('cd');
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), loff = dv.getUint32(p + 42, true);
      const name = td.decode(u8.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + xlen + clen;
      if (name.endsWith('/') || !allowed.has(name) || !AttachmentRules.isSafeName(name) || files.some((f) => f.name === name)) continue;
      if (usize > AttachmentRules.MAX_BYTES) throw new LedgerException('صورة كبيرة أكتر من اللزوم داخل الملف');
      if (dv.getUint32(loff, true) !== 0x04034b50) throw new Error('lh');
      const start = loff + 30 + dv.getUint16(loff + 26, true) + dv.getUint16(loff + 28, true);
      const raw = u8.subarray(start, start + csize);
      if (raw.length !== csize) throw new Error('short');
      const data = method === 0 ? raw.slice() : method === 8 ? await inflateRaw(raw) : null;
      if (!data) throw new Error('method');
      grand += data.length;
      if (data.length > AttachmentRules.MAX_BYTES) throw new LedgerException('صورة كبيرة أكتر من اللزوم داخل الملف');
      if (grand > AttachmentRules.MAX_ZIP_TOTAL) throw new LedgerException('مجموع الصور بالملف أكبر من الحد المسموح');
      if (data.length === 0) continue;
      const exp = allowed.get(name);
      if (exp >= 0 && data.length !== exp) { mismatch++; continue; }
      files.push({ name, data });
    }
  } catch (e) {
    if (e instanceof LedgerException) throw e;
    throw new LedgerException('ملف الصور تالف أو مو zip؛ ما رجعت ولا صورة');
  }
  return { files, mismatch };
}
