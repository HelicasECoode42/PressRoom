import JSZip from 'jszip';
import type { BookProject, ContentBlock, TemplateRecord } from '../core/schema/types';
import { generateTypstSource } from '../core/typst/generator';

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** 导出完整 .typ 源码工程包（ZIP），连同装饰图一并打包方便本地 Typst CLI 继续二次魔改 */
export async function exportTypstProjectZip(
  project: BookProject,
  chapterBlocksMap: Record<string, ContentBlock[]>,
  includeBleed: boolean,
  decorBlobs?: Record<string, { ext: string; bytes: Uint8Array }>,
): Promise<void> {
  const zip = new JSZip();
  const decorFileMap: Record<string, string> = {};
  if (decorBlobs) {
    for (const [layerId, info] of Object.entries(decorBlobs)) {
      const relPath = `decor/${layerId}.${info.ext}`;
      decorFileMap[layerId] = relPath;
      zip.file(relPath, info.bytes);
    }
  }
  const mainTyp = generateTypstSource(project, chapterBlocksMap, { includeBleed, decorFileMap });
  zip.file('main.typ', mainTyp);
  zip.file(
    'README-PRINT.txt',
    `PressRoom 导出源码包\n书名：${project.meta.title}\n作者：${project.meta.author}\n\n本地编译命令：\n  typst compile main.typ output.pdf\n\n如需旧式印厂全文字转曲（需本机安装 Ghostscript）：\n  gs -o output-outlined.pdf -dNoOutputFonts -sDEVICE=pdfwrite output.pdf\n`,
  );
  const blob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(blob, `${project.meta.title || 'book'}-typst-source.zip`);
}

/** 隐私安全导出自定义模板（物理隔离，绝不携带任何小说正文！） */
export function exportTemplateJson(template: TemplateRecord): void {
  const payload = {
    format: 'pressroom-template-v1',
    exportedAt: Date.now(),
    template: {
      ...template,
      source: 'imported' as const,
    },
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  triggerBlobDownload(blob, `${template.name.replace(/\s+/g, '-')}.press-template.json`);
}

/** 解析用户上传的 .press-template.json 模板文件 */
export async function importTemplateFromFile(file: File): Promise<TemplateRecord> {
  const text = await file.text();
  const parsed = JSON.parse(text);
  const tpl: TemplateRecord | undefined = parsed?.template ?? parsed;
  if (!tpl || !tpl.styleSnapshot || !tpl.name) {
    throw new Error('无效的 PressRoom 模板文件格式');
  }
  const now = Date.now();
  return {
    ...tpl,
    id: `tpl-imp-${now}-${Math.random().toString(36).slice(2, 6)}`,
    source: 'imported',
    createdAt: now,
    updatedAt: now,
  };
}
