/* =========================================================
 * 深層淨化（v2.0）：圖片中繼資料、PDF 光柵重建。全在本機，不使用網路。
 * 對外介面：globalThis.PMDeep
 * ========================================================= */
(function (G) {
'use strict';
const fail = (m) => { throw new G.PM.UserError(m); };
const concat = (list) => {
  const out = new Uint8Array(list.reduce((n, a) => n + a.length, 0));
  let p = 0; for (const a of list) { out.set(a, p); p += a.length; }
  return out;
};
const u32 = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const ascii = (b, i, n) => String.fromCharCode(...b.slice(i, i + n));

const isJpeg = (b) => b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF;
const isPng = (b) => b[0] === 0x89 && ascii(b, 1, 3) === 'PNG';

/* ---------- 圖片中繼資料（不重新壓縮） ---------- */
function exifOrientation(seg) {
  if (ascii(seg, 4, 4) !== 'Exif') return 0;
  const t = seg.slice(10), le = t[0] === 0x49;
  const r16 = (i) => le ? t[i] | (t[i + 1] << 8) : (t[i] << 8) | t[i + 1];
  const off = le ? (t[4] | (t[5] << 8) | (t[6] << 16)) : u32(t, 4);
  const n = r16(off);
  for (let k = 0; k < n && off + 14 + k * 12 <= t.length; k++) if (r16(off + 2 + k * 12) === 0x0112) return r16(off + 10 + k * 12);
  return 0;
}
function stripJpeg(b) {
  const bad = () => fail('圖片檔損毀或格式不完整，無法安全移除拍攝資訊。');
  const out = [b.slice(0, 2)];
  let i = 2, orientation = 0, scanned = false, removed = 0;
  while (i < b.length) {
    if (b[i] !== 0xFF) bad();
    const m = b[i + 1];
    if (m === 0xFF) { i++; continue; }
    if (m === 0xD9) {
      if (!scanned) bad();
      out.push(b.slice(i, i + 2));          // EOI 之後的附加資料（例如第二張影像）一律丟棄
      if (orientation > 1) out.splice(1, 0, new Uint8Array([0xFF, 0xE1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4D, 0x4D, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]));
      return { bytes: concat(out), removed: removed + (b.length - i - 2 > 0 ? 1 : 0) };
    }
    const len = (b[i + 2] << 8) | b[i + 3];
    if (!len || i + 2 + len > b.length) bad();
    const seg = b.slice(i, i + 2 + len);
    if (m === 0xE1 && !orientation) orientation = exifOrientation(seg);
    const meta = (m >= 0xE1 && m <= 0xEF && m !== 0xEE) || m === 0xFE;
    if (meta) removed++; else out.push(seg);
    i += 2 + len;
    if (m === 0xDA) {
      let j = i;
      while (j + 1 < b.length && !(b[j] === 0xFF && b[j + 1] !== 0 && b[j + 1] !== 0xFF && (b[j + 1] < 0xD0 || b[j + 1] > 0xD7))) j++;
      if (j + 1 >= b.length) bad();
      out.push(b.slice(i, j)); i = j; scanned = true;
    }
  }
  return bad();
}
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'sBIT', 'pHYs', 'bKGD', 'acTL', 'fcTL', 'fdAT']);
function stripPng(b) {
  const out = [b.slice(0, 8)];
  let i = 8, removed = 0;
  while (i + 12 <= b.length) {
    const len = u32(b, i), type = ascii(b, i + 4, 4);
    if (i + 12 + len > b.length) break;
    if (PNG_KEEP.has(type)) out.push(b.slice(i, i + 12 + len)); else removed++;
    i += 12 + len;
    if (type === 'IEND') return { bytes: concat(out), removed };
  }
  return fail('圖片檔損毀或格式不完整，無法安全移除中繼資料。');
}
const stripImage = (b) => isJpeg(b) ? stripJpeg(b) : isPng(b) ? stripPng(b) : fail('圖片檔損毀，或副檔名與內容不符。');

