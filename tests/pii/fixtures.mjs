// 合成測資工廠：全部虛構，固定種子，同一輸出可在任何作業系統重現。
import { zipSync, strToU8 } from 'fflate';
import { deflateSync } from 'node:zlib';

/* ---------- 合成 token ---------- */
const pad = (n, w) => String(n).padStart(w, '0');
export const phone = (i) => `09${pad(10 + (i % 80), 2)}-${pad(100 + i, 3)}-${pad((i * 37) % 1000, 3)}`;
export const email = (i) => `synthetic${pad(i, 4)}@example.com`;
export function twId(i) {
  const body = '1' + pad(2000000 + i * 13, 7);
  const n = 10; // A
  let sum = 1 + 0 * 9;
  [8, 7, 6, 5, 4, 3, 2, 1].forEach((w, k) => { sum += Number(body[k]) * w; });
  return 'A' + body + ((10 - (sum % 10)) % 10);
}
const tok = (i) => [phone(i), email(i)];

/* ---------- Big5 / UTF-16 ---------- */
let big5Map;
function big5(str) {
  if (!big5Map) {
    big5Map = new Map();
    const d = new TextDecoder('big5');
    for (let a = 0x81; a <= 0xfe; a++) for (let b = 0x40; b <= 0xfe; b++) {
      const c = d.decode(new Uint8Array([a, b]));
      if ([...c].length === 1 && c !== '\ufffd' && !big5Map.has(c)) big5Map.set(c, [a, b]);
    }
  }
  return new Uint8Array([...str].flatMap((c) => (c.charCodeAt(0) < 128 ? [c.charCodeAt(0)] : big5Map.get(c) ?? [0x3f])));
}
const utf16 = (s) => new Uint8Array(Buffer.from('\ufeff' + s, 'utf16le'));
const cat = (...a) => new Uint8Array(Buffer.concat(a.map((x) => Buffer.from(x))));

/* ---------- 圖片 ---------- */
export const GPS_MARK = 'GPSMARK-SYNTHETIC';
export const AUTHOR_MARK = 'AUTHORMARK-SYNTHETIC';
function seg(marker, data) {
  const len = data.length + 2;
  return cat([0xff, marker, len >> 8, len & 255], data);
}
// 把含合成 EXIF／XMP／註解的區段插到一張正常 JPEG 前面
export function dirtyJpeg(base, orientation = 1) {
  const tiff = Buffer.alloc(8 + 2 + 2 * 12 + 4);
  tiff.write('MM'); tiff.writeUInt16BE(42, 2); tiff.writeUInt32BE(8, 4); tiff.writeUInt16BE(2, 8);
  tiff.writeUInt16BE(0x0112, 10); tiff.writeUInt16BE(3, 12); tiff.writeUInt32BE(1, 14); tiff.writeUInt16BE(orientation, 18);
  tiff.writeUInt16BE(0x013b, 22); tiff.writeUInt16BE(2, 24); tiff.writeUInt32BE(AUTHOR_MARK.length + 1, 26); tiff.writeUInt32BE(tiff.length, 30);
  const exif = cat(strToU8('Exif\0\0'), tiff, strToU8(AUTHOR_MARK + '\0' + GPS_MARK));
  return cat(base.slice(0, 2), seg(0xe1, exif), seg(0xe1, strToU8('http://ns.adobe.com/xap/1.0/\0<x>' + GPS_MARK + '</x>')), seg(0xfe, strToU8(AUTHOR_MARK)), base.slice(2));
}
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), Buffer.from(data)]);
  let c = 0xffffffff; for (const b of body) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  const out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE((c ^ 0xffffffff) >>> 0, body.length + 4);
  return out;
}
export function png(w = 40, h = 30, extra = true) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * Math.min(h, 2000), 200);
  for (let y = 0; y < Math.min(h, 2000); y++) raw[y * (w * 3 + 1)] = 0;
  return cat([137, 80, 78, 71, 13, 10, 26, 10], chunk('IHDR', ihdr),
    ...(extra ? [chunk('tEXt', Buffer.from('Author\0' + AUTHOR_MARK)), chunk('eXIf', Buffer.from(GPS_MARK))] : []),
    chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)));
}

