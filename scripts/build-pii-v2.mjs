// 由 src/pii-v2/ 組出可離線使用的單檔。用法：node scripts/build-pii-v2.mjs [--check]
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(root + p, 'utf8');
const lib = (f) => {
  const code = read('node_modules/pdfjs-dist/legacy/build/' + f).replace(/\/\/# sourceMappingURL=.*$/m, '');
  if (/<\/script|<!--/i.test(code)) throw new Error(f + ' 含有無法直接內嵌的字串');
  return '<script type="module">\n' + code + '\n</script>';
};
// 中文與港台常用的 CMap；缺少時 PDF 內嵌字型以外的中文會無法顯示
const cmaps = Object.fromEntries(readdirSync(root + 'node_modules/pdfjs-dist/cmaps')
  .filter((f) => /^(Adobe-CNS1|UniCNS|B5|ETen|CNS|HK|ETHK|Adobe-GB1|UniGB|GB).*\.bcmap$/.test(f)).sort()
  .map((f) => [f.replace('.bcmap', ''), readFileSync(root + 'node_modules/pdfjs-dist/cmaps/' + f).toString('base64')]));
const vendor = [
  '<!-- 內嵌 pdf.js 4.10.38（Apache-2.0，© Mozilla Foundation）與 Adobe CMap（BSD 3-Clause，© Adobe） -->',
  '<script>/*\n' + read('node_modules/pdfjs-dist/cmaps/LICENSE').replace(/\*\//g, '* /') + '\n*/</script>',
  lib('pdf.worker.min.mjs'), lib('pdf.min.mjs'),
  '<script>globalThis.PM_CMAPS=' + JSON.stringify(cmaps) + ';</script>'
].join('\n');
const html = read('src/pii-v2/app.html')
  .replace('<!--PDFJS-->', () => vendor)
  .replace('/*PMDEEP*/', () => read('src/pii-v2/deep.js'));
const out = root + 'downloads/pii-masking-tool-v2.0.html';
if (process.argv.includes('--check')) {
  if (readFileSync(out, 'utf8') !== html) { console.error('v2.0 單檔與原始碼不一致，請重新建置'); process.exit(1); }
  console.log('v2.0 單檔與原始碼一致');
} else {
  writeFileSync(out, html);
  console.log('built', out.replace(root, ''), (html.length / 1e6).toFixed(2) + ' MB');
}
