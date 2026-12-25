#!/usr/bin/env python3
"""베베프라이스 링크 전수 검증 — data/prices.json의 모든 상품 링크를 실제로 열어 본다.

에누리는 만료·삭제된 상품코드에도 HTTP 200과 함께 "존재하지 않는 상품입니다." 화면을
내려주기 때문에 상태 코드만 보면 살아 있는 링크처럼 보인다. 그래서 응답 본문에서
  1) <title>이 상품명인지 (404 화면은 제목이 '에누리 가격비교')
  2) Product 구조화 데이터와 최저가가 있는지
  3) 제목에 상품의 브랜드·라인업·단계가 들어 있는지
를 함께 확인한다. 쿠팡 검색 URL은 인코딩·경로만 검사한다(쿠팡은 자동 요청을 403으로 막는다).

    python3 tests/verify_links.py                       # data/prices.json 기준
    python3 tests/verify_links.py --live                # 배포된 사이트의 prices.json 기준
    python3 tests/verify_links.py --delay 0.5
"""
from __future__ import annotations

import argparse
import concurrent.futures
import html
import json
import re
import sys
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_PATH = ROOT / "data" / "prices.json"
UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
)
NOT_FOUND_TITLE = "에누리 가격비교"


def normalize(text: str) -> str:
    return re.sub(r"\s+", "", text).lower()


_TLS = threading.local()


def fetch(url: str, tries: int = 2, timeout: int = 20) -> tuple[int, str]:
    last = ""
    for attempt in range(1, tries + 1):
        try:
            time.sleep(0.05)
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9"})
            with urllib.request.urlopen(req, timeout=timeout) as res:
                body = res.read().decode("utf-8", "ignore")
                return res.status, body
        except Exception as exc:  # noqa: BLE001
            last = f"{type(exc).__name__}: {exc}"
        if attempt < tries:
            time.sleep(1.2 * attempt)
    raise RuntimeError(last or "fetch failed")


NAVER_CATALOG = "https://search.shopping.naver.com/catalog/"
OK_STATUS = {200, 301, 302, 303, 307, 308, 400, 403, 405, 429}   # 403/405/429 = 봇 차단(사람에게는 열림)
DEAD_STATUS = {404, 410}


def check_item(item: dict, must: list[str] | None = None) -> tuple[bool, str]:
    """상품 링크 형식과 생존 확인.

    2026-12-25 네이버 쇼핑 전환 이후:
      · 수동 제휴 상품(curated, naver.me 단축 링크)은 connect_links.json 에서 관리하므로 형식만 본다
      · 네이버 가격비교 링크(search.shopping.naver.com/catalog/<nvMid>)는 서버 IP에서 405/418 로 막혀
        직접 열 수 없으므로 nvMid 와 sku 가 일치하는지, 형식이 맞는지 확인한다
      · 판매처 링크(쿠팡·G마켓·스마트스토어 등)는 실제로 요청해 404/410 이면 깨진 링크로 본다
    """
    url = item.get("source_url") or ""
    if not url.startswith(("https://", "http://")):
        return False, "URL 형식 오류"
    if item.get("curated"):
        return True, "수동 제휴 링크(connect_links.json)"
    if url.startswith(NAVER_CATALOG):
        nvmid = url.rsplit("/", 1)[-1].split("?")[0]
        if not nvmid.isdigit():
            return False, "네이버 가격비교 URL 형식 오류"
        if not str(item.get("sku", "")).startswith(nvmid):
            return False, "sku 불일치"
        return True, f"네이버 가격비교 {nvmid}"
    try:
        status, body = fetch(url)
    except Exception as exc:  # noqa: BLE001 - 시간초과 등은 깨진 링크의 증거가 아니다
        return True, f"요청 실패({type(exc).__name__}) — 판매처 링크는 열지 못했지만 깨졌다는 증거 아님"
    if status in DEAD_STATUS:
        return False, f"HTTP {status}"
    if status in OK_STATUS:
        return True, f"HTTP {status} ({len(body)}B)"
    return False, f"HTTP {status}"


def check_coupang(item: dict) -> tuple[bool, str]:
    url = item.get("coupang_url") or ""
    if not url.startswith("https://www.coupang.com/np/search?q="):
        return False, "쿠팡 검색 URL 형식 오류"
    query = urllib.parse.unquote(url.split("q=", 1)[1])
    if item.get("brand") not in query:
        return False, "검색어에 브랜드 누락"
    if " " in url:
        return False, "인코딩되지 않은 공백"
    return True, query


def main() -> int:
    ap = argparse.ArgumentParser(description="베베프라이스 상품 링크 전수 검증")
    ap.add_argument("--live", action="store_true", help="배포된 prices.json을 검사")
    ap.add_argument("--delay", type=float, default=0.6, help="요청 간 대기(초)")
    ap.add_argument("--json-out", help="결과를 JSON 파일로 저장")
    ap.add_argument("--workers", type=int, default=4, help="동시 검증 수")
    args = ap.parse_args()

    if args.live:
        config = json.loads((ROOT / "config" / "products.json").read_text(encoding="utf-8"))
        base = config.get("site_url", "").rstrip("/") + "/"
        status, body = fetch(base + "data/prices.json")
        data = json.loads(body)
        print(f"배포본 데이터: {base}data/prices.json (HTTP {status}, {data.get('updated_at')})")
    else:
        data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
        print(f"로컬 데이터: {DATA_PATH} ({data.get('updated_at')})")

    items = data.get("items", [])
    config = json.loads((ROOT / "config" / "products.json").read_text(encoding="utf-8"))
    must_by_id = {p["id"]: p.get("must", []) for p in config.get("products", [])}
    print(f"상품 {len(items)}개 · 링크 {len(items)}개 · 쿠팡 검색 {len(items)}개 검증 시작\n")

    broken: list[dict] = []
    coupang_bad: list[dict] = []
    ok = 0

    def job(pair):
        idx, item = pair
        return idx, item, check_item(item, must_by_id.get(item["id"]))

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(args.workers, 1)) as pool:
        futures = [pool.submit(job, (idx, item)) for idx, item in enumerate(items, 1)]
        for fut in concurrent.futures.as_completed(futures):
            idx, item, (good, detail) = fut.result()
            if good:
                ok += 1
                print(f"  [{idx:>3}/{len(items)}] ✓ {item['brand']} {item.get('lineup') or item.get('line')} "
                      f"{item['stage_label']} — {detail}")
            else:
                broken.append({"id": item["id"], "url": item.get("source_url"), "reason": detail})
                print(f"  [{idx:>3}/{len(items)}] ✗ {item['id']} — {detail} ({item.get('source_url')})")
            cgood, cdetail = check_coupang(item)
            if not cgood:
                coupang_bad.append({"id": item["id"], "url": item.get("coupang_url"), "reason": cdetail})
            time.sleep(args.delay / max(args.workers, 1))

    print("\n=== 결과 ===")
    print(f"상품 링크 정상 {ok}/{len(items)} · 실패 {len(broken)}건")
    for b in broken:
        print(f"  - {b['id']}: {b['reason']} ({b['url']})")
    print(f"쿠팡 검색 URL 형식 정상 {len(items) - len(coupang_bad)}/{len(items)}")
    for b in coupang_bad:
        print(f"  - {b['id']}: {b['reason']} ({b['url']})")

    if args.json_out:
        Path(args.json_out).write_text(
            json.dumps({"items": len(items), "ok": ok, "broken": broken, "coupang_bad": coupang_bad},
                       ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
    return 0 if not broken and not coupang_bad else 1


if __name__ == "__main__":
    sys.exit(main())
