// مستندات PDF عربية على الجهاز: منرسم كل صفحة A4 على canvas (المتصفح بيشبك الحروف العربية صح)،
// وبعدين منحط الصفحات كصور داخل ملف PDF بنكتبه بإيدنا. نفس تصميم PdfWriter بتطبيق الأندرويد.
export const COMPANY = 'اليوسف للتخليص الجمركي';
const W = 595, H = 842, M = 36, PAD = 4, S = 2.5;
const INK = 'rgb(24,32,56)', GRID = 'rgb(150,156,170)', HEAD_FILL = 'rgb(232,235,242)', GRAY = 'rgb(128,128,128)';
const FONT = 'YousufArabic';
const CELL_MAX_LINES = 20, PARA_MAX_LINES = 14;
const RIGHT = 'normal', CENTER = 'center';

const numericCell = /^(\(?[A-Z]{3} )?-?[\d,]+(\.\d+)?( [A-Z]{3})?$|^\d{2}-\d{2}-\d{4}$/;
const isNumeric = (c) => numericCell.test(c);
// علامة لجزء لازم ينرسم من اليسار لليمين (drawLayout بيقطعه وبيرسمه لحاله).
const ltr = (s) => '\u202A' + s + '\u202C';

let assets = null;
function loadImg(src) { return new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('تعذّر تحميل الصورة ' + src)); i.src = src; }); }
export async function prepare(base = '') {
  if (!assets) {
    assets = (async () => {
      if (document.fonts) {
        await Promise.all(['400', '700'].map((w) => document.fonts.load(`${w} 20px ${FONT}`, 'عربي 123 ABC')));
      }
      const [logo, stamp] = await Promise.all([loadImg(base + 'img/brand_logo_pdf.png'), loadImg(base + 'img/brand_stamp_pdf.png')]);
      return { logo, stamp };
    })();
    assets.catch(() => { assets = null; });
  }
  return assets;
}

function font(ctx, size, bold) { ctx.font = `${bold ? 700 : 400} ${size}px ${FONT}, "Geeza Pro", sans-serif`; }

/** تقسيم نص لأسطر بعرض معيّن (متل StaticLayout). */
function layout(ctx, text, size, bold, width, align = RIGHT, asLtr = false, maxLines = Infinity, color = INK) {
  font(ctx, size, bold);
  ctx.direction = asLtr ? 'ltr' : 'rtl';
  const w = Math.max(1, width);
  const lines = [];
  for (const para of String(text).split('\n')) {
    const words = para.split(' ');
    let cur = '';
    for (const word of words) {
      const cand = cur === '' ? word : cur + ' ' + word;
      if (ctx.measureText(cand).width <= w || cur === '') {
        if (cur === '' && ctx.measureText(cand).width > w) {
          // كلمة أطول من العرض: منكسرها حرف حرف
          let piece = '';
          for (const ch of Array.from(word)) {
            if (ctx.measureText(piece + ch).width > w && piece) { lines.push(piece); piece = ch; } else piece += ch;
          }
          cur = piece;
        } else cur = cand;
      } else { lines.push(cur); cur = word; }
    }
    lines.push(cur);
  }
  let out = lines;
  if (lines.length > maxLines) {
    out = lines.slice(0, maxLines);
    let last = out[maxLines - 1];
    while (last && ctx.measureText(last + '…').width > w) last = Array.from(last).slice(0, -1).join('');
    out[maxLines - 1] = last + '…';
  }
  const lh = size * 1.5;
  return { lines: out, size, bold, width: w, align, asLtr, color, lh, height: out.length * lh };
}

/**
 * قطع سطر عربي لأجزاء: التواريخ واللوحات والأرقام اللي فيها «-» أو «/» (مثل 05-11-2027 أو 45-123) بتنرسم
 * من اليسار لليمين كقطعة وحدة. بدون هيك قاعدة الاتجاه بالعربي بتقلب ترتيبها (2027-11-05).
 * والجزء المعلّم صراحةً بين LRE وPDF كمان.
 */
