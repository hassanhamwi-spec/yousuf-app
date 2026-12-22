// واجهة نسخة الآيفون: نفس شاشات تطبيق الأندرويد (العملاء ← الملف ← البيانات والحركات والمستندات، الإعدادات).
import {
  AppService, Backup, Currency, CorruptJournalException, DeclStatus, DocType, DocViews, Fx, Gemini, Instant, Kind,
  LedgerException, MoveStatus, Relation, MemoryBook,
} from './core.js';
import * as store from './store.js';
import { documentPages, statementPages, pagesToPdf, COMPANY, prepare as preparePdf } from './pdf.js';
import { zipStore, unzipAllowed } from './zip.js';

export const VERSION = '1.1 (آيفون)';
const root = document.getElementById('app');
const overlay = document.getElementById('overlay');
let svc = null;
const stack = [];
const meta = { syp: false, lastBackup: 0, welcomeSeen: false, rates: {} };

// ============================================================ أدوات الواجهة
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'text') e.textContent = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}
// التواريخ واللوحات (05-11-2027، 45-123) جوّا جملة عربية بتنقلب لحالها؛ منثبّت اتجاهها من اليسار لليمين.
const ltrFix = (s) => String(s).replace(/\+[0-9]+(?:-[0-9]+)*|[0-9A-Za-z]+(?:[-\/][0-9A-Za-z]+)+/g, (m) => '\u202A' + m + '\u202C');
const T = (s, cls = '') => h('p', { class: 't ' + cls }, ltrFix(s));
const btn = (label, fn, cls = '') => h('button', { class: 'btn ' + cls, type: 'button', onclick: fn }, label);
const row = (...xs) => h('div', { class: 'row' }, ...xs);
const section = (s) => h('div', { class: 'section' }, s);
const card = (onclick, ...kids) => (onclick ? h('button', { class: 'card', type: 'button', onclick }, ...kids) : h('div', { class: 'card' }, ...kids));
function input(placeholder, { value = '', mode = 'text', type = 'text' } = {}) {
  return h('input', { class: 'in', placeholder, value, inputmode: mode, type, autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false' });
}
function choice(options, index, onChange) {
  const s = h('select', { class: 'in' }, ...options.map((o, i) => h('option', { value: String(i) }, o)));
  s.value = String(index);
  s.addEventListener('change', () => onChange(Number(s.value)));
  return s;
}
function checkbox(label, checked) {
  const c = h('input', { type: 'checkbox' }); c.checked = checked;
  const l = h('label', { class: 'chk' }, c, h('span', {}, label));
  l.box = c;
  return l;
}
function toast(msg) {
  const t = h('div', { class: 'toast' }, msg); document.body.append(t); setTimeout(() => t.remove(), 2600);
}
const errText = (e) => (e && e.message) || String(e);

// ---------- نوافذ ----------
const dlgStack = [];
function openDlg(build) {
  const d = h('div', { class: 'dlg', role: 'dialog' });
  build(d);
  dlgStack.push(d);
  overlay.replaceChildren(d); overlay.classList.add('on');
  return d;
}
function closeDlg() {
  dlgStack.pop();
  if (dlgStack.length) overlay.replaceChildren(dlgStack[dlgStack.length - 1]);
  else { overlay.classList.remove('on'); overlay.replaceChildren(); }
}
function message(title, msg) {
  return new Promise((ok) => openDlg((d) => d.append(h('h2', {}, title), h('p', { class: 'msg' }, msg), btn('تمام', () => { closeDlg(); ok(); }))));
}
function confirmDlg(title, msg, yes, onYes, yesCls = '') {
  openDlg((d) => d.append(h('h2', {}, title), h('p', { class: 'msg' }, msg),
    btn(yes, async (ev) => { closeDlg(); await onYes(ev); }, yesCls), btn('إلغاء', closeDlg, 'sec')));
}
/** نموذج: أي رفض بيظهر جوّا النافذة وما بيتغيّر شي، متل الأندرويد. */
function form(title, build, onSave, positive = 'حفظ') {
  openDlg((d) => {
    d.append(h('h2', {}, title));
    const box = h('div');
    build(box);
    const err = h('div', { class: 'err' });
    const save = btn(positive, async () => {
      err.textContent = ''; save.disabled = true;
      try { await onSave(); closeDlg(); } catch (e) {
        err.textContent = e instanceof LedgerException ? e.message : 'فشل الحفظ على الجهاز، ما تغيّر شي: ' + errText(e);
      } finally { save.disabled = false; }
    });
    d.append(box, err, save, btn('إلغاء', closeDlg, 'sec'));
  });
}
function options(title, list) {
  openDlg((d) => {
    d.append(h('h2', {}, title));
    for (const [label, fn] of list) d.append(h('button', { class: 'opt', type: 'button', onclick: () => { closeDlg(); fn(); } }, label));
    d.append(btn('إغلاق', closeDlg, 'sec'));
  });
}
async function guard(fn) {
  try { await fn(); } catch (e) {
    if (e instanceof LedgerException) await message('ما تنفّذت العملية', e.message);
    else await message('فشلت العملية', 'ما تغيّر شي بالحسابات.\n' + errText(e));
  }
}

// ---------- مبالغ (لوحة أرقام الآيفون) ----------
/** لوحة الأرقام العشرية بالآيفون ممكن تحط «,» بدل النقطة حسب المنطقة: «12,5» أو «12,50» = 12.5. غير هيك منسيبها للنواة. */
function amt(s) {
  const t = String(s).trim();
  if (!t.includes('.') && /^[0-9٠-٩]+[,،][0-9٠-٩]{1,2}$/.test(t)) return t.replace(/[,،]/, '.');
  return t;
}

// ============================================================ التنقل
function push(screen) { stack.push(screen); show(); window.scrollTo(0, 0); }
function pop() { if (stack.length > 1) { stack.pop(); show(); } }
function refresh() { const y = window.scrollY; show(); window.scrollTo(0, y); }
function show() { if (stack.length) root.replaceChildren(stack[stack.length - 1]()); }
function page(title, back, body) {
  return h('div', {}, h('div', { class: 'bar' }, back ? h('button', { class: 'back', type: 'button', onclick: back }, '› رجوع') : null, h('h1', {}, title)), h('div', { class: 'page' }, body));
}
const balCls = (usd) => (usd >= 0n ? 'ok' : 'danger');

// ============================================================ مشاركة الملفات
async function shareBlob(blob, name, title) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return 'shared'; } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled';
      // بعض النسخ بترفض المشاركة بعد عملية طويلة: منكمّل بالتنزيل
    }
  }
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return 'downloaded';
}
/** منحضّر الملف أولاً، وبعدين منطلب من صلاح يضغط «مشاركة» (الآيفون بدو ضغطة مباشرة قبل نافذة المشاركة). */
async function offerShare(title, makeBlob, name) {
  let blob;
  const wait = openDlg((d) => d.append(h('h2', {}, title), h('p', { class: 'msg' }, 'جاري التحضير…')));
  try { blob = await makeBlob(); } catch (e) { closeDlg(); await message('تعذّر إنشاء الملف', errText(e)); return null; }
  void wait; closeDlg();
  return new Promise((ok) => openDlg((d) => d.append(
    h('h2', {}, title), h('p', { class: 'msg' }, `${name}\n(${Math.max(1, Math.round(blob.size / 1024))} KB)`),
    btn('مشاركة (واتساب، إيميل، حفظ بالملفات…)', async () => { const r = await shareBlob(blob, name, title); closeDlg(); ok(r); }),
    btn('إغلاق', () => { closeDlg(); ok(null); }, 'sec'),
  )));
}
const stampNow = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };

async function sharePdf(doc) {
  await offerShare(doc.type.label + ' ' + doc.no, async () => pagesToPdf(await documentPages(DocViews.of(svc.ledger, doc)), doc.type.label + ' ' + doc.no), doc.no + '.pdf');
}
async function shareStatement(fileId) {
  const v = DocViews.statement(svc.ledger, fileId, Instant.ofEpochMilli(Date.now()));
  await offerShare('كشف حساب: ' + v.fileTitle, async () => pagesToPdf(await statementPages(v), 'كشف حساب'), `statement-file${fileId}-${stampNow().slice(0, 13)}.pdf`);
}
async function shareClientStatement(clientId) {
  const v = DocViews.clientStatement(svc.ledger, clientId, Instant.ofEpochMilli(Date.now()));
  await offerShare('كشف حساب: ' + v.clientName, async () => pagesToPdf(await statementPages(v), 'كشف حساب'), `statement-client${clientId}-${stampNow().slice(0, 13)}.pdf`);
}

// ============================================================ الشاشات
function HomeScreen() {
  let query = '';
  return () => {
    const body = h('div');
    body.append(T(COMPANY, 's20 b center'), T('النسخة ' + VERSION, 's12 muted center'));
    if (notInstalled()) body.append(card(() => push(InstallScreen()), T('⚠ انت فاتح التطبيق من Safari مش من الأيقونة. الحسابات هون منفصلة عن الأيقونة. اضغط هون لتعرف كيف تثبّته.', 's14 b danger')));
    const behind = svc.clockBehindMs();
    if (behind !== null && behind >= 5 * 60000) body.append(card(null, T('⚠ ساعة الجوال أبكر من آخر عملية مسجّلة. العمليات الجديدة رح تنسجل بتاريخ ووقت آخر عملية لحد ما تصحّح الساعة. إذا الساعة صحيحة هلق، معناها كان في عملية انسجلت بتاريخ غلط لقدّام: خبّر حسن.', 's14 b danger')));
    if (svc.ledger.eventCount > 0) {
      const days = meta.lastBackup ? Math.floor((Date.now() - meta.lastBackup) / 86400000) : null;
      if (days === null || days >= 7) body.append(h('button', { class: 'card banner', type: 'button', onclick: () => push(SettingsScreen()) },
        T(days === null ? '⚠ ما عملت نسخة احتياطية بعد. الحسابات محفوظة على هالجوال بس. اضغط هون.' : `⚠ آخر نسخة احتياطية من ${days} يوم. اضغط هون.`, 's14 b danger')));
    }
    body.append(row(btn('+ عميل جديد', addClient), btn('الإعدادات والنسخ الاحتياطي', () => push(SettingsScreen()), 'sec')));
    body.append(btn('المستندات الصادرة والبحث برقم المستند', () => push(DocsScreen()), 'sec'));
    body.append(btn('متابعة القرارات والتعليمات (Gemini)', geminiDialog, 'sec'));
    const search = input('ابحث بالاسم أو الهاتف', { value: query, type: 'search' });
    const list = h('div');
    const fill = () => {
      list.replaceChildren();
      const rows = svc.clientRows(query);
      if (!rows.length) list.append(T(query.trim() ? 'ما في نتيجة.' : 'ما في عملاء بعد. اضغط «+ عميل جديد».', 's15 muted'));
      for (const r of rows) {
        list.append(card(() => push(ClientScreen(r.client.id)),
          T(r.client.name, 's17 b'), T((r.client.phone.trim() ? r.client.phone + '  •  ' : '') + `${r.fileCount} ملف`, 's13 muted'),
          T('الرصيد: ' + svc.balanceText(r.balanceUsd), 's14 b ' + balCls(r.balanceUsd))));
      }
    };
    search.addEventListener('input', () => { query = search.value; fill(); });
    fill();
    body.append(search, list);
    return page('العملاء', null, body);
  };
}

function geminiDialog() {
  openDlg((d) => d.append(
    h('h2', {}, 'متابعة القرارات والتعليمات'),
    h('p', { class: 'msg' }, 'رح ننسخ سؤال جاهز (فيه تاريخ اليوم) وبنفتح Gemini، وانت بتلصقه هناك.\nهاد الزر الوحيد اللي بيحتاج إنترنت، وما بيبعت أي معلومة عن عملائك أو حساباتك.\n\n' + Gemini.WARNING),
    btn('نسخ وفتح Gemini', async () => {
      const text = Gemini.prompt(Instant.ofEpochMilli(Date.now()));
      // الآيفون بدو فتح الرابط والنسخ بنفس الضغطة (قبل أي انتظار)، وإلا بيمنعهم
      let copyP;
      try { copyP = navigator.clipboard.writeText(text); } catch (e) { copyP = Promise.reject(e); }
      window.open('https://gemini.google.com/app', '_blank');
      closeDlg();
      let copied = false;
      try { await copyP; copied = true; } catch (e) { copied = false; }
      if (copied) toast('اننسخ السؤال: الصقه بخانة الكتابة');
      else openDlg((d2) => d2.append(h('h2', {}, 'انسخ السؤال يدوياً'), h('textarea', { class: 'in', rows: '8', readonly: true }, text), btn('إغلاق', closeDlg, 'sec')));
    }),
    btn('بحث Google', () => { closeDlg(); window.open('https://www.google.com/search?q=' + encodeURIComponent(Gemini.searchQuery(Instant.ofEpochMilli(Date.now()))), '_blank'); }, 'sec'),
    btn('إغلاق', closeDlg, 'sec'),
  ));
}

function addClient() {
  const name = input('اسم العميل / الشركة'), phone = input('الهاتف (اختياري)', { mode: 'tel', type: 'tel' }), email = input('الإيميل (اختياري)', { mode: 'email', type: 'email' });
  form('عميل جديد', (b) => b.append(name, phone, email), async () => {
    const id = await svc.addClient(name.value, phone.value, email.value);
    push(ClientScreen(id));
  });
}

