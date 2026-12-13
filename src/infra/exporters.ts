import JSZip from 'jszip';
import type { BookProject, ContentBlock, TemplateRecord } from '../core/schema/types';
import { generateTypstSource } from '../core/typst/generator';
import { sanitizeFilename, sanitizeTemplate } from '../core/schema/sanitize';

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // 给浏览器一点时间开始下载再回收，避免个别浏览器取消下载
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** 导出完整 .typ 源码工程包（ZIP），连同装饰图一并打包方便本地 Typst CLI 继续二次魔改 */
export async function exportTypstProjectZip(
  project: BookProject,
  chapterBlocksMap: Record<string, ContentBlock[]>,
  includeBleed: boolean,
  decorBlobs?: Record<string, { ext: string; bytes: Uint8Array }>,
  customFontNames?: Record<string, string>,
  blockImageBlobs?: Record<string, { ext: string; bytes: Uint8Array }>,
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
  const blockImageMap: Record<string, string> = {};
  if (blockImageBlobs) {
    for (const [blockId, info] of Object.entries(blockImageBlobs)) {
      const relPath = `images/${blockId}.${info.ext}`;
      blockImageMap[blockId] = relPath;
      zip.file(relPath, info.bytes);
    }
  }
  const mainTyp = generateTypstSource(project, chapterBlocksMap, {
    includeBleed,
    decorFileMap,
    blockImageMap,
    customFontNames,
  });
  zip.file('main.typ', mainTyp);
  zip.file(
    'README-PRINT.txt',
    `PressRoom 导出源码包\n书名：${project.meta.title}\n作者：${project.meta.author}\n\n本地编译命令：\n  typst compile main.typ output.pdf\n\n如果使用了本地上传的字体，请在编译电脑上安装相同字体。\n`,
  );
  const blob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(blob, `${sanitizeFilename(project.meta.title, 'book')}-typst-source.zip`);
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
  triggerBlobDownload(blob, `${sanitizeFilename(template.name, 'template')}.press-template.json`);
}

/**
 * 解析用户上传的 .press-template.json 模板文件。
 * 模板是"别人给的输入"：结构不合法直接拒绝，字段异常在 store 与 sanitize 层收敛。
 */
export async function importTemplateFromFile(file: File): Promise<TemplateRecord> {
  if (file.size > 4 * 1024 * 1024) {
    throw new Error('模板文件超过 4MB，请确认是否选错了文件');
  }
  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('模板文件不是合法的 JSON');
  }
  const candidate =
    parsed && typeof parsed === 'object' && 'template' in parsed
      ? (parsed as { template?: unknown }).template
      : parsed;
  const tpl = sanitizeTemplate(candidate);
  if (!tpl) {
    throw new Error('无效的 PressRoom 模板文件格式（缺少版式参数或名称）');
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
