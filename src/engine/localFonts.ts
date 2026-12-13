import type { FontDescriptor } from '../core/schema/types';

/** Read the typographic family name from a TrueType or OpenType name table. */
export function readFontFamily(bytes: ArrayBuffer): string {
  const data = new DataView(bytes);
  if (data.byteLength < 12 || ![0x00010000, 0x4f54544f].includes(data.getUint32(0))) {
    throw new Error('请选择有效的 TTF 或 OTF 字体');
  }
  const tableCount = data.getUint16(4);
  for (let index = 0; index < tableCount; index++) {
    const table = 12 + index * 16;
    if (table + 16 > data.byteLength) break;
    if (data.getUint32(table) !== 0x6e616d65) continue;
    const start = data.getUint32(table + 8);
    const end = start + data.getUint32(table + 12);
    if (end > data.byteLength || start + 6 > end) break;
    const count = data.getUint16(start + 2);
    const strings = start + data.getUint16(start + 4);
    let family = '';
    let best = -1;
    for (let record = start + 6, index = 0; index < count && record + 12 <= end; index++, record += 12) {
      const platform = data.getUint16(record);
      const language = data.getUint16(record + 4);
      const name = data.getUint16(record + 6);
      if ((platform !== 0 && platform !== 3) || (name !== 16 && name !== 1)) continue;
      const size = data.getUint16(record + 8);
      const offset = strings + data.getUint16(record + 10);
      if (size % 2 || offset + size > end) continue;
      const score = (name === 16 ? 2 : 0) + (language === 0x0409 ? 1 : 0);
      if (score <= best) continue;
      const value = new TextDecoder('utf-16be').decode(new Uint8Array(bytes, offset, size)).trim();
      if (!value || /[\u0000-\u001f\u007f]/u.test(value)) continue;
      family = value;
      best = score;
    }
    if (family) return family;
    break;
  }
  throw new Error('字体文件缺少可识别的家族名称');
}

const mountedFonts = new Map<string, FontFace>();

export async function mountLocalPreviewFont(descriptor: FontDescriptor, bytes: ArrayBuffer) {
  if (mountedFonts.has(descriptor.id)) return;
  const face = await new FontFace(descriptor.id, bytes).load();
  document.fonts.add(face);
  const style = document.createElement('style');
  style.dataset.pressroomFont = descriptor.id;
  style.textContent = `.${CSS.escape(descriptor.id)}{font-family:${JSON.stringify(descriptor.id)},serif}`;
  document.head.append(style);
  mountedFonts.set(descriptor.id, face);
}

export function clearLocalPreviewFonts() {
  for (const face of mountedFonts.values()) document.fonts.delete(face);
  for (const style of document.querySelectorAll('style[data-pressroom-font]')) style.remove();
  mountedFonts.clear();
}