const LTR_TOKEN = /\+[0-9]+(?:-[0-9]+)*|[0-9A-Za-z]+(?:[-\/][0-9A-Za-z]+)+/g;
function segments(line) {
  const out = [];
  const pushRtl = (t) => {
    let last = 0, m;
    LTR_TOKEN.lastIndex = 0;
    while ((m = LTR_TOKEN.exec(t))) { if (m.index > last) out.push({ t: t.slice(last, m.index), ltr: false }); out.push({ t: m[0], ltr: true }); last = LTR_TOKEN.lastIndex; }
    if (last < t.length) out.push({ t: t.slice(last), ltr: false });
  };
  const re = /\u202A([^\u202C]*)\u202C/g;
  let last = 0, m;
  while ((m = re.exec(line))) { if (m.index > last) pushRtl(line.slice(last, m.index)); out.push({ t: m[1], ltr: true }); last = re.lastIndex; }
  if (last < line.length) pushRtl(line.slice(last));
  return out;
}

function drawLayout(ctx, l, x, top) {
  font(ctx, l.size, l.bold);
  ctx.fillStyle = l.color;
  ctx.textBaseline = 'alphabetic';
  l.lines.forEach((s, i) => {
    const y = top + i * l.lh + l.size * 1.12;
    const segs0 = l.asLtr ? null : segments(s);
    if (segs0 && segs0.some((g) => g.ltr)) {
      // منرسم كل جزء لحاله بدل ما نعتمد على محارف الاتجاه (كل جهاز بيتعامل معها بشكل مختلف)
      const segs = segs0.map((g) => { ctx.direction = g.ltr ? 'ltr' : 'rtl'; return { ...g, w: ctx.measureText(g.t).width }; });
      const total = segs.reduce((a, g) => a + g.w, 0);
      let xr = l.align === CENTER ? x + l.width / 2 + total / 2 : x + l.width;
      ctx.textAlign = 'right';
      for (const g of segs) { ctx.direction = g.ltr ? 'ltr' : 'rtl'; ctx.fillText(g.t, xr, y); xr -= g.w; }
      return;
    }
    ctx.direction = l.asLtr ? 'ltr' : 'rtl';
    let ax, a;
    if (l.align === CENTER) { a = 'center'; ax = x + l.width / 2; } else if (l.asLtr) { a = 'left'; ax = x; } else { a = 'right'; ax = x + l.width; }
    ctx.textAlign = a;
    ctx.fillText(s, ax, y);
  });
}

