#!/usr/bin/env python3
"""베베프라이스 - 기저귀·분유 장당/100g당 최저가 수집 스크립트.

전체 갱신은 collect_naver.py(네이버 쇼핑 검색)가 담당하고, 이 파일은 파싱·단가·링크 규칙과 단건(--only) 경로를 가진다.

- 상품별 검색어(config/products.json)로 검색 결과를 받아
  상품명에 브랜드·단계·타입이 모두 들어있는 후보만 남기고,
  상품명의 총 매수/총 g 을 파싱해 단가를 계산한 뒤 가장 낮은 단가를 고른다.
- 고른 상품의 상세 페이지에서 최저 판매처·배송 조건·가격 유효일을 확인한다.
- 이번 실행에서 실패한 상품은 기존 값을 유지하고 stale=true 로 표시한다.

사용법:
    python3 update_prices.py                 # 전체 갱신
    python3 update_prices.py --only diaper-pampers-night-panty-5
    python3 update_prices.py --dry-run       # 파일을 쓰지 않고 결과만 출력
    python3 update_prices.py --delay 1.5     # 요청 간격(초)
"""
from __future__ import annotations

import argparse
import datetime as dt
import html as html_lib
import json
import re
import sys
import time
import urllib.parse
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent
CONFIG_PATH = ROOT / "config" / "products.json"
DATA_PATH = ROOT / "data" / "prices.json"

SEARCH_URL = "https://www.enuri.com/search.jsp?keyword={q}"
CATALOG_URL = "https://mobile.enuri.com/catalog/{sku}"

# 상품 상세 페이지 검증에서 '없는 상품'으로 판정하는 신호(에누리가 200으로 내려주는 404 화면)
NOT_FOUND_TITLE = "에누리 가격비교"

# 2026-12-22: iOS 17.0 UA는 에누리(Akamai)가 HTTP 403으로 막아 iOS 18.2 모바일 Safari UA로 변경(모바일 목록 HTML 유지).
UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1"
)
HEADERS = {
    "User-Agent": UA,
    "Accept-Language": "ko-KR,ko;q=0.9",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
}

# 단가 정상 범위 (파싱 오류·옵션 불일치 가격을 걸러내는 안전장치)
# 분유 상한은 수입·유기농 라인업(노발락 AC, 카브리타 등 800g 10만원대)을 담기 위해 14,000원/100g까지 허용한다.
# 1캔 가격을 3캔 제목으로 표기한 옵션 오류는 상한(3배)이나 하한(1/3)에서 계속 걸러진다.
UNIT_BOUNDS = {
    "diaper": (140, 1000),      # 원/매(장)
    "formula": (1600, 14000),   # 원/100g
    "wipes": (1.5, 60),         # 원/장 — 1000원 100매(10원/장)부터 프리미엄 70매 20팩(20원/장)까지
}

KIND_KO = {"diaper": "기저귀", "formula": "분유", "wipes": "물티슈"}
UNIT_TEXT = {"diaper": "원/장", "formula": "원/100g", "wipes": "원/장"}

# 같은 브랜드·라인업 안에서 이 비율보다 싼 단가가 나오면 옵션(수량) 매칭 오류로 의심한다.
OUTLIER_RATIO = 0.62

STAGE_LABEL = {0: "신생아", 1: "1단계", 2: "2단계", 3: "3단계", 4: "4단계", 5: "5단계", 6: "6단계"}

SESSION = requests.Session()
SESSION.headers.update(HEADERS)


# ---------------------------------------------------------------- fetch / parse
def fetch(url: str, tries: int = 3, timeout: int = 25) -> str:
    last = None
    for attempt in range(1, tries + 1):
        try:
            res = SESSION.get(url, timeout=timeout)
            if res.status_code == 200 and len(res.text) > 2000:
                return res.text
            last = f"HTTP {res.status_code} ({len(res.text)}B)"
        except Exception as exc:  # noqa: BLE001 - 네트워크 오류는 모두 재시도 대상
            last = f"{type(exc).__name__}: {exc}"
        if attempt < tries:
            time.sleep(1.5 * attempt)
    raise RuntimeError(last or "unknown fetch error")