function ClientScreen(clientId) {
  return () => {
    const l = svc.ledger, c = l.client(clientId);
    const body = h('div');
    body.append(T(c.name, 's20 b'));
    if (c.phone.trim()) body.append(T(c.phone, 's14 muted'));
    if (c.email.trim()) body.append(T(c.email, 's14 muted'));
    const bal = l.clientBalanceUsd(clientId);
    body.append(T('الرصيد الكلي: ' + svc.balanceText(bal), 's16 b ' + balCls(bal)));
    body.append(btn('+ ملف جديد', () => {
      const title = input('اسم الملف (مثال: شحنة 3 سيارات)'), note = input('ملاحظة (اختياري)');
      form('ملف جديد', (b) => b.append(title, note), async () => { const id = await svc.addFile(clientId, title.value, note.value); push(FileScreen(id)); });
    }));
    body.append(row(
      btn('كشف حساب العميل PDF', () => guard(() => shareClientStatement(clientId)), 'sec'),
      btn('تعديل بيانات العميل', () => {
        const cc = svc.ledger.client(clientId);
        const name = input('اسم العميل / الشركة', { value: cc.name }), phone = input('الهاتف (اختياري)', { value: cc.phone, mode: 'tel', type: 'tel' }), email = input('الإيميل (اختياري)', { value: cc.email, mode: 'email', type: 'email' });
        form('تعديل بيانات العميل', (b) => b.append(T('المستندات الصادرة قبل التعديل بتضل بالاسم القديم (ما بتتغيّر).', 's12 muted'), name, phone, email),
          async () => { await svc.editClient(clientId, name.value, phone.value, email.value); refresh(); });
      }, 'sec')));
    body.append(section('الملفات'));
    const rows = svc.fileRows(clientId);
    if (!rows.length) body.append(T('ما في ملفات بعد (الملف = معاملة أو شحنة، فيه بيان أو أكتر).', 's14 muted'));
    for (const r of rows) {
      const extra = r.readyToInvoice > 0 ? `  •  ${r.readyToInvoice} حركة جاهزة للفوترة` : '';
      body.append(card(() => push(FileScreen(r.file.id)), T(r.file.title, 's17 b'), T(`${r.declCount} بيان${extra}`, 's13 muted'), T('الرصيد: ' + svc.balanceText(r.balanceUsd), 's14 b ' + balCls(r.balanceUsd))));
    }
    return page('العميل', pop, body);
  };
}

function FileScreen(fileId) {
  return () => {
    const l = svc.ledger, f = l.file(fileId), c = l.client(f.clientId);
    const body = h('div');
    body.append(T(c.name, 's14 muted'), T(f.title, 's20 b'));
    if (f.note.trim()) body.append(T(f.note, 's14 muted'));
    const bal = l.fileBalanceUsd(fileId);
    body.append(T('الرصيد: ' + svc.balanceText(bal), 's18 b ' + balCls(bal)), T('له = للعميل عندنا   •   عليه = مستحق لنا على العميل', 's12 muted'));
    body.append(row(btn('+ بيان', () => addDecl(fileId)), btn('+ حركة', () => addMove(fileId))));
    body.append(row(btn('إصدار فاتورة', () => invoiceFlow(fileId)), btn('كشف حساب PDF', () => guard(() => shareStatement(fileId)), 'sec')));

    const decls = svc.declRows(fileId);
    body.append(section(`البيانات الجمركية (${decls.length})`));
    if (!decls.length) body.append(T('ما في بيانات بعد (بيان لكل سيارة أو رأس قاطرة).', 's14 muted'));
    for (const r of decls) {
      const d = r.decl;
      const s = [d.number.trim() ? `بيان ${d.number}` : null, d.plate.trim() ? `لوحة ${d.plate}` : null, d.goods.trim() ? d.goods : null].filter(Boolean).join('  •  ');
      const last = r.history[r.history.length - 1];
      body.append(card(null, T(s, 's15 b'), T('الحالة: ' + r.status.label + (last ? '  •  ' + DocViews.date(last.time) : ''), 's14 b ' + (r.status === DeclStatus.RELEASED ? 'ok' : 'accent')),
        btn('تغيير الحالة', () => changeStatus(r), 'sec')));
    }
    const moves = svc.moveRows(fileId);
    body.append(section(`الحركات (${moves.length})`));
    if (!moves.length) body.append(T('ما في حركات بعد (دفعة أمانة، إيصال جمرك، غرامات مكوث، أجور مناقلة، أتعاب، مصروف، حسم).', 's14 muted'));
    for (const r of moves) body.append(moveCard(r));
    const docs = svc.docRows(fileId);
    body.append(section(`المستندات (${docs.length})`));
    if (!docs.length) body.append(T('ما انصدر أي مستند لهالملف بعد.', 's14 muted'));
    for (const d of docs) {
      body.append(card(() => docActions(d), T(d.label, 's16 b'), T(d.totalText + '  •  ' + DocViews.date(d.doc.time), 's13 muted'), d.voidedBy ? T('ملغى بـ ' + d.voidedBy, 's13 b danger') : null));
    }
    return page('الملف', pop, body);
  };
}

function moveCard(r) {
  const m = r.move;
  const rate = m.cur.isUsd ? '' : `  (سعر ${Fx.rateStr(m.perUsd)})`;
  const photos = svc.ledger.attachmentsOf(m.id).length;
  const su = BigInt(m.kind.sign) * m.usdMinor * (m.reversesId ? -1n : 1n);
  return card(() => moveActions(r), T(r.title, 's15 b'), T(DocViews.date(m.time) + '  •  ' + r.originalText + rate, 's13 muted'),
    T(r.usdText + ' USD', 's14 b ' + (su >= 0n ? 'ok' : 'danger')),
    r.status !== MoveStatus.NORMAL ? T(r.status.label + (r.docNo ? ' ' + r.docNo : ''), 's12 muted') : null,
    photos > 0 ? T(`📎 ${photos} صورة`, 's12 b accent') : null);
}

function moveActions(r) {
  const list = [];
  if (r.canReceipt) list.push(['إصدار سند قبض', () => receiptFlow(r.move.id)]);
  if (r.canReverse) list.push(['عكس الحركة (تصحيح)', () => reverseFlow(r)]);
  const photos = svc.ledger.attachmentsOf(r.move.id);
  if (photos.length) list.push([`عرض الصور (${photos.length})`, () => showPhotos(r)]);
  list.push(['إرفاق صورة من الكاميرا', () => pickPhoto(r.move.id, true)]);
  list.push(['إرفاق صورة من الصور', () => pickPhoto(r.move.id, false)]);
  if (!r.canReceipt && !r.canReverse) {
    const why = r.status === MoveStatus.ON_INVOICE ? `هاي الحركة على فاتورة ${r.docNo}. لتصحيحها: ألغِ الفاتورة بإشعار دائن (من قائمة المستندات)، وبعدين اعكس الحركة.`
      : r.status === MoveStatus.ON_RECEIPT ? `عليها سند قبض ${r.docNo}. لتصحيحها: ألغِ السند أولاً (من قائمة المستندات)، وبعدين اعكس الحركة.`
        : r.status === MoveStatus.REVERSED ? 'هاي الحركة معكوسة من قبل (الأصل والعكس بيضلوا ظاهرين بالكشف).' : 'هاي حركة عكسية، ما بتنعكس. لتصحيحها أضف حركة جديدة.';
    list.push(['ليش ما بقدر أعكسها؟', () => message(`الحركة ${r.move.id}`, why)]);
  }
  options(r.title, list);
}

