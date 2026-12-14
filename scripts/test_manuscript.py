"""Browser regressions for serial imports, editing and printed illustrations."""
from pathlib import Path
from base64 import b64decode
from math import sqrt
import pymupdf
from PIL import Image
from io import BytesIO
from zipfile import ZipFile
import os
from playwright.sync_api import sync_playwright, expect
from pypdf import PdfReader
from test_layout_e2e import download_pdf_proof

SAMPLE = (Path(__file__).parent / "fixtures/ao3-serial.html").read_text()


def epub(broken=False):
    data = BytesIO()
    with ZipFile(data, 'w') as z:
        z.writestr('META-INF/container.xml', '<container><rootfile full-path="OPS/pkg/book.opf"/></container>')
        z.writestr('OPS/pkg/book.opf', '''<package xmlns="http://www.idpf.org/2007/opf"><manifest>
          <item id="b" href="../text/second%20part.xhtml#start" media-type="application/xhtml+xml"/>
          <item id="a" href="./first.xhtml" media-type="application/xhtml+xml"/>
          </manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>''')
        split = SAMPLE.index('<div id="chapters"')
        z.writestr('OPS/pkg/first.xhtml', SAMPLE[:split] + '</body></html>')
        if not broken:
            z.writestr('OPS/text/second part.xhtml', '<html><body>' + SAMPLE[split:])
    return list(data.getvalue())


def compare_page(canvas, page):
    # Compare ink distribution after downsampling to reduce rasterizer-specific antialiasing.
    png = b64decode(canvas.evaluate("c=>c.toDataURL().split(',')[1]"))
    preview = Image.open(BytesIO(png)).convert('L')
    pix = page.get_pixmap(matrix=pymupdf.Matrix(2, 2), colorspace=pymupdf.csGRAY)
    printed = Image.frombytes('L', (pix.width, pix.height), pix.samples)
    def ink(im):
        return [255-x for x in im.resize((96, 128), Image.Resampling.BOX).tobytes()]
    a, b = ink(preview), ink(printed)
    norm = sqrt(sum(x*x for x in a) * sum(x*x for x in b))
    similarity = sum(x*y for x, y in zip(a,b)) / norm if norm else float(a == b)
    assert similarity > 0.95, (page.number + 1, similarity)
    return round(similarity, 4)


