"""Run with Python Playwright and Edge. Set PRESSROOM_URL to the local server.

Set PRESSROOM_TEST_PDF=1 and install pypdf to verify exported sheet sizes and text.
"""
import io
import hashlib
import json
import os
import re
from time import perf_counter
from zipfile import ZipFile
from playwright.sync_api import expect, sync_playwright


def download_pdf_proof(page):
    page.get_by_role("button", name="PDF 校样与导出", exact=True).click()
    proof = page.get_by_role("dialog", name="送印校样")
    expect(proof).to_be_visible(timeout=120000)
    expect(proof.locator('canvas[data-rendered]').first).to_be_visible(timeout=30000)
    viewer = proof.get_by_role('link', name='新标签页查看原件')
    expect(viewer).to_have_attribute("href", re.compile("^blob:"))
    proof_hash = viewer.evaluate("""async (frame) => {
        const bytes = await (await fetch(frame.href)).arrayBuffer();
        const hash = await crypto.subtle.digest('SHA-256', bytes);
        return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    }""")
    with page.expect_download(timeout=120000) as download:
        proof.get_by_role("button", name="下载此校样 PDF").click()
    path = download.value.path()
    assert hashlib.sha256(path.read_bytes()).hexdigest() == proof_hash
    proof.get_by_role("button", name="返回编辑").click()
    return path


def check_pdf(page, width_mm, height_mm):
    from pypdf import PdfReader
    pdf = PdfReader(download_pdf_proof(page))
    for sheet in pdf.pages:
        for points, mm in [(sheet.mediabox.width, width_mm), (sheet.mediabox.height, height_mm)]:
            assert abs(float(points) * 25.4 / 72 - mm) < 0.05
    return ["".join(sheet.extract_text().split()) for sheet in pdf.pages]


def check_pdf_uses_latest_layout(browser):
    from pypdf import PdfReader

    page = browser.new_page(viewport={"width": 1440, "height": 1000}, reduced_motion="reduce")
    page.add_init_script("localStorage.setItem('pressroom_onboarding_done', '1')")
    page.goto(os.getenv("PRESSROOM_URL", "http://127.0.0.1:5187"))

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    button("导入稿件").click()
    button("直接粘贴正文").click()
    page.locator("textarea").fill("# 字号校对\n\n正文测试\n\n**加粗测试**")
    page.get_by_label("替换当前书全部篇章").check()
    button("确认导入").click()
    button("确认替换").click()
    expect(page.locator(".book-spread")).to_contain_text("正文测试")

    def printed_positions():
        entries = {}

        def visit(text, cm, tm, _font, size):
            for probe in ("正文测试", "加粗测试"):
                if probe in "".join(text.split()):
                    entries[probe] = (tm[4] * cm[0] + tm[5] * cm[2] + cm[4], size)

        for sheet in PdfReader(download_pdf_proof(page)).pages:
            sheet.extract_text(visitor_text=visit)
        return entries

    initial = printed_positions()
    button("文字角色").click()
    button("加粗词").click()
    page.get_by_label("加粗词字号").press("End")
    button("正文").click()
    page.get_by_label("正文对齐").select_option("right")
    page.get_by_label("正文字号").press("Home")
    modified = printed_positions()
    assert abs(modified["正文测试"][1] - 6.5) < 0.05, modified
    assert abs(modified["加粗测试"][1] - 24) < 0.05, modified
    assert modified["正文测试"][0] - initial["正文测试"][0] > 50, (initial, modified)
    page.close()


def check_mobile_turn(browser):
    page = browser.new_page(viewport={"width": 390, "height": 844}, reduced_motion="no-preference")
    page.add_init_script("localStorage.setItem('pressroom_onboarding_done', '1')")
    page.goto(os.getenv("PRESSROOM_URL", "http://127.0.0.1:5187"))
    page.get_by_role("button", name="向左翻页").click()
    expect(page.locator(".book-spread")).to_contain_text("目录")
    page.get_by_role("button", name="向右翻页").click()
    expect(page.locator(".book-spread")).to_contain_text("版心与呼吸")
    expect(page.locator(".page-turn-leaf, .page-turn-cover")).to_have_count(0)
    page.close()