async function showPhotos(r) {
  const items = [];
  for (const a of svc.ledger.attachmentsOf(r.move.id)) {
    const data = await store.photoGet(a.name);
    if (!data) items.push(T(`الصورة ${a.name} مو موجودة على الجهاز (استعدها من نسخة الصور بالإعدادات).`, 's13 b danger'));
    else {
      const url = URL.createObjectURL(new Blob([data], { type: 'image/jpeg' }));
      items.push(h('img', { class: 'photo', src: url, alt: '' }), T(DocViews.date(a.time) + '  •  ' + Number(a.bytes / 1024n) + ' KB', 's12 muted'));
    }
  }
  openDlg((d) => d.append(h('h2', {}, r.title), ...items, btn('إغلاق', closeDlg, 'sec')));
}

// ---------- الصور ----------
let pendingMove = 0;
function pickPhoto(moveId, camera) {
  pendingMove = moveId;
  const el = document.getElementById(camera ? 'pickCamera' : 'pickImage');
  el.value = '';
  el.click();
}
async function onPhotoPicked(ev) {
  const file = ev.target.files && ev.target.files[0];
  const moveId = pendingMove; pendingMove = 0;
  if (!file || !moveId) return;
  try {
    if (file.size > 40 * 1024 * 1024) throw new Error('الملف كبير أكتر من اللزوم');
    const data = await compressImage(file);
    await store.saveNewPhoto(svc, moveId, data);
    refresh();
    toast('انحفظت الصورة مع الحركة');
  } catch (e) { await message('ما انحفظت الصورة', 'ما تغيّر شي بالحسابات.\n' + errText(e)); }
}
/** تصغير (حد أقصى 1600 بكسل) وضغط JPEG. الآيفون بيصحّح اتجاه الصورة لحاله وقت الرسم. */
async function compressImage(file) {
  let src;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) {
    src = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('الملف مو صورة')); i.src = URL.createObjectURL(file); });
  }
  const w0 = src.width, h0 = src.height;
  if (!w0 || !h0) throw new Error('الملف مو صورة');
  const k = Math.min(1, 1600 / Math.max(w0, h0));
  const c = document.createElement('canvas'); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(src, 0, 0, c.width, c.height);
  const blob = await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('تعذّر ضغط الصورة'))), 'image/jpeg', 0.8));
  return new Uint8Array(await blob.arrayBuffer());
}

// ---------- إدخال ----------
function changeStatus(r) {
  const opts = DeclStatus.entries.filter((s) => s !== r.status);
  const next = opts.find((s) => s.ordinal > r.status.ordinal) ?? opts[0];
  let picked = next;
  const pick = choice(opts.map((s) => s.label), opts.indexOf(next), (i) => { picked = opts[i]; });
  const note = input('ملاحظة (إجبارية إذا رجعت لحالة أقدم)');
  form('تغيير حالة البيان', (b) => b.append(T('الحالة الحالية: ' + r.status.label, 's14 muted'), pick, note), async () => { await svc.setDeclStatus(r.decl.id, picked, note.value); refresh(); });
}
function addDecl(fileId) {
  const number = input('رقم البيان الجمركي'), plate = input('رقم اللوحة / القاطرة (اختياري)'), goods = input('البضاعة (اختياري)');
  form('بيان جديد', (b) => b.append(number, plate, goods), async () => { await svc.addDecl(fileId, number.value, plate.value, goods.value); refresh(); });
}
const curName = (c) => AppService.currencyLabel(c);
async function saveRate(c, r) { if (!c.isUsd && r.trim()) { meta.rates[c.code] = r.trim(); await store.setMeta('rate_' + c.code, r.trim()); } }

function addMove(fileId) {
  const kinds = [Kind.DEPOSIT, Kind.CUSTOMS, Kind.STORAGE, Kind.TRANSPORT, Kind.FEE, Kind.EXPENSE, Kind.DISCOUNT, Kind.SETTLE_IN, Kind.SETTLE_OUT]; let kind = Kind.FEE;
  const curs = AppService.currencies(meta.syp); let cur = curs[0];
  const decls = svc.ledger.declsOf(fileId); let declId = 0;
  const amount = input('المبلغ', { mode: 'decimal' });
  const rate = input('سعر الصرف: كم وحدة = 1 دولار', { mode: 'decimal' }); rate.style.display = 'none';
  const note = input('ملاحظة (اختياري)');
  const preview = T('', 's13 b accent');
  const update = () => {
    const p = cur.isUsd ? null : svc.previewUsd(amt(amount.value), cur, amt(rate.value));
    preview.textContent = p === null ? '' : `المعنى: 1 دولار = ${rate.value.trim()} ${cur.arabicName}\nالمبلغ يعادل: ${p}`;
    preview.style.whiteSpace = 'pre-wrap';
  };
  amount.addEventListener('input', update); rate.addEventListener('input', update);
  const notePh = (k) => (k === Kind.CUSTOMS ? 'رقم إيصال الجمرك (اختياري)' : k === Kind.STORAGE ? 'مثال: عدد الأيام (اختياري)' : k === Kind.TRANSPORT ? 'مثال: من أين إلى أين (اختياري)' : 'ملاحظة (اختياري)');
  note.placeholder = notePh(kind);
  const kindSel = choice(kinds.map((k) => k.label), kinds.indexOf(kind), (i) => { kind = kinds[i]; note.placeholder = notePh(kind); });
  const curSel = choice(curs.map(curName), 0, (i) => {
    cur = curs[i]; rate.style.display = cur.isUsd ? 'none' : 'block';
    rate.placeholder = `كم ${cur.arabicName} بتساوي 1 دولار؟`; rate.value = meta.rates[cur.code] ?? ''; update();
  });
  const declOptions = ['بدون بيان', ...decls.map((d) => [d.number.trim() ? `بيان ${d.number}` : null, d.plate.trim() ? d.plate : null].filter(Boolean).join(' / '))];
  const declSel = choice(declOptions, 0, (i) => { declId = i === 0 ? 0 : decls[i - 1].id; });
  form('حركة جديدة', (b) => b.append(
    h('div', { class: 'lbl' }, 'النوع'), kindSel, amount, h('div', { class: 'lbl' }, 'العملة'), curSel, rate, preview,
    h('div', { class: 'lbl' }, 'البيان'), declSel, note,
    btn('اقتراحات من حركات سابقة', () => {
      const list = svc.noteSuggestions(kind);
      if (!list.length) toast('ما في اقتراحات بعد لهالنوع');
      else options('وصف سبق استعماله', list.map((s) => [s, () => { note.value = s; }]));
    }, 'sec'),
  ), async () => {
    const r = cur.isUsd ? '1' : amt(rate.value);
    await svc.addMove(fileId, kind, amt(amount.value), cur, r, declId, note.value);
    await saveRate(cur, r);
    refresh();
  });
}

