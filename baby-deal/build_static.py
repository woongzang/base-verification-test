#!/usr/bin/env python3
"""베베프라이스 정적 SEO/GEO 산출물 생성기 (Static Bake).

data/prices.json 을 읽어 다음을 다시 씁니다.
  1) index.html <head> 의 Schema.org JSON-LD
     (WebApplication + Dataset + ItemList + FAQPage, dateModified 반영)
  2) index.html 본문의 <!-- STATIC_GEO_START --> ~ <!-- STATIC_GEO_END --> 영역
     — 오늘자 기저귀/분유 최저가 표, 브랜드별 최저 단가 표, 날짜·수치형 FAQ.
       자바스크립트를 실행하지 않는 AI 크롤러도 그대로 읽는 정적 HTML.
  3) llms.txt — AI 검색·크롤러용 사이트 요약(마크다운)
  4) robots.txt / sitemap.xml — 주요 AI 크롤러 허용 + lastmod 오늘 날짜
  5) 히어로 영역의 초기 문구(자바스크립트 실행 전에도 최신 1위 상품이 보이도록)

update_prices.py 실행 끝에 자동 호출되며, 단독 실행도 가능하다.
    python3 build_static.py
"""
from __future__ import annotations

import datetime as dt
import html
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA_PATH = ROOT / "data" / "prices.json"
CONFIG_PATH = ROOT / "config" / "products.json"
PARTNER_PATH = ROOT / "config" / "partner_links.json"
HTML_PATH = ROOT / "index.html"
LLMS_PATH = ROOT / "llms.txt"
ROBOTS_PATH = ROOT / "robots.txt"
SITEMAP_PATH = ROOT / "sitemap.xml"

STATIC_START = "<!-- STATIC_GEO_START -->"
STATIC_END = "<!-- STATIC_GEO_END -->"
LD_START = "<!-- GEO-LD:START (build_static.py가 갱신합니다) -->"
LD_END = "<!-- GEO-LD:END -->"

DEFAULT_SITE = "https://woongzang.github.io/base-verification-test/baby-deal/"
AI_BOTS = [
    "GPTBot", "OAI-SearchBot", "ChatGPT-User",
    "PerplexityBot", "Perplexity-User",
    "Googlebot", "Google-Extended",
    "Bingbot", "Yeti", "Daumoa",
    "ClaudeBot", "anthropic-ai", "CCBot",
    "Applebot", "Applebot-Extended",
    "meta-externalagent", "Amazonbot",
]


def won(value) -> str:
    return f"{int(round(float(value))):,}"


def display_date(iso: str) -> str:
    try:
        d = dt.datetime.fromisoformat(iso)
    except (TypeError, ValueError):
        return iso or "-"
    return f"{d.year}-{d.month:02d}-{d.day:02d} {d.hour:02d}:{d.minute:02d}"


def short_date(value: str) -> str:
    try:
        d = dt.date.fromisoformat(str(value)[:10])
        return f"{d.month}.{d.day:02d}"
    except ValueError:
        return str(value)


def korean_date(iso: str) -> str:
    try:
        d = dt.datetime.fromisoformat(iso)
    except (TypeError, ValueError):
        return display_date(iso)
    return f"{d.year}년 {d.month}월 {d.day}일"


def esc(value) -> str:
    return html.escape(str(value), quote=True)


def site_url(config: dict) -> str:
    url = (config.get("site_url") or DEFAULT_SITE).strip()
    return url if url.endswith("/") else url + "/"


def top_items(data: dict, kind: str, limit: int) -> list[dict]:
    rows = [i for i in data.get("items", []) if i["kind"] == kind and not i.get("stale")]
    rows.sort(key=lambda i: i["unit_price"])
    return rows[:limit]