def check_audit_navigation_and_batch_fix(browser):
    page = browser.new_page(viewport={"width": 1440, "height": 1000}, reduced_motion="reduce")
    page.add_init_script("localStorage.setItem('pressroom_onboarding_done', '1')")
    page.goto(os.getenv("PRESSROOM_URL", "http://127.0.0.1:5187"))

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    button("导入稿件").click()
    button("直接粘贴正文").click()
    manuscript = "# 第一部分\n\n……我回来了。\n\n# 第二部分\n\n" + "连续正文。" * 480 + "他说...好吧……等！！！！\n\n甲，，乙。。"
    page.locator("textarea").fill(manuscript)
    page.get_by_label("替换当前书全部篇章").check()
    button("确认导入").click()
    button("确认替换").click()
    button("检查").click()
    expect(page.get_by_text("PUNCT-START", exact=False)).to_have_count(0)
    button("下一处").click()
    canvas = page.locator(".book-spread")
    expect(canvas).to_contain_text("他说...好吧")
    button("下一处").click()
    expect(page.locator('[aria-current="true"]')).to_contain_text("GB-A92")
    button("上一处").click()
    expect(page.locator('[aria-current="true"]')).to_contain_text("GB-A91")
    button("批量修复 1 项格式问题").click()
    expect(canvas).to_contain_text("他说……好吧……等！！！！")
    expect(page.get_by_text("GB-A91", exact=False)).to_have_count(0)
    expect(page.get_by_text("GB-A92", exact=False)).to_be_visible()
    page.reload()
    button("检查").click()
    button("下一处").click()
    expect(canvas).to_contain_text("他说……好吧……等！！！！")
    repeated = page.locator("button").filter(has_text="PUNCT-REPEAT")
    expect(repeated).to_have_count(2)
    repeated.first.click()
    expect(repeated.first).to_have_attribute("aria-current", "true")
    button("下一处").click()
    expect(repeated.last).to_have_attribute("aria-current", "true")
    expect(repeated.first).not_to_have_attribute("aria-current", "true")
    page.close()