function reverseFlow(r) {
  const reason = input('سبب العكس (اختياري)');
  form(`عكس الحركة ${r.move.id}`, (b) => b.append(T(r.title + '\n' + r.originalText, 's14 b'), T('الحركة الأصلية بتضل ظاهرة بالكشف، وبينضاف سطر عكسي يلغي أثرها.', 's13 muted'), reason),
    async () => { await svc.reverseMove(r.move.id, reason.value); refresh(); }, 'عكس');
}

function issued(no) {
  const doc = svc.ledger.doc(no);
  refresh();
  openDlg((d) => d.append(h('h2', {}, 'تم الإصدار'), h('p', { class: 'msg' }, doc.type.label + ' رقم ' + doc.no),
    btn('مشاركة PDF', () => { closeDlg(); guard(() => sharePdf(doc)); }), btn('إغلاق', closeDlg, 'sec')));
}

function receiptFlow(moveId) {
  guard(async () => {
    const m = svc.ledger.move(moveId), rate = Fx.rateStr(m.perUsd);
    const draft = svc.draftReceipt(moveId, m.cur, rate);
    const amountText = DocViews.grouped(draft.totalDisplay, draft.displayCur.decimals) + ' ' + draft.displayCur.code;
    confirmDlg('إصدار سند قبض', `رقم السند: ${draft.no}\nالمبلغ: ${amountText}\n\nبعد الإصدار الرقم نهائي والسند ما بينحذف ولا بينعدّل (إذا في غلط بينلغى بسند إلغاء).`, 'إصدار',
      () => guard(async () => issued(await svc.issueReceipt(moveId, m.cur, rate))));
  });
}

function invoiceFlow(fileId) {
  const ready = svc.invoiceable(fileId);
  if (!ready.length) { message('ما في شي للفوترة', 'ضيف حركات (إيصال جمرك / غرامات مكوث / أجور مناقلة / أتعاب / مصروف / حسم) أولاً، أو كل الحركات مفوترة من قبل.'); return; }
  const curs = AppService.currencies(meta.syp); let cur = curs[0];
  const checks = ready.map((r) => checkbox(r.title + '\n' + r.originalText + (r.move.cur.isUsd ? '' : '\nبالدولار: ' + r.usdText.replace(/^[+-]/, '') + ' USD'), true));
  checks.forEach((c) => { c.querySelector('span').style.whiteSpace = 'pre-wrap'; });
  const rate = input('سعر الصرف المعتمد: كم وحدة = 1 دولار', { mode: 'decimal' }); rate.style.display = 'none';
  const curSel = choice(curs.map(curName), 0, (i) => { cur = curs[i]; rate.style.display = cur.isUsd ? 'none' : 'block'; rate.value = meta.rates[cur.code] ?? ''; });
  form('إصدار فاتورة', (b) => b.append(T('اختر الحركات اللي بدك تفوترها:', 's14 b'), ...checks, h('div', { class: 'lbl' }, 'عملة الفاتورة'), curSel, rate), async () => {
    const ids = ready.filter((_, i) => checks[i].box.checked).map((r) => r.move.id);
    const r = cur.isUsd ? '1' : amt(rate.value);
    const draft = svc.draftInvoice(fileId, ids, cur, r);
    await saveRate(cur, r);
    const totalText = DocViews.grouped(draft.totalDisplay, draft.displayCur.decimals) + ' ' + draft.displayCur.code;
    const rateLine = cur.isUsd ? '' : `\nسعر الصرف: 1 دولار = ${Fx.rateStr(draft.displayPerUsd)} ${cur.arabicName}`;
    const chosen = cur;
    setTimeout(() => confirmDlg('تأكيد إصدار الفاتورة',
      `رقم الفاتورة: ${draft.no}\nعدد الأسطر: ${ids.length}\nالمجموع: ${totalText}${rateLine}\n\nبعد الإصدار الرقم نهائي والفاتورة ما بتنحذف ولا بتنعدّل (إذا في غلط بتنلغى بإشعار دائن).`, 'إصدار',
      () => guard(async () => issued(await svc.issueInvoice(fileId, ids, chosen, r)))), 0);
  }, 'معاينة');
}

function docActions(d) {
  const list = [['عرض / مشاركة PDF', () => guard(() => sharePdf(d.doc))]];
  if (d.canCreditNote) list.push(['إلغاء الفاتورة (إشعار دائن)', () => cancelFlow(d, DocType.CREDIT_NOTE)]);
  if (d.canCancelReceipt) list.push(['إلغاء السند (سند إلغاء)', () => cancelFlow(d, DocType.RECEIPT_CANCEL)]);
  options(d.label, list);
}
function cancelFlow(d, type) {
  const newNo = svc.ledger.previewNo(type);
  const msg = type === DocType.CREDIT_NOTE
    ? `رح يصدر إشعار دائن رقم ${newNo} بيلغي الفاتورة ${d.doc.no} كاملة، وحركاتها بترجع جاهزة للفوترة. الفاتورة الأصلية بتضل محفوظة ومسجّلة. ما بيرجع.`
    : `رح يصدر سند إلغاء رقم ${newNo} بيلغي سند القبض ${d.doc.no}. السند الأصلي بيضل محفوظ ومسجّل. ما بيرجع.`;
  confirmDlg('تأكيد الإلغاء', msg, 'إلغاء المستند', () => guard(async () => issued(type === DocType.CREDIT_NOTE ? await svc.issueCreditNote(d.doc.no) : await svc.cancelReceipt(d.doc.no))), 'warn');
}

