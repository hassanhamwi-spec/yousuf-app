// نواة الحسابات لنسخة الآيفون (ويب). نقل حرفي لمنطق core/ بالكوتلن، بنفس صيغة الدفتر (Y1/Y2)،
// حتى ملف النسخة الاحتياطية من تطبيق الأندرويد ينفتح هون بنفس الأرصدة ونفس البصمة، والعكس.
// المبالغ BigInt بأصغر وحدة (ما في أعداد عشرية عائمة أبداً)، وأي تجاوز لحدود Long بيرمي خطأ متل الكوتلن.

// ============================================================ أخطاء
export class LedgerException extends Error { constructor(m) { super(m); this.name = 'LedgerException'; } }
export class CorruptJournalException extends Error { constructor(m) { super(m); this.name = 'CorruptJournalException'; } }
/** مقابل ArithmeticException بالكوتلن (فيضان Long). */
export class OverflowError extends Error { constructor(m = 'overflow') { super(m); this.name = 'OverflowError'; } }

const LMIN = -(2n ** 63n), LMAX = 2n ** 63n - 1n;
const IMIN = -(2 ** 31), IMAX = 2 ** 31 - 1;
function exact(v) { if (v < LMIN || v > LMAX) throw new OverflowError(); return v; }
export const SafeMath = {
  sum(xs) { let t = 0n; for (const x of xs) t = exact(t + x); return t; },
  add(a, b) { return exact(a + b); },
};

/** مثل toIntOrNull بالكوتلن (أرقام إنجليزية، إشارة اختيارية، حدود Int). */
export function toIntOrNull(s) {
  if (typeof s !== 'string' || !/^[+-]?[0-9]+$/.test(s)) return null;
  const n = Number(s);
  return n < IMIN || n > IMAX ? null : n;
}
export function toLongOrNull(s) {
  if (typeof s !== 'string' || !/^[+-]?[0-9]+$/.test(s)) return null;
  const v = BigInt(s);
  return v < LMIN || v > LMAX ? null : v;
}

// ============================================================ عشري (لأسعار الصرف) = BigDecimal مبسّط
const P10 = (n) => 10n ** BigInt(n);
export class Dec {
  constructor(u, s) { this.u = u; this.s = s; }
  static parse(str) {
    const m = /^([+-]?)(?:([0-9]+)(?:\.([0-9]*))?|\.([0-9]+))(?:[eE]([+-]?[0-9]+))?$/.exec(str);
    if (!m) return null;
    const intp = m[2] ?? '', frac = m[3] ?? m[4] ?? '';
    const exp = m[5] ? Number(m[5]) : 0;
    let u = BigInt((intp + frac) || '0');
    if (m[1] === '-') u = -u;
    return new Dec(u, frac.length - exp);
  }
  signum() { return this.u > 0n ? 1 : this.u < 0n ? -1 : 0; }
  compareTo(o) {
    const s = Math.max(this.s, o.s);
    const a = this.u * P10(s - this.s), b = o.u * P10(s - o.s);
    return a < b ? -1 : a > b ? 1 : 0;
  }
  strip() {
    if (this.u === 0n) return new Dec(0n, 0);
    let u = this.u, s = this.s;
    while (u % 10n === 0n) { u /= 10n; s--; }
    return new Dec(u, s);
  }
  plain() {
    if (this.s <= 0) return (this.u * P10(-this.s)).toString();
    const neg = this.u < 0n;
    let d = (neg ? -this.u : this.u).toString().padStart(this.s + 1, '0');
    const r = d.slice(0, d.length - this.s) + '.' + d.slice(d.length - this.s);
    return (neg ? '-' : '') + r;
  }
  /** المساواة البنيوية (مثل equals بـ BigDecimal: حسّاسة للـscale). */
  same(o) { return this.u === o.u && this.s === o.s; }
}
const ONE = new Dec(1n, 0);

/** قسمة بتقريب HALF_UP (النصف بيبعد عن الصفر) متل BigDecimal. */
function divHalfUp(n, d) {
  const neg = (n < 0n) !== (d < 0n);
  const an = n < 0n ? -n : n, ad = d < 0n ? -d : d;
  const q = (2n * an + ad) / (2n * ad);
  return neg ? -q : q;
}

// ============================================================ العملات
const NAMES = { USD: 'دولار', SYP: 'ليرة جديدة', EUR: 'يورو', TRY: 'ليرة تركية', LBP: 'ليرة لبنانية' };
export class Currency {
  constructor(code, decimals) {
    if (!/^[A-Z]{3}$/.test(code)) throw new RangeError('رمز العملة لازم 3 أحرف إنجليزية كبيرة');
    if (!(decimals >= 0 && decimals <= 4)) throw new RangeError('عدد المنازل العشرية لازم بين 0 و4');
    this.code = code; this.decimals = decimals;
  }
  get key() { return `${this.code}:${this.decimals}`; }
  get isUsd() { return this.code === 'USD'; }
  get arabicName() { return NAMES[this.code] ?? this.code; }
  equals(o) { return !!o && o.code === this.code && o.decimals === this.decimals; }
  static parse(key) {
    const p = key.split(':');
    if (p.length !== 2) throw new LedgerException(`عملة غير مفهومة: ${key}`);
    const d = toIntOrNull(p[1]);
    if (d === null) throw new LedgerException(`عملة غير مفهومة: ${key}`);
    try { return new Currency(p[0], d); } catch (e) { throw new LedgerException(`عملة غير مفهومة: ${key}`); }
  }
}
Currency.USD = new Currency('USD', 2);
Currency.SYP = new Currency('SYP', 2);
Currency.EUR = new Currency('EUR', 2);
Currency.TRY = new Currency('TRY', 2);
Currency.LBP = new Currency('LBP', 0);

export const Fx = {
  parseRate(text) {
    const t = Fmt.normalizeNumber(text);
    const r = Dec.parse(t);
    if (!r) throw new LedgerException(`سعر الصرف غير مفهوم: ${text}`);
    if (r.signum() <= 0) throw new LedgerException('سعر الصرف لازم يكون أكبر من صفر');
    if (r.s > 8) throw new LedgerException('سعر الصرف: 8 منازل عشرية كحد أقصى');
    return r;
  },
  rateStr(r) { return r.strip().plain(); },
  requireRate(cur, r) { checkRate(cur, r); },
  toUsdMinor(amount, cur, r) {
    checkRate(cur, r);
    if (cur.isUsd) return amount;
    let n = amount * 100n, d = P10(cur.decimals) * r.u;
    if (r.s >= 0) n *= P10(r.s); else d *= P10(-r.s);
    const q = divHalfUp(n, d);
    if (q < LMIN || q > LMAX) throw new LedgerException('المبلغ كبير جداً');
    return q;
  },
  fromUsdMinor(usd, cur, r) {
    checkRate(cur, r);
    if (cur.isUsd) return usd;
    let n = usd * r.u * P10(cur.decimals), d = 100n;
    if (r.s >= 0) d *= P10(r.s); else n *= P10(-r.s);
    const q = divHalfUp(n, d);
    if (q < LMIN || q > LMAX) throw new LedgerException('المبلغ كبير جداً');
    return q;
  },
};
function checkRate(cur, r) {
  if (r.signum() <= 0) throw new LedgerException('سعر الصرف لازم يكون أكبر من صفر');
  if (cur.isUsd && r.compareTo(ONE) !== 0) throw new LedgerException('سعر صرف الدولار لازم يكون 1');
}

// ============================================================ الأرقام كما يكتبها المستخدم
function mapDigits(s, dropSeps) {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (c >= 0x660 && c <= 0x669) out += String(c - 0x660);
    else if (c >= 0x6F0 && c <= 0x6F9) out += String(c - 0x6F0);
    else if (ch === '٫') out += '.';
    else if (dropSeps && (ch === '٬' || ch === ',' || ch === ' ' || ch === ' ')) { /* فاصل آلاف */ }
    else out += ch;
  }
  return out;
}
// trim() بالكوتلن بيشيل أي محرف فراغ (isWhitespace)؛ هون نفس الشي تقريباً.
const ktTrim = (s) => s.replace(/^[\s\u0085\u001c-\u001f]+|[\s\u0085\u001c-\u001f]+$/g, '');

export const Fmt = {
  normalizeNumber(text) {
    const t = ktTrim(text);
    if (/[٬,  ]/.test(t)) {
      const d = mapDigits(t, false);
      if (!/^[0-9]{1,3}([  ٬,][0-9]{3})+(\.[0-9]+)?$/.test(d)) {
        throw new LedgerException(`الرقم «${text}» فيه فراغ أو فاصل بغير مكانه. اكتبه متل 1500 أو 1 500`);
      }
    }
    return Fmt.normalizeDigits(t);
  },
  normalizeDigits(s) { return mapDigits(ktTrim(s), true); },
  parseMinor(text, decimals) {
    const t = Fmt.normalizeNumber(text);
    if (!/^[0-9]+(\.[0-9]+)?$/.test(t)) throw new LedgerException(`مبلغ غير مفهوم: ${text}`);
    const [i, f = ''] = t.split('.');
    if (f.length > decimals) throw new LedgerException(`المبلغ فيه منازل أكثر من المسموح (${decimals})`);
    const v = BigInt(i + f.padEnd(decimals, '0'));
    if (v > LMAX) throw new LedgerException('المبلغ كبير جداً');
    if (v <= 0n) throw new LedgerException('المبلغ لازم يكون أكبر من صفر');
    return v;
  },
};