def run(browser):
    p = browser.new_page(viewport={'width': 1440, 'height': 1000}, reduced_motion='reduce')
    p.add_init_script("localStorage.setItem('pressroom_onboarding_done','1')")
    p.goto(os.getenv('PRESSROOM_URL', 'http://127.0.0.1:5187'))
    def ready():
        p.wait_for_selector('.book-spread')
        p.evaluate("""async () => {
          // Use the module URL loaded by Vite, including its hot-update timestamp.
          const resources=performance.getEntriesByType('resource');
          const url=resources.find(r=>new URL(r.name).pathname==='/src/app/usePressStore.ts').name;
          window.S=(await import(url)).usePressStore.getState;
          if (!S().hydrated) throw Error('Expected the canvas store: '+url);
          window.B=()=>S().books.find(b=>b.id===S().activeBookId);
          window.D=(await import('/src/infra/db.ts')).db;
          window.M=blocks=>S().importChapters([{title:'样章',blocks,wordCount:1}],true);
          window.parse=(bytes)=>import('/src/infra/parsers.ts').then(m=>
            m.parseManuscriptFiles([new File([new Uint8Array(bytes)],'serial.epub')]));
        }""")
    ready()
    E = p.evaluate
    def click(name):
        p.get_by_role('button', name=name, exact=True).click()
    serial = E('bytes=>parse(bytes)', epub())
    assert len(serial) == 2 and serial[1]['author'] == '叶青'
    assert 'second part.xhtml' in E("bytes=>parse(bytes).catch(e=>e.message)", epub(True))
    E('chapters=>S().importChapters(chapters,true)', serial)
    assert E("[B().meta.title,B().meta.author,B().chapters[B().chapterOrder[1]].author]") == ['潮汐表','林舟','叶青']
    p.reload()
    ready()
    assert E("B().meta.title") == '潮汐表'
    print('serial import and persistence passed')
    E("""async()=>{S().updateStyle(s=>{s.toc.enabled=false;s.roles.body.fontSizePt=10;
      s.roles.bodyStrong.fontSizePt=8;s.typography.sceneBreakSymbol='';
      Object.values(s.roles).forEach(r=>r.fontId='source-han-serif-sc')});
      window.raw='山川江河日月星辰'.repeat(500);
      await M([{type:'paragraph',raw}])}""")
    click('改文字')
    paras = p.locator('.book-spread p[data-bid]')
    paras.nth(1).click()
    field = p.get_by_label('段落原文')
    expect(field).to_have_value('山川江河日月星辰' * 500)
    assert field.evaluate('e=>e.selectionStart') > 0
    p.get_by_role('dialog').get_by_role('button', name='加粗', exact=True).click()
    click('应用修改')
    p.wait_for_function("document.querySelectorAll('.book-spread p[data-bid] strong').length >= 2")
    assert E("S().blocksMap[S().activeChapterId][0].raw==='**'+raw+'**'")
    E("""async()=>M([{type:'paragraph',raw:'上文'},{type:'scene-break',raw:''},
      {type:'paragraph',raw:'下文'},{type:'scene-break',raw:''}])""")
    buttons = p.locator('.book-spread button[title="移除此处场景转场"]')
    expect(buttons).to_have_count(2)
    assert buttons.first.evaluate('e=>Math.abs(e.parentElement.offsetHeight-2*parseFloat(getComputedStyle(e.parentElement).paddingTop))<1')
    buttons.last.click()
    expect(buttons).to_have_count(1)
    p.keyboard.press('Control+z')
    expect(buttons).to_have_count(2)
    click('调间距')
    buttons.last.click()
    expect(buttons).to_have_count(1)
    print('paragraph formatting and scene breaks passed')
    E("""async()=>{const c=document.createElement('canvas');c.width=200;c.height=600;
      c.getContext('2d').fillRect(0,0,200,600);const blob=await new Promise(r=>c.toBlob(r));
      await D.assets.put({id:'illu-test',name:'portrait.png',mimeType:'image/png',kind:'image',blob,width:200,height:600,createdAt:Date.now()});
      await M([{type:'paragraph',raw:'首段'},{type:'image',assetId:'illu-test',raw:'',widthPercent:80,artist:'@Artist'},
      {type:'paragraph',raw:'后文'},{type:'image',assetId:'illu-test',raw:'',fullPage:true,artist:'@Artist2'}])}""")
    p.reload()
    ready()
    p.wait_for_function("document.querySelector('.book-spread figure img')?.naturalHeight===600")
    assert paras.nth(1).evaluate("""e=>e.getBoundingClientRect().bottom <=
        e.closest('[data-page-columns]').parentElement.getBoundingClientRect().bottom+1""")
    pdf = PdfReader(download_pdf_proof(p))
    sheets = [''.join(pg.extract_text().split()) for pg in pdf.pages]
    print('illustration PDF', sheets)
    assert len(sheets) == 2 and '首段@Artist后文' in sheets[0] and sheets[1] == '@Artist2'
    assert all(len(pg.images) > 0 for pg in pdf.pages)
    expect(p.get_by_text('按当前 PDF 计页', exact=True)).to_be_visible()
    with p.expect_download() as backup:
        E("""async()=>{await (await import('/src/infra/backup.ts')).exportProjectBackup(
          S().books,B().id,S().blocksMap,S().templates,S().customFonts)}""")
    restored = E("""async bytes=>{
      const file=new File([new Uint8Array(bytes)], 'test.zip');
      await (await import('/src/infra/backup.ts')).importProjectBackup(file);
      const images=(await D.chapterBlocks.toArray()).flatMap(row=>row.blocks.filter(b=>b.type==='image'));
      return [(await D.assets.get('illu-test')).blob.size,images.map(b=>[b.artist,!!b.fullPage])];
    }""",list(backup.value.path().read_bytes()))
    assert restored[0] > 0 and restored[1] == [['@Artist',False],['@Artist2',True]]
    p.reload()
    ready()
    E("""async chapters=>{
      const style=(await import('/src/core/style/presets.ts')).createAo3ClassicStyle()
      Object.values(style.roles).forEach(r=>r.fontId='source-han-serif-sc')
      style.toc.enabled=false
      S().updateStyle(s=>{Object.assign(s,style)})
      chapters[0].blocks.push({type:'paragraph',raw:'**'+'山川江河日月星辰'.repeat(300)+'**'})
      await S().importChapters(chapters,true)
    }""", serial)
    click('精确预览')
    proof = p.get_by_role('dialog',name='送印校样')
    expect(proof.locator('canvas[data-rendered]').first).to_be_visible(timeout=30000)
    with p.expect_download() as download:
        click('下载此校样 PDF')
    printed = PdfReader(download.value.path())
    raster = pymupdf.open(stream=download.value.path().read_bytes(), filetype='pdf')
    similarities = []
    expect(proof.get_by_label('校样总页数')).to_have_text(f'共 {len(printed.pages)} 页')
    front = ''.join(printed.pages[0].extract_text().split())
    assert '潮汐表' in front and 'Rating' in front and '清晨的海面' not in front, front
    text = ''
    for index, sheet in enumerate(printed.pages, 1):
        proof.get_by_label('校样页码').fill(str(index))
        canvas = proof.locator(f'canvas[data-rendered="{index}"]')
        expect(canvas).to_be_visible()
        similarities.append(compare_page(canvas, raster[index - 1]))
        ratio = canvas.evaluate('c=>c.width/c.height')
        assert abs(ratio - float(sheet.mediabox.width)/float(sheet.mediabox.height)) < .001
        text += ''.join(sheet.extract_text().split())
    assert '山川江河日月星辰' * 300 in ''.join(c for c in text if c in '山川江河日月星辰')
    assert all(word in text for word in ['第一章尾注','全书尾注','叶青','林舟','潮落'])
    raster.close()
    print('serial PDF and rendered page dimensions passed',len(printed.pages), similarities)
    click('返回编辑')
    E(r'''async()=>{
      const {splitMarkdownToChapters}=await import('/src/core/text/textCleaner.ts')
      await M(splitMarkdownToChapters('脚注引用[^7]\n\n[^7]: 真实注释','章')[0].blocks)
    }''')
    click('改文字')
    expect(p.locator('.book-spread')).to_contain_text('真实注释')
    paras.first.click()
    p.get_by_label('脚注 7').fill('修订注释')
    click('应用修改')
    expect(p.locator('.book-spread')).to_contain_text('修订注释')
    note_pdf = PdfReader(download_pdf_proof(p))
    assert '修订注释' in ''.join(note_pdf.pages[0].extract_text().split())
    print('footnote editing and PDF passed')
    p.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        with pw.chromium.launch() as browser:
            run(browser)
