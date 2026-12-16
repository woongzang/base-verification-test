#!/usr/bin/env python3
"""베베프라이스 UI 검증 — 로컬 서버를 띄운 상태에서 실행.

확인 항목
  · 390x844 모바일 / 1280x800 데스크톱 렌더링, 가로 스크롤 없음
  · 기저귀/분유 탭 전환, 브랜드·라인업·단계·타입 필터, 단가/총액 정렬
  · 검색창 실시간 검색(예: 첫100일·모모래빗)과 다른 탭 안내
  · 라인업 칩(압타밀 프로푸트라/프로누트라 등)이 브랜드 선택 시 나타나는지
  · 콘솔 에러 0건, 실패한 네트워크 요청 0건
  · JSON-LD 구조화 데이터 파싱
  · 자바스크립트 꺼짐 상태(no-JS 크롤러)에서도 요약 표가 읽히는지
  · 스크린샷 저장
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8777/"
OUT = Path("/workspace/downloads")
DATA = json.loads((Path(__file__).resolve().parent.parent / "data" / "prices.json").read_text(encoding="utf-8"))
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


EXPECT_D = count(kind="diaper")
EXPECT_F = count(kind="formula")
OUT.mkdir(parents=True, exist_ok=True)

failures: list[str] = []


def check(cond: bool, label: str, detail: str = "") -> None:
    if cond:
        print(f"  ✓ {label}" + (f" — {detail}" if detail else ""))
    else:
        failures.append(label + (f" ({detail})" if detail else ""))
        print(f"  ✗ {label}" + (f" — {detail}" if detail else ""))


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
        page.wait_for_selector(".card", timeout=8000)

        print("\n[모바일 390x844]")
        cards = page.locator(".card")
        check(cards.count() == EXPECT_D, f"기저귀 카드 {EXPECT_D}개", f"{cards.count()}개")
        check(page.locator("#staticSummary").is_hidden(), "JS 렌더 후 정적 요약 숨김")
        check(page.locator("#heroTitle").inner_text().strip() != "가격을 불러오고 있어요", "히어로 최저가 표시",
              page.locator("#heroTitle").inner_text()[:30])
        check(page.locator("#lineupRow").is_hidden(), "브랜드 미선택 시 라인업 필터 숨김")

        overflow = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        check(overflow <= 1, "가로 스크롤 없음", f"overflow {overflow}px")

        units = page.eval_on_selector_all(".card .unit strong", "els => els.map(e => Number(e.textContent.replace(/[^0-9]/g,'')) )")
        check(units == sorted(units), "기저귀 단가 오름차순", f"상위 {units[:3]}")

        # 검색창: 실시간 검색 → 결과 개수가 데이터와 일치하는지
        page.fill("#searchInput", "모모래빗")
        page.wait_for_timeout(200)
        expect_search = sum(1 for i in ITEMS if i["kind"] == "diaper" and "모모래빗" in (i["title"] + i["brand"] + (i.get("lineup") or "")))
        check(page.locator(".card").count() == expect_search and expect_search > 0, "검색(모모래빗)",
              f"{page.locator('.card').count()}개")
        page.fill("#searchInput", "프로푸투라")
        page.wait_for_timeout(200)
        check(page.locator(".card").count() == 0 and page.locator("#emptyState").is_visible(),
              "다른 탭 상품 검색 시 안내")
        check("분유" in page.locator("#emptyState").inner_text(), "다른 탭 안내 문구",
              page.locator("#emptyState").inner_text().replace("\n", " ")[:40])
        page.click("#switchKindBtn")
        page.wait_for_timeout(300)
        check(page.locator(".tab[aria-selected='true']").inner_text().startswith("분유"), "분유 탭으로 이동")
        check(page.locator(".card").count() > 0, "이동한 탭에서 검색 결과 표시", f"{page.locator('.card').count()}개")
        page.click("#searchClear")
        page.wait_for_timeout(200)
        page.click("#tab-diaper")
        page.wait_for_timeout(250)

        # 브랜드 칩이 많으므로 '브랜드 전체'를 펼친 뒤 선택한다.
        if page.locator("#brandMore").count():
            page.click("#brandMore")
            page.wait_for_timeout(150)

        # 브랜드 필터 (카드 태그는 '브랜드 · 라인업' 형태)
        page.get_by_role("button", name="팸퍼스", exact=True).click()
        page.wait_for_timeout(150)
        brands = page.eval_on_selector_all(".card .tag.brand", "els => [...new Set(els.map(e => e.textContent))]")
        check(page.locator(".card").count() == count(kind="diaper", brand="팸퍼스"), "브랜드 필터(팸퍼스)",
              f"{page.locator('.card').count()}개 · {brands}")
        check(all(b.startswith("팸퍼스") for b in brands), "카드 태그에 브랜드·라인업 표기", f"{brands[:2]}")
        check(page.locator("#resetFilters").is_visible(), "필터 초기화 노출")

        # 라인업 필터: 팸퍼스는 라인업이 4개 → 칩이 나타난다
        check(page.locator("#lineupRow").is_visible(), "브랜드 선택 시 라인업 필터 노출")
        page.get_by_role("button", name="통잠팬티", exact=True).click()
        page.wait_for_timeout(150)
        expect_lineup = count(kind="diaper", brand="팸퍼스", lineup="통잠팬티")
        tags = page.eval_on_selector_all(".card .tag.brand", "els => [...new Set(els.map(e => e.textContent))]")
        check(page.locator(".card").count() == expect_lineup and tags == ["팸퍼스 · 통잠팬티"], "라인업 필터(통잠팬티)",
              f"{page.locator('.card').count()}개 · {tags}")

        # 단계 + 타입 필터
        page.get_by_role("button", name="5단계", exact=True).click()
        page.wait_for_timeout(150)
        expect_s5 = count(kind="diaper", brand="팸퍼스", lineup="통잠팬티", stage=5)
        check(page.locator(".card").count() == expect_s5, f"5단계 필터({expect_s5}개)",
              f"{page.locator('.card').count()}개")
        page.get_by_role("button", name="팬티", exact=True).click()
        page.wait_for_timeout(150)
        expect_s5_panty = count(kind="diaper", brand="팸퍼스", lineup="통잠팬티", stage=5, type_="팬티")
        check(page.locator(".card").count() == expect_s5_panty, "팬티 필터", f"{page.locator('.card').count()}개")

        # 빈 결과 + 초기화 (팸퍼스·통잠팬티에는 신생아가 없다)
        page.get_by_role("button", name="신생아", exact=True).click()
        page.wait_for_timeout(150)
        check(page.locator("#emptyState").is_visible(), "결과 없음 상태 표시")
        page.locator("#resetFilters").click()
        page.wait_for_timeout(150)
        check(page.locator(".card").count() == EXPECT_D, "필터 초기화 후 전체 복귀", f"{page.locator('.card').count()}개")
        check(page.locator("#lineupRow").is_hidden(), "초기화 후 라인업 필터 숨김")

        # 총액 정렬
        page.get_by_role("button", name="총액 낮은 순").click()
        page.wait_for_timeout(150)
        totals = page.eval_on_selector_all(".card .total b", "els => els.map(e => Number(e.textContent.replace(/[^0-9]/g,'')) )")
        check(totals == sorted(totals), "총액 오름차순", f"상위 {totals[:3]}")

        page.goto(BASE, wait_until="networkidle")
        page.wait_for_selector(".card")
        page.screenshot(path=str(OUT / "baby_deal_preview.png"), full_page=False)
        page.screenshot(path=str(OUT / "baby_deal_preview_full.png"), full_page=True)

        # 분유 탭
        page.get_by_role("tab", name="분유").click()
        page.wait_for_timeout(250)
        check(page.locator(".card").count() == EXPECT_F, f"분유 탭 카드 {EXPECT_F}개", f"{page.locator('.card').count()}개")
        check(page.locator("#typeRow").is_hidden(), "분유 탭 타입 필터 숨김")
        check("원/100g" in page.locator(".card .unit").first.inner_text(), "분유 단가 단위 100g",
              page.locator(".card .unit").first.inner_text())
        funits = page.eval_on_selector_all(".card .unit strong", "els => els.map(e => Number(e.textContent.replace(/[^0-9]/g,'')) )")
        check(funits == sorted(funits), "분유 100g당 오름차순", f"상위 {funits[:3]}")

        # 압타밀 → 프로푸트라 / 프로누트라 라인업 구분 확인 (브랜드 칩이 접혀 있으면 펼친다)
        if page.locator("#brandMore").count():
            page.click("#brandMore")
            page.wait_for_timeout(150)
        page.get_by_role("button", name="압타밀", exact=True).click()
        page.wait_for_timeout(200)
        lineup_chips = page.eval_on_selector_all("#lineupChips .chip", "els => els.map(e => e.textContent)")
        check(any("프로푸트라" in c for c in lineup_chips) and any("프로누트라" in c for c in lineup_chips),
              "압타밀 라인업 칩(프로푸트라·프로누트라)", f"{lineup_chips}")
        putura_chip = next(c for c in lineup_chips if "프로푸트라" in c and c != "전체")
        page.get_by_role("button", name=putura_chip, exact=True).click()
        page.wait_for_timeout(200)
        expect_putura = count(kind="formula", brand="압타밀", lineup=putura_chip)
        ptags = page.eval_on_selector_all(".card .tag.brand", "els => [...new Set(els.map(e => e.textContent))]")
        check(page.locator(".card").count() == expect_putura and ptags == ["압타밀 · " + putura_chip],
              "프로푸트라 라인업만 표시", f"{page.locator('.card').count()}개 · {ptags}")
        page.screenshot(path=str(OUT / "baby_deal_preview_formula.png"), full_page=False)

        # JSON-LD
        ld_text = page.eval_on_selector("#ld-json", "el => el.textContent")
        try:
            ld = json.loads(ld_text)
            types = [n.get("@type") for n in ld.get("@graph", [])]
            check("WebApplication" in types and "Dataset" in types and "ItemList" in types,
                  "JSON-LD @graph 구성", ", ".join(types))
            check(any(n.get("@type") == "Dataset" and n.get("dateModified") for n in ld["@graph"]),
                  "Dataset dateModified 반영")
            faq_node = next((n for n in ld["@graph"] if n.get("@type") == "FAQPage"), None)
            check(faq_node is not None and len(faq_node.get("mainEntity", [])) >= 5, "FAQPage JSON-LD 수치형 문항",
                  f"{len(faq_node.get('mainEntity', [])) if faq_node else 0}문항")
            lists = [n for n in ld["@graph"] if n.get("@type") == "ItemList"]
            check(all(len(l["itemListElement"]) >= 5 for l in lists), "ItemList 상품 포함",
                  ", ".join(str(len(l["itemListElement"])) for l in lists))
        except Exception as exc:  # noqa: BLE001
            check(False, "JSON-LD 파싱", str(exc))

        check(not console_errors, "콘솔 에러 0건", "; ".join(console_errors[:3]))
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
        check(npage.locator("#staticSummary table").count() == 4, "no-JS 표 4개(기저귀·분유·브랜드별·라인업별)",
              f"{npage.locator('#staticSummary table').count()}개")
        check(npage.locator("#staticSummary tbody tr").count() >= 20, "no-JS 표 행 수",
              f"{npage.locator('#staticSummary tbody tr').count()}행")
        check(npage.locator("text=기저귀·분유 최저가 랩").count() > 0, "서비스 소개 문구 노출")
        check(npage.locator("#staticSummary dl.faq dt").count() >= 5, "no-JS 수치형 FAQ 노출",
              f"{npage.locator('#staticSummary dl.faq dt').count()}문항")
        check("원" in npage.locator("#staticSummary dl.faq dd").first.inner_text(), "FAQ 답변에 수치 포함")
        npage.screenshot(path=str(OUT / "baby_deal_preview_nojs.png"), full_page=False)
        nojs.close()

        # ------------------------------------------------ desktop 1280x800
        print("\n[데스크톱 1280x800]")
        d = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1, locale="ko-KR")
        dp = d.new_page()
        derr: list[str] = []
        dp.on("console", lambda m: derr.append(m.text) if m.type == "error" else None)
        dp.goto(BASE, wait_until="networkidle")
        dp.wait_for_selector(".card")
        check(dp.evaluate("document.documentElement.scrollWidth - window.innerWidth") <= 1, "가로 스크롤 없음")
        cols = dp.evaluate("getComputedStyle(document.querySelector('.cards')).gridTemplateColumns.split(' ').length")
        check(cols == 3, "데스크톱 3열 그리드", f"{cols}열")
        check(dp.locator(".card").count() == EXPECT_D, "데스크톱 카드 수", f"{dp.locator('.card').count()}개")
        dp.screenshot(path=str(OUT / "baby_deal_preview_desktop.png"), full_page=False)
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