// ============================================================ الوقت (Instant)
export class Instant {
  constructor(sec, nanos, str) { this.sec = sec; this.nanos = nanos; this.str = str; }
  static parse(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?Z$/.exec(s);
    if (!m) return null;
    const [Y, Mo, D, h, mi, se = '0'] = m.slice(1, 7).map(Number);
    if (Mo < 1 || Mo > 12 || D < 1 || h > 23 || mi > 59 || se > 59) return null;
    const ms = Date.UTC(Y, Mo - 1, D, h, mi, se);
    if (new Date(ms).getUTCDate() !== D) return null;
    const nanos = m[7] ? Number(m[7].padEnd(9, '0')) : 0;
    return new Instant(Math.floor(ms / 1000), nanos, s);
  }
  static ofEpochMilli(ms) {
    const sec = Math.floor(ms / 1000), nanos = (ms - sec * 1000) * 1e6;
    let iso = new Date(sec * 1000).toISOString().slice(0, 19);
    if (nanos) iso += '.' + String(nanos / 1e6).padStart(3, '0');
    return new Instant(sec, nanos, iso + 'Z');
  }
  get epochMs() { return this.sec * 1000 + Math.floor(this.nanos / 1e6); }
  cmp(o) { return this.sec !== o.sec ? (this.sec < o.sec ? -1 : 1) : this.nanos === o.nanos ? 0 : this.nanos < o.nanos ? -1 : 1; }
  isAfter(o) { return this.cmp(o) > 0; }
  isBefore(o) { return this.cmp(o) < 0; }
  toString() { return this.str; }
}