def check_columns_and_authorship(browser):
    page = browser.new_page(viewport={"width": 1440, "height": 1000}, reduced_motion="reduce")
    page.add_init_script("localStorage.setItem('pressroom_onboarding_done', '1')")
    page.goto(os.getenv("PRESSROOM_URL", "http://127.0.0.1:5187"))

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    button("双栏轻刊").click()
    button("目录").click()
    book_author = page.get_by_label("全书作者", exact=True)
    book_author.fill("全书署名测试")
    book_author.press("Enter")
    canvas = page.locator(".book-spread")
    expect(canvas).to_contain_text("全书署名测试")
    expect(canvas).not_to_contain_text("作者甲")
    page.get_by_label("隐藏章首作者署名").check()
    expect(canvas).not_to_contain_text("全书署名测试")
    page.reload()
    expect(canvas).not_to_contain_text("全书署名测试")
    button("检查").click()
    expect(page.get_by_text("版心、出血与国标标点全部合规")).to_have_count(0)
    button("目录").click()
    expect(page.get_by_label("隐藏章首作者署名")).to_be_checked()
    page.get_by_label("隐藏章首作者署名").uncheck()
    expect(canvas).to_contain_text("全书署名测试")
    button("个人志").click()
    expect(page.get_by_label("全书署名（编者）")).to_have_value("全书署名测试")
    page.get_by_role("button", name=re.compile("版心与呼吸.*p.3$")).click()
    page.get_by_label("当前章作者").fill("本章独立署名")
    expect(canvas).to_contain_text("本章独立署名")
    expect(canvas).not_to_contain_text("全书署名测试")
    with page.expect_download() as download:
        button(".typ").click()
    with ZipFile(download.value.path()) as archive:
        source = archive.read("main.typ").decode("utf-8")
        assert 'author: "全书署名测试"' in source
        assert '文 / 本章独立署名' in source
    page.reload()
    expect(canvas).to_contain_text("本章独立署名")
    button("导入稿件").click()
    button("直接粘贴正文").click()
    page.locator("textarea").fill("# 双栏校样\n\n" + "这是一段连续正文用于核对浏览器的双栏排版" * 8)
    page.get_by_label("替换当前书全部篇章").check()
    button("确认导入").click()
    button("确认替换").click()
    expect(canvas).to_contain_text("双栏校样")
    expect(canvas).not_to_contain_text("全书署名测试")
    assert canvas.locator("p.prose-cn").first.evaluate("""(paragraph) => {
        const columns = paragraph.closest('[data-page-columns]');
        const {left, right, top, bottom} = columns.getBoundingClientRect();
        const middle = (left + right) / 2;
        const lines = [...columns.querySelectorAll('p')].flatMap(node => {
            const range = document.createRange();
            range.selectNodeContents(node);
            return [...range.getClientRects()];
        });
        return lines.some(line => line.right < middle)
          && lines.some(line => line.left > middle)
          && lines.every(line => line.left >= left - 1 && line.right <= right + 1
            && line.top >= top - 1 && line.bottom <= bottom + 1);
    }"""), "The same paragraph must occupy two visible columns inside the page"
    button("导入稿件").click()
    button("直接粘贴正文").click()
    manuscript = "这是双栏送印正文。" * 350 + "全稿结束𠮷。"
    page.locator("textarea").fill("# 双栏送印\n\n" + manuscript)
    page.get_by_label("替换当前书全部篇章").check()
    button("确认导入").click()
    button("确认替换").click()
    expect(canvas).to_contain_text("双栏送印")
    for paper in ("A5 标准", "A6 口袋", "B5 大开"):
        button(paper).click()
        page.get_by_label("拖动快速翻页", exact=True).fill("1")
        expect(canvas).to_contain_text("双栏送印")
        pieces = []
        while True:
            pieces.extend(canvas.locator("[data-page-column] p.prose-cn").all_text_contents())
            assert canvas.locator("[data-page-columns]").evaluate_all("""pages =>
            pages.every(page => page.children.length === 2 && [...page.children].every(column => {
              const bounds = column.getBoundingClientRect();
              const pageBounds = page.closest('.page-sheet').getBoundingClientRect();
              return [...column.querySelectorAll('p')].every(node => {
                const range = document.createRange();
                range.selectNodeContents(node);
                return [...range.getClientRects()].every(line => line.left >= bounds.left - 1
                  && line.right <= bounds.right + 1 && line.bottom < pageBounds.bottom);
              });
            }))
            """), f"{paper}: each sheet has exactly two columns and text stays inside the sheet"
            if button("向右翻页").is_disabled():
                break
            button("向右翻页").click()
        assert "".join(pieces) == manuscript, f"{paper}: the text must continue without being cropped"
        assert all(not piece.startswith(("。", "，")) for piece in pieces), paper
    if os.getenv("PRESSROOM_TEST_PDF") == "1":
        from pypdf import PdfReader
        button("目录").click()
        page.get_by_role("button", name=re.compile("双栏送印.*p.3$")).click()
        page.get_by_label("当前章作者").fill("送印署名测试")
        pdf = PdfReader(download_pdf_proof(page))
        assert pdf.metadata.author == "全书署名测试"
        body_sheet = pdf.pages[2]
        positions = []

        def collect_column(text, matrix, text_matrix, _font, _size):
            if "正文" in text:
                positions.append(matrix[0] * text_matrix[4] + matrix[2] * text_matrix[5] + matrix[4])

        assert "送印署名测试" in body_sheet.extract_text(visitor_text=collect_column)
        center = float(body_sheet.mediabox.width) / 2
        assert any(x < center for x in positions) and any(x > center for x in positions), positions
    page.close()