/* ---------- OOXML ---------- */
const X = (s) => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + s);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const PR = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OD = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const WNS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const SNS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rels = (...r) => X(`<Relationships xmlns="${PR}">${r.map(([id, type, target, ext]) => `<Relationship Id="${id}" Type="${OD}/${type}" Target="${esc(target)}"${ext ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`);
const types = (main, ct) => X(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Override PartName="/${main}" ContentType="application/vnd.openxmlformats-officedocument.${ct}+xml"/></Types>`);
const run = (t, rpr = '') => `<w:r>${rpr}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
const para = (...inner) => `<w:p>${inner.join('')}</w:p>`;
const wroot = (tag, body) => X(`<w:${tag} xmlns:w="${WNS}" xmlns:r="${OD}">${body}</w:${tag}>`);
export function docx(body, parts = {}, docRels = []) {
  return zipSync({
    '[Content_Types].xml': types('word/document.xml', 'wordprocessingml.document.main'),
    '_rels/.rels': rels(['rId1', 'officeDocument', 'word/document.xml']),
    'word/document.xml': wroot('document', `<w:body>${para(run('保留內容 KEEPWORD'))}${body}</w:body>`),
    ...(docRels.length ? { 'word/_rels/document.xml.rels': rels(...docRels) } : {}),
    ...parts
  });
}
const cell = (ref, v) => `<c r="${ref}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
const sheetXml = (rows, after = '') => X(`<worksheet xmlns="${SNS}"><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, j) => cell(String.fromCharCode(65 + j) + (i + 1), v)).join('')}</row>`).join('')}</sheetData>${after}</worksheet>`);
export function xlsx(sheets, parts = {}) {
  return zipSync({
    '[Content_Types].xml': types('xl/workbook.xml', 'spreadsheetml.sheet.main'),
    '_rels/.rels': rels(['rId1', 'officeDocument', 'xl/workbook.xml']),
    'xl/workbook.xml': X(`<workbook xmlns="${SNS}" xmlns:r="${OD}"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"${s.state ? ` state="${s.state}"` : ''}/>`).join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': rels(...sheets.map((_, i) => [`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`])),
    ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.rows, s.after)])),
    ...parts
  });
}