function DocsScreen() {
  let query = '';
  return () => {
    const body = h('div');
    body.append(T('ابحث برقم المستند (مثال INV-00001) أو باسم العميل أو الملف. البحث برقم الفاتورة بيطلّع إشعار الدائن المرتبط فيها كمان.', 's13 muted'));
    const search = input('رقم المستند أو الاسم', { value: query, type: 'search' });
    const list = h('div');
    const fill = () => {
      list.replaceChildren();
      const rows = svc.allDocRows(query);
      if (!rows.length) list.append(T(query.trim() ? 'ما في نتيجة.' : 'ما انصدر أي مستند بعد.', 's15 muted'));
      for (const d of rows) {
        const f = svc.ledger.file(d.doc.fileId), c = f ? svc.ledger.client(f.clientId) : null;
        list.append(card(() => options(d.label, [['عرض / مشاركة PDF', () => guard(() => sharePdf(d.doc))], ['فتح الملف (للإلغاء أو المراجعة)', () => push(FileScreen(d.doc.fileId))]]),
          T(d.label, 's16 b'), T((c?.name ?? '') + '  •  ' + (f?.title ?? ''), 's13 muted'), T(d.totalText + '  •  ' + DocViews.date(d.doc.time), 's13 muted'),
          d.voidedBy ? T('ملغى بـ ' + d.voidedBy, 's13 b danger') : null));
      }
    };
    search.addEventListener('input', () => { query = search.value; fill(); });
    fill();
    body.append(search, list);
    return page('المستندات الصادرة', pop, body);
  };
}

function WelcomeScreen() {
  return () => {
    store.setMeta('welcome_seen', true); meta.welcomeSeen = true;
    return h('div', { class: 'welcome' },
      h('img', { src: 'img/hamwi_logo.jpg', alt: '' }),
      T('هدية', 's28 b gold center'),
      T('هالتطبيق هدية من حسن الحموي (أبو إبراهيم)', 's20 b center'),
      T('بيشتغل بدون إنترنت، وحساباتك بتضل على جوالك إنت.', 's15 soft center'),
      h('div', { style: 'height:18px' }),
      T('تطوير حسن الحموي (Hasan Hamwi)', 's15 b gold center'),
      T('AI & DIGITAL SOLUTIONS', 's12 soft center'),
      h('div', { style: 'height:18px' }),
      btn('ابدأ', pop));
  };
}

function SettingsScreen() {
  return () => {
    const body = h('div');
    body.append(section('العملات'));
    const syp = checkbox('تفعيل الليرة السورية الجديدة (SYP) كعملة إدخال وعرض', meta.syp);
    syp.box.addEventListener('change', async () => { meta.syp = syp.box.checked; await store.setMeta('syp', meta.syp); });
    body.append(syp, T('الدولار هو الأساس دايماً. أي عملة تانية بتنكتب معها سعر الصرف يدوي (كم وحدة = 1 دولار) وبينحفظ مع كل حركة ومستند.', 's13 muted'));

    body.append(section('النسخ الاحتياطي'));
    body.append(T('كل الحسابات محفوظة على هالجوال بس. إذا انحذف التطبيق (الأيقونة) أو ضاع الجوال بتضيع. خد نسخة احتياطية بشكل دوري وابعتها لمكان تاني (واتساب لنفسك، إيميل، الملفات).', 's14'));
    body.append(T(meta.lastBackup ? 'آخر نسخة: ' + DocViews.date(Instant.ofEpochMilli(meta.lastBackup)) : 'ما في نسخة احتياطية بعد.', 's13 b ' + (meta.lastBackup ? 'muted' : 'danger')));
    body.append(btn('حفظ نسخة احتياطية ومشاركتها', () => guard(exportBackup)));
    body.append(btn('استعادة من نسخة احتياطية', pickBackup, 'sec'));
    body.append(T('الاستعادة بتتحقق من النسخة كاملة قبل ما تلمس شي، وبتحفظ نسخة من الحسابات الحالية داخل التطبيق قبل الاستبدال. نسخة تطبيق الأندرويد بتنفتح هون كمان.', 's12 muted'));
    body.append(T('نسخة الحسابات (فوق) بتحفظ النصوص والأرقام وأسماء الصور بس. صور الإيصالات لها نسخة منفصلة (ملف zip):', 's13 muted'));
    body.append(T(`عدد الصور المرفقة: ${svc.ledger.allAttachments().length}`, 's13 b'));
    body.append(btn('حفظ نسخة الصور (zip)', () => guard(exportPhotos), 'sec'));
    body.append(btn('استعادة الصور من zip', () => { const el = document.getElementById('pickZip'); el.value = ''; el.click(); }, 'sec'));

    body.append(section('عن التطبيق'));
    body.append(T('النسخة ' + VERSION, 's14'), T(`عدد العمليات المسجّلة: ${svc.ledger.eventCount}`, 's14'), T('بصمة الدفتر: ' + svc.ledger.fingerprint(), 's14'));
    body.append(T('البصمة بتتغيّر مع كل عملية. إذا انعدّل الدفتر من برّا التطبيق، التطبيق بيرفض يفتحه وبيقول وين. احفظ نسخة احتياطية برّا الجوال: بصمتها بتنعرض وقت الاستعادة.', 's13 muted'));
    const persist = T('', 's13 muted');
    store.askPersist().then((r) => { persist.textContent = r === 'yes' ? 'التخزين الدائم: مفعّل (الجهاز ما رح يمسح الحسابات لحاله).' : r === 'no' ? 'التخزين الدائم: الجهاز ما وافق. النسخة الاحتياطية الدورية ضرورية.' : 'التخزين الدائم: الجهاز ما بيبيّن. النسخة الاحتياطية الدورية ضرورية.'; });
    body.append(persist);
    body.append(T('التطبيق بيشتغل بدون إنترنت؛ المستندات بتنرسل فقط لما تختار المشاركة بنفسك.', 's13 muted'));
    body.append(T('تطوير حسن الحموي (Hasan Hamwi)', 's13 b accent'));
    body.append(btn('شاشة الإهداء', () => push(WelcomeScreen()), 'sec'));
    body.append(btn('نسخ أمان داخلية (قبل الاستعادة)', safetyList, 'sec'));
    body.append(section('تجربة'));
    body.append(btn('تجربة شكل المستندات (بيانات وهمية)', () => push(DemoScreen()), 'sec'));
    return page('الإعدادات', pop, body);
  };
}

