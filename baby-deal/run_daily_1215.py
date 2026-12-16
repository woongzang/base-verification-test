#!/usr/bin/env python3
"""run_daily_1215.py — 베베프라이스 당일 갱신을 종류별로 쪼개 실행하는 래퍼.

collect_catalog.py 전체 실행은 300초를 넘겨 셸 호출이 끊기는 경우가 있어,
기저귀/분유를 각각 실행해 tmp/partial_<kind>.json 에 남기고,
마지막에 두 결과를 합쳐 data/prices.json + 정적 산출물을 갱신한다.

    python3 run_daily_1215.py --kind diaper
    python3 run_daily_1215.py --kind formula
    python3 run_daily_1215.py --finalize
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

import collect_catalog as CC  # noqa: E402
import update_prices as up  # noqa: E402

TMP = ROOT / "tmp"


def run_kind(kind: str, delay: float, max_per_kind: int) -> int:
    started = time.time()
    cache = TMP / f"listings_{kind}.json"
    blob = json.loads(cache.read_text(encoding="utf-8"))
    found = blob["items"]
    brands = blob["brands"]
    print(f"=== {kind}: 저장된 목록 재사용 ({len(found)}개) ===", flush=True)

    groups = CC.group_candidates(kind, found, brands)
    total_groups = len(groups)
    groups = CC.select_groups(groups, max_per_kind, 1 if kind == "formula" else 5,
                              CC.KEY_LINEUPS.get(kind))
    print(f"· 후보 {len(found)}개 → 상품 조합 {total_groups}개 중 {len(groups)}개 검증", flush=True)
    now = dt.datetime.now(dt.timezone(dt.timedelta(hours=9)))
    today = now.strftime("%Y-%m-%d")
    items, failed = CC.choose_and_verify(kind, groups, delay, True, today)
    print(f"  → 살아있는 상품 {len(items)}개 · 실패 {len(failed)}건 ({time.time()-started:.0f}초)", flush=True)
    (TMP / f"partial_{kind}.json").write_text(
        json.dumps({"kind": kind, "items": items, "failed": failed,
                    "at": now.isoformat(timespec="seconds")}, ensure_ascii=False),
        encoding="utf-8")
    for f in failed[:20]:
        print("  ✗", json.dumps(f, ensure_ascii=False)[:200], flush=True)
    return 0


def finalize() -> int:
    items, failed, at = [], [], None
    for kind in ("diaper", "formula"):
        p = TMP / f"partial_{kind}.json"
        if not p.exists():
            print(f"! {kind} 결과 없음 — 먼저 --kind {kind} 를 실행하세요", file=sys.stderr)
            return 2
        blob = json.loads(p.read_text(encoding="utf-8"))
        items += blob["items"]
        failed += blob["failed"]
        at = blob["at"]

    items.sort(key=lambda i: (0 if i["kind"] == "diaper" else 1, i["brand"], i["lineup"], i["stage"]))
    diapers = [i for i in items if i["kind"] == "diaper"]
    formulas = [i for i in items if i["kind"] == "formula"]
    now = dt.datetime.now(dt.timezone(dt.timedelta(hours=9)))
    payload = {
        "service": "베베프라이스",
        "locale": "ko-KR",
        "currency": "KRW",
        "updated_at": now.isoformat(timespec="seconds"),
        "source": {
            "name": "에누리 가격비교",
            "url": "https://www.enuri.com",
            "method": "공개 카테고리·브랜드별 인기 상품의 최저가를 수집·검증해 단가로 환산",
        },
        "counts": {"diaper": len(diapers), "formula": len(formulas), "stale": 0},
        "notice": "표시 가격은 수집 시점의 최저가이며, 배송비·쿠폰·재고에 따라 달라질 수 있습니다.",
        "items": items,
        "errors": failed,
        "stats": {"pages": 0, "queries": 0, "mode": "listings-cache"},
        "duration_sec": 0,
    }
    CC.DATA_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"=== 저장: 기저귀 {len(diapers)}종 · 분유 {len(formulas)}종 · 실패 {len(failed)}건 ===", flush=True)

    try:
        import importlib.util
        spec = importlib.util.spec_from_file_location("gen_products", ROOT / "config" / "gen_products.py")
        gen = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(gen)
        gen.build()
        print("products.json 갱신", flush=True)
    except Exception as exc:  # noqa: BLE001
        print(f"! products.json 갱신 실패: {exc}", file=sys.stderr)
    try:
        import build_static
        built = build_static.build()
        print(f"정적 산출물 갱신: {built['updated_at']}", flush=True)
    except Exception as exc:  # noqa: BLE001
        print(f"! 정적 산출물 갱신 실패: {exc}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--kind", choices=["diaper", "formula"])
    ap.add_argument("--delay", type=float, default=0.5)
    ap.add_argument("--max-per-kind", type=int, default=110)
    ap.add_argument("--finalize", action="store_true")
    a = ap.parse_args()
    if a.finalize:
        raise SystemExit(finalize())
    raise SystemExit(run_kind(a.kind, a.delay, a.max_per_kind))