/* ---------- PDF（手寫，位置已知） ---------- */
export function pdf({ pages, info, annots, attach, encrypt, overlay, js }) {
  const objs = [];
  const add = (s) => (objs.push(s), objs.length);
  const catalog = add(''), tree = add(''), font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const kids = pages.map((lines, p) => {
    let content = lines.map((t, i) => `BT /F1 12 Tf 50 ${750 - i * 30} Td (${t}) Tj ET`).join('\n');
    if (overlay) content += '\n0 g 45 740 250 24 re f';
    const c = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    const a = p === 0 && annots ? annots.map((t) => add(`<< /Type /Annot /Subtype /Text /Rect [300 700 320 720] /Contents (${t}) /T (${AUTHOR_MARK}) >>`)) : [];
    return add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 595 842] /Contents ${c} 0 R /Resources << /Font << /F1 ${font} 0 R >> >>${a.length ? ` /Annots [${a.map((n) => n + ' 0 R').join(' ')}]` : ''} >>`);
  });
  let names = '';
  if (attach) {
    const f = add(`<< /Type /EmbeddedFile /Length ${attach.length} >>\nstream\n${attach}\nendstream`);
    const spec = add(`<< /Type /Filespec /F (secret.txt) /EF << /F ${f} 0 R >> >>`);
    names = ` /Names << /EmbeddedFiles << /Names [(secret.txt) ${spec} 0 R] >> >>`;
  }
  const action = js ? ` /OpenAction << /S /JavaScript /JS (app.alert\\('${js}'\\)) >>` : '';
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R${names}${action} >>`;
  objs[tree - 1] = `<< /Type /Pages /Kids [${kids.map((k) => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
  const inf = info ? add(`<< /Author (${info}) /Title (${info}) >>`) : 0;
  const enc = encrypt ? add(`<< /Filter /Standard /V 1 /R 2 /O <${'ab'.repeat(32)}> /U <${'cd'.repeat(32)}> /P -4 >>`) : 0;
  let out = '%PDF-1.7\n';
  const offs = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => pad(o, 10) + ' 00000 n \n').join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R${inf ? ` /Info ${inf} 0 R` : ''}${enc ? ` /Encrypt ${enc} 0 R /ID [<00> <00>]` : ''} >>\nstartxref\n${xref}\n%%EOF\n`;
  return strToU8(out);
}

/* ---------- 全部案例 ---------- */
export function buildFixtures({ jpeg }) {
  const F = [];
  let n = 0;
  const add = (group, label, file, bytes, o = {}) => F.push({ id: `${group}-${pad(F.length + 1, 3)}`, group, label, file, bytes, expect: 'ok', remove: [], keep: [], ...o });
  const ok = (group, label, ext, make, o = {}) => { const i = ++n; const t = tok(i); add(group, label, `f${pad(i, 3)}.${ext}`, make(t[0], t[1], i), { remove: t, ...o }); };
  const no = (group, label, file, bytes, reason) => add(group, label, file, bytes, { expect: 'reject', reason });
  const csv = (p, e, extra = '') => `姓名,電話,Email,備註\n王小明,${p},${e},KEEPWORD${extra}\n`;

  /* CSV */
  ok('csv', 'UTF-8', 'csv', (p, e) => strToU8(csv(p, e)), { keep: ['KEEPWORD'] });
  ok('csv', 'UTF-8 BOM', 'csv', (p, e) => cat([0xef, 0xbb, 0xbf], strToU8(csv(p, e))), { keep: ['KEEPWORD'] });
  ok('csv', 'Big5', 'csv', (p, e) => big5(csv(p, e)), { keep: ['KEEPWORD', '備註'] });
  ok('csv', 'UTF-16LE', 'csv', (p, e) => utf16(csv(p, e)), { keep: ['KEEPWORD'] });
  ok('csv', '引號逗號換行', 'csv', (p, e) => strToU8(`備註,Email\n"逗號, ""引號""\n換行 ${p} KEEPWORD",${e}\n`), { keep: ['KEEPWORD', '引號'] });
  ok('csv', '分號分隔', 'csv', (p, e) => strToU8(`電話;Email\n${p};${e}\n`));
  ok('csv', 'Tab 分隔', 'tsv', (p, e) => strToU8(`電話\tEmail\n${p}\t${e}\n`));
  for (const [label, formula] of [['=', '=HYPERLINK("x")'], ['@', '@SUM(1)'], ['+', '+1+cmd|x!A1'], ['-', '-2+3+cmd|x!A1']]) {
    ok('csv', '公式字首 ' + label, 'csv', (p, e) => strToU8(`值,電話,Email\n"${formula.replace(/"/g, '""')}",${p},${e}\n`), { noFormula: true });
  }
  ok('csv', '沒有表頭列（第一列就是資料）', 'csv', (p, e) => strToU8(`${p},${e}\nKEEPWORD,x\n`), { keep: ['KEEPWORD'] });
  ok('csv', 'Unicode 與表情符號', 'csv', (p, e) => strToU8(`備註,Email\n😀 ＫＥＥＰ KEEPWORD ${p},${e}\n`), { keep: ['KEEPWORD', '😀'] });
  ok('csv', '全形數字電話', 'csv', (p, e) => strToU8(`電話,Email\n${p.replace(/\d/g, (d) => String.fromCharCode(0xff10 + +d))},${e}\n`));
  for (let k = 0; k < 4; k++) {
    const i = ++n, id = twId(i);
    add('csv', '身分證字號 ' + k, `id${k}.csv`, strToU8(`身分證字號,備註\n${id},KEEPWORD\n`), { remove: [id], keep: ['KEEPWORD'] });
  }
  for (const [label, v] of [['居留證舊式', 'AB12345678'], ['居留證新式 8', 'A800000014'], ['居留證新式 9', 'F900000017'], ['市話分機', '(02) 2939-3091 分機 62547'], ['市話 #', '02-2345-6789#123'], ['複合地址', '臺北市文山區指南路二段64號3樓之1'], ['地址巷弄', '新北市板橋區文化路一段188巷3弄5號'], ['IPv6', '2001:0db8:85a3::8a2e:0370:7334']]) {
    add('csv', label, `${label}.csv`, strToU8(`內容,備註\n${v},KEEPWORD\n`), { remove: [v], keep: ['KEEPWORD'], enable: ['ipv6', 'extension'] });
  }
  add('csv', '時間與一般詞彙不可誤判', 'false-positive.csv', strToU8('時間,備註\n12:30:45,高雄高中王牌通知\n'), { keep: ['12:30:45', '高雄高中王牌通知'], enable: ['ipv6'] });
  { const i = ++n; add('csv', '檔名含個資', `王小明_${phone(i)}.csv`, strToU8(csv('無', email(i))), { remove: [email(i)], nameRemove: ['王小明', phone(i)] }); }
  no('csv', '混合編碼（UTF-8 與 Big5 混在一起）', 'mixed.csv', cat(strToU8('姓名,備註\n王小明,測試\n'), big5('陳美玲,資料\n')), '編碼');
  no('csv', '無法解碼的位元組', 'garbage.csv', cat(strToU8('a,b\n'), [0xff, 0xff, 0x80, 0x0a]), '編碼');
  no('csv', '空檔案', 'empty.csv', new Uint8Array(0), '空');
  no('csv', '二進位冒充 CSV', 'binary.csv', new Uint8Array([0, 1, 2, 0, 0, 3, 0, 4]), '編碼');

  /* XLSX */
  const basic = (p, e) => [{ name: '名單', rows: [['電話', 'Email', '備註'], [p, e, 'KEEPWORD']] }];
  const xl = (label, make, o) => ok('xlsx', label, 'xlsx', make, { keep: ['KEEPWORD'], ...o });
  xl('一般', (p, e) => xlsx(basic(p, e)));
  xl('sharedStrings', (p, e) => xlsx([{ name: 'S', rows: [['備註'], ['KEEPWORD']] }], { 'xl/sharedStrings.xml': X(`<sst xmlns="${SNS}"><si><t>${p}</t></si><si><t>${e}</t></si></sst>`) }));
  for (const state of ['hidden', 'veryHidden']) {
    xl(`${state} 工作表`, (p, e) => xlsx([{ name: 'S', rows: [['備註'], ['KEEPWORD']] }, { name: 'H', state, rows: [['電話', 'Email'], [p, e]] }]), { report: ['隱藏工作表'] });
  }
  const part = (path, make, report) => (p, e) => xlsx(basic('無', 'x'), { [path]: make(p, e) });
  for (const [label, path, rep] of [
    ['批註', 'xl/comments1.xml', '批註'], ['樞紐快取', 'xl/pivotCache/pivotCacheRecords1.xml', '樞紐分析快取'], ['core 屬性', 'docProps/core.xml', '文件屬性'],
    ['custom 屬性', 'docProps/custom.xml', '文件屬性'], ['外部連結', 'xl/externalLinks/externalLink1.xml', '外部連結'], ['繪圖文字方塊', 'xl/drawings/drawing1.xml', '圖片'],
    ['巨集', 'xl/vbaProject.bin', '巨集'], ['嵌入物', 'xl/embeddings/oleObject1.bin', '嵌入物']
  ]) xl(label, part(path, (p, e) => X(`<x><t>${p} ${e} ${AUTHOR_MARK}</t></x>`)), { report: [rep], remove2: [AUTHOR_MARK] });
  xl('公式快取', (p, e) => xlsx([{ name: 'S', rows: [['備註'], ['KEEPWORD']] }, { name: 'F', rows: [['值']], after: '' }], { 'xl/worksheets/sheet2.xml': X(`<worksheet xmlns="${SNS}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>值</t></is></c></row><row r="2"><c r="A2" t="str"><f>"${p}"&amp;"${e}"</f><v>${p} ${e}</v></c></row></sheetData></worksheet>`) }));
  xl('頁首頁尾', (p, e) => xlsx([{ name: 'S', rows: [['備註'], ['KEEPWORD']], after: `<headerFooter><oddHeader>${p} ${e}</oddHeader></headerFooter>` }]));
  xl('定義名稱', (p, e) => xlsx(basic(p, e)));
  xl('工作表名稱含個資', (p, e) => xlsx([{ name: p, rows: [['Email', '備註'], [e, 'KEEPWORD']] }]));
  xl('表頭含個資', (p, e) => xlsx([{ name: 'S', rows: [[p, e], ['KEEPWORD', 'x']] }]));
  for (let k = 0; k < 6; k++) xl('多工作表組合 ' + k, (p, e) => xlsx(Array.from({ length: k + 2 }, (_, s) => ({ name: 'S' + s, rows: [['電話', 'Email', '備註'], [p, e, 'KEEPWORD']] }))));
  no('xlsx', '壓縮炸彈', 'bomb.xlsx', xlsx(basic('1', '2'), { 'xl/media/bomb.bin': new Uint8Array(210e6) }), '過大');
  no('xlsx', '路徑穿越', 'slip.xlsx', xlsx(basic('1', '2'), { '../../evil.xml': strToU8('x') }), '路徑');
  no('xlsx', 'DOCTYPE／實體', 'xxe.xlsx', xlsx(basic('1', '2'), { 'xl/sharedStrings.xml': strToU8('<!DOCTYPE x [<!ENTITY a "b">]><sst/>') }), '不安全');
  no('xlsx', '損毀', 'broken.xlsx', xlsx(basic('1', '2')).slice(0, 60), '無法');
  no('xlsx', 'XML 損毀', 'badxml.xlsx', xlsx(basic('1', '2'), { 'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData>') }), '損毀');
  no('xlsx', '加密（CFB 容器）', 'locked.xlsx', cat([0xd0, 0xcf, 0x11, 0xe0], new Uint8Array(64)), '密碼');
  no('xlsx', '不是 XLSX 的 zip', 'other.xlsx', zipSync({ 'a.txt': strToU8('x') }), 'XLSX');

  /* DOCX */
  const dc = (label, make, o) => ok('docx', label, 'docx', make, { keep: ['KEEPWORD'], ...o });
  const line = (p, e) => `電話 ${p}，Email ${e}`;
  dc('內文', (p, e) => docx(para(run(line(p, e)))));
  dc('文字拆成多個 run', (p, e) => docx(para(...[...line(p, e)].map((c) => run(c)))));
  dc('追蹤修訂刪除', (p, e) => docx(para(`<w:del w:author="${AUTHOR_MARK}"><w:r><w:delText>${line(p, e)}</w:delText></w:r></w:del>`)), { remove2: [AUTHOR_MARK] });
  dc('追蹤修訂插入', (p, e) => docx(para(`<w:ins w:author="${AUTHOR_MARK}">${run(line(p, e))}</w:ins>`)), { remove2: [AUTHOR_MARK] });
  dc('批註', (p, e) => docx('', { 'word/comments.xml': wroot('comments', `<w:comment w:id="0" w:author="${AUTHOR_MARK}">${para(run(line(p, e)))}</w:comment>`) }, [['rId9', 'comments', 'comments.xml']]), { remove2: [AUTHOR_MARK] });
  for (const [label, path, tag] of [['頁首', 'word/header1.xml', 'hdr'], ['頁尾', 'word/footer1.xml', 'ftr'], ['註腳', 'word/footnotes.xml', 'footnotes'], ['章節附註', 'word/endnotes.xml', 'endnotes']]) {
    dc(label, (p, e) => docx('', { [path]: wroot(tag, para(run(line(p, e)))) }));
  }
  for (const [label, path] of [['作者屬性', 'docProps/core.xml'], ['自訂屬性', 'docProps/custom.xml'], ['customXml', 'customXml/item1.xml'], ['敏感度標籤', 'docMetadata/LabelInfo.xml'], ['glossary', 'word/glossary/document.xml'], ['縮圖', 'docProps/thumbnail.jpeg']]) {
    dc(label, (p, e) => docx('', { [path]: X(`<cp xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>${AUTHOR_MARK}</dc:creator><dc:identifier>${p} ${e}</dc:identifier></cp>`) }), { remove2: [AUTHOR_MARK] });
  }
  dc('mailto 超連結', (p, e) => docx(para(`<w:hyperlink r:id="rId5">${run(p)}</w:hyperlink>`), {}, [['rId5', 'hyperlink', 'mailto:' + e, true]]));
  dc('欄位代碼', (p, e) => docx(para(`<w:r><w:instrText>HYPERLINK "mailto:${e}"</w:instrText></w:r>`, run(p))));
  dc('簡易欄位', (p, e) => docx(para(`<w:fldSimple w:instr="HYPERLINK mailto:${e}">${run(p)}</w:fldSimple>`)));
  dc('隱藏文字', (p, e) => docx(para(run(line(p, e), '<w:rPr><w:vanish/></w:rPr>'))), { report: ['隱藏文字'] });
  dc('外部範本與合併列印', (p, e) => docx('', { 'word/settings.xml': wroot('settings', `<w:attachedTemplate r:id="rId1"/><w:mailMerge><w:query w:val="${p}"/></w:mailMerge><w:docVars><w:docVar w:name="m" w:val="${e}"/></w:docVars>`), 'word/_rels/settings.xml.rels': rels(['rId1', 'attachedTemplate', `file:///C:/Users/${e}/t.dotx`, true]) }));
  dc('外部圖片連結', (p, e) => docx('', {}, [['rId7', 'image', `file://server/${p}/${e}.png`, true]]));
  dc('書籤名稱', (p, e) => docx(para(`<w:bookmarkStart w:id="1" w:name="${e}"/>`, run(p), '<w:bookmarkEnd w:id="1"/>')));
  dc('JPEG 圖片含 GPS', (p, e) => docx(para(run(line(p, e))), { 'word/media/image1.jpg': dirtyJpeg(jpeg) }), { remove2: [AUTHOR_MARK, GPS_MARK] });
  dc('PNG 圖片含文字中繼資料', (p, e) => docx(para(run(line(p, e))), { 'word/media/image1.png': png() }), { remove2: [AUTHOR_MARK, GPS_MARK] });
  dc('無個資的圖表', (p, e) => docx(para(run(line(p, e))), { 'word/charts/chart1.xml': X('<c><t>第一季</t></c>') }));
  dc('表格欄位姓名', (p, e) => docx(`<w:tbl><w:tr><w:tc>${para(run('電話'))}</w:tc><w:tc>${para(run('Email'))}</w:tc></w:tr><w:tr><w:tc>${para(run(p))}</w:tc><w:tc>${para(run(e))}</w:tc></w:tr></w:tbl>`));
  no('docx', '圖表內含個資', 'chart-pii.docx', docx('', { 'word/charts/chart1.xml': X(`<c><t>${email(900)}</t></c>`) }), '圖表');
  no('docx', '嵌入附件', 'embed.docx', docx('', { 'word/embeddings/o.bin': strToU8('x') }), '嵌入');
  no('docx', '巨集', 'macro.docx', docx('', { 'word/vbaProject.bin': strToU8('x') }), '巨集');
  no('docx', '未知部件', 'unknown.docx', docx('', { 'word/mystery.bin': strToU8('x') }), '無法辨識');
  no('docx', 'altChunk', 'chunk.docx', docx('', { 'word/afchunk.mht': strToU8('x') }), '無法辨識');
  no('docx', 'TIFF 圖片', 'tiff.docx', docx('', { 'word/media/a.tiff': strToU8('II*') }), 'TIFF');
  no('docx', 'DOCTYPE', 'xxe.docx', docx('', { 'word/header1.xml': strToU8('<!DOCTYPE x [<!ENTITY a "b">]><a/>') }), '不安全');
  no('docx', '壓縮炸彈', 'bomb.docx', docx('', { 'word/media/b.png': new Uint8Array(210e6) }), '過大');
  no('docx', '損毀', 'broken.docx', docx('').slice(0, 60), '無法');

  /* 圖片：輸出不得含合成 GPS／作者 */
  for (const o of [1, 3, 6, 8]) add('image', 'JPEG 方向 ' + o, `o${o}.jpg`, dirtyJpeg(jpeg, o), { remove: [GPS_MARK, AUTHOR_MARK], orientation: o });
  add('image', 'PNG 中繼資料', 'meta.png', png(), { remove: [GPS_MARK, AUTHOR_MARK] });
  add('image', '大一點的 PNG', 'big.png', png(1200, 800), { remove: [GPS_MARK, AUTHOR_MARK] });
  no('image', 'GIF 不支援', 'a.gif', strToU8('GIF89a...'), '不支援');
  no('image', 'HEIC 不支援', 'a.heic', cat([0, 0, 0, 24], strToU8('ftypheic0000')), '不支援');
  no('image', '截斷的 JPEG', 'cut.jpg', dirtyJpeg(jpeg).slice(0, 40), '損毀');
  no('image', '尺寸過大', 'huge.png', png(20000, 20000, false), '過大');

  /* PDF */
  const pf = (label, make, o) => { const i = ++n, p = phone(i), e = email(i); add('pdf', label, `p${i}.pdf`, make(p, e), { remove: [p, e], ...o }); };
  pf('文字層', (p, e) => pdf({ pages: [[p, e, 'KEEPWORD']] }), { dark: 2 });
  pf('文件資訊', (p, e) => pdf({ pages: [[p, e]], info: AUTHOR_MARK }), { dark: 2, remove2: [AUTHOR_MARK] });
  pf('批註', (p, e) => pdf({ pages: [[p, e]], annots: [p + ' ' + e] }), { dark: 2, remove2: [AUTHOR_MARK], report: ['批註'] });
  pf('附件', (p, e) => pdf({ pages: [[p, e]], attach: p + ' ' + e }), { dark: 2, report: ['附件'] });
  pf('假遮罩（黑框蓋住但文字仍在）', (p, e) => pdf({ pages: [[p, e]], overlay: true }), { dark: 2 });
  pf('多頁', (p, e) => pdf({ pages: [[p], [e], ['KEEPWORD']] }), { pages: 3 });
  pf('內含 JavaScript', (p, e) => pdf({ pages: [[p, e]], js: AUTHOR_MARK }), { dark: 2, remove2: [AUTHOR_MARK] });
  no('pdf', '加密', 'locked.pdf', pdf({ pages: [['x']], encrypt: true }), '密碼');
  no('pdf', '損毀', 'broken.pdf', strToU8('%PDF-1.7\ngarbage'), '無法');
  no('pdf', '頁數過多', 'many.pdf', pdf({ pages: Array.from({ length: 61 }, () => ['x']) }), '頁');
  return F;
}