def brand_minima(data: dict) -> list[dict]:
    """브랜드별 최저 단가(기저귀 원/장, 분유 원/100g)를 한 표로 만든다."""
    out: dict[str, dict] = {}
    for item in data.get("items", []):
        if item.get("stale"):
            continue
        row = out.setdefault(item["brand"], {"brand": item["brand"], "diaper": None, "formula": None})
        slot = "diaper" if item["kind"] == "diaper" else "formula"
        if row[slot] is None or item["unit_price"] < row[slot]["unit_price"]:
            row[slot] = item
    return list(out.values())


def faq_pairs(data: dict) -> list[tuple[str, str]]:
    """날짜·수치가 들어간 FAQ. 정적 HTML과 FAQPage JSON-LD가 같은 문장을 쓴다."""
    upd_iso = data.get("updated_at", "")
    kr = korean_date(upd_iso)
    diapers = top_items(data, "diaper", 3)
    formulas = top_items(data, "formula", 3)
    pairs: list[tuple[str, str]] = []

    if diapers:
        d0 = diapers[0]
        pairs.append((
            f"{kr} 기준 기저귀 1장당 최저가는 얼마인가요?",
            f"{d0['title']}({d0['pack_label']}) 구성이 총 {won(d0['total_price'])}원으로 1장당 {won(d0['unit_price'])}원입니다. "
            f"판매처는 {d0.get('seller') or '최저가 판매처'}이며, 배송 조건은 {d0.get('delivery') or '판매처별 상이'}입니다. "
            f"(베베프라이스 {kr} 수집 기준)",
        ))
    if formulas:
        f0 = formulas[0]
        pairs.append((
            f"{kr} 기준 분유 100g당 최저가는 얼마인가요?",
            f"{f0['title']}({f0['pack_label']}) 구성이 총 {won(f0['total_price'])}원으로 100g당 {won(f0['unit_price'])}원입니다. "
            f"판매처는 {f0.get('seller') or '최저가 판매처'}입니다. (베베프라이스 {kr} 수집 기준)",
        ))

    minima = brand_minima(data)
    d_parts = [
        f"{m['brand']} {won(m['diaper']['unit_price'])}원/장({m['diaper']['pack_label']})"
        for m in minima if m["diaper"]
    ]
    if d_parts:
        pairs.append((
            f"{kr} 기준 브랜드별 기저귀 최저 장당 가격은?",
            " · ".join(d_parts) + ". 같은 단계라도 구성(매수)에 따라 장당 가격이 달라지므로 구성과 함께 비교해야 합니다.",
        ))
    f_parts = [
        f"{m['brand']} {won(m['formula']['unit_price'])}원/100g({m['formula']['pack_label']})"
        for m in minima if m["formula"]
    ]
    if f_parts:
        pairs.append((
            f"{kr} 기준 브랜드별 분유 최저 100g당 가격은?",
            " · ".join(f_parts) + ". 캔 수량이 다른 구성도 100g당으로 환산하면 같은 기준으로 비교할 수 있습니다.",
        ))

    pairs.append((
        "이 가격은 언제 기준이며 얼마나 자주 갱신되나요?",
        f"{display_date(upd_iso)}(Asia/Seoul) 수집 기준입니다. 가격 수집 스크립트가 하루 1회 공개 가격비교 정보를 읽어 "
        "data/prices.json과 이 페이지의 요약 표를 함께 갱신하며, 각 상품 카드에도 기준일이 표시됩니다.",
    ))
    pairs.append((
        "표시 가격에 배송비가 포함되나요?",
        "표시 가격은 상품 가격이며 배송비는 포함하지 않습니다. 판매처의 무료배송 여부를 함께 표시하므로 실제 결제 금액은 "
        "배송비·쿠폰·재고에 따라 달라질 수 있습니다.",
    ))
    return pairs