def parse_item_list(html: str) -> list[dict]:
    """검색 결과의 schema.org ItemList(JSON-LD)를 읽는다."""
    m = re.search(
        r'<script type="application/ld\+json">\{"@context":"https://schema.org","@type":"ItemList".*?</script>',
        html,
        re.S,
    )
    if not m:
        return []
    raw = m.group(0).split(">", 1)[1].rsplit("<", 1)[0]
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return []
    out = []
    for entry in data.get("itemListElement", []):
        item = entry.get("item") or {}
        offers = item.get("offers") or {}
        price = offers.get("lowPrice")
        if not item.get("name") or price in (None, 0):
            continue
        out.append(
            {
                "name": item.get("name", ""),
                "sku": str(item.get("sku") or ""),
                "url": item.get("url", ""),
                "price": int(price),
                "offer_count": int(offers.get("offerCount") or 0),
                "image": (item.get("image") or [None])[0] if isinstance(item.get("image"), list) else item.get("image"),
            }
        )
    return out


def verify_catalog(html: str, product: dict) -> tuple[bool, str]:
    """상세 페이지가 실제로 그 상품을 보여주는지 확인한다.

    에누리는 만료·삭제된 상품코드에도 HTTP 200으로 "존재하지 않는 상품입니다." 화면을 내려주기 때문에
    상태 코드만으로는 살아 있는 링크인지 알 수 없다. 그래서
      1) <title>이 상품명인지(404 화면은 제목이 '에누리 가격비교')
      2) Product JSON-LD와 최저가가 있는지
      3) 제목에 이 상품의 필수 토큰(브랜드·라인업·단계)이 모두 들어 있는지
    를 모두 만족해야 살아 있는 링크로 인정한다.
    """
    m = re.search(r"<title>(.*?)</title>", html, re.S)
    title = html_lib.unescape(m.group(1)).strip() if m else ""
    if not title or title.startswith(NOT_FOUND_TITLE):
        return False, "없는 상품 화면(제목 없음/404)"
    if '"@type":"Product"' not in html or '"lowPrice"' not in html:
        return False, "상품 구조화 데이터 없음"
    norm = normalize(title)
    missing = [t for t in product.get("must", []) if normalize(t) not in norm]
    if missing:
        return False, "상품명 불일치(" + ", ".join(missing) + ")"
    return True, title


def parse_catalog(html: str) -> dict:
    """상세 페이지에서 최저가 요약과 최저 판매처/배송 정보를 읽는다."""
    info: dict = {}
    m = re.search(
        r'<script type="application/ld\+json">(\{"@context":"https://schema.org","@type":"Product".*?)</script>',
        html,
        re.S,
    )
    if m:
        try:
            d = json.loads(m.group(1))
            offers = d.get("offers") or {}
            info["price"] = int(offers["lowPrice"]) if offers.get("lowPrice") else None
            info["offer_count"] = int(offers.get("offerCount") or 0)
            info["valid_until"] = offers.get("priceValidUntil")
            info["description"] = d.get("description", "")
            info["brand"] = (d.get("brand") or {}).get("name")
            info["name"] = d.get("name")
        except (json.JSONDecodeError, KeyError, TypeError, ValueError):
            pass

    seller = re.search(r'AaETPq_sellerLink[^>]*>(.*?)</a>', html, re.S)
    if seller:
        metas = [
            html_lib.unescape(re.sub(r"\s+", " ", m.group(1))).strip()
            for m in re.finditer(r'AaETPq_metaText">([^<]{1,40})</span>', seller.group(1))
        ]
        metas = [m for m in metas if m and "이동" not in m]
        if metas:
            info["seller"] = metas[0]
        for meta in metas[1:]:
            if "배송" in meta:
                info["delivery"] = meta
                break
    return info


# ---------------------------------------------------------------- count parsing
def parse_diaper_count(name: str) -> tuple[int | None, str]:
    m = re.search(r"\[\s*(\d+)\s*매\s*\]", name) or re.search(r"(\d+)\s*매", name)
    if not m:
        return None, ""
    count = int(m.group(1))
    return (count if 10 <= count <= 600 else None), f"{count}매"


def parse_formula_grams(name: str) -> tuple[int | None, str]:
    """분유 상품명에서 총 내용량(g)을 계산한다.

    '800g [3개]', '800g x 3캔', '800g 3팩' 같은 표기를 모두 총 g 으로 환산한다.
    스틱·액상처럼 g 산정이 어긋나는 상품은 호출 전에 걸러진다.
    """
    weight = re.search(r"(\d+(?:\.\d+)?)\s*(kg|g)\b", name, re.I)
    if not weight:
        return None, ""
    base = float(weight.group(1))
    if weight.group(2).lower() == "kg":
        base *= 1000
    if base < 300:
        return None, ""

    mult = 1
    bracket = re.search(r"\[\s*(\d+)\s*(?:개|캔|팩)\s*\]", name)
    if bracket:
        mult = int(bracket.group(1))
    else:
        times = re.search(r"(\d+(?:\.\d+)?)\s*(?:g|kg)?\s*[xX×]\s*(\d+)\s*(?:캔|개|팩)", name)
        if times:
            mult = int(times.group(2))
        else:
            cans = re.search(r"(\d+)\s*(?:캔|팩)\b", name)
            if cans:
                mult = int(cans.group(1))

    total = int(round(base * mult))
    if not 300 <= total <= 12000:
        return None, ""
    if mult > 1:
        return total, f"{int(base)}g × {mult}"
    return total, f"{int(base)}g"