// ---------- نسخ احتياطي ----------
async function journalText() { const lines = await store.readLines(); return lines.map((l) => l + '\n').join(''); }
async function exportBackup() {
  const text = await journalText();
  if (!text) throw new LedgerException('ما في بيانات للنسخ بعد');
  const name = `yousuf-backup-${stampNow()}.txt`;
  const r = await offerShare('نسخة احتياطية', async () => new Blob([text], { type: 'text/plain' }), name);
  if (r === 'shared' || r === 'downloaded') {
    meta.lastBackup = Date.now(); await store.setMeta('last_backup', meta.lastBackup);
    refresh();
    toast('انعملت النسخة الاحتياطية');
  }
}
async function exportPhotos() {
  const names = [...new Set(svc.ledger.allAttachments().map((a) => a.name))];
  const entries = [];
  for (const n of names) { const d = await store.photoGet(n); if (d) entries.push({ name: n, data: new Uint8Array(d) }); }
  if (!entries.length) { toast('ما في صور لنسخها'); return; }
  await offerShare('نسخة الصور', async () => zipStore(entries), `yousuf-photos-${stampNow()}.zip`);
}
async function onZipPicked(ev) {
  const file = ev.target.files && ev.target.files[0];
  if (!file) return;
  try {
    const allowed = new Map(svc.ledger.allAttachments().map((a) => [a.name, Number(a.bytes)]));
    const { files, mismatch } = await unzipAllowed(await file.arrayBuffer(), allowed);
    let n = 0;
    for (const f of files) { if (!(await store.photoExists(f.name))) { await store.photoPutNew(f.name, f.data); n++; } }
    const base = n === 0 ? 'ما رجعت أي صورة (يا إما موجودة كلها أو الملف مو نسخة صور لهالحسابات).' : `رجعت ${n} صورة.`;
    await message('استعادة الصور', base + (mismatch > 0 ? `\n${mismatch} صورة بالملف حجمها ما بيطابق المسجّل، فما رجعناها.` : ''));
    refresh();
  } catch (e) { await message('ما انرجعت الصور', errText(e)); }
}
function pickBackup() { const el = document.getElementById('pickBackup'); el.value = ''; el.click(); }
async function onBackupPicked(ev) {
  const file = ev.target.files && ev.target.files[0];
  if (!file) return;
  try {
    if (file.size > 50 * 1024 * 1024) throw new Error('الملف كبير أكتر من اللزوم، مو نسخة حسابات');
    const text = new TextDecoder('utf-8').decode(await file.arrayBuffer());
    await confirmRestore(text);
  } catch (e) { await message('تعذّرت قراءة الملف', errText(e)); }
}
async function confirmRestore(text) {
  let plan;
  try { plan = Backup.plan(await store.readLines(), text); } catch (e) {
    if (e instanceof LedgerException) return message('مو نسخة صالحة', e.message + '\n\nما تغيّر شي بالحسابات.');
    if (e instanceof CorruptJournalException) return message('النسخة تالفة أو ناقصة', e.message + '\n\nما تغيّر شي بالحسابات.');
    throw e;
  }
  const b = plan.backup, c = plan.current;
  let sb = `النسخة: ${b.events} عملية، ${b.clients} عميل، ${b.files} ملف، ${b.moves} حركة، ${b.docs} مستند\n`;
  sb += c ? `الحسابات الحالية: ${c.events} عملية، ${c.clients} عميل، ${c.files} ملف، ${c.moves} حركة، ${c.docs} مستند\n` : 'الحسابات الحالية: ما انقدرت تنقرا (تالفة)\n';
  sb += `بصمة النسخة: ${plan.backupFingerprint}`;
  if (plan.currentFingerprint) sb += `   •   البصمة الحالية: ${plan.currentFingerprint}`;
  sb += '\n\n' + plan.relation.label;
  if (plan.relation === Relation.IDENTICAL) return message('نفس الحسابات', sb + '\n\nما في شي لازم يتغيّر.');
  if (!plan.needsTypedConfirm) {
    confirmDlg('استعادة نسخة احتياطية', sb + '\n\nبنحفظ نسخة من الحسابات الحالية داخل التطبيق قبل الاستبدال.', 'استعادة', () => doRestore(plan));
    return;
  }
  sb += '\n\nتحذير: الحسابات الحالية بتنشال من التطبيق وبتحل مكانها النسخة. قبل الاستبدال بنحفظ نسخة منها داخل التطبيق (الإعدادات ← نسخ أمان داخلية).';
  if (plan.lostDocs.length) {
    const shown = plan.lostDocs.slice(0, 10).join('، '), more = plan.lostDocs.length > 10 ? ` و${plan.lostDocs.length - 10} غيرهم` : '';
    sb += `\n\nمستندات صادرة رح تختفي (${plan.lostDocs.length}): ${shown}${more}\nإذا كنت بعتّها لعملاء، الأرقام نفسها رح تنعطى لمستندات جديدة بعد الاستعادة، فبيصير في رقمين لنفس المستند.`;
  }
  const word = 'استعادة';
  const typed = input('اكتب كلمة: ' + word);
  form('تأكيد استعادة نسخة أقدم أو مختلفة', (bx) => bx.append(h('p', { class: 'msg' }, sb), T(`للمتابعة اكتب كلمة «${word}» بالخانة:`, 's14 b danger'), typed), async () => {
    if (typed.value.trim() !== word) throw new LedgerException(`لازم تكتب كلمة «${word}» بالضبط حتى تكمّل`);
    await doRestore(plan);
  }, 'استعادة');
}
async function doRestore(plan) {
  try {
    const cur = await journalText();
    if (cur) await store.saveSafety(cur, 'before-restore'); // لازم ينجح قبل أي استبدال
    await store.replaceJournal(plan.lines);
    await reload();
    await message('تمت الاستعادة', 'الحسابات رجعت من النسخة.' + (cur ? '\n\nالحسابات السابقة انحفظت داخل التطبيق (الإعدادات ← نسخ أمان داخلية).' : ''));
  } catch (e) { await message('ما تمت الاستعادة', 'ما تغيّر شي بالحسابات الحالية.\n' + errText(e)); }
}
async function safetyList() {
  const list = await store.listSafety();
  if (!list.length) { message('نسخ الأمان الداخلية', 'ما في نسخ أمان. بتنعمل تلقائياً قبل أي استعادة.'); return; }
  options('نسخ الأمان الداخلية', list.map((s) => [new Date(s.time).toLocaleString('ar-SY') + `  (${s.text.split('\n').filter(Boolean).length} عملية)`,
    () => offerShare('نسخة أمان', async () => new Blob([s.text], { type: 'text/plain' }), `yousuf-before-restore-${s.time}.txt`)]));
}