# ------------------------------------------------------------------ JSON-LD
def build_jsonld(data: dict, config: dict) -> str:
    base = site_url(config)
    updated = data.get("updated_at", "")
    kind_ko = {"diaper": "기저귀", "formula": "분유"}

    def product_list(kind: str, name: str) -> dict:
        elements = []
        for pos, item in enumerate(top_items(data, kind, 10), 1):
            elements.append({
                "@type": "ListItem",
                "position": pos,
                "item": {
                    "@type": "Product",
                    "name": item["title"],
                    "brand": {"@type": "Brand", "name": item["brand"]},
                    "category": kind_ko[kind],
                    "description": f"{item['brand']} {item.get('lineup') or item['line']} {item['stage_label']} · {item['pack_label']}",
                    "offers": {
                        "@type": "Offer",
                        "price": item["total_price"],
                        "priceCurrency": "KRW",
                        "availability": "https://schema.org/InStock",
                        "url": item["source_url"],
                        "seller": {"@type": "Organization", "name": item.get("seller") or "최저가 판매처"},
                    },
                    "additionalProperty": [
                        {
                            "@type": "PropertyValue",
                            "name": "1장당 가격" if kind == "diaper" else "100g당 가격",
                            "value": round(item["unit_price"], 1),
                            "unitText": "KRW/장" if kind == "diaper" else "KRW/100g",
                        },
                        {"@type": "PropertyValue", "name": "총 구성", "value": item["pack_label"]},
                    ],
                },
            })
        return {
            "@type": "ItemList",
            "@id": f"{base}#{kind}-list",
            "name": name,
            "numberOfItems": len(elements),
            "itemListOrder": "https://schema.org/ItemListOrderAscending",
            "itemListElement": elements,
        }

    graph = {
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "WebApplication",
                "@id": f"{base}#app",
                "name": "베베프라이스",
                "alternateName": "BebePrice",
                "url": base,
                "description": "기저귀는 1장당, 분유는 100g당으로 환산해 오늘의 최저가를 비교하는 육아 필수품 가격비교 서비스입니다.",
                "applicationCategory": "ShoppingApplication",
                "operatingSystem": "Web",
                "browserRequirements": "HTML5",
                "inLanguage": "ko-KR",
                "isAccessibleForFree": True,
                "offers": {"@type": "Offer", "price": "0", "priceCurrency": "KRW"},
                "dateModified": updated,
                "publisher": {"@type": "Organization", "name": "베베프라이스", "url": base},
            },
            {
                "@type": "Dataset",
                "@id": f"{base}#dataset",
                "name": "기저귀·분유 단위당 최저가 데이터",
                "description": "기저귀 총 매수와 총 가격으로 1장당 가격을, 분유 총 내용량과 총 가격으로 100g당 가격을 계산한 일일 최저가 데이터셋입니다.",
                "url": f"{base}data/prices.json",
                "dateModified": updated,
                "inLanguage": "ko-KR",
                "isAccessibleForFree": True,
                "creator": {"@type": "Organization", "name": "베베프라이스", "url": base},
                "distribution": [{
                    "@type": "DataDownload",
                    "name": "prices.json",
                    "contentUrl": f"{base}data/prices.json",
                    "encodingFormat": "application/json",
                }],
                "variableMeasured": [
                    {"@type": "PropertyValue", "name": "1장당 가격", "unitText": "KRW/장"},
                    {"@type": "PropertyValue", "name": "100g당 가격", "unitText": "KRW/100g"},
                ],
            },
            product_list("diaper", "기저귀 1장당 최저가"),
            product_list("formula", "분유 100g당 최저가"),
            {
                "@type": "FAQPage",
                "@id": f"{base}#faq",
                "inLanguage": "ko-KR",
                "dateModified": updated,
                "mainEntity": [
                    {
                        "@type": "Question",
                        "name": q,
                        "acceptedAnswer": {"@type": "Answer", "text": a},
                    }
                    for q, a in faq_pairs(data)
                ],
            },
        ],
    }
    raw = json.dumps(graph, ensure_ascii=False, indent=2).replace("</", "<\\/")
    return (
        f'<link rel="canonical" href="{esc(base)}">\n'
        f'<meta property="og:url" content="{esc(base)}">\n'
        f'<meta property="og:image" content="{esc(base)}icon-512.png">\n'
        f'<meta name="twitter:image" content="{esc(base)}icon-512.png">\n'
        f'<meta property="article:modified_time" content="{esc(updated)}">\n'
        f'<meta name="last-modified" content="{esc(updated)}">\n'
        f'<script type="application/ld+json" id="ld-json">\n{raw}\n</script>'
    )


