#!/usr/bin/env python3
"""베베프라이스 UI 검증 — 로컬 서버를 띄운 상태에서 실행.

확인 항목
  · 390x844 모바일 / 1440x900 데스크톱 렌더링, 가로 스크롤 없음
  · 카드 썸네일 이미지가 실제로 로드되는지(naturalWidth > 0) · 없는 상품은 플레이스홀더
  · 모바일에서 첫 상품 카드가 첫 화면 안(≤ 780px)에 보이는지, 필터 접힘/펼침
  · 기저귀/분유/물티슈 탭 전환, 브랜드·라인업·단계·타입 필터, 단가/총액 정렬
  · 단계 칩이 논리 순서(신생아 → 1단계 → … → 6단계 → 기타)인지
  · 검색(모모래빗·베베숲)과 다른 탭 안내
  · 콘솔 에러 0건, 실패한 네트워크 요청 0건
  · JSON-LD 구조화 데이터(3개 ItemList) · 이미지 URL 포함
  · 자바스크립트 꺼짐 상태(no-JS 크롤러)에서도 요약 표가 읽히는지
  · 스크린샷 저장
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8777/"
OUT = Path("/workspace/downloads/baby-deal")
ROOT = Path(__file__).resolve().parent.parent
DATA = json.loads((ROOT / "data" / "prices.json").read_text(encoding="utf-8"))
ITEMS = DATA["items"]


def count(kind=None, brand=None, stage=None, type_=None, lineup=None):
    rows = ITEMS
    if kind:
        rows = [i for i in rows if i["kind"] == kind]
    if brand:
        rows = [i for i in rows if i["brand"] == brand]
    if lineup:
        rows = [i for i in rows if (i.get("lineup") or i.get("line")) == lineup]
    if stage is not None:
        rows = [i for i in rows if str(i["stage"]) == str(stage)]
    if type_:
        rows = [i for i in rows if i.get("type") == type_]
    return len(rows)


EXPECT = {k: count(kind=k) for k in ("diaper", "formula", "wipes")}
WITH_IMAGE = {k: sum(1 for i in ITEMS if i["kind"] == k and i.get("image")) for k in EXPECT}
OUT.mkdir(parents=True, exist_ok=True)

failures: list[str] = []


def check(cond: bool, label: str, detail: str = "") -> None:
    if cond:
        print(f"  ✓ {label}" + (f" — {detail}" if detail else ""))
    else:
        failures.append(label + (f" ({detail})" if detail else ""))
        print(f"  ✗ {label}" + (f" — {detail}" if detail else ""))


def load_all_images(page) -> None:
    """lazy 이미지는 뷰포트 밖에서 naturalWidth=0 이므로, 검증 전에 전부 즉시 로드시킨다."""
    page.evaluate("""() => {
      document.querySelectorAll('.card .thumb img').forEach(img => {
        img.loading = 'eager';
        const src = img.getAttribute('src');
        if (src) img.src = src;
      });
    }""")
    page.wait_for_timeout(1500)


def main() -> int:
    with sync_playwright() as p:
        browser = p.chromium.launch()

        # ------------------------------------------------ mobile 390x844
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                  locale="ko-KR", timezone_id="Asia/Seoul")
        page = ctx.new_page()
        console_errors: list[str] = []
        page_errors: list[str] = []
        bad_responses: list[str] = []
        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: page_errors.append(str(e)))
        page.on("response", lambda r: bad_responses.append(f"{r.status} {r.url}") if r.status >= 400 else None)

        page.goto(BASE, wait_until="networkidle")
        page.wait_for_selector(".card:not(.skeleton)", timeout=10000)
        page.wait_for_timeout(600)

        print("\n[모바일 390x844]")
        check(page.locator("#tab-diaper").count() == 1 and page.locator("#tab-wipes").count() == 1, "카테고리 탭 3개")
        check(page.locator(".card").count() == EXPECT["diaper"], f"기저귀 카드 {EXPECT['diaper']}개", f"{page.locator('.card').count()}개")
        check(page.locator("#staticSummary").is_hidden(), "JS 렌더 후 정적 요약 숨김")
        check("불러오고" not in page.locator("#heroTitle").inner_text(), "히어로 최저가 표시",
              page.locator("#heroTitle").inner_text()[:30])

        overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        check(overflow <= 1, "가로 스크롤 없음", f"overflow {overflow}px")

        first_top = page.eval_on_selector(".cards .card", "e=>Math.round(e.getBoundingClientRect().top)")
        check(first_top <= 780, "첫 상품 카드가 첫 화면 안(≤780px)", f"top {first_top}px")

        check(not page.locator("#filterBody").is_visible(), "모바일 필터 접힘(기본)")
        page.click("#filtersToggle")
        page.wait_for_timeout(200)
        check(page.locator("#filterBody").is_visible(), "필터 펼치기 동작")
        page.click("#filtersToggle")
        page.wait_for_timeout(150)

        # 썸네일: 이미지가 있는 상품은 실제로 로드, 없는 상품은 플레이스홀더
        load_all_images(page)
        imgs = page.eval_on_selector_all(".card .thumb img", "els => els.map(e => ({w: e.naturalWidth, src: e.getAttribute('src')}))")
        loaded = [i for i in imgs if i["w"] > 0]
        check(len(imgs) >= WITH_IMAGE["diaper"] - 1, "기저귀 카드 썸네일 img 수", f"{len(imgs)}개")
        check(len(loaded) == len(imgs), "썸네일 이미지 전부 로드(naturalWidth>0)", f"{len(loaded)}/{len(imgs)}")
        ph = page.locator(".card .thumb .ph:visible").count()
        check(ph == EXPECT["diaper"] - len(imgs), "이미지 없는 상품은 플레이스홀더", f"{ph}개")

        units = page.eval_on_selector_all(".card .unit strong", "els => els.map(e => Number(e.textContent.replace(/[^0-9]/g,'')) )")
        check(units == sorted(units), "기저귀 단가 오름차순", f"상위 {units[:3]}")

        # 검색
        page.fill("#searchInput", "모모래빗")
        page.wait_for_timeout(250)
        expect_search = sum(1 for i in ITEMS if i["kind"] == "diaper" and "모모래빗" in (i["title"] + i["brand"] + (i.get("lineup") or "")))
        check(page.locator(".card").count() == expect_search and expect_search > 0, "검색(모모래빗)",
              f"{page.locator('.card').count()}개")
        page.fill("#searchInput", "베베숲")
        page.wait_for_timeout(250)
        check(page.locator(".card").count() == 0 and page.locator("#emptyState").is_visible(),
              "다른 탭 상품 검색 시 안내")
        check("물티슈" in page.locator("#emptyState").inner_text(), "다른 탭 안내 문구",
              page.locator("#emptyState").inner_text().replace("\n", " ")[:40])
        page.click("#switchKindBtn")
        page.wait_for_timeout(350)
        check(page.locator(".tab[aria-selected='true']").inner_text().startswith("물티슈"), "물티슈 탭으로 이동")
        check(page.locator(".card").count() > 0, "이동한 탭에서 검색 결과 표시", f"{page.locator('.card').count()}개")
        page.click("#searchClear")
        page.wait_for_timeout(200)
        page.click("#tab-diaper")
        page.wait_for_timeout(250)

        # 필터: 브랜드 → 라인업 → 단계 → 타입
        page.click("#filtersToggle")
        page.wait_for_timeout(150)
        if page.locator("#brandMore").count():
            page.click("#brandMore")
            page.wait_for_timeout(150)
        page.click('#brandChips .chip[data-value="팸퍼스"]')
        page.wait_for_timeout(200)
        brands = page.eval_on_selector_all(".card .tag.brand", "els => [...new Set(els.map(e => e.textContent))]")
        check(page.locator(".card").count() == count(kind="diaper", brand="팸퍼스"), "브랜드 필터(팸퍼스)",
              f"{page.locator('.card').count()}개 · {brands}")
        check(all(b.startswith("팸퍼스") for b in brands), "카드 태그에 브랜드·라인업 표기", f"{brands[:2]}")
        check(page.locator("#lineupRow").is_visible(), "브랜드 선택 시 라인업 필터 노출")

        lineup_values = page.eval_on_selector_all("#lineupChips .chip", "els => els.map(e => e.dataset.value)")
        target_lineup = next((v for v in lineup_values if v not in (None, "all")), None)
        if target_lineup:
            page.click(f'#lineupChips .chip[data-value="{target_lineup}"]')
            page.wait_for_timeout(200)
            expect_lineup = count(kind="diaper", brand="팸퍼스", lineup=target_lineup)
            check(page.locator(".card").count() == expect_lineup, f"라인업 필터({target_lineup})",
                  f"{page.locator('.card').count()}개")

        # 단계 칩 순서
        stage_vals = page.eval_on_selector_all("#stageChips .chip", "els => els.map(e => e.dataset.value)")
        nums = [float(v) for v in stage_vals if v not in (None, "all")]
        ordered = sorted(nums, key=lambda n: (900 if n < 0 else (2 if n == 0.5 else 3 if n == 0.6 else 10 + n)))
        check(nums == ordered, "단계 칩 논리 순서", f"{stage_vals}")

        page.locator("#resetFilters").click()
        page.wait_for_timeout(200)
        check(page.locator(".card").count() == EXPECT["diaper"], "필터 초기화 후 전체 복귀", f"{page.locator('.card').count()}개")

        # 총액 정렬
        page.get_by_role("button", name="총액 낮은 순").click()
        page.wait_for_timeout(200)
        totals = page.eval_on_selector_all(".card .total b", "els => els.map(e => Number(e.textContent.replace(/[^0-9]/g,'')) )")
        check(totals == sorted(totals), "총액 오름차순", f"상위 {totals[:3]}")

        page.goto(BASE, wait_until="networkidle")
        page.wait_for_selector(".card")
        page.wait_for_timeout(500)
        page.screenshot(path=str(OUT / "after_mobile_390.png"))
        page.screenshot(path=str(OUT / "after_mobile_full.png"), full_page=True)

        # ------------------------------------------------ wipes tab
        print("\n[물티슈 탭]")
        page.get_by_role("tab", name="물티슈").click()
        page.wait_for_timeout(350)
        page.wait_for_timeout(400)
        check(page.locator(".card").count() == EXPECT["wipes"], f"물티슈 카드 {EXPECT['wipes']}개", f"{page.locator('.card').count()}개")
        check(page.locator("#stageRow").is_hidden(), "물티슈는 단계 필터 숨김")
        check("원/장" in page.locator(".card .unit").first.inner_text(), "물티슈 단가 단위 원/장",
              page.locator(".card .unit").first.inner_text())
        wunits = page.eval_on_selector_all(".card .unit strong", "els => els.map(e => Number(e.textContent.replace(/[^0-9]/g,'')) )")
        check(wunits == sorted(wunits), "물티슈 1장당 오름차순", f"상위 {wunits[:3]}")
        wtag = page.locator(".card .tag.stage").first.inner_text()
        check(any(t in wtag for t in ("캡형", "리필형", "물티슈")), "물티슈 카드에 포장 형태 표기", wtag)
        check("팩" in page.locator(".card .total span").first.inner_text(), "물티슈 카드에 팩 구성 표기",
              page.locator(".card .total span").first.inner_text())
        load_all_images(page)
        w_imgs = page.eval_on_selector_all(".card .thumb img", "els => els.map(e => e.naturalWidth)")
        check(all(w > 0 for w in w_imgs), "물티슈 썸네일 로드", f"{len(w_imgs)}개")
        page.screenshot(path=str(OUT / "after_mobile_wipes.png"))

        # 쿠팡 파트너스 태그 확인
        hrefs = page.eval_on_selector_all(".card .alt", "els => els.map(e => e.getAttribute('href'))")
        check(all("lptag=AF5077756" in h or "link.coupang.com" in h for h in hrefs), "쿠팡 보기 링크에 파트너스 태그",
              hrefs[0][:70] if hrefs else "")

        # 분유 탭
        page.get_by_role("tab", name="분유").click()
        page.wait_for_timeout(350)
        check(page.locator(".card").count() == EXPECT["formula"], f"분유 카드 {EXPECT['formula']}개", f"{page.locator('.card').count()}개")
        check("원/100g" in page.locator(".card .unit").first.inner_text(), "분유 단가 단위 100g",
              page.locator(".card .unit").first.inner_text())
        page.screenshot(path=str(OUT / "after_mobile_formula.png"))

        # JSON-LD
        ld_text = page.eval_on_selector("#ld-json", "el => el.textContent")
        try:
            ld = json.loads(ld_text)
            types = [n.get("@type") for n in ld.get("@graph", [])]
            check(types.count("ItemList") == 3, "JSON-LD ItemList 3개(기저귀·분유·물티슈)", ", ".join(types))
            lists = [n for n in ld["@graph"] if n.get("@type") == "ItemList"]
            check(all(len(l["itemListElement"]) >= 5 for l in lists), "ItemList 상품 포함",
                  ", ".join(str(len(l["itemListElement"])) for l in lists))
            first_product = lists[0]["itemListElement"][0]["item"]
            check("image" in first_product, "구조화 데이터에 상품 이미지 포함", str(first_product.get("image"))[:60])
            faq = next((n for n in ld["@graph"] if n.get("@type") == "FAQPage"), None)
            check(faq is not None and len(faq.get("mainEntity", [])) >= 7, "FAQPage JSON-LD 문항", f"{len(faq.get('mainEntity', [])) if faq else 0}문항")
        except Exception as exc:  # noqa: BLE001
            check(False, "JSON-LD 파싱", str(exc))

        check(not console_errors, "모바일 콘솔 에러 0건", "; ".join(console_errors[:3]))
        check(not page_errors, "페이지 예외 0건", "; ".join(page_errors[:3]))
        check(not [r for r in bad_responses if "favicon" not in r], "실패 요청 0건",
              "; ".join([r for r in bad_responses if "favicon" not in r][:3]))
        ctx.close()

        # ------------------------------------------------ no-JS (AI 크롤러)
        print("\n[자바스크립트 꺼짐]")
        nojs = browser.new_context(viewport={"width": 390, "height": 844}, java_script_enabled=False, locale="ko-KR")
        npage = nojs.new_page()
        npage.goto(BASE, wait_until="load")
        body_text = npage.inner_text("body")
        check("1장당 최저가" in body_text, "no-JS 요약 표 텍스트 노출")
        check("물티슈" in body_text, "no-JS에 물티슈 표 노출")
        check(npage.locator("#staticSummary table").count() == 6, "no-JS 표 6개(기저귀·3단계 중형 밴드·분유·물티슈·브랜드별·라인업별)",
              f"{npage.locator('#staticSummary table').count()}개")
        check(npage.locator("#staticSummary tbody tr").count() >= 25, "no-JS 표 행 수",
              f"{npage.locator('#staticSummary tbody tr').count()}행")
        check(npage.locator("#staticSummary dl.faq dt").count() >= 7, "no-JS 수치형 FAQ 노출",
              f"{npage.locator('#staticSummary dl.faq dt').count()}문항")
        npage.screenshot(path=str(OUT / "after_nojs.png"), full_page=False)
        nojs.close()

        # ------------------------------------------------ desktop 1440x900
        print("\n[데스크톱 1440x900]")
        d = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=1, locale="ko-KR")
        dp = d.new_page()
        derr: list[str] = []
        dp.on("console", lambda m: derr.append(m.text) if m.type == "error" else None)
        dp.goto(BASE, wait_until="networkidle")
        dp.wait_for_selector(".card")
        dp.wait_for_timeout(500)
        check(dp.evaluate("document.documentElement.scrollWidth - window.innerWidth") <= 1, "가로 스크롤 없음")
        cols = dp.evaluate("getComputedStyle(document.querySelector('.cards')).gridTemplateColumns.split(' ').length")
        check(cols == 3, "데스크톱 3열 그리드", f"{cols}열")
        check(dp.locator(".card").count() == EXPECT["diaper"], "데스크톱 카드 수", f"{dp.locator('.card').count()}개")
        check(dp.locator("#filterBody").is_visible(), "데스크톱은 필터 항상 펼침")
        load_all_images(dp)
        dimgs = dp.eval_on_selector_all(".card .thumb img", "els => els.map(e => e.naturalWidth)")
        check(all(w > 0 for w in dimgs), "데스크톱 썸네일 로드", f"{len(dimgs)}개")
        dp.screenshot(path=str(OUT / "after_desktop_1440.png"))
        dp.screenshot(path=str(OUT / "after_desktop_full.png"), full_page=True)
        check(not derr, "데스크톱 콘솔 에러 0건", "; ".join(derr[:3]))
        d.close()
        browser.close()

    print("\n=== 결과 ===")
    print(f"실패 {len(failures)}건")
    for f in failures:
        print(" -", f)
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