// ---------- تجربة المستندات ----------
async function demoLedger() {
  const book = new MemoryBook();
  const t = Instant.ofEpochMilli(Date.now());
  const s = new AppService(book, () => t);
  await s.addClient('عميل تجريبي — شركة الأمل للنقل', '0944000000');
  await s.addFile(1, 'ملف تجريبي — شحنة 3 سيارات');
  const decls = [];
  for (const [n, p] of [['1001', '123456'], ['1002', '654321'], ['1003', '777888']]) decls.push(await s.addDecl(1, n, p));
  const dep = await s.addMove(1, Kind.DEPOSIT, '2000', Currency.USD, '1', 0, 'دفعة أمانة');
  const ids = [await s.addMove(1, Kind.FEE, '150', Currency.USD, '1', decls[0]), await s.addMove(1, Kind.FEE, '150', Currency.USD, '1', decls[1]), await s.addMove(1, Kind.FEE, '150', Currency.USD, '1', decls[2]),
    await s.addMove(1, Kind.EXPENSE, '100', Currency.EUR, '0.92', decls[0], 'رسوم مرفأ'), await s.addMove(1, Kind.STORAGE, '35', Currency.USD, '1', decls[1], 'يومين'), await s.addMove(1, Kind.CUSTOMS, '420', Currency.USD, '1', decls[0], 'إيصال 88123'), await s.addMove(1, Kind.TRANSPORT, '60', Currency.USD, '1', decls[2], 'من المعبر للمستودع'), await s.addMove(1, Kind.DISCOUNT, '20', Currency.USD, '1', 0, 'حسم')];
  const inv = await s.issueInvoice(1, ids);
  const rcv = await s.issueReceipt(dep);
  await s.addFile(1, 'ملف تجريبي 2 — رأس قاطرة');
  const d4 = await s.addDecl(2, '2001', '445566');
  const sy = [await s.addMove(2, Kind.FEE, '200', Currency.USD, '1', d4), await s.addMove(2, Kind.EXPENSE, '1100000', Currency.SYP, '11000', d4, 'مصروف بالليرة')];
  const sinv = await s.issueInvoice(2, sy, Currency.SYP, '11000');
  return { l: s.ledger, inv, rcv, sinv };
}
function DemoScreen() {
  return () => {
    const body = h('div');
    body.append(T('هاي بيانات وهمية بالذاكرة فقط (ما بتنحفظ ولا بتأثر على حساباتك).', 's14 muted'));
    const stamp = Math.floor(Date.now() / 1000);
    const go = (label, make) => btn(label, () => guard(async () => { const d = await demoLedger(); const [name, pages] = await make(d); await offerShare(label, async () => pagesToPdf(pages, label), name); }));
    body.append(go('فاتورة (دولار)', async (d) => [`demo-invoice-usd-${stamp}.pdf`, await documentPages(DocViews.of(d.l, d.l.doc(d.inv)))]));
    body.append(go('فاتورة (ليرة جديدة، سعر 11000)', async (d) => [`demo-invoice-syp-${stamp}.pdf`, await documentPages(DocViews.of(d.l, d.l.doc(d.sinv)))]));
    body.append(go('سند قبض', async (d) => [`demo-receipt-${stamp}.pdf`, await documentPages(DocViews.of(d.l, d.l.doc(d.rcv)))]));
    body.append(go('كشف حساب ملف', async (d) => [`demo-statement-${stamp}.pdf`, await statementPages(DocViews.statement(d.l, 1, Instant.ofEpochMilli(Date.now())))]));
    return page('تجربة المستندات', pop, body);
  };
}

// ============================================================ التثبيت على الآيفون
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
const notInstalled = () => isIOS() && !isStandalone();
function InstallScreen(first = false) {
  return () => {
    const body = h('div', { class: 'install' });
    body.append(h('img', { src: 'img/brand_logo_ui.png', alt: '', style: 'display:block;width:150px;margin:6px auto 10px' }));
    body.append(T('قبل ما تبلّش: ثبّت التطبيق على الشاشة الرئيسية', 's18 b center'));
    body.append(T('هيك بيشتغل متل أي تطبيق، بدون إنترنت، وحساباتك بتنحفظ فيه.', 's14 muted center'));
    body.append(h('ol', {},
      h('li', {}, 'اضغط زر المشاركة بأسفل Safari (المربع اللي طالع منه سهم ⬆️).'),
      h('li', {}, 'نزّل لتحت واختار «إضافة إلى الشاشة الرئيسية» (Add to Home Screen).'),
      h('li', {}, 'اضغط «إضافة». رح تطلع أيقونة «اليوسف» على الشاشة.'),
      h('li', {}, 'سكّر Safari وافتح التطبيق دايماً من الأيقونة.')));
    body.append(card(null, T('مهم: الحسابات اللي بتنكتب من الأيقونة محفوظة جوّا الأيقونة. إذا انحذفت الأيقونة بتنحذف الحسابات معها، فخلّي النسخة الاحتياطية عادة أسبوعية.', 's14 b danger')));
    if (first) body.append(btn('متابعة بالمتصفح (للتجربة بس)', () => { sessionStorage.setItem('skipInstall', '1'); start(); }, 'sec'));
    return page('تثبيت التطبيق', first ? null : pop, body);
  };
}

// ============================================================ البداية
async function reload() {
  const book = await store.IdbBook.open();
  svc = new AppService(book);
  stack.length = 0;
  push(HomeScreen());
}
function fatal(msg) {
  root.replaceChildren(page('اليوسف للتخليص', null, h('div', {},
    T('تعذّر فتح الحسابات', 's20 b danger'), h('p', { class: 't s16', style: 'white-space:pre-wrap' }, msg),
    T('إذا عندك نسخة احتياطية، فيك تستعيدها (ما بنمسح الدفتر الحالي، بينحفظ بنسخة أمان داخلية):', 's14 muted'),
    btn('استعادة من نسخة احتياطية', pickBackup))));
}
async function loadMeta() {
  meta.syp = !!(await store.getMeta('syp', false));
  meta.lastBackup = Number(await store.getMeta('last_backup', 0)) || 0;
  meta.welcomeSeen = !!(await store.getMeta('welcome_seen', false));
  for (const c of ['SYP', 'EUR', 'TRY', 'LBP']) { const r = await store.getMeta('rate_' + c, null); if (r) meta.rates[c] = r; }
}
async function start() {
  try {
    await loadMeta();
    svc = new AppService(await store.IdbBook.open());
  } catch (e) {
    if (e instanceof CorruptJournalException) fatal(`سجل الحسابات تالف أو ناقص، ما فتحنا شي حتى ما يضيع حساب:\n\n${e.message}\n\nلا تحذف التطبيق. ابعت هالرسالة لأبو إبراهيم.`);
    else fatal(`تعذّر فتح سجل الحسابات:\n\n${errText(e)}\n\nلا تحذف التطبيق. ابعت هالرسالة لأبو إبراهيم.`);
    return;
  }
  stack.length = 0;
  push(HomeScreen());
  if (!meta.welcomeSeen) push(WelcomeScreen());
  store.askPersist();
  preparePdf().catch(() => {});
}

document.getElementById('pickCamera').addEventListener('change', onPhotoPicked);
document.getElementById('pickImage').addEventListener('change', onPhotoPicked);
document.getElementById('pickBackup').addEventListener('change', onBackupPicked);
document.getElementById('pickZip').addEventListener('change', onZipPicked);
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});

if (notInstalled() && !sessionStorage.getItem('skipInstall')) { stack.length = 0; push(InstallScreen(true)); }
else start();

// للاختبار الآلي فقط
window.__yousuf = { get svc() { return svc; }, store, documentPages, statementPages, pagesToPdf, DocViews, Instant, compressImage, zipStore, unzipAllowed, journalText };
