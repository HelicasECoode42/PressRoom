import { createTypstCompiler, type TypstCompiler } from '@myriaddreamin/typst.ts';
import { loadFonts } from '@myriaddreamin/typst.ts/dist/esm/options.init.mjs';
import compilerWasmUrl from '@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm?url';

let compilerInstance: TypstCompiler | null = null;
let initPromise: Promise<TypstCompiler> | null = null;
const uploadedFontBuffers: Uint8Array[] = [];

const FONT_CACHE_NAME = 'pressroom-typst-fonts-v1';

/** 带浏览器 Cache API 持久缓存的字体抓取器，首次拉取 CJK 字体后永久离线秒出 */
async function cachedFontFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(FONT_CACHE_NAME);
      const hit = await cache.match(url);
      if (hit) return hit.clone();
      const res = await fetch(input, init);
      if (res.ok) {
        await cache.put(url, res.clone());
      }
      return res;
    } catch {
      return fetch(input, init);
    }
  }
  return fetch(input, init);
}

/** 挂载用户本地上传的 .ttf/.otf 字体字节，供浏览器本地 WASM 编译使用（永不上传） */
export async function registerLocalFontBuffer(buffer: ArrayBuffer): Promise<void> {
  uploadedFontBuffers.push(new Uint8Array(buffer));
  compilerInstance = null;
  initPromise = null;
}

async function getCompiler(onProgress?: (msg: string) => void): Promise<TypstCompiler> {
  if (compilerInstance) return compilerInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    onProgress?.('正在初始化 Typst 引擎并加载中文字体（首次需缓存一次）…');
    const compiler = createTypstCompiler();
    // 必须同时加载 'text' 与 'cjk'（含 NotoSerifCJKsc-Regular.otf），否则中文会渲染为豆腐块
    const fontLoader = loadFonts([...uploadedFontBuffers], {
      assets: ['text', 'cjk'],
      fetcher: cachedFontFetch,
    });
    await compiler.init({
      getModule: () => compilerWasmUrl,
      beforeBuild: [fontLoader],
    });
    compilerInstance = compiler;
    return compiler;
  })().catch((err) => {
    initPromise = null;
    throw err;
  });

  return initPromise;
}

/**
 * 将浏览器图片 DataURL / BlobUrl 按指定透明度烘焙为 PNG 字节流，
 * 让 Typst PDF 原生呈现与画布完全一致的透明水印与装饰图。
 */
export async function rasterizeImageWithOpacity(
  srcUrl: string,
  opacity: number,
): Promise<Uint8Array | null> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = srcUrl;
    });
    const maxDim = 1400;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(1, Math.round((img.naturalWidth || 256) * scale));
    const h = Math.max(1, Math.round((img.naturalHeight || 256) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = Math.max(0.02, Math.min(1, opacity));
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return null;
    return new Uint8Array(await blob.arrayBuffer());
  } catch {
    return null;
  }
}

export interface CompilePdfOptions {
  /** 虚拟文件系统里的装饰图片映射：key 为相对路径如 '/decor/layer-1.png' */
  shadowFiles?: Record<string, Uint8Array>;
  onProgress?: (msg: string) => void;
}

/** 在浏览器端用 Typst WASM 直接编译生成可送印的 PDF 字节流 */
export async function compileTypstToPdf(
  mainTypSource: string,
  options: CompilePdfOptions = {},
): Promise<Uint8Array> {
  const compiler = await getCompiler(options.onProgress);
  options.onProgress?.('正在排版并生成送印 PDF…');
  compiler.resetShadow();
  if (options.shadowFiles) {
    for (const [path, bytes] of Object.entries(options.shadowFiles)) {
      compiler.mapShadow(path.startsWith('/') ? path : `/${path}`, bytes);
    }
  }
  const mainFilePath = '/main.typ';
  compiler.addSource(mainFilePath, mainTypSource);
  const result = await compiler.compile({
    mainFilePath,
    format: 1, // CompileFormatEnum.pdf = 1
  });
  if (!result || !result.result) {
    const diagText =
      result?.diagnostics && result.diagnostics.length > 0
        ? JSON.stringify(result.diagnostics[0])
        : 'Typst WASM 编译未返回 PDF 数据';
    throw new Error(diagText);
  }
  return result.result;
}