def parse_wipes_count(name: str) -> tuple[int | None, str]:
    """물티슈 상품명에서 총 매수(장)를 계산한다.

    '70매 [20팩]', '100매 10팩', '70매 x 20팩' 같은 표기를 모두 총 장수로 환산한다.
    팩 수가 없는 단품은 그 매수를 그대로 쓴다.
    """
    per = re.search(r"(\d{2,4})\s*(?:매|장)", name)
    if not per:
        return None, ""
    sheets = int(per.group(1))
    if not 10 <= sheets <= 400:
        return None, ""
    packs = 1
    bracket = re.search(r"\[\s*(\d{1,3})\s*팩\s*\]", name)
    if bracket:
        packs = int(bracket.group(1))
    else:
        times = re.search(r"(\d{1,3})\s*[xX×]\s*(\d{1,3})\s*팩", name)
        if times:
            packs = int(times.group(2))
        else:
            pk = re.search(r"(\d{1,3})\s*팩\b", name)
            if pk:
                packs = int(pk.group(1))
    total = sheets * packs
    if not 10 <= total <= 6000:
        return None, ""
    if packs > 1:
        return total, f"{sheets}매 × {packs}팩"
    return total, f"{sheets}매"


def extract_pack(kind: str, name: str) -> tuple[int | None, str]:
    if kind == "diaper":
        return parse_diaper_count(name)
    if kind == "wipes":
        return parse_wipes_count(name)
    return parse_formula_grams(name)


# ---------------------------------------------------------------- matching
def normalize(text: str) -> str:
    return re.sub(r"\s+", "", text).lower()


def candidates_for(product: dict, items: list[dict]) -> list[dict]:
    must = [normalize(t) for t in product.get("must", [])]
    exclude = [normalize(t) for t in product.get("exclude", [])]
    lo, hi = UNIT_BOUNDS[product["kind"]]
    out = []
    for item in items:
        name_n = normalize(item["name"])
        if any(token not in name_n for token in must):
            continue
        if any(token in name_n for token in exclude):
            continue
        pack, pack_label = extract_pack(product["kind"], item["name"])
        if not pack:
            continue
        unit = item["price"] / pack * (100 if product["kind"] == "formula" else 1)
        if not lo <= unit <= hi:
            continue
        item = dict(item)
        item.update({"pack": pack, "pack_label": pack_label, "unit": round(unit, 1)})
        out.append(item)
    # 단가가 낮은 순, 동률이면 판매처가 많은 순
    out.sort(key=lambda x: (x["unit"], -x["offer_count"]))
    return out


def clean_title(name: str) -> str:
    """상품명 끝의 수량 표기와 '-공용' 꼬리표를 정리한다."""
    title = re.sub(r"\s*\[\s*\d+\s*(?:매|개|캔|팩)\s*\]\s*$", "", name).strip()
    title = re.sub(r"\s*-?\s*공용$", "", title).strip()
    return re.sub(r"\s{2,}", " ", title)


def wipes_title(name: str) -> str:
    """물티슈 상품명은 팩 수([10팩])가 단가 이해의 핵심이라 제목에서 지우지 않는다."""
    title = re.sub(r"\s*-?\s*공용$", "", name).strip()
    return re.sub(r"\s{2,}", " ", title)


def coupang_search_url(product: dict, title: str) -> str:
    if product["kind"] == "wipes":
        query = f"{product['brand']} {product['line']} 물티슈".strip()
        return "https://www.coupang.com/np/search?q=" + urllib.parse.quote(query)
    query = f"{product['brand']} {product['line']} {STAGE_LABEL.get(product['stage'], '')}".strip()
    if product["kind"] == "diaper" and product.get("type"):
        query += f" {product['type']}"
    return "https://www.coupang.com/np/search?q=" + urllib.parse.quote(query)


