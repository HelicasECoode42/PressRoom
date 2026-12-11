import { createTypstCompiler, type TypstCompiler } from '@myriaddreamin/typst.ts';
import { loadFonts } from '@myriaddreamin/typst.ts/dist/esm/options.init.mjs';
import compilerWasmUrl from '@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm?url';

let compilerInstance: TypstCompiler | null = null;
let initPromise: Promise<TypstCompiler> | null = null;
const uploadedFontBuffers: Uint8Array[] = [];

/** 挂载用户本地上传的 .ttf/.otf 字体字节，供浏览器本地 WASM 编译使用（永不上传） */
export async function registerLocalFontBuffer(buffer: ArrayBuffer): Promise<void> {
  uploadedFontBuffers.push(new Uint8Array(buffer));
  // 重置编译器实例以便下次编译加载新字体
  compilerInstance = null;
  initPromise = null;
}

async function getCompiler(): Promise<TypstCompiler> {
  if (compilerInstance) return compilerInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const compiler = createTypstCompiler();
    const beforeBuild = uploadedFontBuffers.length > 0 ? [loadFonts([...uploadedFontBuffers], { assets: ['text'] })] : [loadFonts([], { assets: ['text'] })];
    await compiler.init({
      getModule: () => compilerWasmUrl,
      beforeBuild,
    });
    compilerInstance = compiler;
    return compiler;
  })();

  return initPromise;
}

/** 在浏览器端用 Typst WASM 直接编译生成可送印的 PDF 字节流 */
export async function compileTypstToPdf(mainTypSource: string): Promise<Uint8Array> {
  const compiler = await getCompiler();
  const mainFilePath = '/main.typ';
  compiler.addSource(mainFilePath, mainTypSource);
  const result = await compiler.compile({
    mainFilePath,
    format: 1, // CompileFormatEnum.pdf = 1
  });
  if (!result || !result.result) {
    throw new Error('Typst WASM 编译未返回 PDF 数据');
  }
  return result.result;
}
