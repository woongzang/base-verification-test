#!/usr/bin/env python3
"""베베프라이스 정적 SEO/GEO 산출물 생성기 (Static Bake).

data/prices.json 을 읽어 다음을 다시 씁니다.
  1) index.html <head> 의 Schema.org JSON-LD
     (WebApplication + Dataset + ItemList + FAQPage, dateModified 반영)
  2) index.html 본문의 <!-- STATIC_GEO_START --> ~ <!-- STATIC_GEO_END --> 영역
     — 오늘자 기저귀/분유/물티슈 최저가 표, 브랜드별 최저 단가 표, 날짜·수치형 FAQ.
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
# 수동 보존 제휴 상품(네이버 쇼핑 커넥트 등). 자동 수집이 prices.json을 새로 써도 여기 있는 상품은 다시 병합한다.
CONNECT_PATH = ROOT / "config" / "connect_links.json"
NAVER_CONNECT_DISCLOSURE = "이 포스팅은 네이버 쇼핑 커넥트 활동의 일환으로, 판매 발생 시 수수료를 제공받습니다."
# 브랜드 단축 링크가 아직 없는 브랜드는 상품 검색 URL에 파트너스 태그를 붙여 내보낸다.
PARTNER_LPTAG = "AF5077756"
HTML_PATH = ROOT / "index.html"
LLMS_PATH = ROOT / "llms.txt"
ROBOTS_PATH = ROOT / "robots.txt"
SITEMAP_PATH = ROOT / "sitemap.xml"

STATIC_START = "<!-- STATIC_GEO_START -->"
STATIC_END = "<!-- STATIC_GEO_END -->"
LD_START = "<!-- GEO-LD:START (build_static.py가 갱신합니다) -->"
LD_END = "<!-- GEO-LD:END -->"

DEFAULT_SITE = "https://woongzang.github.io/base-verification-test/baby-deal/"

# 화면·표·JSON-LD에서 함께 쓰는 카테고리 순서와 이름
KINDS = ("diaper", "formula", "wipes")
KIND_KO = {"diaper": "기저귀", "formula": "분유", "wipes": "물티슈"}
UNIT_LABEL = {"diaper": "1장당", "formula": "100g당", "wipes": "1장당"}
UNIT_TEXT = {"diaper": "원/장", "formula": "원/100g", "wipes": "원/장"}
UNIT_PROP = {"diaper": "1장당 가격", "formula": "100g당 가격", "wipes": "물티슈 1장당 가격"}
UNIT_UNITTEXT = {"diaper": "KRW/장", "formula": "KRW/100g", "wipes": "KRW/장"}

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


def unit_won(kind: str, value) -> str:
    """단가 표기 — 물티슈는 6.2원/장처럼 소수 첫째 자리까지(반올림 오차로 순위가 뒤집히지 않게)."""
    if kind == "wipes":
        return f"{float(value):,.1f}"
    return won(value)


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


def stage_items(data: dict, stage: int, diaper_type: str | None = None, limit: int | None = None) -> list[dict]:
    """같은 단계·형태의 기저귀를 1장당 단가순으로 돌려준다(예: 3단계 중형 밴드형 비교 목록)."""
    rows = [
        i for i in data.get("items", [])
        if i["kind"] == "diaper" and not i.get("stale")
        and i.get("stage") == stage and i.get("stage_label") != "기타"
        and (not diaper_type or i.get("type") == diaper_type)
    ]
    rows.sort(key=lambda i: (i["unit_price"], i["total_price"]))
    return rows[:limit] if limit else rows


def stage_text(item: dict) -> str:
    """표에 넣을 단계·형태 문구. 물티슈는 단계 대신 포장 형태만 쓴다."""
    if item["kind"] == "wipes":
        return item.get("type") or "-"
    label = item.get("stage_display") or item.get("stage_label") or ""
    if item.get("type"):
        return f"{label} · {item['type']}" if label else item["type"]
    return label or "-"


def brand_minima(data: dict) -> list[dict]:
    """브랜드별 최저 단가(기저귀·물티슈 원/장, 분유 원/100g)를 한 표로 만든다."""
    out: dict[str, dict] = {}
    for item in data.get("items", []):
        if item.get("stale"):
            continue
        row = out.setdefault(item["brand"], {"brand": item["brand"], "diaper": None, "formula": None, "wipes": None})
        slot = item["kind"] if item["kind"] in row else None
        if not slot:
            continue
        if row[slot] is None or item["unit_price"] < row[slot]["unit_price"]:
            row[slot] = item
    return list(out.values())


def faq_pairs(data: dict) -> list[tuple[str, str]]:
    """날짜·수치가 들어간 FAQ. 정적 HTML과 FAQPage JSON-LD가 같은 문장을 쓴다."""
    upd_iso = data.get("updated_at", "")
    kr = korean_date(upd_iso)
    pairs: list[tuple[str, str]] = []

    diapers = top_items(data, "diaper", 1)
    if diapers:
        d0 = diapers[0]
        pairs.append((
            f"{kr} 기준 기저귀 1장당 최저가는 얼마인가요?",
            f"{d0['title']}({d0['pack_label']}) 구성이 총 {won(d0['total_price'])}원으로 1장당 {won(d0['unit_price'])}원입니다. "
            f"판매처는 {d0.get('seller') or '최저가 판매처'}이며, 배송 조건은 {d0.get('delivery') or '판매처별 상이'}입니다. "
            f"(베베프라이스 {kr} 수집 기준)",
        ))
    formulas = top_items(data, "formula", 1)
    if formulas:
        f0 = formulas[0]
        pairs.append((
            f"{kr} 기준 분유 100g당 최저가는 얼마인가요?",
            f"{f0['title']}({f0['pack_label']}) 구성이 총 {won(f0['total_price'])}원으로 100g당 {won(f0['unit_price'])}원입니다. "
            f"판매처는 {f0.get('seller') or '최저가 판매처'}이며, 배송 조건은 {f0.get('delivery') or '판매처별 상이'}입니다. "
            f"(베베프라이스 {kr} 수집 기준)",
        ))
    wipes = top_items(data, "wipes", 1)
    if wipes:
        w0 = wipes[0]
        pairs.append((
            f"{kr} 기준 아기 물티슈 1장당 최저가는 얼마인가요?",
            f"{w0['title']}({w0['pack_label']}) 구성이 총 {won(w0['total_price'])}원으로 1장당 {unit_won('wipes', w0['unit_price'])}원입니다. "
            f"판매처는 {w0.get('seller') or '최저가 판매처'}이며, 배송 조건은 {w0.get('delivery') or '판매처별 상이'}입니다. "
            f"물티슈는 팩 수와 매수가 함께 표기되어야 실제 단가를 비교할 수 있습니다. (베베프라이스 {kr} 수집 기준)",
        ))

    stage3 = stage_items(data, 3, "밴드")
    if stage3:
        head = ", ".join(
            f"{it['brand']} {it['pack_label']} {won(it['total_price'])}원 {unit_won('diaper', it['unit_price'])}원/장"
            for it in stage3[:4]
        )
        pairs.append((
            f"{kr} 기준 기저귀 3단계(중형) 밴드형 1장당 최저가는 얼마인가요?",
            f"3단계(중형) 밴드형 {len(stage3)}종을 1장당 가격순으로 비교하면 {head} 순입니다. "
            f"가장 비싼 제품은 {stage3[-1]['brand']} {stage3[-1]['pack_label']} {won(stage3[-1]['total_price'])}원"
            f"({unit_won('diaper', stage3[-1]['unit_price'])}원/장)이며, 같은 3단계라도 구성(매수)과 브랜드에 따라 "
            "1장당 가격이 달라집니다. (베베프라이스 " + kr + " 수집 기준)",
        ))

    minima = brand_minima(data)
    for kind, question, tail in (
        ("diaper", "기저귀 최저 장당 가격은?", "같은 단계라도 구성(매수)에 따라 장당 가격이 달라지므로 구성과 함께 비교해야 합니다."),
        ("formula", "분유 최저 100g당 가격은?", "캔 수량이 다른 구성도 100g당으로 환산하면 같은 기준으로 비교할 수 있습니다."),
        ("wipes", "아기 물티슈 최저 장당 가격은?", "같은 브랜드라도 10팩·20팩 구성에 따라 장당 가격이 달라지므로 팩 수와 매수를 함께 봐야 합니다."),
    ):
        parts = [f"{m['brand']} {unit_won(kind, m[kind]['unit_price'])}{UNIT_TEXT[kind]}({m[kind]['pack_label']})" for m in minima if m[kind]]
        if parts:
            pairs.append((f"{kr} 기준 브랜드별 {question}", " · ".join(parts) + ". " + tail))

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
    pairs.append((
        "기저귀·분유·물티슈를 같은 기준으로 비교할 수 있나요?",
        "기저귀와 물티슈는 1장당 가격, 분유는 100g당 가격으로 환산해 같은 카테고리 안에서 비교합니다. "
        "카테고리가 다르면 단위가 달라 직접 비교하지 않고, 카테고리별 최저가 표를 따로 봅니다.",
    ))
    return pairs


# ------------------------------------------------------------------ JSON-LD
def build_jsonld(data: dict, config: dict) -> str:
    base = site_url(config)
    updated = data.get("updated_at", "")

    def product_list(kind: str, name: str) -> dict:
        elements = []
        for pos, item in enumerate(top_items(data, kind, 10), 1):
            product = {
                "@type": "Product",
                "name": item["title"],
                "brand": {"@type": "Brand", "name": item["brand"]},
                "category": KIND_KO[kind],
                "description": f"{item['brand']} {item.get('lineup') or item['line']} {stage_text(item)} · {item['pack_label']}",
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
                        "name": UNIT_PROP[kind],
                        "value": round(item["unit_price"], 1),
                        "unitText": UNIT_UNITTEXT[kind],
                    },
                    {"@type": "PropertyValue", "name": "총 구성", "value": item["pack_label"]},
                ],
            }
            if item.get("image"):
                product["image"] = [f"{base}{item['image']}"]
            elements.append({"@type": "ListItem", "position": pos, "item": product})
        return {
            "@type": "ItemList",
            "@id": f"{base}#{kind}-list",
            "name": name,
            "numberOfItems": len(elements),
            "itemListOrder": "https://schema.org/ItemListOrderAscending",
            "itemListElement": elements,
        }

    counts = data.get("counts", {})
    graph = {
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "WebApplication",
                "@id": f"{base}#app",
                "name": "베베프라이스",
                "alternateName": "BebePrice",
                "url": base,
                "description": "기저귀·물티슈는 1장당, 분유는 100g당으로 환산해 오늘의 최저가를 비교하는 육아 필수품 가격비교 서비스입니다.",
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
                "name": "기저귀·분유·물티슈 단위당 최저가 데이터",
                "description": "기저귀·물티슈 총 매수와 총 가격으로 1장당 가격을, 분유 총 내용량과 총 가격으로 100g당 가격을 계산한 일일 최저가 데이터셋입니다.",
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
                    {"@type": "PropertyValue", "name": "기저귀·물티슈 1장당 가격", "unitText": "KRW/장"},
                    {"@type": "PropertyValue", "name": "분유 100g당 가격", "unitText": "KRW/100g"},
                ],
                "variableMeasuredNote": f"기저귀 {counts.get('diaper', 0)}종 · 분유 {counts.get('formula', 0)}종 · 물티슈 {counts.get('wipes', 0)}종",
            },
            product_list("diaper", "기저귀 1장당 최저가"),
            product_list("formula", "분유 100g당 최저가"),
            product_list("wipes", "아기 물티슈 1장당 최저가"),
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
def table_html(rows: list[dict], kind: str, link_curated: bool = False) -> str:
    unit = UNIT_LABEL[kind]
    stage_head = "포장" if kind == "wipes" else "단계 · 타입"
    head = (
        "<tr><th>순위</th><th>상품</th><th>브랜드</th>"
        f"<th>{stage_head}</th><th>구성</th>"
        f"<th>총 가격</th><th>{unit}</th><th>판매처</th></tr>"
    )
    body = []
    for idx, item in enumerate(rows, 1):
        name = esc(item["title"])
        if link_curated and item.get("curated") and item.get("source_url"):
            name = f'<a href="{esc(item["source_url"])}" target="_blank" rel="sponsored nofollow noopener">{name}</a>'
        body.append(
            "<tr>"
            f"<td>{idx}</td>"
            f'<td class="name">{name}</td>'
            f"<td>{esc(item['brand'])}</td>"
            f"<td>{esc(stage_text(item))}</td>"
            f"<td>{esc(item['pack_label'])}</td>"
            f"<td>{won(item['total_price'])}원</td>"
            f'<td class="unit">{unit_won(kind, item["unit_price"])}원</td>'
            f"<td>{esc(item.get('seller') or '-')}</td>"
            "</tr>"
        )
    return f'<div class="tablewrap"><table><thead>{head}</thead><tbody>{"".join(body)}</tbody></table></div>'


def brand_table_html(data: dict) -> str:
    rows = []
    for m in brand_minima(data):
        cells = [f'<td class="name">{esc(m["brand"])}</td>']
        for kind in ("diaper", "formula", "wipes"):
            row = m[kind]
            cells.append(f'<td class="unit">{unit_won(kind, row["unit_price"]) + UNIT_TEXT[kind] if row else "-"}</td>')
            cells.append(f"<td>{esc(row['pack_label']) if row else '-'}</td>")
        rows.append("<tr>" + "".join(cells) + "</tr>")
    head = (
        "<tr><th>브랜드</th>"
        "<th>기저귀 최저 1장당</th><th>기저귀 구성</th>"
        "<th>분유 최저 100g당</th><th>분유 구성</th>"
        "<th>물티슈 최저 1장당</th><th>물티슈 구성</th></tr>"
    )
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
    order = {k: i for i, k in enumerate(KINDS)}
    return sorted(out.values(), key=lambda r: (order[r["kind"]], r["brand"], r["lineup"]))


def lineup_table_html(data: dict) -> str:
    rows = []
    for r in lineup_minima(data):
        item = r["item"]
        rows.append(
            "<tr>"
            f"<td>{KIND_KO[r['kind']]}</td>"
            f'<td class="name">{esc(r["brand"])}</td>'
            f"<td>{esc(r['lineup'])}</td>"
            f"<td>{esc(stage_text(item))}</td>"
            f"<td>{esc(item['pack_label'])}</td>"
            f"<td>{won(item['total_price'])}원</td>"
            f'<td class="unit">{unit_won(r["kind"], item["unit_price"])}{UNIT_TEXT[r["kind"]]}</td>'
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
    counts = data.get("counts", {})
    total_d = counts.get("diaper", len([i for i in data.get("items", []) if i["kind"] == "diaper"]))
    total_f = counts.get("formula", len([i for i in data.get("items", []) if i["kind"] == "formula"]))
    total_w = counts.get("wipes", len([i for i in data.get("items", []) if i["kind"] == "wipes"]))
    return (
        '<section class="static" id="staticSummary" aria-labelledby="staticTitle">\n'
        '  <h2 id="staticTitle">기저귀·분유·물티슈 단위당 최저가 요약</h2>\n'
        f'  <p class="lead">베베프라이스는 기저귀와 물티슈를 <strong>1장당 가격</strong>, 분유를 <strong>100g당 가격</strong>으로 '
        f'환산해 비교합니다. 아래 표는 {esc(kr)}({esc(updated)}) 기준 가장 낮은 단가 상품이며, '
        f'전체 {total_d}개 기저귀·{total_f}개 분유·{total_w}개 물티슈의 가격 데이터는 <a href="data/prices.json">data/prices.json</a>에서 받을 수 있습니다.</p>\n'
        '  <h3>기저귀 · 1장당 최저가</h3>\n  ' + table_html(top_items(data, "diaper", 10), "diaper") + "\n"
        '  <h3>기저귀 3단계(중형) 밴드형 · 1장당 비교</h3>\n  ' + table_html(stage_items(data, 3, "밴드", 12), "diaper", link_curated=True) + "\n"
        '  <h3>분유 · 100g당 최저가</h3>\n  ' + table_html(top_items(data, "formula", 10), "formula") + "\n"
        '  <h3>아기 물티슈 · 1장당 최저가</h3>\n  ' + table_html(top_items(data, "wipes", 10), "wipes") + "\n"
        '  <h3>브랜드별 최저 단가</h3>\n  ' + brand_table_html(data) + "\n"
        '  <h3>브랜드 · 라인업별 최저 단가</h3>\n  ' + lineup_table_html(data) + "\n"
        '  <h3>자주 묻는 질문</h3>\n  ' + faq_html(faq_pairs(data)) + "\n"
        f'  <p class="foot-note">가격 출처: {esc(config.get("source", {}).get("name", "네이버 쇼핑"))} 공개 최저가 · 표시 가격은 수집 시점 기준이며 배송비·쿠폰·재고에 따라 달라질 수 있습니다. '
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
    order = {k: i for i, k in enumerate(KINDS)}
    for (kind, brand), lineups in sorted(out.items(), key=lambda kv: (order[kv[0][0]], kv[0][1])):
        lines.append(f"- {KIND_KO[kind]} · {brand}: " + ", ".join(lineups))
    return lines


def build_llms(data: dict, config: dict) -> str:
    base = site_url(config)
    updated = display_date(data.get("updated_at", ""))
    counts = data.get("counts", {})
    lines = [
        "# 베베프라이스 (BebePrice)",
        "",
        "> 기저귀·분유·물티슈 가격비교 서비스. 기저귀와 물티슈는 1장당, 분유는 100g당 가격으로 환산해 매일 최저가를 정리합니다. "
        "브랜드·단계·타입(밴드/팬티), 물티슈 포장 형태(캡형/리필형)별로 골라 볼 수 있습니다.",
        "",
        "## 사이트 목적",
        "- 육아 필수품(기저귀·분유·물티슈)의 **단위당 가격**을 같은 기준으로 비교해, 대용량·소용량 구성이 섞여도 실제로 더 싼 상품을 고를 수 있게 합니다.",
        "- 기저귀: 네이버 쇼핑 검색 결과의 인기 브랜드·라인업 전체(하기스·팸퍼스·페넬로페·킨도·보솜이·마미포코·모모래빗·리베로 등) / 신생아~7단계 / 밴드·팬티·일자형",
        "- 분유: 네이버 쇼핑 검색 결과의 인기 브랜드·라인업 전체(압타밀·노발락·카브리타·홀레·힙·매일유업·남양유업·일동후디스·파스퇴르 등) / 프레~킨더밀쉬·특수분유",
        "- 물티슈: 네이버 쇼핑 검색 결과의 아기 물티슈(베베숲·페넬로페·브라운·순둥이·아이러브베베·앙블랑·미엘·땡큐·깨끗한나라·크리넥스 등) / 캡형·리필형·휴대용",
        "",
        "## 비교 기준",
        "- 기저귀·물티슈 1장당 가격 = 총 가격 ÷ 총 매수 (예: 71,900원 ÷ 180매 = 399원/장)",
        "- 분유 100g당 가격 = 총 가격 ÷ 총 내용량(g) × 100 (예: 36,500원 ÷ 800g × 100 = 4,562원/100g)",
        "- 물티슈는 팩 수와 매수를 곱한 총 장수로 환산합니다 (예: 70매 × 20팩 = 1,400장).",
        "- 표시 가격은 수집 시점의 최저가이며 배송비·쿠폰·재고에 따라 달라질 수 있습니다. 판매처와 무료배송 여부를 함께 표시합니다.",
        f"- 가격 데이터는 하루 1회 갱신되며, 기준 시각은 {updated} (Asia/Seoul)입니다.",
        "",
        "## 데이터",
        f"- [전체 가격 데이터 (JSON)]({base}data/prices.json): 상품별 총 가격, 구성(매수/g), 1장당·100g당 단가, 판매처, 기준일, 원본 링크, 썸네일",
        "- 주요 필드: `items[].kind`(diaper|formula|wipes), `brand`, `lineup`, `line`, `stage_label`, `stage_display`, `type`, `pack_count`, `pack_label`, `total_price`, `unit_price`, `seller`, `delivery`, `checked_at`, `source_url`, `image`, `link_verified`, `connect_provider`(네이버 쇼핑 커넥트 제휴 상품은 `naver_connect`), `curated`",
        "- `curated: true` 상품은 config/connect_links.json에서 매일 자동 갱신 뒤에도 보존·병합되는 수동 제휴 상품입니다.",
        f"- 카테고리별 상품 수: 기저귀 {counts.get('diaper', 0)}종 · 분유 {counts.get('formula', 0)}종 · 물티슈 {counts.get('wipes', 0)}종",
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
        lines.append(
            f"| {idx} | {item['title']} | {stage_text(item)} | {item['pack_label']} | {won(item['total_price'])}원 | "
            f"{unit_won('diaper', item['unit_price'])}원/장 | {item.get('seller') or '-'} |"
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
            f"| {idx} | {item['title']} | {stage_text(item)} | {item['pack_label']} | {won(item['total_price'])}원 | "
            f"{won(item['unit_price'])}원/100g | {item.get('seller') or '-'} |"
        )
    lines += [
        "",
        "### 아기 물티슈 — 1장당 최저가",
        "",
        "| 순위 | 상품 | 포장 | 구성 | 총 가격 | 1장당 | 판매처 |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for idx, item in enumerate(top_items(data, "wipes", 10), 1):
        lines.append(
            f"| {idx} | {item['title']} | {stage_text(item)} | {item['pack_label']} | {won(item['total_price'])}원 | "
            f"{unit_won('wipes', item['unit_price'])}원/장 | {item.get('seller') or '-'} |"
        )

    lines += ["", "## 브랜드별 라인업", ""]
    lines += lineup_lines(data)

    lines += ["", "## 브랜드별 최저 단가", ""]
    for m in brand_minima(data):
        bits = []
        for kind in KINDS:
            row = m[kind]
            if row:
                bits.append(f"{KIND_KO[kind]} {unit_won(kind, row['unit_price'])}{UNIT_TEXT[kind]}({row['pack_label']})")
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
        f"- [메인 비교 화면]({base}): 기저귀/분유/물티슈 탭, 브랜드·단계·타입 필터, 단가·총액 정렬",
        f"- [단가 비교 가이드 아티클]({base}guide-unit-price.html): 기저귀·물티슈 1장당, 분유 100g당으로 다시 계산한 수치와 279종 최저가 정리 (2026-12-18 기준)",
        f"- [가격 데이터 JSON]({base}data/prices.json)",
        f"- [사이트맵]({base}sitemap.xml)",
        "",
        "## 단가 비교 가이드 아티클 핵심 수치 (2026-12-18 07:06 기준)",
        f"- [기저귀·물티슈 1장당, 분유 100g당으로 다시 계산해 봤더니 가격 순서가 달라졌습니다]({base}guide-unit-price.html)",
        "- 기저귀 5단계 판티형 1장당: 최저 197원(보솜이 NEW 메가드라이 팬티형 5단계, 104매, 20,500원, 하프클럽) ~ 815원(하기스 2026 NEW 네이처메이드 썸머 팬티형 5단계, 80매, 65,200원, 옥션) — 같은 5단계에서 4배 이상 차이",
        "- 기저귀 111종 1장당 범위: 146원(하이디 방글방글 일자형 100매, 14,560원, 배송비 3,000원 별도) ~ 883원(무미 팬티형 6단계 점보형 72매, 63,600원)",
        "- 기저귀 3단계(중형) 밴드형 13종 1장당: 최저 255.6원(보솜이 리얼코튼 오가니크 160매, 40,900원) ~ 661.1원(네띠 친환경 180매, 118,990원). 페넬로페 씬씬씬 플러스 밴드형 중형 176매(51,900원)는 294.9원/장으로 4위 — 네이버 쇼핑 커넥트 제휴 상품",
        "- 물티슈 58종 1장당: 최저 6.2원(땡큐 오리지널 캡형 100매 × 20팩, 12,490원) / 최고 48.5원(순둥이 로하스 캡형 70매 × 10팩, 33,920원)",
        "- 분유 110종 100g당: 최저 2,064원(남양유업 아기사랑 수 어드밴스 2단계 800g × 6, 99,090원) / 최고 13,299원(뢰벤짠 산양유 프레 500g × 2, 132,990원)",
        "",
        "## 운영 원칙",
        "- 개인정보를 수집하지 않으며 회원가입·로그인이 없습니다.",
        "- 이 사이트는 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.",
        f"- '네이버에서 보기'가 붙은 제휴 상품은 네이버 쇼핑 커넥트 활동의 일환으로, 판매 발생 시 수수료를 제공받습니다. (문구: \"{NAVER_CONNECT_DISCLOSURE}\")",
        "- 제휴 여부는 상품 순위·단가 계산에 영향을 주지 않으며, 표시 가격은 네이버 쇼핑 기준입니다.",
        "",
    ]
    return "\n".join(lines)


# ------------------------------------------------------------------ robots / sitemap
def build_robots(config: dict) -> str:
    base = site_url(config)
    lines = [
        "# 베베프라이스 (BebePrice) — 기저귀·분유·물티슈 단위당 최저가 비교",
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
        (f"{base}guide-unit-price.html", lastmod, "weekly", "0.9"),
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


def replace_attr(text: str, elem_id: str, attr: str, value: str) -> str:
    """id가 붙은 요소의 속성값 하나를 바꾼다(히어로 썸네일 src 등)."""
    pattern = re.compile(r'(id="' + re.escape(elem_id) + r'"[^>]*?\b' + re.escape(attr) + r'=")([^"]*)(")')
    if not pattern.search(text):
        raise RuntimeError(f"속성을 찾을 수 없음: {elem_id}@{attr}")
    return pattern.sub(lambda m: m.group(1) + esc(value) + m.group(3), text, count=1)


def load_curated_items() -> list[dict]:
    """config/connect_links.json 의 수동 보존 제휴 상품 목록."""
    if not CONNECT_PATH.exists():
        return []
    try:
        blob = json.loads(CONNECT_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [dict(i) for i in blob.get("items", []) if i.get("id")]


_KIND_ORDER = {"diaper": 0, "wipes": 1, "formula": 2}


def _item_sort_key(item: dict):
    stage = item.get("stage")
    stage_key = stage if isinstance(stage, (int, float)) else 99
    return (
        _KIND_ORDER.get(item.get("kind"), 9),
        str(item.get("brand") or ""),
        str(item.get("lineup") or item.get("line") or ""),
        stage_key,
    )


def recount(data: dict) -> None:
    items = data.get("items", [])
    counts = data.get("counts") if isinstance(data.get("counts"), dict) else {}
    for kind in KINDS:
        counts[kind] = len([i for i in items if i.get("kind") == kind and not i.get("stale")])
    counts["stale"] = len([i for i in items if i.get("stale")])
    data["counts"] = counts


def merge_curated_items(data: dict) -> int:
    """자동 수집 결과(items)에 수동 보존 제휴 상품을 병합한다.

    같은 id가 이미 있으면 connect_links.json 값으로 다시 채우고, 없으면 추가한다.
    병합한 뒤 같은 정렬 규칙(종류 → 브랜드 → 라인업 → 단계)으로 다시 정렬하고 counts를 다시 센다.
    반환값은 병합된 제휴 상품 수.
    """
    curated = load_curated_items()
    if not curated:
        return 0
    ids = {c["id"] for c in curated}
    items = [i for i in data.get("items", []) if i.get("id") not in ids]
    items.extend(curated)
    items.sort(key=_item_sort_key)
    data["items"] = items
    recount(data)
    return len(curated)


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
        if not target:
            base = item.get("coupang_url") or ""
            if base:
                target = base + ("&" if "?" in base else "?") + f"lptag={PARTNER_LPTAG}"
        if target and item.get("partner_url") != target:
            item["partner_url"] = target
            changed += 1
    return changed


def build(data_path: Path = DATA_PATH, html_path: Path = HTML_PATH, llms_path: Path = LLMS_PATH) -> dict:
    data = json.loads(data_path.read_text(encoding="utf-8"))
    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    doc = html_path.read_text(encoding="utf-8")
    if 'guide-unit-price.html' not in doc:
        print('[warn] index.html에 guide-unit-price.html 링크가 없습니다 — 가이드 아티클 링크가 빠졌는지 확인하세요')

    # 자동 수집이 지운 수동 제휴 상품(connect_links.json)을 다시 병합하고, 제휴 링크를 채운 뒤
    # 실제로 바뀐 게 있으면 prices.json을 갱신한다(화면 JS가 이 파일을 읽는다).
    before = json.dumps(data, sort_keys=True, ensure_ascii=False)
    merge_curated_items(data)
    apply_partner_links(data)
    if json.dumps(data, sort_keys=True, ensure_ascii=False) != before:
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
        if item.get("image"):
            try:
                doc = replace_attr(doc, "heroImg", "src", item["image"])
            except RuntimeError:
                pass

    # 자바스크립트가 없어도 기준 시각·출처가 보이도록 정적 문구도 함께 갱신
    doc = replace_inner(doc, "stampText", esc(display_date(data.get("updated_at", ""))) + " 기준", "span")
    doc = replace_inner(doc, "footUpdated", "마지막 업데이트 " + esc(display_date(data.get("updated_at", ""))), "span")
    doc = replace_inner(doc, "footSource", esc(config.get("source", {}).get("name", "네이버 쇼핑")), "strong")

    html_path.write_text(doc, encoding="utf-8")
    llms_path.write_text(build_llms(data, config), encoding="utf-8")
    ROBOTS_PATH.write_text(build_robots(config), encoding="utf-8")
    SITEMAP_PATH.write_text(build_sitemap(data, config), encoding="utf-8")
    return {
        "updated_at": data.get("updated_at"),
        "items": len(data.get("items", [])),
        "counts": {k: len([i for i in data.get("items", []) if i["kind"] == k]) for k in KINDS},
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
