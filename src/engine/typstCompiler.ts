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

interface RemoteFontSource {
  label: string;
  /** 每项为一个字重/子字体的候选 URL 列表（优先同源 ./fonts/，失败自动回退 CDN） */
  files: string[][];
}

/**
 * 内置开源字体的按需拉取源：
 * - 思源宋体 SC + 日系汉字补全（Noto Serif JP）托管于同源 ./fonts/，仅在导出 PDF 时懒加载并永久写入 Cache API；
 * - 这样既不拖慢网页首屏，又避免国内第三方 CDN 超时，同时让「凪 / 咲 / 榊 / 雫」等日系汉字以同字重宋体无缝补齐。
 */
const BUILTIN_REMOTE_FONTS: Record<string, RemoteFontSource> = {
  'source-han-serif-sc': {
    label: '思源宋体 SC（含日系汉字补全）',
    files: [
      [
        './fonts/NotoSerifSC-Regular.otf',
        'https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Serif/SubsetOTF/SC/NotoSerifSC-Regular.otf',
      ],
      [
        './fonts/NotoSerifSC-Bold.otf',
        'https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Serif/SubsetOTF/SC/NotoSerifSC-Bold.otf',
      ],
      [
        './fonts/NotoSerifJP-Regular.otf',
        'https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Serif/SubsetOTF/JP/NotoSerifJP-Regular.otf',
      ],
    ],
  },
  'source-han-sans-sc': {
    label: '思源黑体 SC',
    files: [
      ['https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Regular.otf'],
      ['https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Bold.otf'],
    ],
  },
  'lxgw-wenkai': {
    label: '霞鹜文楷',
    files: [
      ['https://cdn.jsdelivr.net/gh/lxgw/LxgwWenKai@main/fonts/TTF/LXGWWenKai-Regular.ttf'],
      ['https://cdn.jsdelivr.net/gh/lxgw/LxgwWenKai@main/fonts/TTF/LXGWWenKai-Medium.ttf'],
    ],
  },
  'cormorant-garamond': {
    label: 'Cormorant Garamond',
    files: [
      ['https://cdn.jsdelivr.net/gh/CatharsisFonts/Cormorant@master/fonts/ttf/CormorantGaramond-Regular.ttf'],
      ['https://cdn.jsdelivr.net/gh/CatharsisFonts/Cormorant@master/fonts/ttf/CormorantGaramond-Bold.ttf'],
      ['https://cdn.jsdelivr.net/gh/CatharsisFonts/Cormorant@master/fonts/ttf/CormorantGaramond-Italic.ttf'],
    ],
  },
};

const FONT_FETCH_RETRIES = 2;

async function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), FONT_FETCH_TIMEOUT_MS);
  try {
    return await fetch(input, { ...init, signal: init?.signal ?? controller.signal });
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function fetchWithRetry(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= FONT_FETCH_RETRIES; attempt++) {
    try {
      const res = await fetchWithTimeout(input, init);
      if (res.ok || (res.status >= 400 && res.status < 500)) return res;
      lastError = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    if (attempt < FONT_FETCH_RETRIES) {
      await new Promise((r) => globalThis.setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('字体下载失败');
}

async function cachedFontFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(FONT_CACHE_NAME);
      const hit = await cache.match(url);
      if (hit) return hit.clone();
      const res = await fetchWithRetry(input, init);
      if (res.ok) await cache.put(url, res.clone());
      return res;
    } catch {
      return fetchWithRetry(input, init);
    }
  }
  return fetchWithRetry(input, init);
}

/** 带浏览器 Cache API 持久缓存、重试退避、流式进度与超时保护的字体抓取器，首次拉取后永久离线秒出 */
async function fetchFontBytesWithProgress(
  url: string,
  onDelta: (deltaBytes: number, totalDeltaBytes: number) => void,
): Promise<Uint8Array | null> {
  const cache = typeof caches !== 'undefined' ? await caches.open(FONT_CACHE_NAME).catch(() => null) : null;
  if (cache) {
    const hit = await cache.match(url).catch(() => undefined);
    if (hit) {
      const buf = new Uint8Array(await hit.arrayBuffer());
      if (buf.byteLength >= 16_384 && !(buf[0] === 0x3c && buf[1] === 0x21)) {
        onDelta(buf.byteLength, buf.byteLength);
        return buf;
      }
    }
  }

  const res = await fetchWithRetry(url);
  if (!res.ok) return null;
  const contentLength = Number(res.headers.get('content-length') || 0);
  if (contentLength > 0) onDelta(0, contentLength);

  let buf: Uint8Array;
  if (res.body) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        onDelta(value.byteLength, 0);
      }
    }
    buf = new Uint8Array(received);
    let offset = 0;
    for (const c of chunks) {
      buf.set(c, offset);
      offset += c.byteLength;
    }
  } else {
    buf = new Uint8Array(await res.arrayBuffer());
    onDelta(buf.byteLength, contentLength > 0 ? 0 : buf.byteLength);
  }

  // 排除 Vite dev/404 返回的 HTML 错误页
  if (buf.byteLength < 16_384 || (buf[0] === 0x3c && buf[1] === 0x21)) return null;

  if (cache) {
    const cacheCopy = new Uint8Array(buf.byteLength);
    cacheCopy.set(buf);
    await cache.put(url, new Response(cacheCopy, { status: 200, headers: { 'content-type': 'font/otf' } })).catch(() => {});
  }
  return buf;
}