class Sheet {
  constructor(assetsObj, footer) { this.a = assetsObj; this.footer = footer; this.pages = []; this.y = 0; }
  newPage(withHeader = true) {
    if (this.pages.length) this.finishPage();
    const c = document.createElement('canvas');
    c.width = Math.round(W * S); c.height = Math.round(H * S);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.scale(S, S);
    this.canvas = c; this.ctx = ctx; this.pages.push(c);
    this.y = M;
    if (withHeader) this.header();
  }
  finishPage() {
    const l = layout(this.ctx, `${this.footer} — صفحة ${this.pages.length}`, 8, false, W - 2 * M, CENTER, false, Infinity, GRAY);
    drawLayout(this.ctx, l, M, H - M + 6);
  }
  header() {
    const { logo } = this.a, lh = 60, lw = lh * logo.width / logo.height;
    this.ctx.drawImage(logo, W - M - lw, this.y, lw, lh);
    const l = layout(this.ctx, COMPANY, 17, true, W - 2 * M - lw - 12);
    drawLayout(this.ctx, l, M, this.y + (lh - l.height) / 2);
    this.y += lh + 8;
    this.line(this.y); this.y += 10;
  }
  line(yy, color = INK, w = 1.2, x1 = M, x2 = W - M) {
    const c = this.ctx; c.strokeStyle = color; c.lineWidth = w; c.beginPath(); c.moveTo(x1, yy); c.lineTo(x2, yy); c.stroke();
  }
  ensure(h, redo) { if (this.y + h > H - M - 14) { this.newPage(); if (redo) redo(); } }
  text(s, size, bold = false, align = RIGHT, gap = 4) {
    const l = layout(this.ctx, s, size, bold, W - 2 * M, align, false, PARA_MAX_LINES);
    this.ensure(l.height + gap);
    drawLayout(this.ctx, l, M, this.y); this.y += l.height + gap;
  }
  cellLayouts(cells, widths, size, bold, aligns) {
    return cells.map((c, i) => layout(this.ctx, c, size, bold, widths[i] - 2 * PAD, aligns[i], isNumeric(c), CELL_MAX_LINES));
  }
  rowHeight(cells, widths, size, bold, aligns) { return Math.max(0, ...this.cellLayouts(cells, widths, size, bold, aligns).map((l) => l.height)) + 2 * PAD; }
  row(cells, widths, size, bold, aligns, fill = null) {
    const ls = this.cellLayouts(cells, widths, size, bold, aligns);
    const h = Math.max(0, ...ls.map((l) => l.height)) + 2 * PAD;
    const c = this.ctx;
    if (fill) { c.fillStyle = fill; c.fillRect(M, this.y, W - 2 * M, h); }
    c.strokeStyle = GRID; c.lineWidth = 0.6;
    let xr = W - M;
    cells.forEach((_, i) => {
      const xl = xr - widths[i];
      c.strokeRect(xl, this.y, widths[i], h);
      drawLayout(c, ls[i], xl + PAD, this.y + PAD);
      xr = xl;
    });
    this.y += h;
    return h;
  }
  table(headers, widths, aligns, rows) {
    this.ensure(this.rowHeight(headers, widths, 10, true, aligns) + 30);
    this.row(headers, widths, 10, true, aligns, HEAD_FILL);
    for (const r of rows) {
      const h = this.rowHeight(r, widths, 10, false, aligns);
      if (this.y + h > H - M - 14) { this.newPage(); this.row(headers, widths, 10, true, aligns, HEAD_FILL); }
      this.row(r, widths, 10, false, aligns);
    }
  }
  signature() {
    const { stamp } = this.a, sh = 90;
    this.y += 18;
    this.ensure(sh + 44);
    const sw = sh * stamp.width / stamp.height, left = M + 10;
    drawLayout(this.ctx, layout(this.ctx, 'ختم الشركة', 10, true, sw, CENTER), left, this.y + 2);
    this.ctx.drawImage(stamp, left, this.y + 18, sw, sh);
    const rw = 170;
    drawLayout(this.ctx, layout(this.ctx, 'توقيع المستلم / العميل', 10, true, rw, RIGHT), W - M - rw, this.y + 2);
    this.line(this.y + 18 + sh * 0.7, GRID, 0.8, W - M - rw, W - M);
    this.y += sh + 30;
  }
}

async function build(body) {
  const a = await prepare();
  const s = new Sheet(a, COMPANY);
  s.newPage();
  body(s);
  s.finishPage();
  return s.pages;
}

export async function documentPages(v) {
  return build((s) => {
    s.text(v.title, 22, true, CENTER, 6);
    const half = (W - 2 * M) / 2;
    s.row([`الرقم: ${v.docNo}`, `التاريخ: ${ltr(v.dateText)}`], [half, half], 11, true, [RIGHT, RIGHT]);
    s.y += 8;
    const info = [`العميل: ${v.clientName}` + (v.clientPhone.trim() ? `     الهاتف: ${v.clientPhone}` : ''), `الملف: ${v.fileTitle}`];
    if (v.refText) info.push(v.refText);
    for (const t of info) s.text(t, 11, false, RIGHT, 3);
    s.y += 6;
    const wNo = 28, wAmt = 100, wOrig = v.showOriginal ? 92 : 0, wDesc = W - 2 * M - wNo - wAmt - wOrig;
    const headers = ['#', 'البيان'], widths = [wNo, wDesc], aligns = [CENTER, RIGHT];
    if (v.showOriginal) { headers.push('المبلغ الأصلي'); widths.push(wOrig); aligns.push(CENTER); }
    headers.push(`المبلغ (${v.currencyCode})`); widths.push(wAmt); aligns.push(CENTER);
    const rows = v.lines.map((l) => [String(l.no), l.description, ...(v.showOriginal ? [l.originalText] : []), l.amountText]);
    s.table(headers, widths, aligns, rows);
    const totalCells = [`${v.totalLabel} (${v.currencyName})`, v.totalText], tw = [W - 2 * M - wAmt, wAmt];
    s.ensure(s.rowHeight(totalCells, tw, 11, true, [RIGHT, CENTER]) + 60);
    s.row(totalCells, tw, 11, true, [RIGHT, CENTER], HEAD_FILL);
    s.y += 10;
    if (v.rateNote) s.text(v.rateNote, 9.5, false, RIGHT, 6);
    s.text(v.amountInWords, 11, true, RIGHT, 10);
    s.signature();
  });
}