def check_layout(browser, reduced_motion):
    verify_pdf = os.getenv("PRESSROOM_TEST_PDF") == "1" and reduced_motion == "no-preference"
    page = browser.new_page(viewport={"width": 1440, "height": 1000}, reduced_motion=reduced_motion)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script("""localStorage.setItem('pressroom_onboarding_done', '1');
        window.turns = 0;
        const animate = Element.prototype.animate;
        Element.prototype.animate = function(...args) {
          if (this.matches('.page-turn-leaf')) window.turns++;
          return animate.apply(this, args);
        };""")
    page.goto(os.getenv("PRESSROOM_URL", "http://127.0.0.1:5187"))

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    canvas = page.locator(".book-spread")
    page.get_by_label("拖动快速翻页", exact=True).fill("0")
    page.wait_for_function("!document.querySelector('.page-turn-leaf')")
    before = page.evaluate("window.turns")
    for title, subtitle in [("现代", "CONTENTS"), ("极简杂志", "EDITORIAL ISSUE"),
                            ("双栏轻刊", "DUAL COLUMN")]:
        page.get_by_label("基础风格").get_by_role("button", name=title, exact=True).click()
        expect(canvas).to_contain_text(subtitle, ignore_case=True)
    assert page.evaluate("window.turns") == before
    button("向右翻页").click()
    expect(canvas.locator('[data-page-columns="2"]').first).to_be_visible()
    page.wait_for_function("!document.querySelector('.page-turn-leaf')")
    assert page.evaluate("window.turns") == before + (reduced_motion == "no-preference")
    if reduced_motion == "no-preference":
        button("向左翻页").click()
        leaf = canvas.locator('.page-turn-leaf[data-direction="backward"]')
        expect(leaf).to_have_attribute("aria-hidden", "true")
        expect(leaf.locator(".page-turn-face-back")).to_contain_text("DUAL COLUMN", ignore_case=True)
        page.wait_for_function("!document.querySelector('.page-turn-leaf, .page-turn-cover')")
        button("向右翻页").click()
    button("单页放大").click()
    single = canvas.locator(".page-right")
    page.wait_for_function("(() => { const w = document.querySelector('.single-mode .page-right')?.offsetWidth ?? 0; return w >= 280 && w <= 540; })()")
    expect(single).to_contain_text("留白页")
    page.keyboard.press("ArrowRight")
    expect(single).to_contain_text("版心与呼吸")
    page.keyboard.press("ArrowRight")
    expect(single).to_contain_text("模板与送印")
    page.keyboard.press("ArrowLeft")
    expect(single).to_contain_text("版心与呼吸")
    for label, width, height in [("B6 文库", 128, 182), ("A6 口袋", 105, 148),
                                 ("B5 大开", 182, 257), ("A5 标准", 148, 210)]:
        button(label).click()
        expect(page.locator(".font-mono").filter(has_text=f"{width}×{height}").first).to_be_visible()
        single_w = single.evaluate("el => el.offsetWidth")
        assert 280 <= single_w <= 540, single_w
        if verify_pdf:
            text = "".join(check_pdf(page, width + 6, height + 6))
            assert "欢迎使用" in text
    button("恢复对页").click()
    button("N 折页").click()
    button("折页设置 →").click()
    for panels in (2, 3, 4, 5, 6):
        button(str(panels)).click()
        expect(canvas.locator(".page-sheet")).to_have_count(panels)
    button("A3 横").click()
    button("完成").click()
    expect(page.get_by_text("6折 · 单折 70×297mm", exact=True)).to_be_visible()
    button("目录").click()
    expect(page.get_by_role("button", name=re.compile("目录与留白页"))).to_have_count(0)
    first_chapter = page.get_by_role("button", name=re.compile("版心与呼吸.*p.1$"))
    first_chapter.click()
    expect(canvas.locator(".page-sheet").first).to_contain_text("版心与呼吸")
    with page.expect_download() as download:
        button(".typ").click()
    with ZipFile(download.value.path()) as archive:
        source = archive.read("main.typ").decode("utf-8")
        for setting in ("width: 426mm", "height: 303mm", "columns: 6", "#colbreak"):
            assert setting in source, setting
    if verify_pdf:
        text = check_pdf(page, 426, 303)[0]
        assert "版心与呼吸" in text and "模板与送印" in text, text
    page.reload(wait_until="domcontentloaded")
    expect(canvas.locator(".page-sheet")).to_have_count(6)
    expect(page.get_by_text("6折 · 单折 70×297mm", exact=True)).to_be_visible()
    button("模板库").click()
    card = page.locator("div.border.rounded-lg").filter(has=page.get_by_text("素净小说（默认）", exact=True)).last
    card.get_by_role("button", name="套用到当前书").click()
    expect(page.get_by_label("基础风格").get_by_role("button", name="素净小说")).to_have_attribute("aria-pressed", "true")
    expect(canvas.locator(".page-sheet")).to_have_count(2)
    button("导入稿件").click()
    button("直接粘贴正文").click()
    page.locator("textarea").fill("# 旧预览\n\n旧正文")
    button("预览拆章").click()
    page.locator("textarea").fill("\n\n".join(f"# 折面{i}\n\n第{i}面正文" for i in range(1, 8)))
    page.get_by_label("替换当前书全部篇章").check()
    button("确认导入").click()
    button("确认替换").click()
    expect(page.get_by_label("全书字数")).to_have_text("全书 35 字")
    button("N 折页").click()
    button("折页设置 →").click()
    button("3").click()
    button("完成").click()
    button("目录").click()
    page.get_by_role("button", name=re.compile("折面7.*p.7$")).click()
    expect(canvas.locator(".page-sheet").first).to_contain_text("第7面正文")
    chapter_title = page.get_by_label("当前章标题")
    chapter_title.fill("尾章校样")
    chapter_title.blur()
    expect(canvas.locator(".page-sheet").first).to_contain_text("尾章校样")
    expect(page.get_by_label("全书字数")).to_have_text("全书 35 字")
    expect(canvas).not_to_contain_text("旧正文")
    button("导入稿件").click()
    button("直接粘贴正文").click()
    page.locator("textarea").last.fill("# 未写入的新稿\n\n新正文")
    page.get_by_label("替换当前书全部篇章").check()
    page.evaluate("""() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function(...args) {
          if (this.name === 'projects') {
            IDBObjectStore.prototype.put = put;
            throw new DOMException('测试存储空间不足', 'QuotaExceededError');
          }
          return put.apply(this, args);
        };
    }""")
    button("确认导入").click()
    button("确认替换").click()
    expect(page.get_by_text(re.compile("^导入失败"))).to_be_visible()
    page.reload()
    button("目录").click()
    page.get_by_role("button", name=re.compile("尾章校样.*p.7$")).click()
    expect(canvas.locator(".page-sheet").first).to_contain_text("第7面正文")
    button("改文字").click()
    editable = canvas.locator(".page-sheet").first.locator('p.block-editable').first
    editable.click()
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.type("排版复核")
    button("纯预览").click()
    expect(page.get_by_label("全书字数")).to_have_text("全书 34 字")
    assert not errors, errors
    page.close()