# ---------------------------------------------------------------- main pipeline
def build_item(product: dict, candidate: dict, catalog: dict, today: str, page_title: str = "") -> dict:
    price = catalog.get("price") or candidate["price"]
    lo, hi = UNIT_BOUNDS[product["kind"]]
    unit = price / candidate["pack"] * (100 if product["kind"] == "formula" else 1)
    if not lo <= unit <= hi:  # 상세 페이지 가격이 범위를 벗어나면 검색 가격으로 되돌린다
        price = candidate["price"]
        unit = candidate["unit"]
    return {
        "id": product["id"],
        "kind": product["kind"],
        "brand": product["brand"],
        "lineup": product.get("lineup") or product["line"],
        "line": product["line"],
        "stage": product["stage"],
        "stage_label": product.get("stage_label") or STAGE_LABEL.get(product["stage"], ""),
        "type": product.get("type"),
        "title": wipes_title(candidate["name"]) if product["kind"] == "wipes" else clean_title(candidate["name"]),
        "page_title": page_title or candidate["name"],
        "image": candidate.get("image_local") or "",
        "image_source": candidate.get("image") or "",
        "pack_count": candidate["pack"],
        "pack_label": candidate["pack_label"],
        "unit_price": round(unit, 1),
        "total_price": price,
        "seller": catalog.get("seller") or "",
        "delivery": catalog.get("delivery") or "배송비 판매처별 상이",
        "offer_count": catalog.get("offer_count") or candidate["offer_count"],
        "description": catalog.get("description", ""),
        "sku": candidate["sku"],
        "source_url": candidate["url"] or CATALOG_URL.format(sku=candidate["sku"]),
        "link_verified": True,  # 수집 시점에 상품 페이지 응답을 직접 확인함
        "partner_url": None,  # 쿠팡 파트너스 단축 URL(link.coupang.com)로 교체할 자리
        "coupang_url": coupang_search_url(product, candidate["name"]),
        "checked_at": today,
        "stale": False,
    }


def load_previous() -> dict:
    if not DATA_PATH.exists():
        return {}
    try:
        data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {}
    return {item["id"]: item for item in data.get("items", [])}