export async function statementPages(v) {
  return build((s) => {
    s.text(v.title, 22, true, CENTER, 6);
    s.text(`العميل: ${v.clientName}`, 11, false, RIGHT, 3);
    s.text(`الملف: ${v.fileTitle}`, 11, false, RIGHT, 3);
    s.text(`بتاريخ: ${ltr(v.dateText)}     (المبالغ بالدولار ${v.currencyCode})`, 11, false, RIGHT, 8);
    const wDate = 62, wNum = 66, wDoc = 70, wDesc = W - 2 * M - wDate - 3 * wNum - wDoc;
    s.table(['التاريخ', 'البيان', 'له', 'عليه', 'الرصيد', 'المستند'], [wDate, wDesc, wNum, wNum, wNum, wDoc], [CENTER, RIGHT, CENTER, CENTER, CENTER, CENTER],
      v.rows.map((r) => [r.dateText, r.description, r.creditText, r.debitText, r.balanceText, r.docNo]));
    s.y += 8;
    const bw = [W - 2 * M - 110, 110];
    s.ensure(s.rowHeight([v.balanceLabel, v.balanceText], bw, 11, true, [RIGHT, CENTER]) + 20);
    s.row([v.balanceLabel, v.balanceText], bw, 11, true, [RIGHT, CENTER], HEAD_FILL);
    if (v.perDecl.length) {
      s.y += 14;
      s.text(v.perDeclTitle, 10.5, true, RIGHT, 4);
      s.table([v.perDeclHeader, v.perDeclValueHeader], [W - 2 * M - 110, 110], [RIGHT, CENTER], v.perDecl.map(([a, b]) => [a, b]));
    }
    s.signature();
  });
}

// ---------------------------------------------------------------- كتابة ملف PDF من صور الصفحات
function canvasJpeg(c, q = 0.86) {
  return new Promise((ok, no) => c.toBlob((b) => (b ? b.arrayBuffer().then((x) => ok(new Uint8Array(x)), no) : no(new Error('تعذّر رسم الصفحة'))), 'image/jpeg', q));
}
export async function pagesToPdf(pages, title = '') {
  const te = new TextEncoder();
  const chunks = []; let len = 0; const offs = [];
  const push = (x) => { const b = typeof x === 'string' ? te.encode(x) : x; chunks.push(b); len += b.length; };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const n = pages.length;
  // 1 catalog, 2 pages, 3 info، بعدين لكل صفحة: page, image, content
  const obj = (id, body) => { offs[id] = len; push(`${id} 0 obj\n`); if (typeof body === 'string') push(body); else body(); push('\nendobj\n'); };
  const kids = pages.map((_, i) => `${4 + i * 3} 0 R`).join(' ');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${n} >>`);
  const hex = (s) => '<FEFF' + Array.from(s).map((ch) => { const c = ch.codePointAt(0); if (c > 0xffff) { const h = Math.floor((c - 0x10000) / 0x400) + 0xd800, l = ((c - 0x10000) % 0x400) + 0xdc00; return h.toString(16).padStart(4, '0') + l.toString(16).padStart(4, '0'); } return c.toString(16).padStart(4, '0'); }).join('').toUpperCase() + '>';
  obj(3, `<< /Title ${hex(title)} /Producer (Yousuf Customs iOS) /Creator ${hex(COMPANY)} >>`);
  for (let i = 0; i < n; i++) {
    const c = pages[i];
    const jpg = await canvasJpeg(c);
    const pid = 4 + i * 3, iid = pid + 1, cid = pid + 2;
    obj(pid, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${iid} 0 R >> >> /Contents ${cid} 0 R >>`);
    obj(iid, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${c.width} /Height ${c.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`);
      push(jpg); push('\nendstream');
    });
    const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    obj(cid, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }
  const xref = len, total = 4 + n * 3;
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
  push(x + `trailer\n<< /Size ${total} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}