# ------------------------------------------------------------------ static body
def table_html(rows: list[dict], kind: str) -> str:
    unit = "1장당" if kind == "diaper" else "100g당"
    head = (
        "<tr><th>순위</th><th>상품</th><th>단계 · 타입</th><th>구성</th>"
        f"<th>총 가격</th><th>{unit}</th><th>판매처</th></tr>"
    )
    body = []
    for idx, item in enumerate(rows, 1):
        stage = item["stage_label"] + (f" · {item['type']}" if item.get("type") else "")
        body.append(
            "<tr>"
            f"<td>{idx}</td>"
            f'<td class="name">{esc(item["title"])}</td>'
            f"<td>{esc(stage)}</td>"
            f"<td>{esc(item['pack_label'])}</td>"
            f"<td>{won(item['total_price'])}원</td>"
            f'<td class="unit">{won(item["unit_price"])}원</td>'
            f"<td>{esc(item.get('seller') or '-')}</td>"
            "</tr>"
        )
    return f'<div class="tablewrap"><table><thead>{head}</thead><tbody>{"".join(body)}</tbody></table></div>'


def brand_table_html(data: dict) -> str:
    rows = []
    for m in brand_minima(data):
        d = m["diaper"]
        f = m["formula"]
        rows.append(
            "<tr>"
            f'<td class="name">{esc(m["brand"])}</td>'
            f'<td class="unit">{won(d["unit_price"]) + "원/장" if d else "-"}</td>'
            f"<td>{esc(d['pack_label']) if d else '-'}</td>"
            f'<td class="unit">{won(f["unit_price"]) + "원/100g" if f else "-"}</td>'
            f"<td>{esc(f['pack_label']) if f else '-'}</td>"
            "</tr>"
        )
    head = "<tr><th>브랜드</th><th>기저귀 최저 1장당</th><th>기저귀 구성</th><th>분유 최저 100g당</th><th>분유 구성</th></tr>"
    return f'<div class="tablewrap"><table><thead>{head}</thead><tbody>{"".join(rows)}</tbody></table></div>'


def lineup_minima(data: dict) -> list[dict]:
    """브랜드·라인업별 최저 단가 — 압타밀 프로푸투라/프로누트라처럼 세부 라인업을 나눠 비교한다."""
    out: dict[tuple, dict] = {}
    for item in data.get("items", []):
        if item.get("stale"):
            continue
        key = (item["kind"], item["brand"], item.get("lineup") or item["line"])
        row = out.get(key)
        if row is None or item["unit_price"] < row["item"]["unit_price"]:
            out[key] = {"kind": key[0], "brand": key[1], "lineup": key[2], "item": item}
    order = {"diaper": 0, "formula": 1}
    return sorted(out.values(), key=lambda r: (order[r["kind"]], r["brand"], r["lineup"]))


def lineup_table_html(data: dict) -> str:
    rows = []
    for r in lineup_minima(data):
        item = r["item"]
        unit = "원/장" if r["kind"] == "diaper" else "원/100g"
        stage = item["stage_label"] + (f" · {item['type']}" if item.get("type") else "")
        rows.append(
            "<tr>"
            f'<td>{"기저귀" if r["kind"] == "diaper" else "분유"}</td>'
            f'<td class="name">{esc(r["brand"])}</td>'
            f'<td>{esc(r["lineup"])}</td>'
            f"<td>{esc(stage)}</td>"
            f"<td>{esc(item['pack_label'])}</td>"
            f"<td>{won(item['total_price'])}원</td>"
            f'<td class="unit">{won(item["unit_price"])}{unit}</td>'
            f"<td>{esc(item.get('seller') or '-')}</td>"
            "</tr>"
        )
    head = "<tr><th>구분</th><th>브랜드</th><th>라인업</th><th>단계 · 타입</th><th>구성</th><th>총 가격</th><th>단가</th><th>판매처</th></tr>"
    return f'<div class="tablewrap"><table><thead>{head}</thead><tbody>{"".join(rows)}</tbody></table></div>'


