// 獨立防漏檢查：不使用工具本身的任何程式。
import { unzipSync } from 'fflate';

const decode = (b) => {
  if (b[0] === 0xff && b[1] === 0xfe) return Buffer.from(b).toString('utf16le');
  return Buffer.from(b).toString('utf8');
};
// 回傳輸出檔中所有「層」的文字：原始位元組、每個部件、XML 去標籤後的串接文字（抓拆開的 run）
export function layers(name, bytes) {
  const out = [{ where: name + ' (bytes)', text: decode(bytes) }];
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    for (const [p, b] of Object.entries(unzipSync(bytes))) {
      const t = decode(b);
      out.push({ where: p, text: t }, { where: p + ' (name)', text: p }, { where: p + ' (joined)', text: t.replace(/<[^>]*>/g, '') });
    }
  }
  return out;
}
export function leaks(name, bytes, tokens) {
  const found = [];
  for (const l of layers(name, bytes)) {
    const half = l.text.replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    tokens.forEach((t, i) => { if (l.text.includes(t) || half.includes(t)) found.push({ where: l.where, token: i }); });
  }
  return found;
}