/* ---------- 圖片載入與輸出 ---------- */
const MAX_PIXELS = 40e6;
function headerSize(b) {
  if (isPng(b)) return [u32(b, 16), u32(b, 20)];
  for (let i = 2; i + 9 < b.length;) {
    const m = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return [(b[i + 7] << 8) | b[i + 8], (b[i + 5] << 8) | b[i + 6]];
    i += 2 + len;
  }
  return [0, 0];
}
function newCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
async function openImage(bytes) {
  stripImage(bytes);                                  // 先確認結構完整
  const [w, h] = headerSize(bytes);
  if (!w || !h || w * h > MAX_PIXELS) fail('圖片尺寸過大或無法判讀（上限約 4000 萬像素），請先縮小後再試。');
  let img;
  try { img = await createImageBitmap(new Blob([bytes]), { imageOrientation: 'from-image' }); }
  catch (e) { fail('圖片檔損毀，無法解碼。'); }
  const canvas = newCanvas(img.width, img.height);
  canvas.getContext('2d').drawImage(img, 0, 0);
  return { canvas, mime: isPng(bytes) ? 'image/png' : 'image/jpeg' };
}
const toBytes = (canvas, mime) => new Promise((res, rej) => canvas.toBlob(async (blob) => blob ? res(new Uint8Array(await blob.arrayBuffer())) : rej(new G.PM.UserError('瀏覽器無法產生輸出影像（可能記憶體不足）。')), mime, 0.92));
function burn(page) {
  const c = newCanvas(page.canvas.width, page.canvas.height), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(page.canvas, 0, 0);
  g.fillStyle = '#000';
  for (const b of page.boxes) if (b.on) g.fillRect(Math.floor(b.x), Math.floor(b.y), Math.ceil(b.w), Math.ceil(b.h));
  return c;
}

/* ---------- PDF ---------- */
const MAX_PAGES = 50;
class CMaps {
  async fetch({ name }) {
    const b64 = (G.PM_CMAPS || {})[name];
    if (!b64) throw new Error('missing cmap ' + name);
    return { cMapData: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), isCompressed: true };
  }
}
/* PDF 文字層常把中文存成相容字或部首碼位（⼩、⼭、⻑），看起來一樣但規則比不到。
   逐字換回一般漢字，長度不變，位置可直接沿用。 */
const RADICALS = { '⺟': '母', '⺠': '民', '⺩': '王', '⻁': '虎', '⻄': '西', '⻑': '長', '⻘': '青', '⻝': '食', '⻢': '馬', '⻤': '鬼', '⻥': '魚', '⻦': '鳥', '⻨': '麥', '⻩': '黃', '⻫': '齊', '⻭': '齒', '⻯': '龍', '⻱': '龜', '⻆': '角', '⻋': '車', '⻒': '長', '⻔': '門', '⻗': '雨', '⻚': '頁', '⻛': '風' };
const plain = (s) => Array.from(s, (c) => {
  if (RADICALS[c]) return RADICALS[c];
  const n = c.normalize('NFKC');
  return n.length === c.length ? n : c;
}).join('');
// 把同一基線上的文字片段併成一行，記下每段在行內的字元位置
function toLines(items) {
  const lines = [];
  for (const it of items) {
    if (!it.str) continue;
    const [a, b, , , x, y] = it.transform, size = Math.hypot(a, b) || it.height || 10;
    const dir = [a / size, b / size];
    const along = x * dir[0] + y * dir[1], across = -x * dir[1] + y * dir[0];
    let line = lines.find((l) => Math.abs(l.across - across) < size * 0.4 && Math.abs(l.dir[0] - dir[0]) < 0.01 && Math.abs(l.dir[1] - dir[1]) < 0.01);
    if (!line) lines.push(line = { across, dir, parts: [] });
    line.parts.push({ it, along, size, x, y });
  }
  for (const l of lines) {
    l.parts.sort((p, q) => p.along - q.along);
    let text = '', end = null;
    for (const p of l.parts) {
      if (end != null && p.along - end > p.size * 0.25) text += ' ';
      p.start = text.length; text += p.it.str; end = p.along + p.it.width;
    }
    l.text = plain(text);
  }
  return lines;
}
const measure = newCanvas(1, 1).getContext('2d');
function rectsFor(line, start, end, viewport) {
  const out = [];
  for (const p of line.parts) {
    const s = Math.max(start - p.start, 0), e = Math.min(end - p.start, p.it.str.length);
    if (e <= s) continue;
    measure.font = '100px sans-serif';
    const total = measure.measureText(p.it.str).width || 1;
    const x0 = p.it.width * measure.measureText(p.it.str.slice(0, s)).width / total - p.size * 0.5;
    const x1 = p.it.width * measure.measureText(p.it.str.slice(0, e)).width / total + p.size * 0.5;
    const [dx, dy] = line.dir, up = [-dy, dx];
    const pts = [[x0, -0.35], [x1, -0.35], [x0, 1.05], [x1, 1.05]].map(([u, v]) => viewport.convertToViewportPoint(p.x + dx * u + up[0] * v * p.size, p.y + dy * u + up[1] * v * p.size));
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    out.push({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
  }
  if (out.length < 2) return out;
  // 一個命中只算一個框（同一行的各片段取聯集）
  const x = Math.min(...out.map((r) => r.x)), y = Math.min(...out.map((r) => r.y));
  return [{ x, y, w: Math.max(...out.map((r) => r.x + r.w)) - x, h: Math.max(...out.map((r) => r.y + r.h)) - y }];
}
async function openPdf(bytes) {
  const pdfjs = G.pdfjsLib;
  if (!pdfjs || !G.pdfjsWorker) fail('PDF 元件沒有載入，無法安全處理 PDF。');
  if (new TextDecoder('latin1').decode(bytes).includes('/Encrypt')) fail('這個 PDF 有密碼保護或加密，請移除密碼後另存再試。');
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, stopAtErrors: true, useWorkerFetch: false, cMapPacked: true, CMapReaderFactory: CMaps, verbosity: 0 }).promise;
  } catch (e) { fail('無法開啟這個 PDF（可能已損毀或有密碼保護）。'); }
  try {
    if (doc.numPages > MAX_PAGES) fail('PDF 頁數超過 ' + MAX_PAGES + ' 頁，請拆分後再試。');
    const findings = [], pages = [];
    const add = (label, count) => { if (count) findings.push({ label, count }); };
    const meta = await doc.getMetadata().catch(() => ({ info: {} }));
    add('文件資訊與中繼資料', ['Author', 'Title', 'Subject', 'Keywords', 'Creator', 'Producer'].filter((k) => meta.info && meta.info[k]).length + (meta.metadata ? 1 : 0));
    add('附件', Object.keys((await doc.getAttachments()) || {}).length);
    add('指令碼（JavaScript）', Object.keys((await doc.getJSActions()) || {}).length + ((await doc.getOpenAction()) ? 1 : 0));
    let annots = 0;
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(2, Math.sqrt(16e6 / (base.width * base.height)));
      const viewport = page.getViewport({ scale });
      const canvas = newCanvas(Math.round(viewport.width), Math.round(viewport.height));
      await page.render({ canvasContext: canvas.getContext('2d'), viewport, intent: 'print' }).promise;
      const lines = toLines((await page.getTextContent()).items);
      const notes = (await page.getAnnotations()).filter((a) => a.subtype !== 'Link');
      annots += notes.length;
      pages.push({
        canvas, ptW: base.width, ptH: base.height, lines, viewport, boxes: [], noText: !lines.some((l) => l.text.trim()),
        notes: notes.map((a) => {
          const r = viewport.convertToViewportRectangle(a.rect);
          return { text: plain([a.contentsObj && a.contentsObj.str, a.fieldValue].flat().filter(Boolean).join(' ')), rect: { x: Math.min(r[0], r[2]), y: Math.min(r[1], r[3]), w: Math.abs(r[2] - r[0]), h: Math.abs(r[3] - r[1]) } };
        })
      });
    }
    add('批註與表單欄位', annots);
    return { pages, findings };
  } finally { await doc.destroy(); }
}

