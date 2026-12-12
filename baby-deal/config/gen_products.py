#!/usr/bin/env python3
"""config/products.json 생성기 — 브랜드별 라인업·단계를 손보기 쉽게 한 곳에 모아 둔다.

    python3 config/gen_products.py     # config/products.json 다시 쓰기

상품을 추가·수정할 때는 이 파일만 고치고 다시 실행한다.
`must` 토큰은 에누리 상품명에 모두 들어 있어야 하는 문자열(공백 제거·소문자 비교)이고,
`exclude` 토큰이 하나라도 들어 있으면 후보에서 뺀다. 검색어는 순서대로 시도한다.
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "config" / "products.json"

STAGE_LABEL = {0: "신생아", 1: "1단계", 2: "2단계", 3: "3단계", 4: "4단계", 5: "5단계", 6: "6단계"}

BRAND_SLUG = {
    "하기스": "huggies", "팸퍼스": "pampers", "페넬로페": "penelope", "킨도": "kindo", "보솜이": "bosomi",
    "압타밀": "aptamil", "힙": "hipp", "앱솔루트": "absolute", "임페리얼XO": "imperialxo",
    "아이엠마더": "iammother", "일동후디스": "ildong",
    "파스퇴르": "pasteur",
}
LINEUP_SLUG = {
    "네이처메이드": "naturemade", "매직컴포트": "magic", "맥스드라이": "maxdry",
    "액티브 베이비": "active", "터치오브네이처": "touch", "에어차차": "airchacha", "통잠팬티": "night",
    "퍼스트클래스": "firstclass", "씬씬씬": "thinshin", "미라클 올데이": "miracle",
    "오슬림": "oslim", "리얼코튼": "realcotton",
    "프로푸투라": "putura", "프로누트라": "pronutra", "프로누트라 골드": "pronutra-gold",
    "콤비오틱": "combiotic", "명작": "myeongjak", "유기농 궁": "organicgung",
    "드림 XO": "dreamxo", "아이엠마더": "iammother", "산양분유": "goat",
    "위드맘": "withmom", "위드맘 산양": "withmom-goat",
}
STAGE_SLUG = {0: "newborn", 1: "s1", 2: "s2", 3: "s3", 4: "s4", 5: "s5", 6: "s6"}

COMMON_DIAPER_EXCLUDE = ["해외", "[2매]", "[3매]", "휴대용", "샘플", "체험"]
COMMON_FORMULA_EXCLUDE = ["해외", "액상", "스틱", "이지탭스", "니플", "200ml", "240ml"]

PRODUCTS: list[dict] = []


def add(kind, brand, lineup, line, stage, queries, must, exclude, type_=None):
    brand_slug = BRAND_SLUG.get(brand, "brand")
    lineup_slug = LINEUP_SLUG.get(lineup, "line")
    stage_slug = STAGE_SLUG.get(stage, f"s{stage}")
    type_slug = {"밴드": "band", "팬티": "panty"}.get(type_, "")
    pid = "-".join(x for x in (kind, brand_slug, lineup_slug, stage_slug, type_slug) if x)
    PRODUCTS.append({
        "id": pid,
        "kind": kind,
        "brand": brand,
        "lineup": lineup,
        "line": line,
        "stage": stage,
        "type": type_,
        "queries": queries,
        "must": must,
        "exclude": exclude,
    })


def diaper(brand, lineup, line, stage, type_, queries, must_extra, exclude_extra=()):
    must = [brand, *must_extra]
    add(
        "diaper", brand, lineup, line, stage, queries, must,
        [*COMMON_DIAPER_EXCLUDE, *exclude_extra], type_,
    )


def formula(brand, lineup, line, stage, queries, must_extra, exclude_extra=(), brand_token=None):
    must = [brand_token or brand, *must_extra]
    add(
        "formula", brand, lineup, line, stage, queries, must,
        [*COMMON_FORMULA_EXCLUDE, *exclude_extra], None,
    )


# ------------------------------------------------------------------ 기저귀 37종
# 하기스 — 네이처메이드 / 매직컴포트 / 맥스드라이
for st in (1, 2, 3):
    diaper("하기스", "네이처메이드", "네이처메이드", st, "밴드",
           [f"하기스 네이처메이드 밴드 {st}단계", f"하기스 네이처메이드 밴드형 {st}단계"],
           ["네이처메이드", "밴드", f"{st}단계"], ["밤부", "썸머", "에어"])
for st in (4, 5):
    diaper("하기스", "네이처메이드", "네이처메이드", st, "팬티",
           [f"하기스 네이처메이드 팬티 {st}단계", f"하기스 네이처메이드 팬티형 {st}단계"],
           ["네이처메이드", "팬티", f"{st}단계"], ["밤부", "썸머", "에어"])
for st in (2, 3, 4):
    diaper("하기스", "매직컴포트", "매직컴포트", st, "밴드",
           [f"하기스 매직컴포트 밴드 {st}단계", f"하기스 매직 컴포트 밴드형 {st}단계"],
           ["매직", "밴드", f"{st}단계"], ["썸머", "에어"])
for st in (4, 5):
    diaper("하기스", "매직컴포트", "매직컴포트", st, "팬티",
           [f"하기스 매직컴포트 팬티 {st}단계", f"하기스 매직 컴포트 팬티형 {st}단계"],
           ["매직", "팬티", f"{st}단계"], ["썸머", "에어"])
for st in (3, 4):
    diaper("하기스", "맥스드라이", "맥스드라이", st, "밴드",
           [f"하기스 맥스드라이 밴드 {st}단계"],
           ["맥스드라이", "밴드", f"{st}단계"], ["에어", "썸머"])
diaper("하기스", "맥스드라이", "맥스드라이", 5, "팬티",
       ["하기스 맥스드라이 팬티 5단계"],
       ["맥스드라이", "팬티", "5단계"], ["에어", "썸머"])

# 팸퍼스 — 액티브 베이비(베이비드라이) / 터치오브네이처 / 에어차차 / 통잠팬티
for st in (2, 3):
    diaper("팸퍼스", "액티브 베이비", "액티브 베이비", st, "밴드",
           [f"팸퍼스 베이비드라이 밴드 {st}단계", f"팸퍼스 액티브 베이비 밴드형 {st}단계"],
           ["액티브", "베이비", "밴드", f"{st}단계"])
diaper("팸퍼스", "액티브 베이비", "액티브 베이비", 4, "팬티",
       ["팸퍼스 베이비드라이 팬티 4단계", "팸퍼스 베이비 드라이 팬티형 4단계"],
       ["베이비", "팬티", "4단계"], ["유럽산", "엑스트라"])
diaper("팸퍼스", "터치오브네이처", "터치 오브 네이처", 3, "밴드",
       ["팸퍼스 터치오브네이처 밴드 3단계"],
       ["터치", "네이처", "밴드", "3단계"], ["썸머"])
for st in (4, 5):
    diaper("팸퍼스", "터치오브네이처", "터치 오브 네이처", st, "팬티",
           [f"팸퍼스 터치오브네이처 팬티 {st}단계"],
           ["터치", "네이처", "팬티", f"{st}단계"], ["썸머"])
diaper("팸퍼스", "에어차차", "에어차차", 5, "팬티",
       ["팸퍼스 에어차차 팬티 5단계"], ["에어차차", "5단계"])
for st in (4, 5):
    diaper("팸퍼스", "통잠팬티", "통잠팬티", st, "팬티",
           [f"팸퍼스 통잠팬티 {st}단계"], ["통잠", f"{st}단계"])
diaper("팸퍼스", "통잠팬티", "통잠팬티", 6, "팬티",
       ["팸퍼스 통잠팬티 6단계"], ["통잠", "6단계"])

# 페넬로페 — 퍼스트클래스 / 씬씬씬 / 미라클 올데이
diaper("페넬로페", "퍼스트클래스", "퍼스트 클래스", 0, "밴드",
       ["페넬로페 퍼스트클래스 밴드 신생아", "페넬로페 퍼스트 클래스 신생아"],
       ["퍼스트", "클래스", "신생아"], ["중형", "대형"])
diaper("페넬로페", "퍼스트클래스", "퍼스트 클래스", 3, "밴드",
       ["페넬로페 퍼스트 클래스 3단계", "페넬로페 퍼스트 클래스 밴드 중형"],
       ["퍼스트", "클래스", "중형"])
diaper("페넬로페", "씬씬씬", "씬씬씬 플러스", 3, "밴드",
       ["페넬로페 씬씬씬 밴드 3단계", "페넬로페 씬씬씬 플러스 밴드 중형"],
       ["씬씬씬", "중형"], ["아이스", "썸머"])
diaper("페넬로페", "미라클 올데이", "뉴 미라클 올데이", 3, "밴드",
       ["페넬로페 미라클 올데이 밴드 3단계"],
       ["미라클", "올데이", "밴드", "3단계"])
diaper("페넬로페", "미라클 올데이", "뉴 미라클 올데이", 4, "팬티",
       ["페넬로페 미라클 올데이 팬티 4단계"],
       ["미라클", "올데이", "팬티", "4단계"])

# 킨도 — 오슬림
for st in (2, 3, 4):
    diaper("킨도", "오슬림", "오슬림", st, "밴드",
           [f"킨도 오슬림 밴드 {st}단계", f"킨도 올데이 밴드 {st}단계"],
           ["오슬림", "밴드", f"{st}단계"], ["에어", "베베가드", "썸머"])
diaper("킨도", "오슬림", "오슬림", 4, "팬티",
       ["킨도 오슬림 팬티 4단계", "킨도 올데이 팬티 4단계"],
       ["오슬림", "팬티", "4단계"], ["에어", "베베가드", "썸머"])

# 보솜이 — 리얼코튼 오가니크
diaper("보솜이", "리얼코튼", "리얼코튼 오가니크", 0, "밴드",
       ["보솜이 리얼코튼 밴드 신생아"], ["리얼코튼", "밴드", "신생아"])
diaper("보솜이", "리얼코튼", "리얼코튼 오가니크", 3, "밴드",
       ["보솜이 리얼코튼 밴드 중형"], ["리얼코튼", "밴드", "중형"])
diaper("보솜이", "리얼코튼", "리얼코튼 오가니크", 4, "밴드",
       ["보솜이 리얼코튼 밴드 4단계"], ["리얼코튼", "밴드", "대형"])
diaper("보솜이", "리얼코튼", "리얼코튼 오가니크", 4, "팬티",
       ["보솜이 리얼코튼 팬티 4단계"], ["리얼코튼", "팬티", "대형"],
       ["원더", "여아", "남아"])
diaper("보솜이", "리얼코튼", "리얼코튼 오가니크", 5, "팬티",
       ["보솜이 리얼코튼 팬티 5단계"], ["리얼코튼", "팬티", "특대형"],
       ["원더", "여아", "남아"])

# ------------------------------------------------------------------ 분유 33종
# 압타밀 — 프로푸투라 듀오어드밴스 / 프로누트라 어드밴스 / 골드 프로누트라
for st in (1, 2, 3):
    formula("압타밀", "프로푸투라", "프로푸투라 듀오어드밴스", st,
            [f"압타밀 프로푸투라 듀오어드밴스 {st}단계", f"압타밀 프로푸트라 듀오 어드밴스 {st}단계"],
            ["프로푸트라", "듀오", f"{st}단계"], ["킨더밀쉬", "프레", "신바이오틱"])
for st in (1, 2, 3):
    formula("압타밀", "프로누트라", "프로누트라 어드밴스", st,
            [f"압타밀 프로누트라 어드밴스 {st}단계", f"압타밀 프로누트라 {st}단계"],
            ["프로누트라", "어드밴스", f"{st}단계"], ["골드"])
for st in (1, 2, 3):
    formula("압타밀", "프로누트라 골드", "골드 프로누트라", st,
            [f"압타밀 골드 프로누트라 {st}단계"],
            ["골드", "프로누트라", f"{st}단계"])

# 힙 — 콤비오틱 유기농
for st in (1, 2, 3):
    formula("힙", "콤비오틱", "콤비오틱 유기농", st,
            [f"힙 콤비오틱 {st}단계"], ["콤비오틱", "유기농", f"{st}단계"],
            ["킨더밀쉬", "프레", "무전분", "600g", "ha"])

# 매일 앱솔루트 — 명작 / 유기농 궁
for st in (1, 2, 3):
    formula("앱솔루트", "명작", "명작 2FL", st,
            [f"앱솔루트 명작 {st}단계"], ["명작", "2fl", f"{st}단계"], ["프리미엄"])
for st in (1, 2, 3):
    formula("앱솔루트", "유기농 궁", "유기농 궁", st,
            [f"앱솔루트 유기농 궁 {st}단계"], ["유기농", "궁", f"{st}단계"])

# 남양 — 임페리얼XO 드림 XO / 아이엠마더
for st in (1, 2, 3):
    formula("임페리얼XO", "드림 XO", "임페리얼 드림 XO", st,
            [f"임페리얼 드림 XO {st}단계"], ["임페리얼", "드림", "xo", f"{st}단계"], brand_token="임페리얼")
for st in (1, 2, 3):
    formula("아이엠마더", "아이엠마더", "아이엠마더", st,
            [f"아이엠마더 {st}단계"], ["아이엠마더", f"{st}단계"], ["컴포트케어"])

# 일동후디스 — 산양분유 시그니처
for st in (1, 2, 3):
    formula("일동후디스", "산양분유", "산양분유 시그니처", st,
            [f"일동후디스 산양분유 {st}단계"], ["산양", "시그니처", f"{st}단계"], ["뉴본"])

# 파스퇴르 — 위드맘 / 위드맘 산양 제왕
for st in (1, 2, 3):
    formula("파스퇴르", "위드맘", "위드맘 제왕", st,
            [f"파스퇴르 위드맘 {st}단계"], ["위드맘", f"{st}단계"],
            ["산양", "100일", "올곧게", "무항생제", "엄마의마음"])
for st in (1, 2, 3):
    formula("파스퇴르", "위드맘 산양", "위드맘 산양 제왕", st,
            [f"파스퇴르 위드맘 산양 {st}단계"], ["위드맘", "산양", f"{st}단계"], ["100일"])


def main() -> int:
    seen = set()
    for p in PRODUCTS:
        if p["id"] in seen:
            raise SystemExit(f"중복 상품 id: {p['id']} ({p['brand']} {p['line']} {p['stage']} {p['type'] or ''})")
        seen.add(p["id"])
    payload = {
        "site_url": "https://woongzang.github.io/base-verification-test/baby-deal/",
        "source": {"name": "에누리 가격비교", "url": "https://www.enuri.com"},
        "products": PRODUCTS,
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    diapers = [p for p in PRODUCTS if p["kind"] == "diaper"]
    formulas = [p for p in PRODUCTS if p["kind"] == "formula"]
    print(f"products.json 갱신: 기저귀 {len(diapers)}종 · 분유 {len(formulas)}종 · 총 {len(PRODUCTS)}종")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
