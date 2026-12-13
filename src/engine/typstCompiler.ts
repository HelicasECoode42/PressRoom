import type { TypstCompiler } from '@myriaddreamin/typst.ts';
import compilerWasmUrl from '@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm?url';
import { readFontFamily } from './localFonts';

let compilerInstance: TypstCompiler | null = null;
let initPromise: Promise<TypstCompiler> | null = null;
const uploadedFontBuffers: Uint8Array[] = [];
const builtinFontBuffers = new Map<string, Uint8Array>();
const builtinFontFamilies = new Map<string, string>();

const FONT_CACHE_NAME = 'pressroom-typst-fonts-v1';
const FONT_FETCH_TIMEOUT_MS = 25_000;

/**
 * 内置开源字体的按需拉取源（每文件控制在 jsDelivr 20MB 限制内，拉取一次后永久离线缓存）。
 * 并在拉取后自动从 TTF/OTF name 表解析真实家族名传给 Typst，彻底避免家族名拼写不一致导致静默回退。
 */
const BUILTIN_REMOTE_FONTS: Record<string, { label: string; urls: string[] }> = {
  'source-han-sans-sc': {
    label: '思源黑体 SC',
    urls: [
      'https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Regular.otf',
      'https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Bold.otf',
    ],
  },
  'lxgw-wenkai': {
    label: '霞鹜文楷',
    urls: [
      'https://cdn.jsdelivr.net/gh/lxgw/LxgwWenKai@main/fonts/TTF/LXGWWenKai-Regular.ttf',
      'https://cdn.jsdelivr.net/gh/lxgw/LxgwWenKai@main/fonts/TTF/LXGWWenKai-Medium.ttf',
    ],
  },
  'cormorant-garamond': {
    label: 'Cormorant Garamond',
    urls: [
      'https://cdn.jsdelivr.net/gh/CatharsisFonts/Cormorant@master/fonts/ttf/CormorantGaramond-Regular.ttf',
      'https://cdn.jsdelivr.net/gh/CatharsisFonts/Cormorant@master/fonts/ttf/CormorantGaramond-Bold.ttf',
      'https://cdn.jsdelivr.net/gh/CatharsisFonts/Cormorant@master/fonts/ttf/CormorantGaramond-Italic.ttf',
    ],
  },
};

async function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), FONT_FETCH_TIMEOUT_MS);
  try {
    return await fetch(input, { ...init, signal: init?.signal ?? controller.signal });
  } finally {
    globalThis.clearTimeout(timer);
  }
}

/** 带浏览器 Cache API 持久缓存与超时保护的字体抓取器，首次拉取 CJK 字体后永久离线秒出 */
async function cachedFontFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(FONT_CACHE_NAME);
      const hit = await cache.match(url);
      if (hit) return hit.clone();
      const res = await fetchWithTimeout(input, init);
      if (res.ok) {
        await cache.put(url, res.clone());
      }
      return res;
    } catch {
      return fetchWithTimeout(input, init);
    }
  }
  return fetchWithTimeout(input, init);
}

/**
 * 按当前书籍实际用到的内置字体 ID 按需加载并缓存字体二进制，
 * 失败时绝不阻断导出，而是返回回退字体名称列表供界面友好提示。
 */
export async function ensureBuiltinFontsLoaded(
  fontIds: string[],
  onProgress?: (msg: string) => void,
): Promise<{ loadedFamilies: Record<string, string>; failedLabels: string[] }> {
  const uniqueIds = Array.from(new Set(fontIds));
  const failedLabels: string[] = [];
  let addedNew = false;

  for (const id of uniqueIds) {
    if (id === 'zhuque-fangsong') {
      failedLabels.push('朱雀仿宋（需挂载本地 .ttf 字体文件）');
      continue;
    }
    const spec = BUILTIN_REMOTE_FONTS[id];
    if (!spec) continue;
    const missingUrls = spec.urls.filter((u) => !builtinFontBuffers.has(u));
    if (missingUrls.length === 0) continue;

    onProgress?.(`正在缓存内置字体「${spec.label}」（仅首次需联网）…`);
    let anyFailed = false;
    for (const url of missingUrls) {
      try {
        const res = await cachedFontFetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const arrayBuf = await res.arrayBuffer();
        const buf = new Uint8Array(arrayBuf);
        if (buf.byteLength < 1024) throw new Error('字体文件不完整');
        builtinFontBuffers.set(url, buf);
        try {
          builtinFontFamilies.set(id, readFontFamily(arrayBuf));
        } catch {
          // 保持默认家族名映射
        }
        addedNew = true;
      } catch {
        anyFailed = true;
      }
    }
    if (anyFailed) failedLabels.push(spec.label);
  }

  if (addedNew) {
    compilerInstance = null;
    initPromise = null;
  }
  return { loadedFamilies: Object.fromEntries(builtinFontFamilies.entries()), failedLabels };
}

/** 挂载用户本地上传的 .ttf/.otf 字体字节，供浏览器本地 WASM 编译使用（永不上传） */
export async function registerLocalFontBuffer(buffer: ArrayBuffer): Promise<void> {
  uploadedFontBuffers.push(new Uint8Array(buffer));
  compilerInstance = null;
  initPromise = null;
}

export function clearLocalCompilerFonts() {
  uploadedFontBuffers.length = 0;
  compilerInstance = null;
  initPromise = null;
}

async function getCompiler(onProgress?: (msg: string) => void): Promise<TypstCompiler> {
  if (compilerInstance) return compilerInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    onProgress?.('正在初始化 Typst 引擎并加载中文字体（首次需缓存一次）…');
    const [{ createTypstCompiler }, { loadFonts }] = await Promise.all([
      import('@myriaddreamin/typst.ts'),
      import('@myriaddreamin/typst.ts/dist/esm/options.init.mjs'),
    ]);
    const compiler = createTypstCompiler();
    // 必须同时加载 'text' 与 'cjk'（含 NotoSerifCJKsc-Regular.otf），并注入已缓存的内置多字重/黑体/楷体与用户本地字体
    const fontLoader = loadFonts([...uploadedFontBuffers, ...builtinFontBuffers.values()], {
      assets: ['text', 'cjk'],
      fetcher: cachedFontFetch,
    });
    try {
      await compiler.init({
        getModule: () => compilerWasmUrl,
        beforeBuild: [fontLoader],
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `排版引擎初始化失败。首次导出需要联网下载中文字体（约 20MB，之后会离线缓存）：${detail}`,
      );
    }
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
    // 送印精度：装饰图最多按 2400px 长边栅格化，满幅 148mm 时约 410dpi
    const maxDim = 2400;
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