def check_local_storage(browser):
    context = browser.new_context()
    context.add_init_script("localStorage.setItem('pressroom_onboarding_done', '1')")
    url = os.getenv("PRESSROOM_URL", "http://127.0.0.1:5187")
    first = context.new_page()
    first.goto(url)
    first.get_by_role("button", name="目录", exact=True).click()
    expect(first.get_by_text("全书作者", exact=True)).to_be_visible()
    delete_chapter = first.get_by_role("button", name="删除此章节", exact=True)
    expect(delete_chapter).to_have_count(2)
    delete_chapter.last.click()
    first.get_by_role("button", name="删除章节", exact=True).click()
    expect(delete_chapter).to_have_count(0)
    first.get_by_role("button", name="撤销上一步", exact=True).click()
    expect(delete_chapter).to_have_count(2)
    second = context.new_page()
    second.goto(url)
    second.get_by_role("button", name="目录", exact=True).click()
    expect(second.get_by_text("全书作者", exact=True)).to_be_visible()

    def set_author(page, value):
        field = page.get_by_role("textbox", name="全书作者", exact=True)
        field.fill(value)
        field.press("Enter")

    set_author(first, "先保存的作者")
    expect(first.get_by_text("已保存到本机", exact=True)).to_be_visible()
    set_author(second, "旧标签的作者")
    expect(second.get_by_text("最近的修改没有存进本地库", exact=True)).to_be_visible()
    first.reload()
    first.get_by_role("button", name="目录", exact=True).click()
    expect(first.get_by_role("textbox", name="全书作者", exact=True)).to_have_value("先保存的作者")

    first.get_by_role("button", name=re.compile(r"^书架")).click()
    with first.expect_download() as download:
        first.get_by_role("button", name="导出备份", exact=True).click()
    backup = download.value.path()
    with ZipFile(backup) as original:
        manifest = json.loads(original.read("pressroom-backup.json"))
    manifest["assets"].append({
        "id": "missing-image", "name": "missing.png", "mimeType": "image/png",
        "kind": "image", "file": "assets/missing-image.png",
    })
    damaged = io.BytesIO()
    with ZipFile(damaged, "w") as archive:
        archive.writestr("pressroom-backup.json", json.dumps(manifest, ensure_ascii=False))
    first.locator('input[accept=".zip"]').set_input_files({
        "name": "damaged.zip", "mimeType": "application/zip", "buffer": damaged.getvalue(),
    })
    first.get_by_role("button", name="恢复并替换").click()
    expect(first.get_by_text("备份包含无效、重复或缺失的素材", exact=True)).to_be_visible()
    first.locator('input[accept=".zip"]').set_input_files(backup)
    first.get_by_role("button", name="恢复并替换").click()
    expect(first.get_by_text("备份已恢复。", exact=True)).to_be_visible()
    first.reload()
    first.get_by_role("button", name="目录", exact=True).click()
    expect(first.get_by_role("textbox", name="全书作者", exact=True)).to_have_value("先保存的作者")
    context.close()