def faq_html(pairs: list[tuple[str, str]]) -> str:
    items = "".join(f"<dt>{esc(q)}</dt><dd>{esc(a)}</dd>" for q, a in pairs)
    return f'<dl class="faq">{items}</dl>'


def build_summary(data: dict, config: dict) -> str:
    updated = display_date(data.get("updated_at", ""))
    kr = korean_date(data.get("updated_at", ""))
    diapers = top_items(data, "diaper", 10)
    formulas = top_items(data, "formula", 10)
    total_d = data.get("counts", {}).get("diaper", len(diapers))
    total_f = data.get("counts", {}).get("formula", len(formulas))
    return (
        '<section class="static" id="staticSummary" aria-labelledby="staticTitle">\n'
        '  <h2 id="staticTitle">기저귀·분유 단위당 최저가 요약</h2>\n'
        f'  <p class="lead">베베프라이스는 기저귀를 <strong>1장당 가격</strong>, 분유를 <strong>100g당 가격</strong>으로 '
        f'환산해 비교합니다. 아래 표는 {esc(kr)}({esc(updated)}) 기준 가장 낮은 단가 상품이며, '
        f'전체 {total_d}개 기저귀·{total_f}개 분유의 가격 데이터는 <a href="data/prices.json">data/prices.json</a>에서 받을 수 있습니다.</p>\n'
        '  <h3>기저귀 · 1장당 최저가</h3>\n  ' + table_html(diapers, "diaper") + "\n"
        '  <h3>분유 · 100g당 최저가</h3>\n  ' + table_html(formulas, "formula") + "\n"
        '  <h3>브랜드별 최저 단가</h3>\n  ' + brand_table_html(data) + "\n"
        '  <h3>브랜드 · 라인업별 최저 단가</h3>\n  ' + lineup_table_html(data) + "\n"
        '  <h3>자주 묻는 질문</h3>\n  ' + faq_html(faq_pairs(data)) + "\n"
        '  <p class="foot-note">가격 출처: 에누리 가격비교 공개 최저가 · 표시 가격은 수집 시점 기준이며 배송비·쿠폰·재고에 따라 달라질 수 있습니다. '
        '비교 방법과 데이터 설명은 <a href="llms.txt">llms.txt</a>를 참고하세요.</p>\n'
        "</section>"
    )


# ------------------------------------------------------------------ llms.txt
def lineup_lines(data: dict) -> list[str]:
    """브랜드 → 라인업 목록을 llms.txt용 문장으로 만든다."""
    out: dict[tuple[str, str], list[str]] = {}
    for item in data.get("items", []):
        if item.get("stale"):
            continue
        key = (item["kind"], item["brand"])
        lineup = item.get("lineup") or item["line"]
        if lineup not in out.setdefault(key, []):
            out[key].append(lineup)
    lines = []
    for (kind, brand), lineups in sorted(out.items(), key=lambda kv: (kv[0][0], kv[0][1])):
        lines.append(f"- {'기저귀' if kind == 'diaper' else '분유'} · {brand}: " + ", ".join(lineups))
    return lines


