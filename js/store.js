// التخزين على الجهاز (IndexedDB). كل سطر بالدفتر سجل لحاله ومفتاحه رقمه التسلسلي، والكتابة بمعاملة واحدة:
// يا بتنحفظ كاملة يا ما بتنحفظ أبداً (ما في سطر نص نص متل الملفات).
import { Ledger, Event, Instant, AttachmentRules, LedgerException } from './core.js';

const DB = 'yousuf-customs';
let dbp = null;
function req(r) { return new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); }
function done(tx) { return new Promise((ok, no) => { tx.oncomplete = () => ok(); tx.onerror = () => no(tx.error || new Error('تعذّر الحفظ')); tx.onabort = () => no(tx.error || new Error('انلغى الحفظ')); }); }
function tx(stores, mode = 'readonly') {
  return db().then((d) => {
    try { return d.transaction(stores, mode, { durability: 'strict' }); } catch (e) { return d.transaction(stores, mode); }
  });
}
export function db() {
  if (!dbp) {
    dbp = new Promise((ok, no) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('journal', { keyPath: 'seq' });
        d.createObjectStore('photos');
        d.createObjectStore('meta');
        d.createObjectStore('safety', { keyPath: 'id', autoIncrement: true });
      };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
      r.onblocked = () => no(new Error('التخزين مشغول؛ سكّر التطبيق وافتحه من جديد'));
    });
  }
  return dbp;
}

export async function readLines() {
  const t = await tx(['journal']);
  const rows = await req(t.objectStore('journal').getAll());
  rows.sort((a, b) => a.seq - b.seq);
  return rows.map((r) => r.line);
}

/** الدفتر + تخزينه. commit: تحقق كامل، بعدين كتابة السطر، وبعد نجاح الكتابة بس منطبّقه بالذاكرة. */
export class IdbBook {
  constructor(ledger) { this.ledger = ledger; this.busy = Promise.resolve(); }
  static async open() { return new IdbBook(Ledger.replay(await readLines())); }
  commit(e) {
    // عمليات متتالية بس (ضغطتين ورا بعض ما بيكتبوا بنفس الوقت)
    const run = async () => {
      const apply = this.ledger.prepare(e);
      const seq = this.ledger.eventCount + 1;
      const enc = Event.encodeChained(e, seq, this.ledger.chainHead);
      const t = await tx(['journal'], 'readwrite');
      t.objectStore('journal').add({ seq, line: enc.line }); // add بيفشل إذا الرقم موجود: ما في كتابة فوق
      await done(t);
      apply();
      this.ledger.chainHead = enc.head;
      return e;
    };
    const p = this.busy.then(run, run);
    this.busy = p.catch(() => {});
    return p;
  }
}

// ---------- إعدادات خفيفة ----------
export async function getMeta(key, def = null) {
  const t = await tx(['meta']);
  const v = await req(t.objectStore('meta').get(key));
  return v === undefined ? def : v;
}
export async function setMeta(key, value) {
  const t = await tx(['meta'], 'readwrite');
  t.objectStore('meta').put(value, key);
  await done(t);
}

// ---------- الصور ----------
export async function photoGet(name) {
  if (!AttachmentRules.isSafeName(name)) return null;
  const t = await tx(['photos']);
  const v = await req(t.objectStore('photos').get(name));
  return v ?? null;
}
export async function photoExists(name) { return (await photoGet(name)) !== null; }
/** يكتب صورة جديدة بس إذا ما في صورة بنفس الاسم (ما في كتابة فوق مرفق). */
export async function photoPutNew(name, bytes) {
  if (!AttachmentRules.isSafeName(name)) throw new LedgerException('اسم مرفق غير صالح');
  if (!bytes.byteLength) throw new LedgerException('الصورة فاضية');
  if (bytes.byteLength > AttachmentRules.MAX_BYTES) throw new LedgerException('الصورة كبيرة أكتر من اللزوم');
  const t = await tx(['photos'], 'readwrite');
  t.objectStore('photos').add(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), name);
  try { await done(t); } catch (e) { throw new LedgerException(`في مرفق بنفس الاسم ${name}؛ ما منكتب فوقه`); }
}
export async function photoDelete(name) {
  if (!AttachmentRules.isSafeName(name)) return;
  const t = await tx(['photos'], 'readwrite');
  t.objectStore('photos').delete(name);
  await done(t);
}

/**
 * حفظ صورة لحركة وتسجيلها: اسم فريد، كتابة، تسجيل بالدفتر؛ إذا فشل التسجيل بنشيل بس الصورة اللي كتبناها هلق.
 */
export async function saveNewPhoto(svc, moveId, data) {
  const now = Instant.ofEpochMilli(Date.now());
  const base = AttachmentRules.nameFor(moveId, now, data).replace(/\.jpg$/, '');
  let name = `${base}.jpg`, n = 1;
  const registered = (x) => svc.ledger.allAttachments().some((a) => a.name === x);
  while (registered(name) || await photoExists(name)) {
    n++;
    if (n > 1000) throw new LedgerException('تعذّر اختيار اسم للصورة');
    name = `${base}-${n}.jpg`;
  }
  await photoPutNew(name, data);
  try { await svc.attach(moveId, name, BigInt(data.byteLength)); } catch (e) { await photoDelete(name); throw e; }
  return name;
}

// ---------- الاستعادة ----------
/** نسخة أمان من الدفتر الحالي داخل التطبيق (ما بتنحذف). */
export async function saveSafety(text, reason) {
  const t = await tx(['safety'], 'readwrite');
  t.objectStore('safety').add({ time: Date.now(), reason, text });
  await done(t);
}
export async function listSafety() {
  const t = await tx(['safety']);
  return (await req(t.objectStore('safety').getAll())).sort((a, b) => b.time - a.time);
}
/** يستبدل الدفتر كله بأسطر النسخة بمعاملة وحدة (ذرّية). الأسطر لازم تكون متحقق منها قبل. */
export async function replaceJournal(lines) {
  const t = await tx(['journal'], 'readwrite');
  const s = t.objectStore('journal');
  s.clear();
  lines.forEach((line, i) => s.add({ seq: i + 1, line }));
  await done(t);
}

/** طلب تخزين دائم من المتصفح (حتى ما ينمسح التخزين لحاله). */
export async function askPersist() {
  try {
    if (!navigator.storage || !navigator.storage.persist) return 'unsupported';
    if (await navigator.storage.persisted()) return 'yes';
    return (await navigator.storage.persist()) ? 'yes' : 'no';
  } catch (e) { return 'unsupported'; }
}