// ============================================================ SHA-256 و CRC32 (متزامنين، بدون مكتبات)
const enc = new TextEncoder();
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
export function sha256Hex(bytes) {
  const l = bytes.length, nb = ((l + 9 + 63) >> 6) << 6;
  const m = new Uint8Array(nb); m.set(bytes); m[l] = 0x80;
  const bits = l * 8;
  const dv = new DataView(m.buffer);
  dv.setUint32(nb - 4, bits >>> 0); dv.setUint32(nb - 8, Math.floor(bits / 2 ** 32));
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  const r = (x, n) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < nb; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = r(W[i - 15], 7) ^ r(W[i - 15], 18) ^ (W[i - 15] >>> 3), s1 = r(W[i - 2], 17) ^ r(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
      const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  return Array.from(H, (x) => x.toString(16).padStart(8, '0')).join('');
}
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(bytes) { let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC_T[(c ^ bytes[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

// ============================================================ السجل: أحداث وسلسلة بصمات
export const Chain = {
  GENESIS: '0'.repeat(64),
  next(prev, body) {
    const a = enc.encode(prev), b = enc.encode(body);
    const all = new Uint8Array(a.length + 1 + b.length); all.set(a); all[a.length] = 10; all.set(b, a.length + 1);
    return sha256Hex(all);
  },
  short(head) { return head.slice(0, 12).toUpperCase().match(/.{1,4}/g).join('-'); },
};

const esc = (s) => s.replaceAll('%', '%25').replaceAll('|', '%7C').replaceAll('\n', '%0A').replaceAll('\r', '%0D');
const unesc = (s) => s.replaceAll('%0D', '\r').replaceAll('%0A', '\n').replaceAll('%7C', '|').replaceAll('%25', '%');
const crcHex = (s) => crc32(enc.encode(s)).toString(16);

export class Event {
  constructor(time, op, args = []) { this.time = time; this.op = op; this.args = args; }
  arg(i) { return this.args[i] ?? ''; }
  static body(v, e, seq) { return [v, String(seq), e.time.toString(), e.op, ...e.args].map(esc).join('|'); }
  /** الصيغة القديمة Y1 (للاختبارات بس). */
  static encode(e, seq) { const b = Event.body('Y1', e, seq); return b + '|#' + crcHex(b); }
  static encodeChained(e, seq, prev) {
    const body = Event.body('Y2', e, seq);
    const head = Chain.next(prev, body);
    const withHash = `${body}|@${head}`;
    return { line: withHash + '|#' + crcHex(withHash), head };
  }
  static decode(line) {
    if (!line || !line.trim()) return null;
    const cut = line.lastIndexOf('|#');
    if (cut < 0) return null;
    const signed = line.slice(0, cut);
    if (line.slice(cut + 2) !== crcHex(signed)) return null;
    let body = signed, hash = null;
    if (signed.startsWith('Y2|')) {
      const h = signed.lastIndexOf('|@');
      if (h < 0) return null;
      hash = signed.slice(h + 2);
      if (!/^[0-9a-f]{64}$/.test(hash)) return null;
      body = signed.slice(0, h);
    } else if (!signed.startsWith('Y1|')) return null;
    const p = body.split('|').map(unesc);
    if (p.length < 4) return null;
    const n = toIntOrNull(p[1]);
    if (n === null || n < 1) return null;
    const t = Instant.parse(p[2]);
    if (!t) return null;
    return { seq: n, event: new Event(t, p[3], p.slice(4)), body, hash };
  }
}
Object.assign(Event, { CLIENT: 'CLIENT', FILE: 'FILE', DECL: 'DECL', MOVE: 'MOVE', REV: 'REV', ISSUE: 'ISSUE', STATUS: 'STATUS', CLIENT_EDIT: 'CLIENT_EDIT', ATTACH: 'ATTACH' });

// ============================================================ الأنواع
function enumOf(list) { const byCode = (c) => list.find((x) => x.code === c) ?? null; list.forEach((x, i) => { x.ordinal = i; }); return { entries: list, byCode }; }
export const Kind = enumOf([
  { name: 'DEPOSIT', code: 'DEP', sign: 1, charge: false, label: 'دفعة أمانة' },
  { name: 'EXPENSE', code: 'EXP', sign: -1, charge: true, label: 'مصروف مدفوع عن العميل' },
  { name: 'FEE', code: 'FEE', sign: -1, charge: true, label: 'أتعاب' },
  { name: 'STORAGE', code: 'STO', sign: -1, charge: true, label: 'غرامات مكوث' },
  { name: 'CUSTOMS', code: 'CUS', sign: -1, charge: true, label: 'إيصال جمرك' },
  { name: 'TRANSPORT', code: 'TRN', sign: -1, charge: true, label: 'أجور مناقلة' },
  { name: 'DISCOUNT', code: 'DIS', sign: 1, charge: true, label: 'حسم' },
  { name: 'SETTLE_IN', code: 'SIN', sign: 1, charge: false, label: 'تسوية: قبض من العميل' },
  { name: 'SETTLE_OUT', code: 'SOUT', sign: -1, charge: false, label: 'تسوية: دفع للعميل' },
]);
for (const k of Kind.entries) Kind[k.name] = k;

export const DeclStatus = enumOf([
  { name: 'DRAFT', code: 'DRAFT', label: 'مسوّدة' },
  { name: 'SUBMITTED', code: 'SUB', label: 'مقدّم' },
  { name: 'PAID', code: 'PAID', label: 'مسدَّد' },
  { name: 'RELEASED', code: 'OUT', label: 'خرج' },
]);
for (const k of DeclStatus.entries) DeclStatus[k.name] = k;

export const DocType = enumOf([
  { name: 'INVOICE', code: 'INV', defaultPrefix: 'INV', label: 'فاتورة' },
  { name: 'RECEIPT', code: 'RCV', defaultPrefix: 'RCV', label: 'سند قبض' },
  { name: 'CREDIT_NOTE', code: 'CRN', defaultPrefix: 'CRN', label: 'إشعار دائن' },
  { name: 'RECEIPT_CANCEL', code: 'RCX', defaultPrefix: 'RCX', label: 'إلغاء سند قبض' },
]);
for (const k of DocType.entries) DocType[k.name] = k;

export class NumberingConfig {
  constructor(deviceCode = '', pad = 5, prefixes = null) {
    this.deviceCode = deviceCode; this.pad = pad;
    this.prefixes = prefixes ?? Object.fromEntries(DocType.entries.map((t) => [t.code, t.defaultPrefix]));
    if (!/^[A-Z0-9]{0,3}$/.test(deviceCode)) throw new RangeError('رمز الجهاز: حتى 3 أحرف إنجليزية كبيرة أو أرقام');
    if (!(pad >= 1 && pad <= 9)) throw new RangeError('pad');
    const ps = DocType.entries.map((t) => this.prefixes[t.code] ?? t.defaultPrefix);
    if (!ps.every((p) => /^[A-Z][A-Z0-9]{0,5}$/.test(p))) throw new RangeError('البادئة: من 1 لـ6 أحرف إنجليزية كبيرة أو أرقام، وبتبدأ بحرف');
    if (new Set(ps).size !== ps.length) throw new RangeError('كل نوع مستند لازم يكون إله بادئة مختلفة');
  }
  format(type, seq) {
    const prefix = this.prefixes[type.code] ?? type.defaultPrefix;
    const dev = this.deviceCode.trim() === '' ? '' : `${this.deviceCode}-`;
    return `${prefix}-${dev}${String(seq).padStart(this.pad, '0')}`;
  }
}

// ============================================================ المستندات
export class Doc {
  constructor(o) { Object.assign(this, o); }
  get totalUsd() { return SafeMath.sum(this.lines.map((l) => l.usdMinor)); }
  get totalDisplay() { return SafeMath.sum(this.lines.map((l) => l.displayMinor)); }
  toArgs() {
    const a = [this.type.code, this.device, String(this.seq), this.no, String(this.fileId), this.refNo, String(this.refMoveId),
      this.displayCur.key, Fx.rateStr(this.displayPerUsd), String(this.lines.length)];
    for (const l of this.lines) a.push(String(l.moveId), l.kind.code, l.description, String(l.amountMinor), l.cur.key, Fx.rateStr(l.perUsd), String(l.usdMinor), String(l.displayMinor));
    return a;
  }
  /** المساواة متل data class بالكوتلن (للمقارنة بين نسختين من الدفتر). */
  sameAs(o) { return !!o && this.time.cmp(o.time) === 0 && this.raw === o.raw; }
  static fromArgs(time, args) {
    const bad = () => { throw new CorruptJournalException('مستند تالف بالسجل'); };
    if (args.length < 10) bad();
    const int = (s) => { const v = toIntOrNull(s); if (v === null) bad(); return v; };
    const long = (s) => { const v = toLongOrNull(s); if (v === null) bad(); return v; };
    const dec = (s) => Dec.parse(s) ?? bad();
    const cur = (s) => { try { return Currency.parse(s); } catch (e) { return bad(); } };
    const type = DocType.byCode(args[0]) ?? bad();
    const n = int(args[9]);
    if (n < 0 || args.length !== 10 + n * 8) bad();
    const lines = [];
    for (let i = 0; i < n; i++) {
      const o = 10 + i * 8;
      lines.push({
        moveId: int(args[o]), kind: Kind.byCode(args[o + 1]) ?? bad(), description: args[o + 2],
        amountMinor: long(args[o + 3]), cur: cur(args[o + 4]), perUsd: dec(args[o + 5]),
        usdMinor: long(args[o + 6]), displayMinor: long(args[o + 7]),
      });
    }
    return new Doc({
      type, device: args[1], seq: int(args[2]), no: args[3], time, fileId: int(args[4]), refNo: args[5], refMoveId: int(args[6]),
      displayCur: cur(args[7]), displayPerUsd: dec(args[8]), lines, raw: args.join('\u0001'),
    });
  }
}

// ============================================================ المرفقات (قواعد الأسماء)
export const AttachmentRules = {
  MAX_BYTES: 20 * 1024 * 1024,
  MAX_ZIP_ENTRIES: 20000,
  MAX_ZIP_TOTAL: 2 * 1024 * 1024 * 1024,
  isSafeName(name) { return /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.jpg$/.test(name) && !name.includes('..'); },
  nameFor(moveId, now, data) { return `m${moveId}-${now.sec}-${crc32(data).toString(16)}.jpg`; },
};

// ============================================================ الدفتر
export class Ledger {
  constructor(numbering = new NumberingConfig()) {
    this.numbering = numbering;
    this._clients = []; this._files = []; this._decls = []; this._moves = [];
    this.reversedBy = new Map(); this._docs = new Map(); this.counters = new Map();
    this.invoicedBy = new Map(); this.receiptOf = new Map(); this.voidedBy = new Map();
    this.statusLog = new Map(); this._attachments = []; this._clientAtIssue = new Map();
    this.absUsdTotal = 0n; this.eventCount = 0; this.chainHead = Chain.GENESIS; this.lastTime = null;
  }
  fingerprint() { return Chain.short(this.chainHead); }

  // ---------- قراءة ----------
  clients() { return [...this._clients]; }
  client(id) { return this._clients[id - 1] ?? null; }
  files() { return [...this._files]; }
  file(id) { return this._files[id - 1] ?? null; }
  filesOf(clientId) { return this._files.filter((f) => f.clientId === clientId); }
  declsOf(fileId) { return this._decls.filter((d) => d.fileId === fileId); }
  decl(id) { return this._decls[id - 1] ?? null; }
  statusOf(declId) { const l = this.statusLog.get(declId); return l && l.length ? l[l.length - 1].status : DeclStatus.DRAFT; }
  attachmentsOf(moveId) { return this._attachments.filter((a) => a.moveId === moveId); }
  allAttachments() { return [...this._attachments]; }
  statusHistory(declId) { return [...(this.statusLog.get(declId) ?? [])]; }
  movesOf(fileId) { return this._moves.filter((m) => m.fileId === fileId); }
  move(id) { return this._moves[id - 1] ?? null; }
  isReversed(moveId) { return this.reversedBy.has(moveId); }
  doc(no) { return this._docs.get(no) ?? null; }
  docs() { return [...this._docs.values()]; }
  isVoided(no) { return this.voidedBy.has(no); }
  voidedByDoc(no) { return this.voidedBy.get(no) ?? null; }
  activeInvoiceOf(moveId) { return this.invoicedBy.get(moveId) ?? null; }
  activeReceiptOf(moveId) { return this.receiptOf.get(moveId) ?? null; }
  clientAtIssue(no) { return this._clientAtIssue.get(no) ?? null; }
  previewNo(type) { return this.numbering.format(type, this.nextSeq(type)); }
  counterKey(type, device) { return `${type.code}|${device}`; }
  nextSeq(type, device = this.numbering.deviceCode) { return (this.counters.get(this.counterKey(type, device)) ?? 0) + 1; }

  fileBalanceUsd(fileId) { return SafeMath.sum(this._moves.filter((m) => m.fileId === fileId).map(signedUsd)); }
  clientBalanceUsd(clientId) { return SafeMath.sum(this.filesOf(clientId).map((f) => this.fileBalanceUsd(f.id))); }
  invoiceableMoves(fileId) {
    return this.movesOf(fileId).filter((m) => m.kind.charge && !isReversal(m) && !this.isReversed(m.id) && !this.invoicedBy.has(m.id));
  }
  describe(m) {
    const parts = [m.kind.label];
    const d = this.decl(m.declId);
    if (d) {
      const s = [d.number.trim() ? `بيان ${d.number}` : null, d.plate.trim() ? d.plate : null].filter((x) => x !== null).join(' / ');
      if (s) parts.push(s);
    }
    if (m.note.trim()) parts.push(m.note);
    return parts.join(' — ');
  }

  // ---------- تطبيق ----------
  apply(e) { this.prepare(e)(); }
  prepare(e) {
    const action = this.plan(e);
    return () => {
      action(); this.eventCount++;
      if (this.lastTime === null || e.time.isAfter(this.lastTime)) this.lastTime = e.time;
    };
  }
  plan(e) {
    switch (e.op) {
      case Event.CLIENT: return this.planClient(e);
      case Event.FILE: return this.planFile(e);
      case Event.DECL: return this.planDecl(e);
      case Event.MOVE: return this.planMove(e);
      case Event.REV: return this.planRev(e);
      case Event.STATUS: return this.planStatus(e);
      case Event.CLIENT_EDIT: return this.planClientEdit(e);
      case Event.ATTACH: return this.planAttach(e);
      case Event.ISSUE: return this.checkDoc(Doc.fromArgs(e.time, e.args));
      default: throw new CorruptJournalException(`عملية مجهولة بالسجل: ${e.op}`);
    }
  }
  corrupt(msg) { throw new CorruptJournalException(msg); }
  addLimit(usd) {
    const v = this.absUsdTotal + usd;
    if (v < LMIN || v > LMAX) throw new LedgerException('المبلغ كبير جداً: مجموع الحسابات بيتجاوز الحد اللي بيقدر التطبيق يحسبه بدقة');
    return v;
  }
  int(s) { const v = toIntOrNull(s); return v === null ? this.corrupt(`رقم تالف بالسجل: ${s}`) : v; }
  long(s) { const v = toLongOrNull(s); return v === null ? this.corrupt(`رقم تالف بالسجل: ${s}`) : v; }
  big(s) { return Dec.parse(s) ?? this.corrupt(`سعر صرف تالف بالسجل: ${s}`); }

  planClient(e) {
    const id = this.int(e.arg(0));
    if (id !== this._clients.length + 1) this.corrupt('تسلسل العملاء مكسور');
    const name = ktTrim(e.arg(1));
    if (!name) throw new LedgerException('اسم العميل فاضي');
    const email = checkEmail(e.arg(3));
    return () => { this._clients.push({ id, name, phone: ktTrim(e.arg(2)), email }); };
  }
  planClientEdit(e) {
    const id = this.int(e.arg(0));
    const old = this.client(id);
    if (!old) throw new LedgerException('العميل غير موجود');
    const name = ktTrim(e.arg(1));
    if (!name) throw new LedgerException('اسم العميل فاضي');
    const email = checkEmail(e.arg(3));
    return () => { this._clients[id - 1] = { ...old, name, phone: ktTrim(e.arg(2)), email }; };
  }
  planFile(e) {
    const id = this.int(e.arg(0));
    if (id !== this._files.length + 1) this.corrupt('تسلسل الملفات مكسور');
    const clientId = this.int(e.arg(1));
    if (!this.client(clientId)) throw new LedgerException('العميل غير موجود');
    const title = ktTrim(e.arg(2));
    if (!title) throw new LedgerException('اسم الملف فاضي');
    return () => { this._files.push({ id, clientId, title, note: ktTrim(e.arg(3)) }); };
  }
  planDecl(e) {
    const id = this.int(e.arg(0));
    if (id !== this._decls.length + 1) this.corrupt('تسلسل البيانات مكسور');
    const fileId = this.int(e.arg(1));
    if (!this.file(fileId)) throw new LedgerException('الملف غير موجود');
    const number = ktTrim(e.arg(2));
    if (!number && !e.arg(3).trim()) throw new LedgerException('لازم رقم البيان أو رقم اللوحة');
    if (number && this._decls.some((d) => d.fileId === fileId && d.number === number)) throw new LedgerException(`رقم البيان ${number} موجود من قبل بنفس الملف`);
    return () => { this._decls.push({ id, fileId, number, plate: ktTrim(e.arg(3)), goods: ktTrim(e.arg(4)) }); };
  }
  planMove(e) {
    const id = this.int(e.arg(0));
    if (id !== this._moves.length + 1) this.corrupt('تسلسل الحركات مكسور');
    const fileId = this.int(e.arg(1));
    if (!this.file(fileId)) throw new LedgerException('الملف غير موجود');
    const kind = Kind.byCode(e.arg(2)) ?? this.corrupt(`نوع حركة مجهول: ${e.arg(2)}`);
    const amount = this.long(e.arg(3));
    if (amount <= 0n) throw new LedgerException('المبلغ لازم يكون أكبر من صفر');
    let cur;
    try { cur = Currency.parse(e.arg(4)); } catch (ex) { this.corrupt(ex.message || 'عملة تالفة'); }
    const rate = this.big(e.arg(5));
    const expectedUsd = Fx.toUsdMinor(amount, cur, rate);
    const usd = this.long(e.arg(6));
    if (usd !== expectedUsd) this.corrupt(`المبلغ بالدولار بالحركة ${id} ما بيطابق التحويل (${usd} بدل ${expectedUsd})`);
    if (usd <= 0n) throw new LedgerException('المبلغ صغير جداً بعد التحويل للدولار');
    const newAbs = this.addLimit(usd);
    const declId = this.int(e.arg(7));
    if (declId !== 0) {
      const d = this.decl(declId);
      if (!d) throw new LedgerException('البيان غير موجود');
      if (d.fileId !== fileId) throw new LedgerException('هذا البيان مو من نفس الملف');
    }
    return () => {
      this._moves.push({ id, time: e.time, fileId, kind, amountMinor: amount, cur, perUsd: rate, usdMinor: usd, declId, note: ktTrim(e.arg(8)), attachment: ktTrim(e.arg(9)), reversesId: 0 });
      this.absUsdTotal = newAbs;
    };
  }
  planRev(e) {
    const id = this.int(e.arg(0));
    if (id !== this._moves.length + 1) this.corrupt('تسلسل الحركات مكسور');
    const targetId = this.int(e.arg(1));
    const t = this.move(targetId);
    if (!t) throw new LedgerException('الحركة غير موجودة');
    if (isReversal(t)) throw new LedgerException('هاي حركة عكسية أصلاً، ما بتنعكس');
    if (this.isReversed(targetId)) throw new LedgerException('هاي الحركة معكوسة من قبل');
    const inv = this.invoicedBy.get(targetId);
    if (inv !== undefined) throw new LedgerException(`الحركة على فاتورة ${inv}: أصدر إشعار دائن أولاً`);
    const rc = this.receiptOf.get(targetId);
    if (rc !== undefined) throw new LedgerException(`الحركة عليها سند قبض ${rc}: ألغِ السند أولاً`);
    const note = ktTrim(e.arg(2));
    const newAbs = this.addLimit(t.usdMinor);
    return () => {
      this._moves.push({ ...t, id, time: e.time, note, attachment: '', reversesId: targetId });
      this.reversedBy.set(targetId, id);
      this.absUsdTotal = newAbs;
    };
  }
  planAttach(e) {
    const moveId = this.int(e.arg(0));
    if (!this.move(moveId)) throw new LedgerException('الحركة غير موجودة');
    const name = e.arg(1);
    if (!AttachmentRules.isSafeName(name)) throw new LedgerException('اسم مرفق غير صالح');
    if (this._attachments.some((a) => a.name === name)) throw new LedgerException(`المرفق ${name} مسجّل من قبل`);
    const bytes = this.long(e.arg(2));
    if (bytes <= 0n || bytes > BigInt(AttachmentRules.MAX_BYTES)) throw new LedgerException('حجم المرفق غير معقول');
    return () => { this._attachments.push({ moveId, name, bytes, time: e.time }); };
  }
  planStatus(e) {
    const declId = this.int(e.arg(0));
    if (!this.decl(declId)) throw new LedgerException('البيان غير موجود');
    const st = DeclStatus.byCode(e.arg(1)) ?? this.corrupt(`حالة بيان مجهولة: ${e.arg(1)}`);
    const cur = this.statusOf(declId);
    if (st === cur) throw new LedgerException(`البيان أصلاً بحالة «${cur.label}»`);
    const note = ktTrim(e.arg(2));
    if (st.ordinal < cur.ordinal && !note) throw new LedgerException(`الرجوع من «${cur.label}» إلى «${st.label}» بدو ملاحظة (سبب التصحيح)`);
    return () => {
      if (!this.statusLog.has(declId)) this.statusLog.set(declId, []);
      this.statusLog.get(declId).push({ time: e.time, status: st, note });
    };
  }

  // ---------- بناء الأحداث ----------
  checked(e) { this.plan(e); return e; }
  buildClient(time, name, phone = '', email = '') { return this.checked(new Event(time, Event.CLIENT, [String(this._clients.length + 1), name, phone, email])); }
  buildClientEdit(time, id, name, phone = '', email = '') { return this.checked(new Event(time, Event.CLIENT_EDIT, [String(id), name, phone, email])); }
  buildFile(time, clientId, title, note = '') { return this.checked(new Event(time, Event.FILE, [String(this._files.length + 1), String(clientId), title, note])); }
  buildDecl(time, fileId, number, plate = '', goods = '') { return this.checked(new Event(time, Event.DECL, [String(this._decls.length + 1), String(fileId), number, plate, goods])); }
  buildMove(time, fileId, kind, amountText, cur = Currency.USD, rateText = '1', declId = 0, note = '', attachment = '') {
    const amount = Fmt.parseMinor(amountText, cur.decimals);
    const rate = cur.isUsd ? ONE : Fx.parseRate(rateText);
    const usd = Fx.toUsdMinor(amount, cur, rate);
    return this.checked(new Event(time, Event.MOVE, [String(this._moves.length + 1), String(fileId), kind.code, String(amount), cur.key, Fx.rateStr(rate), String(usd), String(declId), note, attachment]));
  }
  buildAttach(time, moveId, name, bytes) { return this.checked(new Event(time, Event.ATTACH, [String(moveId), name, String(bytes)])); }
  buildStatus(time, declId, status, note = '') { return this.checked(new Event(time, Event.STATUS, [String(declId), status.code, note])); }
  buildReversal(time, moveId, note = '') { return this.checked(new Event(time, Event.REV, [String(this._moves.length + 1), String(moveId), note])); }

  lineFor(m, sign, displayCur, displayRate) {
    const s = BigInt(sign);
    const usd = s * m.usdMinor;
    const disp = m.cur.equals(displayCur) ? s * m.amountMinor : Fx.fromUsdMinor(usd, displayCur, displayRate);
    return { moveId: m.id, kind: m.kind, description: this.describe(m), amountMinor: m.amountMinor, cur: m.cur, perUsd: m.perUsd, usdMinor: usd, displayMinor: disp };
  }
  sameLine(l, m, sign, doc) {
    let exp;
    try { exp = this.lineFor(m, sign, doc.displayCur, doc.displayPerUsd); } catch (e) { if (e instanceof LedgerException) return false; throw e; }
    return l.moveId === exp.moveId && l.kind === exp.kind && l.amountMinor === exp.amountMinor && l.cur.equals(exp.cur) &&
      l.perUsd.compareTo(exp.perUsd) === 0 && l.usdMinor === exp.usdMinor && l.displayMinor === exp.displayMinor;
  }
  newDoc(time, type, fileId, refNo, refMoveId, displayCur, displayRate, lines) {
    const dev = this.numbering.deviceCode;
    const seq = this.nextSeq(type, dev);
    const doc = new Doc({ type, device: dev, seq, no: this.numbering.format(type, seq), time, fileId, refNo, refMoveId, displayCur, displayPerUsd: displayRate, lines });
    return this.checked(new Event(time, Event.ISSUE, doc.toArgs()));
  }
  displayRate(cur, text) { return cur.isUsd ? ONE : Fx.parseRate(text); }
  buildInvoice(time, fileId, moveIds, displayCur = Currency.USD, displayRateText = '1') {
    if (!this.file(fileId)) throw new LedgerException('الملف غير موجود');
    if (!moveIds.length) throw new LedgerException('اختر حركة وحدة على الأقل للفاتورة');
    const rate = this.displayRate(displayCur, displayRateText);
    const lines = moveIds.map((id) => {
      const m = this.move(id);
      if (!m) throw new LedgerException(`الحركة ${id} غير موجودة`);
      return this.lineFor(m, -m.kind.sign, displayCur, rate);
    });
    return this.newDoc(time, DocType.INVOICE, fileId, '', 0, displayCur, rate, lines);
  }
  buildReceipt(time, moveId, displayCur = Currency.USD, displayRateText = '1') {
    const m = this.move(moveId);
    if (!m) throw new LedgerException('الحركة غير موجودة');
    const rate = this.displayRate(displayCur, displayRateText);
    return this.newDoc(time, DocType.RECEIPT, m.fileId, '', moveId, displayCur, rate, [this.lineFor(m, 1, displayCur, rate)]);
  }
  buildCreditNote(time, invoiceNo) {
    const inv = this._docs.get(invoiceNo);
    if (!inv) throw new LedgerException(`الفاتورة ${invoiceNo} غير موجودة`);
    return this.newDoc(time, DocType.CREDIT_NOTE, inv.fileId, inv.no, 0, inv.displayCur, inv.displayPerUsd, inv.lines);
  }
  buildReceiptCancel(time, receiptNo) {
    const r = this._docs.get(receiptNo);
    if (!r) throw new LedgerException(`سند القبض ${receiptNo} غير موجود`);
    return this.newDoc(time, DocType.RECEIPT_CANCEL, r.fileId, r.no, r.refMoveId, r.displayCur, r.displayPerUsd, r.lines);
  }

  checkDoc(doc) {
    if (!doc.no.trim()) this.corrupt('رقم مستند فاضي');
    const expected = this.nextSeq(doc.type, doc.device);
    if (doc.seq !== expected) this.corrupt(`تسلسل الترقيم مكسور (${doc.type.label}: المتوقع ${expected} والموجود ${doc.seq})`);
    if (this._docs.has(doc.no)) throw new LedgerException(`رقم المستند ${doc.no} مستعمل من قبل (راجع إعدادات الترقيم)`);
    const file = this.file(doc.fileId);
    if (!file) throw new LedgerException('الملف غير موجود');
    try { Fx.requireRate(doc.displayCur, doc.displayPerUsd); } catch (e) { if (e instanceof LedgerException) this.corrupt(`سعر عرض المستند ${doc.no} غير صالح`); throw e; }
    if (!doc.lines.length) this.corrupt(`المستند ${doc.no} بدون أسطر`);
    let totals;
    try { totals = [doc.totalUsd, doc.totalDisplay]; } catch (e) {
      if (e instanceof OverflowError) throw new LedgerException('مجموع المستند كبير جداً (بيتجاوز الحد اللي بيقدر التطبيق يحسبه بدقة)');
      throw e;
    }
    const key = this.counterKey(doc.type, doc.device);
    const who = this.client(file.clientId);
    if (!doc.raw) doc.raw = doc.toArgs().join('\u0001');
    const bump = () => { this.counters.set(key, doc.seq); this._docs.set(doc.no, doc); this._clientAtIssue.set(doc.no, who); };
    switch (doc.type) {
      case DocType.INVOICE: {
        if (doc.refNo !== '' || doc.refMoveId !== 0) this.corrupt(`الفاتورة ${doc.no} فيها مرجع غير متوقع`);
        if (new Set(doc.lines.map((l) => l.moveId)).size !== doc.lines.length) throw new LedgerException('حركة مكررة بالفاتورة');
        for (const l of doc.lines) {
          const m = this.move(l.moveId);
          if (!m) throw new LedgerException(`الحركة ${l.moveId} غير موجودة`);
          if (m.fileId !== doc.fileId) throw new LedgerException(`الحركة ${m.id} مو من نفس الملف`);
          if (!m.kind.charge) throw new LedgerException(`هاي الحركة (${m.kind.label}) ما بتنفوتر`);
          if (isReversal(m) || this.isReversed(m.id)) throw new LedgerException(`الحركة ${m.id} معكوسة`);
          const ib = this.invoicedBy.get(m.id);
          if (ib !== undefined) throw new LedgerException(`الحركة ${m.id} مفوترة من قبل على ${ib}`);
          if (!this.sameLine(l, m, -m.kind.sign, doc)) this.corrupt(`سطر الفاتورة ما بيطابق الحركة ${m.id}`);
        }
        if (totals[0] <= 0n || totals[1] <= 0n) throw new LedgerException('مجموع الفاتورة لازم يكون أكبر من صفر');
        return () => { bump(); doc.lines.forEach((l) => this.invoicedBy.set(l.moveId, doc.no)); };
      }
      case DocType.RECEIPT: {
        if (doc.refNo !== '') this.corrupt(`سند القبض ${doc.no} فيه مرجع غير متوقع`);
        const m = this.move(doc.refMoveId);
        if (!m) throw new LedgerException('الحركة غير موجودة');
        if (m.kind !== Kind.DEPOSIT && m.kind !== Kind.SETTLE_IN) throw new LedgerException('سند القبض بس للدفعات والقبض');
        if (m.fileId !== doc.fileId) throw new LedgerException('الحركة مو من نفس الملف');
        if (isReversal(m) || this.isReversed(m.id)) throw new LedgerException('الحركة معكوسة');
        const r = this.receiptOf.get(m.id);
        if (r !== undefined) throw new LedgerException(`الحركة عليها سند قبض ${r} من قبل`);
        if (doc.lines.length !== 1 || !this.sameLine(doc.lines[0], m, 1, doc)) this.corrupt('سند القبض ما بيطابق الحركة');
        if (totals[1] <= 0n) throw new LedgerException('مبلغ السند لازم يكون أكبر من صفر');
        return () => { bump(); this.receiptOf.set(m.id, doc.no); };
      }
      case DocType.CREDIT_NOTE: {
        const inv = this._docs.get(doc.refNo);
        if (!inv || inv.type !== DocType.INVOICE) throw new LedgerException(`الفاتورة ${doc.refNo} غير موجودة`);
        const v = this.voidedBy.get(inv.no);
        if (v !== undefined) throw new LedgerException(`الفاتورة ${inv.no} ملغاة من قبل بـ ${v}`);
        if (!mirrors(doc, inv)) this.corrupt('إشعار الدائن ما بيطابق الفاتورة');
        return () => { bump(); this.voidedBy.set(inv.no, doc.no); inv.lines.forEach((l) => this.invoicedBy.delete(l.moveId)); };
      }
      case DocType.RECEIPT_CANCEL: {
        const r = this._docs.get(doc.refNo);
        if (!r || r.type !== DocType.RECEIPT) throw new LedgerException(`سند القبض ${doc.refNo} غير موجود`);
        const v = this.voidedBy.get(r.no);
        if (v !== undefined) throw new LedgerException(`سند القبض ${r.no} ملغى من قبل بـ ${v}`);
        if (!mirrors(doc, r)) this.corrupt('إلغاء السند ما بيطابق الأصل');
        return () => { bump(); this.voidedBy.set(r.no, doc.no); this.receiptOf.delete(r.refMoveId); };
      }
    }
    throw new CorruptJournalException('نوع مستند مجهول');
  }

  /** إعادة بناء الدفتر من أسطر السجل. أي سطر تالف أو ناقص بيوقف التحميل. */
  static replay(lines, numbering = new NumberingConfig()) {
    const l = new Ledger(numbering);
    const real = lines.filter((x) => x.trim() !== '');
    let head = Chain.GENESIS, chained = false;
    real.forEach((line, i) => {
      const dec = Event.decode(line);
      if (!dec) throw new CorruptJournalException(`السطر ${i + 1} من السجل تالف`);
      if (dec.seq !== i + 1) throw new CorruptJournalException(`السجل ناقص: السطر ${i + 1} رقمه ${dec.seq}`);
      const next = Chain.next(head, dec.body);
      if (dec.hash === null) {
        if (chained) throw new CorruptJournalException(`السطر ${i + 1} بالصيغة القديمة بعد أسطر البصمة: في تعديل على السجل`);
      } else {
        chained = true;
        if (dec.hash !== next) throw new CorruptJournalException(`البصمة ما بتطابق عند السطر ${i + 1}: في تعديل على هالسطر أو على سطر قبله`);
      }
      head = next;
      try { l.apply(dec.event); } catch (e) {
        if (e instanceof LedgerException) throw new CorruptJournalException(`السطر ${i + 1} ما بينطبق: ${e.message}`);
        throw e;
      }
    });
    l.chainHead = head;
    return l;
  }
}
export const isReversal = (m) => m.reversesId !== 0;
export const signedUsd = (m) => BigInt(m.kind.sign) * m.usdMinor * (isReversal(m) ? -1n : 1n);

function checkEmail(raw) {
  const m = ktTrim(raw);
  if (!m) return '';
  const at = m.indexOf('@');
  if (/[\s,;]/.test(m) || at <= 0 || at !== m.lastIndexOf('@') || !m.slice(at + 1).includes('.') || m.endsWith('.') || m.slice(at + 1).startsWith('.')) {
    throw new LedgerException('الإيميل مو مكتوب صح (مثال: name@example.com)');
  }
  return m;
}
function mirrors(doc, orig) {
  return doc.fileId === orig.fileId && doc.displayCur.equals(orig.displayCur) && doc.displayPerUsd.compareTo(orig.displayPerUsd) === 0 &&
    doc.refMoveId === orig.refMoveId && doc.lines.length === orig.lines.length &&
    doc.lines.every((a, i) => {
      const b = orig.lines[i];
      return a.moveId === b.moveId && a.kind === b.kind && a.amountMinor === b.amountMinor && a.cur.equals(b.cur) &&
        a.perUsd.compareTo(b.perUsd) === 0 && a.usdMinor === b.usdMinor && a.displayMinor === b.displayMinor;
    });
}

// ============================================================ الكشوف
export const Statements = {
  forFile(l, fileId, asOf = null) {
    const f = l.file(fileId);
    if (!f) throw new LedgerException('الملف غير موجود');
    const c = l.client(f.clientId);
    let running = 0n;
    const lines = [], byKind = new Map(), perDecl = new Map();
    for (const m of l.movesOf(fileId)) {
      if (asOf && m.time.isAfter(asOf)) continue;
      const su = signedUsd(m);
      running = SafeMath.add(running, su);
      const label = isReversal(m) ? `عكس حركة ${m.reversesId}: ` + l.describe(m) : l.describe(m);
      const doc = isReversal(m) ? null : (l.activeInvoiceOf(m.id) ?? l.activeReceiptOf(m.id));
      lines.push({ move: m, label, signedUsd: su, runningUsd: running, docNo: doc });
      byKind.set(m.kind, SafeMath.add(byKind.get(m.kind) ?? 0n, su));
      if (m.kind.charge) perDecl.set(m.declId, SafeMath.add(perDecl.get(m.declId) ?? 0n, -su));
    }
    return { file: f, client: c, lines, totalsByKindUsd: byKind, chargesPerDeclUsd: perDecl, balanceUsd: running };
  },
};

// ============================================================ المبلغ بالحروف
const U = (one, two, few, many, gen, fem) => ({ one, two, few, many, gen, fem });
const W_USD = U('دولار أمريكي واحد', 'دولاران أمريكيان', 'دولارات أمريكية', 'دولاراً أمريكياً', 'دولار أمريكي', false);
const W_USD_MINOR = U('سنت واحد', 'سنتان', 'سنتات', 'سنتاً', 'سنت', false);
const W_SYP = U('ليرة جديدة واحدة', 'ليرتان جديدتان', 'ليرات جديدة', 'ليرة جديدة', 'ليرة جديدة', true);
const W_SYP_MINOR = U('قرش واحد', 'قرشان', 'قروش', 'قرشاً', 'قرش', false);
const W_EUR = U('يورو واحد', 'يوروان', 'يورو', 'يورو', 'يورو', false);
const W_TRY = U('ليرة تركية واحدة', 'ليرتان تركيتان', 'ليرات تركية', 'ليرة تركية', 'ليرة تركية', true);
const W_LBP = U('ليرة لبنانية واحدة', 'ليرتان لبنانيتان', 'ليرات لبنانية', 'ليرة لبنانية', 'ليرة لبنانية', true);
const mascOnes = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
const femOnes = ['', 'إحدى', 'اثنتان', 'ثلاث', 'أربع', 'خمس', 'ست', 'سبع', 'ثماني', 'تسع'];
const tens = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const hundreds = ['', 'مئة', 'مئتان', 'ثلاثمئة', 'أربعمئة', 'خمسمئة', 'ستمئة', 'سبعمئة', 'ثمانمئة', 'تسعمئة'];
const SC = (one, two, few, many, gen) => ({ one, two, few, many, gen });
const thousand = SC('ألف', 'ألفان', 'آلاف', 'ألفاً', 'ألف'), million = SC('مليون', 'مليونان', 'ملايين', 'مليوناً', 'مليون');
const billion = SC('مليار', 'ملياران', 'مليارات', 'ملياراً', 'مليار'), trillion = SC('تريليون', 'تريليونان', 'تريليونات', 'تريليوناً', 'تريليون');

export const ArabicWords = {
  unitsFor(c) {
    switch (c.code) {
      case 'USD': return [W_USD, W_USD_MINOR];
      case 'SYP': return [W_SYP, W_SYP_MINOR];
      case 'EUR': return [W_EUR, W_USD_MINOR];
      case 'TRY': return [W_TRY, W_SYP_MINOR];
      case 'LBP': return [W_LBP, null];
      default: return [U(`${c.code} واحد`, `${c.code} اثنان`, c.code, c.code, c.code, false), null];
    }
  },
  below100(n, fem) {
    const ones = fem ? femOnes : mascOnes;
    if (n === 10) return fem ? 'عشر' : 'عشرة';
    if (n === 11) return fem ? 'إحدى عشرة' : 'أحد عشر';
    if (n === 12) return fem ? 'اثنتا عشرة' : 'اثنا عشر';
    if (n >= 13 && n <= 19) return ones[n - 10] + (fem ? ' عشرة' : ' عشر');
    if (n < 10) return ones[n];
    if (n % 10 === 0) return tens[n / 10];
    return ones[n % 10] + ' و' + tens[Math.floor(n / 10)];
  },
  chunk(c, fem) {
    const parts = [];
    if (Math.floor(c / 100) > 0) parts.push(hundreds[Math.floor(c / 100)]);
    if (c % 100 > 0) parts.push(ArabicWords.below100(c % 100, fem));
    return parts.join(' و');
  },
  annex(s) { return ['مئتان', 'ألفان', 'مليونان', 'ملياران', 'تريليونان'].some((x) => s.endsWith(x)) ? s.slice(0, -2) + 'ا' : s; },
  annexEnd(s) {
    const a = ArabicWords.annex(s);
    for (const [from, to] of [['ألفاً', 'ألف'], ['مليوناً', 'مليون'], ['ملياراً', 'مليار'], ['تريليوناً', 'تريليون']]) if (a.endsWith(from)) return a.slice(0, -from.length) + to;
    return a;
  },
  scalePhrase(g, s) {
    const r = g % 100;
    if (g === 1) return s.one;
    if (g === 2) return s.two;
    if (r === 0) return ArabicWords.annex(ArabicWords.chunk(g, false)) + ' ' + s.gen;
    if (r <= 2) return ArabicWords.chunk(g - r, false) + ' و' + (r === 1 ? s.one : s.two);
    if (r <= 10) return ArabicWords.chunk(g, false) + ' ' + s.few;
    return ArabicWords.chunk(g, false) + ' ' + s.many;
  },
  number(n, fem = false) {
    n = BigInt(n);
    if (!(n >= 0n && n < 1000000000000000n)) throw new RangeError('العدد خارج الحدود');
    if (n === 0n) return 'صفر';
    const parts = [];
    const tr = Number(n / 1000000000000n), b = Number((n / 1000000000n) % 1000n), m = Number((n / 1000000n) % 1000n), t = Number((n / 1000n) % 1000n), u = Number(n % 1000n);
    if (tr > 0) parts.push(ArabicWords.scalePhrase(tr, trillion));
    if (b > 0) parts.push(ArabicWords.scalePhrase(b, billion));
    if (m > 0) parts.push(ArabicWords.scalePhrase(m, million));
    if (t > 0) parts.push(ArabicWords.scalePhrase(t, thousand));
    if (u > 0) parts.push(ArabicWords.chunk(u, fem));
    return parts.join(' و');
  },
  phrase(n, u) {
    if (n === 0n) return `صفر ${u.gen}`;
    if (n === 1n) return u.one;
    if (n === 2n) return u.two;
    const r = Number(n % 100n);
    if (r === 0) return ArabicWords.annexEnd(ArabicWords.number(n)) + ' ' + u.gen;
    if (r <= 2) return ArabicWords.number(n - BigInt(r)) + ' و' + (r === 1 ? u.one : u.two);
    if (r <= 10) return ArabicWords.number(n, u.fem) + ' ' + u.few;
    return ArabicWords.number(n, u.fem) + ' ' + u.many;
  },
  amount(minor, cur) {
    if (minor < 0n) throw new RangeError('المبلغ بالحروف للموجب فقط');
    const [major, minorUnit] = ArabicWords.unitsFor(cur);
    const pow = P10(cur.decimals);
    const whole = minor / pow, frac = minor % pow;
    if (frac !== 0n && !minorUnit) throw new LedgerException('هاي العملة ما فيها كسور بالحروف');
    const parts = [];
    if (whole > 0n || frac === 0n) parts.push(ArabicWords.phrase(whole, major));
    if (frac !== 0n) parts.push(ArabicWords.phrase(frac, minorUnit));
    return parts.join(' و');
  },
};

// ============================================================ نصوص المستندات والكشوف
export const ZONE = 'Asia/Damascus';
const dateFmt = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, day: '2-digit', month: '2-digit', year: 'numeric' });
export const DocViews = {
  grouped(minor, decimals) {
    const neg = minor < 0n;
    const s = new Dec(neg ? -minor : minor, decimals).plain();
    const [ip, fp] = s.split('.');
    const g = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + g + (fp !== undefined ? '.' + fp : '');
  },
  date(t) {
    const p = Object.fromEntries(dateFmt.formatToParts(new Date(t.epochMs)).map((x) => [x.type, x.value]));
    return `${p.day}-${p.month}-${p.year}`;
  },
  of(l, doc) {
    const f = l.file(doc.fileId);
    const c = l.clientAtIssue(doc.no) ?? l.client(f.clientId);
    const dc = doc.displayCur;
    const title = { INV: 'فاتورة', RCV: 'سند قبض', CRN: 'إشعار دائن', RCX: 'إلغاء سند قبض' }[doc.type.code];
    const refText = doc.type === DocType.CREDIT_NOTE ? `يلغي الفاتورة رقم ${doc.refNo}` : doc.type === DocType.RECEIPT_CANCEL ? `يلغي سند القبض رقم ${doc.refNo}` : null;
    const total = doc.totalDisplay;
    const lines = doc.lines.map((ln, i) => ({ no: i + 1, description: ln.description, originalText: DocViews.grouped(ln.amountMinor, ln.cur.decimals) + ' ' + ln.cur.code, amountText: DocViews.grouped(ln.displayMinor, dc.decimals) }));
    return {
      title, docNo: doc.no, dateText: DocViews.date(doc.time), clientName: c.name, clientPhone: c.phone, fileTitle: f.title, refText,
      lines, totalLabel: (doc.type === DocType.RECEIPT || doc.type === DocType.RECEIPT_CANCEL) ? 'المبلغ' : 'المجموع',
      totalText: DocViews.grouped(total, dc.decimals), currencyName: dc.arabicName, currencyCode: dc.code,
      amountInWords: DocViews.amountWords(total, dc),
      rateNote: dc.isUsd ? null : `سعر الصرف المعتمد وقت الإصدار: 1 دولار = ${Fx.rateStr(doc.displayPerUsd)} ${dc.arabicName}`,
      showOriginal: doc.lines.some((x) => !x.cur.equals(dc)),
    };
  },
  amountWords(total, dc) {
    try { return 'فقط ' + ArabicWords.amount(total, dc) + ' لا غير'; } catch (e) {
      if (e instanceof RangeError) return '(المبلغ أكبر من أن يُكتب بالحروف؛ المعتمد هو الرقم)';
      throw e;
    }
  },
  statement(l, fileId, asOf) {
    const st = Statements.forFile(l, fileId);
    const rows = st.lines.map((ln) => {
      const v = ln.signedUsd;
      return { dateText: DocViews.date(ln.move.time), description: ln.label, creditText: v > 0n ? DocViews.grouped(v, 2) : '', debitText: v < 0n ? DocViews.grouped(-v, 2) : '', balanceText: DocViews.grouped(ln.runningUsd, 2), docNo: ln.docNo ?? '' };
    });
    const perDecl = [...st.chargesPerDeclUsd.entries()].map(([declId, usd]) => {
      const d = l.decl(declId);
      const name = !d ? 'بدون بيان' : [d.number.trim() ? `بيان ${d.number}` : null, d.plate.trim() ? d.plate : null].filter((x) => x !== null).join(' / ');
      return [name, DocViews.grouped(usd, 2)];
    });
    const bal = st.balanceUsd;
    return {
      title: 'كشف حساب ملف', clientName: st.client.name, fileTitle: st.file.title, dateText: DocViews.date(asOf), rows, perDecl,
      balanceLabel: bal >= 0n ? 'رصيد العميل لدينا' : 'المستحق على العميل', balanceText: DocViews.grouped(bal, 2).replace(/^-/, ''), currencyCode: 'USD',
      perDeclTitle: 'إجمالي كل بيان (كل البنود − حسم):', perDeclHeader: 'البيان', perDeclValueHeader: 'الإجمالي',
    };
  },
  clientStatement(l, clientId, asOf) {
    const c = l.client(clientId);
    if (!c) throw new LedgerException('العميل غير موجود');
    const files = l.filesOf(clientId);
    const items = files.flatMap((f) => Statements.forFile(l, f.id).lines.map((line) => ({ file: f, line })))
      .sort((a, b) => a.line.move.time.cmp(b.line.move.time) || (a.file.id - b.file.id) || (a.line.move.id - b.line.move.id));
    let running = 0n;
    const rows = items.map((it) => {
      const v = it.line.signedUsd;
      running = SafeMath.add(running, v);
      return { dateText: DocViews.date(it.line.move.time), description: '[' + it.file.title + '] ' + it.line.label, creditText: v > 0n ? DocViews.grouped(v, 2) : '', debitText: v < 0n ? DocViews.grouped(-v, 2) : '', balanceText: DocViews.grouped(running, 2), docNo: it.line.docNo ?? '' };
    });
    const perFile = files.map((f) => {
      const b = l.fileBalanceUsd(f.id);
      return [f.title, DocViews.grouped(b, 2).replace(/^-/, '') + (b > 0n ? ' له' : b < 0n ? ' عليه' : '')];
    });
    const bal = running;
    return {
      title: 'كشف حساب عميل', clientName: c.name, fileTitle: `كل الملفات (${files.length})`, dateText: DocViews.date(asOf), rows, perDecl: perFile,
      balanceLabel: bal >= 0n ? 'رصيد العميل لدينا' : 'المستحق على العميل', balanceText: DocViews.grouped(bal, 2).replace(/^-/, ''), currencyCode: 'USD',
      perDeclTitle: 'رصيد كل ملف:', perDeclHeader: 'الملف', perDeclValueHeader: 'الرصيد',
    };
  },
};

export const Gemini = {
  WARNING: 'تحقق من المصدر الرسمي قبل ما تعتمد على أي جواب: الذكاء الاصطناعي ممكن يغلط أو يعتمد على معلومات قديمة.',
  prompt(now) {
    const d = DocViews.date(now);
    return `أنا مخلص جمركي بشتغل على معبر نصيب (الجانب السوري). تاريخ اليوم ${d}.\n` +
      'أعطني آخر القرارات والتعاميم والتعديلات الصادرة حديثاً والمتعلقة بـ:\n' +
      '1) الرسوم الجمركية ورسوم المنفذ.\n' +
      '2) الأرضيات والمكوث والغرامات.\n' +
      '3) إجراءات إدخال وإخراج الشاحنات والبيان الجمركي.\n' +
      '4) العملة المعتمدة بالتعامل (الليرة السورية الجديدة) وأسعار الصرف الرسمية.\n' +
      '5) التعليمات الأردنية ذات الصلة بالعبور.\n' +
      'لكل بند اذكر: التاريخ، الجهة المصدِرة، رابط المصدر الرسمي، وهل المعلومة مؤكدة أو غير مؤكدة. ' +
      'لا تخمّن أرقاماً أو نسباً. وإذا ما لقيت مصدراً رسمياً قل ذلك صراحة.';
  },
  searchQuery(now) { return 'قرارات وتعاميم الجمارك السورية معبر نصيب ' + DocViews.date(now); },
};

// ============================================================ النسخ الاحتياطي (التحقق والمقارنة)
export const Relation = {
  IDENTICAL: { label: 'نفس الحسابات الحالية بالضبط' },
  BACKUP_NEWER: { label: 'النسخة أحدث: فيها كل الحسابات الحالية وزيادة' },
  BACKUP_OLDER: { label: 'النسخة أقدم: الحسابات الحالية فيها عمليات أكتر منها' },
  DIFFERENT: { label: 'النسخة مختلفة عن الحسابات الحالية (مو نفس الدفتر)' },
};
export const Backup = {
  lines(text) {
    let s = text;
    if (s.startsWith('﻿')) s = s.slice(1);
    return s.split('\n').map((x) => x.replace(/\r+$/, '')).filter((x) => x !== '');
  },
  info(l) { return { events: l.eventCount, clients: l.clients().length, files: l.files().length, moves: l.files().reduce((a, f) => a + l.movesOf(f.id).length, 0), docs: l.docs().length }; },
  inspect(text) {
    const ls = Backup.lines(text);
    if (!ls.length) throw new LedgerException('الملف فاضي أو مو نسخة احتياطية للحسابات');
    return Backup.info(Ledger.replay(ls));
  },
  /** currentLines: أسطر الدفتر الحالي على الجهاز. */
  plan(currentLines, text) {
    const bl = Backup.lines(text);
    if (!bl.length) throw new LedgerException('الملف فاضي أو مو نسخة احتياطية للحسابات');
    const bLedger = Ledger.replay(bl);
    const backup = Backup.info(bLedger);
    const cur = currentLines.map((x) => x.replace(/\r+$/, '')).filter((x) => x !== '');
    let cLedger = null;
    try { cLedger = Ledger.replay(cur); } catch (e) { if (!(e instanceof CorruptJournalException)) throw e; }
    const current = cLedger ? Backup.info(cLedger) : null;
    const lost = cLedger ? cLedger.docs().filter((d) => !d.sameAs(bLedger.doc(d.no))).map((d) => d.no) : [];
    const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
    let relation;
    if (eq(cur, bl)) relation = Relation.IDENTICAL;
    else if (bl.length > cur.length && eq(bl.slice(0, cur.length), cur)) relation = Relation.BACKUP_NEWER;
    else if (cur.length > bl.length && eq(cur.slice(0, bl.length), bl)) relation = Relation.BACKUP_OLDER;
    else relation = Relation.DIFFERENT;
    const plan = { backup, current, relation, lostDocs: lost, backupFingerprint: bLedger.fingerprint(), currentFingerprint: cLedger ? cLedger.fingerprint() : null, lines: bl };
    plan.needsTypedConfirm = relation === Relation.BACKUP_OLDER || relation === Relation.DIFFERENT || current === null || lost.length > 0;
    return plan;
  },
};

// ============================================================ طبقة الخدمة (بين الواجهة والدفتر)
export const MoveStatus = {
  NORMAL: { label: 'عادية' }, ON_INVOICE: { label: 'على فاتورة' }, ON_RECEIPT: { label: 'عليها سند قبض' },
  REVERSED: { label: 'معكوسة' }, REVERSAL: { label: 'حركة عكسية' },
};

/**
 * book = { ledger, async commit(event) }: بيكتب السطر بالتخزين أولاً، وبعدين بيطبّقه (متل Book بالكوتلن).
 */
export class AppService {
  constructor(book, wallClock = () => Instant.ofEpochMilli(Date.now())) { this.book = book; this.wallClock = wallClock; }
  get ledger() { return this.book.ledger; }
  clock() { const now = this.wallClock(), last = this.ledger.lastTime; return last && now.isBefore(last) ? last : now; }
  /** قديش ساعة الجوال ورا آخر عملية (بالميلي ثانية)، أو null. */
  clockBehindMs() { const last = this.ledger.lastTime; if (!last) return null; const now = this.wallClock(); return now.isBefore(last) ? last.epochMs - now.epochMs : null; }
  id(e) { return Number(e.arg(0)); }
  clean(text, what) { if (/[,،]/.test(text)) throw new LedgerException(`${what}: اكتب الرقم بدون فواصل، واستعمل النقطة للكسور (مثال 1500.50)`); return text; }
  lastDocNo() { const d = this.ledger.docs(); return d[d.length - 1].no; }
  async commit(e) { await this.book.commit(e); return e; }

  async addClient(name, phone = '', email = '') { return this.id(await this.commit(this.ledger.buildClient(this.clock(), name, Fmt.normalizeDigits(phone), email))); }
  async editClient(id, name, phone = '', email = '') { await this.commit(this.ledger.buildClientEdit(this.clock(), id, name, Fmt.normalizeDigits(phone), email)); }
  async addFile(clientId, title, note = '') { return this.id(await this.commit(this.ledger.buildFile(this.clock(), clientId, title, note))); }
  async addDecl(fileId, number, plate = '', goods = '') { return this.id(await this.commit(this.ledger.buildDecl(this.clock(), fileId, number, plate, goods))); }
  async addMove(fileId, kind, amountText, cur = Currency.USD, rateText = '1', declId = 0, note = '') {
    return this.id(await this.commit(this.ledger.buildMove(this.clock(), fileId, kind, this.clean(amountText, 'المبلغ'), cur, this.clean(rateText, 'سعر الصرف'), declId, note)));
  }
  async setDeclStatus(declId, status, note = '') { await this.commit(this.ledger.buildStatus(this.clock(), declId, status, note)); }
  async attach(moveId, name, bytes) { await this.commit(this.ledger.buildAttach(this.clock(), moveId, name, bytes)); }
  async reverseMove(moveId, note = '') { return this.id(await this.commit(this.ledger.buildReversal(this.clock(), moveId, note))); }
  previewUsd(amountText, cur, rateText) {
    try {
      const amount = Fmt.parseMinor(this.clean(amountText, 'المبلغ'), cur.decimals);
      const rate = cur.isUsd ? ONE : Fx.parseRate(this.clean(rateText, 'سعر الصرف'));
      return DocViews.grouped(Fx.toUsdMinor(amount, cur, rate), 2) + ' USD';
    } catch (e) { if (e instanceof LedgerException) return null; throw e; }
  }
  async issueInvoice(fileId, moveIds, cur = Currency.USD, rateText = '1') { await this.commit(this.ledger.buildInvoice(this.clock(), fileId, moveIds, cur, this.clean(rateText, 'سعر الصرف'))); return this.lastDocNo(); }
  async issueReceipt(moveId, cur = Currency.USD, rateText = '1') { await this.commit(this.ledger.buildReceipt(this.clock(), moveId, cur, this.clean(rateText, 'سعر الصرف'))); return this.lastDocNo(); }
  draftInvoice(fileId, moveIds, cur = Currency.USD, rateText = '1') { const e = this.ledger.buildInvoice(this.clock(), fileId, moveIds, cur, this.clean(rateText, 'سعر الصرف')); return Doc.fromArgs(e.time, e.args); }
  draftReceipt(moveId, cur = Currency.USD, rateText = '1') { const e = this.ledger.buildReceipt(this.clock(), moveId, cur, this.clean(rateText, 'سعر الصرف')); return Doc.fromArgs(e.time, e.args); }
  async issueCreditNote(no) { await this.commit(this.ledger.buildCreditNote(this.clock(), no)); return this.lastDocNo(); }
  async cancelReceipt(no) { await this.commit(this.ledger.buildReceiptCancel(this.clock(), no)); return this.lastDocNo(); }

  noteSuggestions(kind, query = '', limit = 8) {
    const q = query.trim().toLowerCase();
    const stats = new Map(); let order = 0;
    for (const f of this.ledger.files()) for (const m of this.ledger.movesOf(f.id)) {
      if (m.kind !== kind || isReversal(m)) continue;
      const t = m.note.trim();
      if (!t) continue;
      const k = t.toLowerCase();
      if (!stats.has(k)) stats.set(k, { text: t, count: 0, last: 0 });
      const st = stats.get(k); st.count++; st.text = t; st.last = ++order;
    }
    return [...stats.values()].filter((s) => !q || s.text.toLowerCase().includes(q))
      .sort((a, b) => (b.count - a.count) || (b.last - a.last)).slice(0, limit).map((s) => s.text);
  }
  balanceText(usd) { return usd > 0n ? 'له ' + DocViews.grouped(usd, 2) + ' USD' : usd < 0n ? 'عليه ' + DocViews.grouped(-usd, 2) + ' USD' : 'صفر'; }
  clientRows(query = '') {
    const q = Fmt.normalizeDigits(query).toLowerCase();
    return this.ledger.clients().filter((c) => !q || c.name.toLowerCase().includes(query.trim().toLowerCase()) || Fmt.normalizeDigits(c.phone).includes(q))
      .map((c) => ({ client: c, fileCount: this.ledger.filesOf(c.id).length, balanceUsd: this.ledger.clientBalanceUsd(c.id) }));
  }
  fileRows(clientId) { return this.ledger.filesOf(clientId).map((f) => ({ file: f, declCount: this.ledger.declsOf(f.id).length, balanceUsd: this.ledger.fileBalanceUsd(f.id), readyToInvoice: this.ledger.invoiceableMoves(f.id).length })); }
  declRows(fileId) { return this.ledger.declsOf(fileId).map((d) => ({ decl: d, status: this.ledger.statusOf(d.id), moveCount: this.ledger.movesOf(fileId).filter((m) => m.declId === d.id).length, history: this.ledger.statusHistory(d.id) })); }
  moveRows(fileId) {
    const l = this.ledger;
    return l.movesOf(fileId).map((m) => {
      const invoice = l.activeInvoiceOf(m.id), receipt = l.activeReceiptOf(m.id);
      const status = isReversal(m) ? MoveStatus.REVERSAL : l.isReversed(m.id) ? MoveStatus.REVERSED : invoice !== null ? MoveStatus.ON_INVOICE : receipt !== null ? MoveStatus.ON_RECEIPT : MoveStatus.NORMAL;
      const s = signedUsd(m);
      return {
        move: m, title: (isReversal(m) ? `عكس حركة ${m.reversesId}: ` : '') + l.describe(m),
        originalText: DocViews.grouped(m.amountMinor, m.cur.decimals) + ' ' + m.cur.code,
        usdText: (s > 0n ? '+' : '') + DocViews.grouped(s, 2), status, docNo: invoice ?? receipt,
        canReverse: status === MoveStatus.NORMAL,
        canReceipt: status === MoveStatus.NORMAL && (m.kind === Kind.DEPOSIT || m.kind === Kind.SETTLE_IN),
      };
    });
  }
  invoiceable(fileId) { const ids = new Set(this.ledger.invoiceableMoves(fileId).map((m) => m.id)); return this.moveRows(fileId).filter((r) => ids.has(r.move.id)); }
  docRow(d) {
    const voided = this.ledger.voidedByDoc(d.no);
    return { doc: d, label: d.type.label + ' ' + d.no, totalText: DocViews.grouped(d.totalDisplay, d.displayCur.decimals) + ' ' + d.displayCur.code, voidedBy: voided, canCreditNote: d.type === DocType.INVOICE && voided === null, canCancelReceipt: d.type === DocType.RECEIPT && voided === null };
  }
  docRows(fileId) { return this.ledger.docs().filter((d) => d.fileId === fileId).map((d) => this.docRow(d)); }
  allDocRows(query = '') {
    const q = Fmt.normalizeDigits(query).trim().toLowerCase();
    return this.ledger.docs().reverse().filter((d) => {
      if (!q) return true;
      const f = this.ledger.file(d.fileId), c = f ? this.ledger.client(f.clientId) : null;
      return d.no.toLowerCase().includes(q) || d.refNo.toLowerCase().includes(q) || (c?.name?.toLowerCase().includes(q) ?? false) || (f?.title?.toLowerCase().includes(q) ?? false);
    }).map((d) => this.docRow(d));
  }
  static currencies(sypEnabled) { return [Currency.USD, ...(sypEnabled ? [Currency.SYP] : []), Currency.EUR, Currency.TRY, Currency.LBP]; }
  static currencyLabel(c) { return `${c.arabicName} (${c.code})`; }
}

/** دفتر بالذاكرة فقط (للاختبارات والتجربة). */
export class MemoryBook {
  constructor(lines = []) { this.lines = [...lines]; this.ledger = Ledger.replay(this.lines); }
  async commit(e) {
    const apply = this.ledger.prepare(e);
    const encd = Event.encodeChained(e, this.ledger.eventCount + 1, this.ledger.chainHead);
    this.lines.push(encd.line);
    apply();
    this.ledger.chainHead = encd.head;
    return e;
  }
}