def benchmark_long_manuscript(browser):
    page = browser.new_page(viewport={"width": 1440, "height": 1000}, reduced_motion="reduce")
    page.add_init_script("localStorage.setItem('pressroom_onboarding_done', '1')")
    page.goto(os.getenv("PRESSROOM_URL", "http://127.0.0.1:5187"))
    page.get_by_role("button", name="导入稿件").click()
    page.get_by_role("button", name="直接粘贴正文").click()
    content = "这是用于测量分页耗时的一段中文文字。" * 6000
    page.locator("textarea").fill("# 长稿压测\n\n" + content)
    page.get_by_label("替换当前书全部篇章").check()
    start = perf_counter()
    page.get_by_role("button", name="确认导入").click()
    page.get_by_role("button", name="确认替换", exact=True).click()
    expect(page.locator(".book-spread")).to_contain_text("长稿压测", timeout=120000)
    print(f"Long manuscript import and pagination: {(perf_counter() - start):.2f}s ({len(content):,} characters including punctuation)")
    page.close()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        channel = os.getenv("PRESSROOM_BROWSER", "msedge")
        browser = playwright.chromium.launch(channel=None if channel == "chromium" else channel)
        if os.getenv("PRESSROOM_BENCHMARK"):
            benchmark_long_manuscript(browser)
            browser.close()
            raise SystemExit(0)
        for motion in ("no-preference", "reduce"):
            check_layout(browser, motion)
            print(f"layout E2E passed ({motion})")
        check_mobile_turn(browser)
        print("layout E2E passed (390px viewport)")
        check_columns_and_authorship(browser)
        print("layout E2E passed (physical columns and chapter authorship)")
        check_audit_navigation_and_batch_fix(browser)
        print("layout E2E passed (audit navigation and batch fix)")
        check_local_storage(browser)
        print("storage E2E passed (chapter undo, conflict detection and backup round trip)")
        if os.getenv("PRESSROOM_TEST_PDF") == "1":
            check_pdf_uses_latest_layout(browser)
            print("PDF E2E passed (latest font sizes and right alignment)")
        browser.close()