export interface FontLoadOptions {
  /** 是否需要加载粗体字重（默认 true；未用加粗时跳过可省约 12MB） */
  needsBold?: boolean;
  /** 是否需要日系汉字补字（默认 false；检测到假名或常见日系汉字时按需加载） */
  needsJpFallback?: boolean;
}

/**
 * 按当前书籍实际用到的内置字体 ID 并行按需加载并缓存字体二进制：
 * - 若全书均已使用用户本地上传字体，直接跳过内置字体下载，实现 0 联网秒出；
 * - 并发下载并实时汇报 MB / 百分比进度；失败时绝不阻断导出。
 */
export async function ensureBuiltinFontsLoaded(
  fontIds: string[],
  onProgress?: (msg: string) => void,
  options: FontLoadOptions = {},
): Promise<{ loadedFamilies: Record<string, string>; failedLabels: string[] }> {
  const { needsBold = true, needsJpFallback = false } = options;

  // 若所有用到的文字角色均已指定本地字体且已挂载，跳过强制下载 29MB 思源宋体保底
  const allLocal = fontIds.length > 0 && fontIds.every((id) => id.startsWith('local-')) && uploadedFontBuffers.length > 0;
  if (allLocal) {
    return { loadedFamilies: Object.fromEntries(builtinFontFamilies.entries()), failedLabels: [] };
  }

  const uniqueIds = Array.from(new Set(['source-han-serif-sc', ...fontIds]));
  const failedLabels: string[] = [];
  let addedNew = false;

  interface FileTask {
    id: string;
    label: string;
    isPrimary: boolean;
    candidates: string[];
  }
  const tasks: FileTask[] = [];

  for (const id of uniqueIds) {
    if (id === 'zhuque-fangsong') {
      failedLabels.push('朱雀仿宋（需挂载本地 .ttf 字体文件）');
      continue;
    }
    const spec = BUILTIN_REMOTE_FONTS[id];
    if (!spec) continue;
    spec.files.forEach((candidates, idx) => {
      const key = candidates[0];
      if (builtinFontBuffers.has(key)) return;
      if (!needsBold && /Bold|Medium/i.test(key)) return;
      if (!needsJpFallback && /NotoSerifJP/i.test(key)) return;
      tasks.push({ id, label: spec.label, isPrimary: idx === 0, candidates });
    });
  }

  if (tasks.length === 0) {
    return { loadedFamilies: Object.fromEntries(builtinFontFamilies.entries()), failedLabels };
  }

  let receivedBytes = 0;
  let totalBytes = 0;
  let lastEmit = 0;
  const emitProgress = (force = false) => {
    const now = Date.now();
    if (!force && now - lastEmit < 120) return;
    lastEmit = now;
    const recMb = (receivedBytes / 1048576).toFixed(1);
    if (totalBytes > 0) {
      const totMb = (totalBytes / 1048576).toFixed(1);
      const pct = Math.min(99, Math.round((receivedBytes / totalBytes) * 100));
      onProgress?.(`下载字体 ${recMb}/${totMb} MB (${pct}%)，首次缓存后离线秒出…`);
    } else if (receivedBytes > 0) {
      onProgress?.(`下载字体 ${recMb} MB，首次缓存后离线秒出…`);
    } else {
      onProgress?.('正在连接字体源（可上传本地字体跳过）…');
    }
  };
  emitProgress(true);

  const failedById = new Set<string>();
  await Promise.all(
    tasks.map(async (task) => {
      const cacheKey = task.candidates[0];
      let loaded = false;
      for (const url of task.candidates) {
        try {
          const buf = await fetchFontBytesWithProgress(url, (dRec, dTot) => {
            receivedBytes += dRec;
            totalBytes += dTot;
            emitProgress();
          });
          if (!buf) continue;
          builtinFontBuffers.set(cacheKey, buf);
          if (task.isPrimary) {
            try {
              const copy = new Uint8Array(buf.byteLength);
              copy.set(buf);
              builtinFontFamilies.set(task.id, readFontFamily(copy.buffer));
            } catch {
              // 保持默认家族名映射
            }
          }
          addedNew = true;
          loaded = true;
          break;
        } catch {
          // 尝试下一个候选源
        }
      }
      if (!loaded) failedById.add(task.label);
    }),
  );

  for (const lbl of failedById) failedLabels.push(lbl);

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
    // 同源已提供思源宋体 SC 或用户已上传本地字体时，不再拉取 typst.ts 缓慢/受 CSP 限制的第三方 cjk 远程字体
    const hasLocalCjk = builtinFontBuffers.has('./fonts/NotoSerifSC-Regular.otf') || uploadedFontBuffers.length > 0;
    const fontLoader = loadFonts([...uploadedFontBuffers, ...builtinFontBuffers.values()], {
      assets: hasLocalCjk ? ['text'] : ['text', 'cjk'],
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