def main() -> int:
    ap = argparse.ArgumentParser(description="기저귀·분유 최저가 수집")
    ap.add_argument("--only", help="특정 상품 id만 갱신 (쉼표 구분)")
    ap.add_argument("--dry-run", action="store_true", help="파일을 쓰지 않고 결과만 출력")
    ap.add_argument("--delay", type=float, default=1.2, help="요청 간 대기(초)")
    ap.add_argument("--max-items", type=int, default=0, help="앞에서 N개만 처리(테스트용)")
    ap.add_argument("--merge", action="store_true", help="이번에 처리하지 않은 상품의 기존 값을 유지하고 합친다")
    args = ap.parse_args()

    # 상품 목록을 손으로 관리하지 않으므로, 전체 갱신은 자동 수집기로 넘긴다.
    # 2026-12-25: 에누리(Akamai 403) 대신 네이버 쇼핑 검색 기반 수집기(collect_naver.py)로 전환.
    if not args.only:
        cmd = [sys.executable, "-u", str(ROOT / "collect_naver.py"), "--delay", str(min(args.delay, 1.0))]
        if args.dry_run:
            cmd.append("--dry-run")
        print("→ 자동 수집(collect_naver.py, 네이버 쇼핑)으로 실행합니다", file=sys.stderr)
        import subprocess
        return subprocess.call(cmd, cwd=str(ROOT))

    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    products = config["products"]
    if args.only:
        wanted = {p.strip() for p in args.only.split(",") if p.strip()}
        products = [p for p in products if p["id"] in wanted]
        missing = wanted - {p["id"] for p in products}
        if missing:
            print(f"! 알 수 없는 id: {', '.join(sorted(missing))}", file=sys.stderr)
    if args.max_items:
        products = products[: args.max_items]

    prev = load_previous()
    now = dt.datetime.now(dt.timezone(dt.timedelta(hours=9)))
    today = now.strftime("%Y-%m-%d")
    items: list[dict] = []
    errors: list[dict] = []
    started = time.time()

    for idx, product in enumerate(products, 1):
        label = f"[{idx}/{len(products)}] {product['brand']} {product['line']} {STAGE_LABEL[product['stage']]}"
        try:
            cands: list[dict] = []
            tried = []
            for query in product.get("queries", []):
                tried.append(query)
                html = fetch(SEARCH_URL.format(q=urllib.parse.quote(query)))
                cands = candidates_for(product, parse_item_list(html))
                if cands:
                    break
                time.sleep(args.delay)
            if not cands:
                raise RuntimeError("조건에 맞는 상품 없음 (검색어: " + " / ".join(tried) + ")")

            # 단가가 낮은 후보부터 상세 페이지를 실제로 열어 보고, 살아 있는 상품 페이지가 확인된
            # 후보만 저장한다. 에누리는 만료 상품코드에도 200으로 404 화면을 내려주므로
            # 상태 코드가 아니라 페이지 내용(제목·상품 구조화 데이터)으로 검증한다.
            chosen = None
            catalog: dict = {}
            page_title = ""
            rejected: list[str] = []
            for cand in cands[:4]:
                time.sleep(args.delay)
                try:
                    catalog_html = fetch(cand["url"] or CATALOG_URL.format(sku=cand["sku"]))
                except Exception as exc:  # noqa: BLE001 - 다음 후보로 넘어간다
                    rejected.append(f"{cand['sku']}: {exc}")
                    continue
                ok, info = verify_catalog(catalog_html, product)
                if not ok:
                    rejected.append(f"{cand['sku']}: {info}")
                    continue
                chosen, page_title = cand, info
                catalog = parse_catalog(catalog_html)
                break
            if not chosen:
                raise RuntimeError("살아 있는 상품 페이지 없음 (" + " / ".join(rejected[:3]) + ")")

            item = build_item(product, chosen, catalog, today, page_title)
            items.append(item)
            unit_txt = f"{item['unit_price']:,.0f}원/{'100g' if item['kind'] == 'formula' else '장'}"
            print(f"{label} → {item['title'][:46]} | {item['total_price']:,}원 | {unit_txt}")
        except Exception as exc:  # noqa: BLE001
            reason = str(exc)
            print(f"{label} ✗ {reason}", file=sys.stderr)
            errors.append({"id": product["id"], "query": product.get("queries", [""])[0], "reason": reason, "at": now.isoformat(timespec="seconds")})
            old = prev.get(product["id"])
            if old:
                old = dict(old, stale=True)
                items.append(old)

        if idx < len(products):
            time.sleep(args.delay)

    order = {p["id"]: i for i, p in enumerate(config["products"])}
    if args.merge:
        done = {i["id"] for i in items}
        for pid, old in prev.items():
            if pid not in done and pid in order:
                items.append(old)
    items.sort(key=lambda x: order.get(x["id"], 999))

    diapers = [i for i in items if i["kind"] == "diaper"]
    formulas = [i for i in items if i["kind"] == "formula"]
    payload = {
        "service": "베베프라이스",
        "locale": "ko-KR",
        "currency": "KRW",
        "updated_at": now.isoformat(timespec="seconds"),
        "source": {
            "name": config["source"]["name"],
            "url": config["source"]["url"],
            "method": "공개 검색 결과의 최저가를 수집·검증해 단가로 환산",
        },
        "counts": {
            "diaper": len([i for i in diapers if not i.get("stale")]),
            "formula": len([i for i in formulas if not i.get("stale")]),
            "stale": len([i for i in items if i.get("stale")]),
        },
        "notice": "표시 가격은 수집 시점의 최저가이며, 배송비·쿠폰·재고에 따라 달라질 수 있습니다.",
        "items": items,
        "errors": errors,
        "duration_sec": round(time.time() - started, 1),
    }

    if not args.dry_run:
        DATA_PATH.parent.mkdir(parents=True, exist_ok=True)
        if DATA_PATH.exists() and errors:
            backup = DATA_PATH.with_suffix(".json.bak")
            backup.write_text(DATA_PATH.read_text(encoding="utf-8"), encoding="utf-8")
        DATA_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        # 가격이 바뀌면 정적 산출물(index.html JSON-LD·요약 표, llms.txt)도 함께 갱신한다.
        try:
            import build_static

            built = build_static.build()
            print(f"정적 산출물 갱신: index.html JSON-LD·요약 표, llms.txt ({built['updated_at']})")
        except Exception as exc:  # noqa: BLE001 - 가격 수집 자체는 성공으로 둔다
            print(f"! 정적 산출물 갱신 실패: {exc}", file=sys.stderr)

    print("\n=== 수집 결과 ===")
    print(f"기저귀 {payload['counts']['diaper']}개 · 분유 {payload['counts']['formula']}개 · 유지(stale) {payload['counts']['stale']}개")
    for kind, label, unit in (("diaper", "기저귀 장당", "원/장"), ("formula", "분유 100g당", "원/100g")):
        rows = sorted([i for i in items if i["kind"] == kind and not i.get("stale")], key=lambda x: x["unit_price"])[:3]
        print(f"- {label} TOP3")
        for rank, row in enumerate(rows, 1):
            print(f"  {rank}. {row['brand']} {row['line']} {row['stage_label']} ({row['pack_label']}) "
                  f"{row['unit_price']:,.0f}{unit} · 총 {row['total_price']:,}원 · {row['seller']} {row['delivery']}")
    if errors:
        print(f"- 실패 {len(errors)}건: " + ", ".join(e["id"] for e in errors))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
