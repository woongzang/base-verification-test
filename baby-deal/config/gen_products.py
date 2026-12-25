#!/usr/bin/env python3
"""config/products.json 생성기 — data/prices.json 에서 자동으로 색인을 만든다.

    python3 config/gen_products.py     # config/products.json 다시 쓰기 (보통 collect_catalog.py 가 호출)

수집은 `collect_naver.py` 가 네이버 쇼핑 검색 결과를 순회해 자동으로 한다.
이 파일은 그 결과(prices.json)에서 링크 검증·단건 갱신에 필요한 색인만 뽑아낸다.
`must` 토큰은 상품명에서 파싱한 브랜드·라인업·단계·타입으로 자동 생성된다.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "config" / "products.json"
DATA = ROOT / "data" / "prices.json"

STAGE_LABEL = {0: "신생아", 1: "1단계", 2: "2단계", 3: "3단계", 4: "4단계", 5: "5단계", 6: "6단계"}


def tokens_for(item: dict) -> list[str]:
    """상세 페이지 제목에서 확인할 토큰(브랜드·라인업·단계·타입)."""
    out = [item.get("brand", "")]
    for word in (item.get("lineup") or "").split():
        if len(word) >= 2 and word not in ("기본", "분유", "기저귀", "용"):
            out.append(word)
    stage_label = item.get("stage_label") or ""
    if stage_label and stage_label not in ("기타", "특수") and stage_label.replace(" ", "") in (item.get("title") or "").replace(" ", ""):
        out.append(stage_label)
    if item.get("kind") == "wipes":
        out.append("물티슈")
        for part in re.findall(r"\d+팩|\d+매", item.get("pack_label") or ""):
            out.append(part)
    if item.get("type"):
        out.append(item["type"])
    seen: list[str] = []
    for t in out:
        if t and t not in seen:
            seen.append(t)
    return seen


def build() -> dict:
    data = json.loads(DATA.read_text(encoding="utf-8"))
    products = []
    for item in data.get("items", []):
        stage = item.get("stage")
        products.append({
            "id": item["id"],
            "kind": item["kind"],
            "brand": item["brand"],
            "lineup": item.get("lineup") or item.get("line"),
            "line": item.get("line") or item.get("lineup"),
            "stage": stage,
            "type": item.get("type"),
            "queries": [
                " ".join(x for x in (item["brand"], item.get("lineup") or "",
                                     "" if item.get("kind") == "wipes" else item.get("stage_label") or "") if x).strip()
                + (" 물티슈" if item.get("kind") == "wipes" else "")
            ],
            "must": tokens_for(item),
            "exclude": [],
        })
    payload = {
        "site_url": "https://woongzang.github.io/base-verification-test/baby-deal/",
        "source": {"name": "네이버 쇼핑", "url": "https://search.shopping.naver.com"},
        "generated_from": "data/prices.json",
        "products": products,
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    diapers = [p for p in products if p["kind"] == "diaper"]
    formulas = [p for p in products if p["kind"] == "formula"]
    wipes = [p for p in products if p["kind"] == "wipes"]
    print(f"products.json 갱신: 기저귀 {len(diapers)}종 · 분유 {len(formulas)}종 · 물티슈 {len(wipes)}종 · 총 {len(products)}종")
    return payload


if __name__ == "__main__":
    raise SystemExit(build() and 0)