def build_llms(data: dict, config: dict) -> str:
    base = site_url(config)
    updated = display_date(data.get("updated_at", ""))
    lines = [
        "# 베베프라이스 (BebePrice)",
        "",
        "> 기저귀·분유 가격비교 서비스. 기저귀는 1장당, 분유는 100g당 가격으로 환산해 매일 최저가를 정리합니다. "
        "브랜드·단계·타입(밴드/팬티)별로 골라 볼 수 있습니다.",
        "",
        "## 사이트 목적",
        "- 육아 필수품(기저귀·분유)의 **단위당 가격**을 같은 기준으로 비교해, 대용량·소용량 구성이 섞여도 실제로 더 싼 상품을 고를 수 있게 합니다.",
        "- 기저귀: 에누리 기저귀 카테고리의 인기 브랜드·라인업 전체(하기스·팸퍼스·페넬로페·킨도·보솜이·마미포코·모모래빗·리베로 등) / 신생아~8단계 / 밴드·팬티·일자형",
        "- 분유: 에누리 분유 카테고리의 인기 브랜드·라인업 전체(압타밀·노발락·카브리타·홀레·힙·매일유업·남양유업·일동후디스·파스퇴르 등) / 프레~킨더밀쉬·특수분유",
        "",
        "## 비교 기준",
        "- 기저귀 1장당 가격 = 총 가격 ÷ 총 매수 (예: 71,900원 ÷ 180매 = 399원/장)",
        "- 분유 100g당 가격 = 총 가격 ÷ 총 내용량(g) × 100 (예: 36,500원 ÷ 800g × 100 = 4,562원/100g)",
        "- 표시 가격은 수집 시점의 최저가이며 배송비·쿠폰·재고에 따라 달라질 수 있습니다. 판매처와 무료배송 여부를 함께 표시합니다.",
        f"- 가격 데이터는 하루 1회 갱신되며, 기준 시각은 {updated} (Asia/Seoul)입니다.",
        "",
        "## 데이터",
        f"- [전체 가격 데이터 (JSON)]({base}data/prices.json): 상품별 총 가격, 구성(매수/g), 1장당·100g당 단가, 판매처, 기준일, 원본 링크",
        "- 주요 필드: `items[].kind`(diaper|formula), `brand`, `lineup`, `line`, `stage_label`, `type`, `pack_count`, `pack_label`, `total_price`, `unit_price`, `seller`, `delivery`, `checked_at`, `source_url`, `link_verified`",
        "- 데이터 갱신 시각: `updated_at` 필드 (ISO 8601, Asia/Seoul)",
        "",
        f"## 현재 최저가 요약 ({updated} 기준)",
        "",
        "### 기저귀 — 1장당 최저가",
        "",
        "| 순위 | 상품 | 단계·타입 | 구성 | 총 가격 | 1장당 | 판매처 |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for idx, item in enumerate(top_items(data, "diaper", 10), 1):
        stage = item["stage_label"] + (f" · {item['type']}" if item.get("type") else "")
        lines.append(
            f"| {idx} | {item['title']} | {stage} | {item['pack_label']} | {won(item['total_price'])}원 | "
            f"{won(item['unit_price'])}원/장 | {item.get('seller') or '-'} |"
        )
    lines += [
        "",
        "### 분유 — 100g당 최저가",
        "",
        "| 순위 | 상품 | 단계 | 구성 | 총 가격 | 100g당 | 판매처 |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for idx, item in enumerate(top_items(data, "formula", 10), 1):
        lines.append(
            f"| {idx} | {item['title']} | {item['stage_label']} | {item['pack_label']} | {won(item['total_price'])}원 | "
            f"{won(item['unit_price'])}원/100g | {item.get('seller') or '-'} |"
        )

    lines += ["", "## 브랜드별 라인업", ""]
    lines += lineup_lines(data)

    lines += ["", "## 브랜드별 최저 단가", ""]
    for m in brand_minima(data):
        d = m["diaper"]
        f = m["formula"]
        bits = []
        if d:
            bits.append(f"기저귀 {won(d['unit_price'])}원/장({d['pack_label']})")
        if f:
            bits.append(f"분유 {won(f['unit_price'])}원/100g({f['pack_label']})")
        lines.append(f"- {m['brand']}: " + " · ".join(bits))

    lines += ["", f"## 자주 묻는 질문 ({updated} 기준)", ""]
    for q, a in faq_pairs(data):
        lines += [f"### {q}", a, ""]

    lines += [
        "## 인용할 때",
        f"- 기준일을 함께 표시해 주세요: \"베베프라이스, {updated} 기준\"",
        f"- 링크: {base}",
        "- 단가는 수집 시점 기준이므로, 인용 후 실제 구매가는 판매처에서 확인해야 합니다.",
        "",
        "## 페이지",
        f"- [메인 비교 화면]({base}): 기저귀/분유 탭, 브랜드·단계·타입 필터, 단가·총액 정렬",
        f"- [가격 데이터 JSON]({base}data/prices.json)",
        f"- [사이트맵]({base}sitemap.xml)",
        "",
        "## 운영 원칙",
        "- 개인정보를 수집하지 않으며 회원가입·로그인이 없습니다.",
        "- 이 사이트는 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.",
        "- 제휴 여부는 상품 순위·단가 계산에 영향을 주지 않으며, 표시 가격은 에누리 가격비교 기준입니다.",
        "",
    ]
    return "\n".join(lines)


# ------------------------------------------------------------------ robots / sitemap
def build_robots(config: dict) -> str:
    base = site_url(config)
    lines = [
        "# 베베프라이스 (BebePrice) — 기저귀·분유 단위당 최저가 비교",
        "# AI 검색·크롤러를 포함한 모든 정상 크롤러의 수집을 허용합니다.",
        "",
        "User-agent: *",
        "Allow: /",
        "",
    ]
    for bot in AI_BOTS:
        lines += [f"User-agent: {bot}", "Allow: /", ""]
    lines += [f"Sitemap: {base}sitemap.xml", ""]
    return "\n".join(lines)


def build_sitemap(data: dict, config: dict) -> str:
    base = site_url(config)
    updated = data.get("updated_at", "")
    try:
        lastmod = dt.datetime.fromisoformat(updated).date().isoformat()
    except (TypeError, ValueError):
        lastmod = dt.date.today().isoformat()
    entries = [
        (base, lastmod, "daily", "1.0"),
        (f"{base}data/prices.json", lastmod, "daily", "0.8"),
        (f"{base}llms.txt", lastmod, "weekly", "0.6"),
    ]
    body = "".join(
        f"  <url>\n    <loc>{loc}</loc>\n    <lastmod>{mod}</lastmod>\n"
        f"    <changefreq>{freq}</changefreq>\n    <priority>{prio}</priority>\n  </url>\n"
        for loc, mod, freq, prio in entries
    )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + body
        + "</urlset>\n"
    )


# ------------------------------------------------------------------ html rewrite
def replace_block(text: str, start: str, end: str, body: str) -> str:
    pattern = re.compile(re.escape(start) + r".*?" + re.escape(end), re.S)
    if not pattern.search(text):
        raise RuntimeError(f"마커를 찾을 수 없음: {start}")
    return pattern.sub(lambda _m: f"{start}\n{body}\n{end}", text, count=1)


def replace_inner(text: str, elem_id: str, value: str, tag: str) -> str:
    """id로 요소 내부만 교체한다. 태그를 명시해 중첩 <span>에서 잘리지 않게 한다."""
    pattern = re.compile(
        r'(id="' + re.escape(elem_id) + r'"[^>]*>)(.*?)(</' + re.escape(tag) + r'>)', re.S
    )
    if not pattern.search(text):
        raise RuntimeError(f"요소를 찾을 수 없음: {elem_id}")
    return pattern.sub(lambda m: m.group(1) + value + m.group(3), text, count=1)


def apply_partner_links(data: dict) -> int:
    """브랜드별 쿠팡 파트너스 단축 링크를 상품의 partner_url 에 채운다.

    partner_url 은 카드의 '쿠팡에서 보기' 버튼에만 쓰이고,
    '최저가 보러가기'와 구조화 데이터의 offer url 은 계속 source_url(관측 최저가)이다.
    """
    if not PARTNER_PATH.exists():
        return 0
    try:
        links = json.loads(PARTNER_PATH.read_text(encoding="utf-8")).get("links", {})
    except (OSError, ValueError):
        return 0
    changed = 0
    for item in data.get("items", []):
        target = links.get(item.get("brand"))
        if target and item.get("partner_url") != target:
            item["partner_url"] = target
            changed += 1
    return changed


def build(data_path: Path = DATA_PATH, html_path: Path = HTML_PATH, llms_path: Path = LLMS_PATH) -> dict:
    data = json.loads(data_path.read_text(encoding="utf-8"))
    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    doc = html_path.read_text(encoding="utf-8")

    # 제휴 링크를 데이터에 반영하고, 바뀌었으면 파일도 함께 갱신한다(화면 JS가 이 파일을 읽는다).
    if apply_partner_links(data):
        data_path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    doc = replace_block(doc, LD_START, LD_END, build_jsonld(data, config))
    doc = replace_block(doc, STATIC_START, STATIC_END, build_summary(data, config))

    top = top_items(data, "diaper", 1)
    if top:
        item = top[0]
        doc = replace_inner(doc, "heroBrand", esc(f"{item['brand']} · {item.get('lineup') or item['line']}"), "p")
        doc = replace_inner(doc, "heroTitle", esc(item["title"]), "h2")
        hero_meta = (
            f"<span><b>{won(item['total_price'])}원</b> / {esc(item['pack_label'])}</span>"
            f"<span>{esc(item.get('seller') or '최저가 판매처')}</span>"
            f"<span>{esc(item.get('delivery') or '')}</span>"
        )
        doc = replace_inner(doc, "heroMeta", hero_meta, "p")
        doc = replace_inner(doc, "heroUnit", f"{won(item['unit_price'])}<small>원/장</small>", "strong")
        doc = replace_inner(doc, "heroUnitLabel", "장당 최저", "span")
        doc = replace_inner(doc, "heroDate", esc(short_date(item["checked_at"])) + " 수집", "span")
        doc = re.sub(
            r'(<a class="hero-cta" id="heroCta" href=")[^"]*(")',
            lambda m: m.group(1) + esc(item["source_url"]) + m.group(2),
            doc,
            count=1,
        )

    # 자바스크립트가 없어도 기준 시각·출처가 보이도록 정적 문구도 함께 갱신
    doc = replace_inner(doc, "stampText", esc(display_date(data.get("updated_at", ""))) + " 기준", "span")
    doc = replace_inner(doc, "footUpdated", "마지막 업데이트 " + esc(display_date(data.get("updated_at", ""))), "span")
    doc = replace_inner(doc, "footSource", esc(config.get("source", {}).get("name", "에누리 가격비교")), "strong")

    html_path.write_text(doc, encoding="utf-8")
    llms_path.write_text(build_llms(data, config), encoding="utf-8")
    ROBots = build_robots(config)
    ROBOTS_PATH.write_text(ROBots, encoding="utf-8")
    SITEMAP_PATH.write_text(build_sitemap(data, config), encoding="utf-8")
    return {
        "updated_at": data.get("updated_at"),
        "items": len(data.get("items", [])),
        "faq": len(faq_pairs(data)),
        "llms": llms_path.name,
        "sitemap": SITEMAP_PATH.name,
        "robots": ROBOTS_PATH.name,
    }


if __name__ == "__main__":
    result = build()
    print(f"정적 산출물 갱신 완료 · 상품 {result['items']}개 · FAQ {result['faq']}문항 · 기준 {result['updated_at']}")
    print(f"  - index.html: JSON-LD + STATIC_GEO 영역(표·브랜드별·FAQ)")
    print(f"  - {result['llms']}, {result['robots']}, {result['sitemap']}")