// 只含影像的 PDF：沒有文字層、批註、附件、資訊字典
async function buildPdf(pages) {
  const enc = new TextEncoder();
  const chunks = [enc.encode('%PDF-1.7\n')], offsets = [];
  let size = chunks[0].length;
  const push = (b) => { chunks.push(b); size += b.length; };
  const obj = (id, head, stream) => {
    offsets[id] = size;
    push(enc.encode(id + ' 0 obj\n' + head + (stream ? '\nstream\n' : '\n')));
    if (stream) { push(stream); push(enc.encode('\nendstream\n')); }
    push(enc.encode('endobj\n'));
  };
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Count ' + pages.length + ' /Kids [' + pages.map((_, i) => (3 + i * 3) + ' 0 R').join(' ') + '] >>');
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i], c = burn(p), jpg = await toBytes(c, 'image/jpeg'), id = 3 + i * 3;
    const w = p.ptW.toFixed(2), h = p.ptH.toFixed(2);
    obj(id, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + w + ' ' + h + '] /Resources << /XObject << /Im ' + (id + 2) + ' 0 R >> >> /Contents ' + (id + 1) + ' 0 R >>');
    const content = enc.encode('q ' + w + ' 0 0 ' + h + ' 0 0 cm /Im Do Q');
    obj(id + 1, '<< /Length ' + content.length + ' >>', content);
    obj(id + 2, '<< /Type /XObject /Subtype /Image /Width ' + c.width + ' /Height ' + c.height + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpg.length + ' >>', jpg);
  }
  const xref = size;
  push(enc.encode('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n' + offsets.slice(1).map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n'));
  return concat(chunks);
}

G.PMDeep = { isJpeg, isPng, stripImage, openImage, openPdf, buildPdf, burn, toBytes, rectsFor };
})(globalThis);
