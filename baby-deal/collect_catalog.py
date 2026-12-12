#!/usr/bin/env python3
"""베베프라이스 - 기저귀·분유 카테고리 자동 수집기.

에누리 카테고리·브랜드 목록을 순회해 인기 상품 전부를 모으고, 상품명에서
브랜드·라인업·단계·매수(g)를 파싱해 단가를 계산한 뒤, 상세 페이지를 실제로 열어
살아 있는 상품만 data/prices.json 에 저장한다.

    python3 collect_catalog.py                  # 전체 수집 + 정적 산출물 갱신
    python3 collect_catalog.py --kind formula    # 분유만
    python3 collect_catalog.py --dry-run         # 파일 저장 없이 결과만
    python3 collect_catalog.py --no-verify       # 상세 검증 생략(파싱 점검용)
    python3 collect_catalog.py --delay 1.2       # 요청 간격(초)

수집 경로
  1) 카테고리 목록: price.enuri.com/list?category=... (인기순 40개 + 브랜드 필터 목록)
  2) 브랜드 검색:   price.enuri.com/search?keyword=<브랜드> (브랜드별 인기 40개)
  두 경로의 합집합을 SKU로 중복 제거한다. (에누리 목록은 페이지네이션 URL을 제공하지 않아
  카테고리·하위 카테고리·브랜드 검색을 합쳐 상품 폭을 확보한다.)
"""
from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import json
import re
import statistics
import sys
import threading
import time
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA_PATH = ROOT / "data" / "prices.json"

sys.path.insert(0, str(ROOT))
import update_prices as up  # noqa: E402  (검증·파싱 규칙을 그대로 재사용)

_TLS = threading.local()


def fetch_parallel(url: str, tries: int = 2, timeout: int = 15) -> str:
    """스레드별 세션으로 상세 페이지를 받아온다(검증 병렬 처리용)."""
    session = getattr(_TLS, "session", None)
    if session is None:
        session = _TLS.session = up.requests.Session()
        session.headers.update(up.HEADERS)
    last = ""
    for attempt in range(1, tries + 1):
        try:
            res = session.get(url, timeout=timeout)
            if res.status_code == 200 and len(res.text) > 2000:
                return res.text
            last = f"HTTP {res.status_code}"
        except Exception as exc:  # noqa: BLE001
            last = f"{type(exc).__name__}: {exc}"
        if attempt < tries:
            time.sleep(1.0)
    raise RuntimeError(last or "fetch failed")


LIST_URL = "https://price.enuri.com/list?category={cat}"
SEARCH_URL = "https://price.enuri.com/search?keyword={q}"

# 카테고리 진입점 (에누리 카테고리 ID)
CATEGORIES = {
    "diaper": [
        "1007",       # 기저귀/물티슈
    ],
    "formula": [
        "100506",     # 분유
        "10050604",   # 국내분유
        "10050605",   # 해외분유
        "10050606",   # 압타밀
        "10050608",   # 힙
        "10050609",   # 산양분유
        "10050612",   # 특수분유
        "10050613",   # 임페리얼
        "10050614",   # 앱솔루트
        "10050615",   # 아이엠마더
    ],
}

# 카테고리 브랜드 목록만으로 부족한 라인업을 보강하는 검색어
EXTRA_QUERIES = {
    "formula": [
        "아이엠마더 첫100일", "임페리얼 첫100일", "파스퇴르 그랑노블", "LG 베비언스",
        "트루맘 뉴클래스", "위드맘", "킨더밀쉬", "앱솔루트 센서티브", "앱솔루트 본",
        "노발락", "카브리타", "홀레", "뢰벤짠", "엔파밀", "씨밀락", "압타밀 킨더밀쉬",
        "남양 아기사랑", "일동후디스 산양", "매일유업 산양", "베베스텝",
    ],
    "diaper": [
        "모모래빗", "리베로", "마미포코", "군 기저귀", "하기스 썸머", "팸퍼스 썸머",
        "페넬로페 썸머", "보솜이", "킨도", "나비잠", "밤보", "엘프레리", "애플크럼비",
    ],
}

# 분유·기저귀가 아닌 것이 섞여 들어오는 것을 막는 제외 토큰
EXCLUDE = [
    "물티슈", "천기저귀", "기저귀케이스", "기저귀커버", "방수요", "배변훈련", "변기",
    "세정제", "비데", "크림", "로션", "파우더", "오일", "샴푸", "수유패드", "유축",
    "액상", "스틱", "탭스", "이지팩", "니플", "젖병", "이유식", "간식", "퓨레", "죽",
    "하이키드", "하이밀크", "균형영양식", "스마트d", "초코", "과자", "음료", "티백", "홍삼", "영양제",
    "샘플", "체험", "휴대용", "케이스", "리필", "뽁뽁이", "포장", "무료배송", "사은품", "증정", "랜덤", "미개봉",
]

# 인기 브랜드·라인업은 판매처 수와 무관하게 최소 1개(단계별)를 보장한다.
KEY_LINEUPS = {
    "formula": [
        "노발락 골드", "노발락 ac", "노발락 it", "노발락 ar", "카브리타", "홀레", "뢰벤짠",
        "압타밀 프로푸트라", "압타밀 프로누트라", "킨더밀쉬", "압타밀 컴포트", "압타밀 ha",
        "첫100일", "아이엠마더", "임페리얼", "앱솔루트 명작", "앱솔루트 유기농 궁", "앱솔루트 센서티브",
        "트루맘 뉴클래스", "산양분유 시그니처", "위드맘", "엔파밀", "씨밀락", "뉴오리진", "일루마", "퓨어락",
    ],
    "diaper": [
        "네이처메이드", "매직컴포트", "맥스드라이", "썸머", "통잠", "터치 오브 네이처", "에어차차",
        "베이비드라이", "오슬림", "리얼코튼", "씬씬씬", "미라클", "퍼스트클래스", "모모래빗", "리베로",
        "마미포코", "군", "슈퍼빅", "나비잠", "밤보", "엘프레리",
    ],
}

# 성별·상태 표기는 라인업에서 뺀다
NOISE_SUFFIX = re.compile(
    r"[-–]?\s*(?:공용|남아용|여아용|남아|여아)\s*$|\((?:해외구매|해외상품|네덜란드산|독일산|호주산|뉴질랜드산|유럽산|국산|수입산)\)"
)
# 제조사명과 실제 브랜드 표기가 다른 경우
BRAND_ALIAS = {"Hipp": "힙", "시말락": "씨밀락", "파스퇴르(롯데푸드)": "파스퇴르"}

# 제품명에 붙는 마케팅 문구 — 같은 라인업이 여러 이름으로 갈라지지 않게 뺀다
LINEUP_NOISE = re.compile(
    r"무항생제\s*인증\s*목장원유|무항생제\s*인증|엄마의\s*마음|올곧게\s*만든|슈퍼\s*프리미엄|프리미엄|"
    r"해외배송|정품|국내산|대용량"
)
YEAR_TOKEN = re.compile(r"\b(?:19|20)\d{2}\b")
NEW_TOKEN = re.compile(r"^(?:NEW|new|New|리뉴얼)\s+")

STAGE_WORDS = [
    # (정규식, 단계 값, 라벨) — 단어 경계를 지켜 '엘프레리'(브랜드) 같은 오탐을 막는다
    (re.compile(r"(?<![가-힣])신생아(?:용)?(?![가-힣])"), 0, "신생아"),
    (re.compile(r"(?<![가-힣])(?:프레|Pre)(?![가-힣])", re.I), 0.5, "프레"),
    (re.compile(r"첫\s*100일|(?<![가-힣])100일"), 0.6, "첫100일"),
    (re.compile(r"킨더밀쉬|킨더밀히|(?<![가-힣])(?:토들러|고앤그로우|주니어|키즈)(?![가-힣])"), 4, "킨더밀쉬"),
    (re.compile(r"특대형"), 5, "특대형"),
    (re.compile(r"(?<![가-힣])점보(?![가-힣])"), 6, "점보"),
    (re.compile(r"(?<![가-힣])소형(?![가-힣])"), 1, "소형"),
    (re.compile(r"(?<![가-힣])중형(?![가-힣])"), 3, "중형"),
    (re.compile(r"(?<![가-힣])대형(?![가-힣])"), 4, "대형"),
]

DIAPER_TYPE = re.compile(r"(밴드형|밴드|팬티형|팬티|일자형|팬츠)")


# ------------------------------------------------------------------ 수집
def category_brands(html: str) -> list[str]:
    """카테고리 페이지의 브랜드 필터(BRAND facet) 목록을 읽는다."""
    s = html.replace('\\"', '"')
    i = s.find('"groupType":"BRAND"')
    if i < 0:
        return []
    j = s.find('"items":[', i)
    if j < 0:
        return []
    try:
        arr, _ = json.JSONDecoder().raw_decode(s[j + 8:])
    except json.JSONDecodeError:
        return []
    return [x.get("name", "") for x in arr if x.get("name")]


def listing_items(html: str) -> list[dict]:
    return up.parse_item_list(html)


def collect(kinds: list[str], delay: float) -> dict[str, list[dict]]:
    """카테고리 + 브랜드 검색을 순회해 kind별 후보 목록을 모은다."""
    found: dict[str, dict[str, dict]] = {k: {} for k in kinds}
    brand_map: dict[str, list[str]] = {k: [] for k in kinds}
    stats = {"pages": 0, "queries": 0}

    def add(kind: str, items: list[dict], source: str) -> int:
        new = 0
        for it in items:
            sku = it.get("sku")
            if not sku or sku in found[kind]:
                continue
            found[kind][sku] = {**it, "source": source}
            new += 1
        return new

    for kind in kinds:
        brands: list[str] = []
        for cat in CATEGORIES.get(kind, []):
            url = LIST_URL.format(cat=cat)
            try:
                html = up.fetch(url)
            except Exception as exc:  # noqa: BLE001
                print(f"! 카테고리 {cat} 실패: {exc}", file=sys.stderr)
                continue
            stats["pages"] += 1
            items = listing_items(html)
            n = add(kind, items, f"category:{cat}")
            cb = category_brands(html)
            brands += cb
            brand_map[kind] = list(dict.fromkeys(brand_map[kind] + cb))
            print(f"· 카테고리 {cat}: {len(items)}개 (신규 {n})")
            time.sleep(delay)

        queries = []
        for b in dict.fromkeys([b for b in brands if b]):
            queries.append(b)
        queries += EXTRA_QUERIES.get(kind, [])
        for q in dict.fromkeys(queries):
            url = SEARCH_URL.format(q=urllib.parse.quote(q))
            try:
                html = up.fetch(url)
            except Exception as exc:  # noqa: BLE001
                print(f"! 검색 '{q}' 실패: {exc}", file=sys.stderr)
                continue
            stats["queries"] += 1
            n = add(kind, listing_items(html), f"search:{q}")
            if n:
                print(f"· 검색 '{q}': +{n}")
            time.sleep(delay)

    return {k: list(v.values()) for k, v in found.items()}, brand_map, stats


# ------------------------------------------------------------------ 파싱
def tidy(lineup: str) -> str:
    """라인업 문자열에서 남은 수량·성별 조각을 정리한다."""
    s = re.sub(r"\d+\s*(?:개(?!월)|캔|팩|매)(?=\s|$)", " ", lineup)
    s = re.sub(r"\(\s*\)", " ", s)
    s = re.sub(r"(?:^|\s)(?:용|개월|개|캔|팩|매)(?=\s|$)", " ", s)
    s = re.sub(r"\s{2,}", " ", s)
    return s.strip(" -·,/")


def find_brand(name: str, brands: list[str]) -> tuple[str, str]:
    """상품명 앞부분에서 카테고리 브랜드 목록에 있는 브랜드를 찾는다."""
    head = name.strip()
    # 'NEW ', '2025 ' 같은 접두어 제거 후 비교
    probe = NEW_TOKEN.sub("", head)
    probe = YEAR_TOKEN.sub(" ", probe)
    probe = re.sub(r"\s{2,}", " ", probe).strip()
    for b in sorted(brands, key=len, reverse=True):
        if not b:
            continue
        if probe.lower().startswith(b.lower()):
            rest = probe[len(b):].strip()
            alias = BRAND_ALIAS.get(b)
            if alias and rest.lower().startswith(alias.lower()):
                rest = rest[len(alias):].strip()
            return alias or b, rest
    first = probe.split(" ")[0] if probe else ""
    rest = probe[len(first):].strip()
    if BRAND_ALIAS.get(first) and rest.lower().startswith(BRAND_ALIAS[first].lower()):
        rest = rest[len(BRAND_ALIAS[first]):].strip()
    return BRAND_ALIAS.get(first, first), rest


def parse_stage(name: str) -> tuple[float | int | None, str]:
    m = re.search(r"(\d+)\s*[-~]\s*(\d+)\s*단계", name)
    if m:
        return int(m.group(1)), f"{m.group(1)}-{m.group(2)}단계"
    m = re.search(r"(\d+)\s*단계", name)
    if m:
        return int(m.group(1)), f"{m.group(1)}단계"
    for rx, val, label in STAGE_WORDS:
        if rx.search(name):
            return val, label
    return None, ""


def parse_diaper(name: str, brands: list[str]) -> dict | None:
    low = name.lower()
    if any(x in low for x in EXCLUDE):
        return None
    # 기저귀/팬티/밴드 표기가 없는 상품(브랜드 검색에 섞여 들어온 다른 카테고리)은 뺀다.
    if not re.search(r"기저귀|밴드|팬티|팬츠|일자형", name):
        return None
    pack, pack_label = up.parse_diaper_count(name)
    if not pack:
        return None
    brand, rest = find_brand(name, brands)
    stage, stage_label = parse_stage(name)
    m = DIAPER_TYPE.search(name)
    type_ = {"밴드형": "밴드", "밴드": "밴드", "팬티형": "팬티", "팬티": "팬티", "팬츠": "팬티", "일자형": "일자형"}.get(m.group(1)) if m else None

    lineup = rest
    lineup = re.sub(r"\s+", " ", lineup)
    lineup = re.sub(r"\[\s*\d+\s*매\s*\]", " ", lineup)
    lineup = re.sub(r"\d+\s*매", " ", lineup)
    if m:
        token = m.group(1)
        if token.endswith("형"):
            lineup = lineup.replace(token, " ")
        else:
            lineup = re.sub(rf"(?:^|\s){token}(?=\s|$)", " ", lineup)
    if stage_label:
        lineup = lineup.replace(stage_label, " ")
    lineup = re.sub(r"첫\s*100일|100일", " ", lineup)
    lineup = re.sub(r"\d+\s*[-~]\s*\d+\s*단계|\d+\s*단계", " ", lineup)
    lineup = YEAR_TOKEN.sub(" ", lineup)
    lineup = NEW_TOKEN.sub("", lineup)
    lineup = LINEUP_NOISE.sub(" ", lineup)
    lineup = re.sub(r"\s+", " ", lineup).strip(" -·,/")
    lineup = NOISE_SUFFIX.sub(" ", lineup)
    lineup = lineup.split("/")[0]
    lineup = tidy(lineup)
    if not lineup:
        lineup = "기본"
    return {
        "name": name, "kind": "diaper", "brand": brand, "lineup": lineup, "line": lineup,
        "stage": stage if stage is not None else -1,
        "stage_label": stage_label or "기타",
        "type": type_, "pack": pack, "pack_label": pack_label,
    }


def parse_formula(name: str, brands: list[str]) -> dict | None:
    low = name.lower()
    if any(x in low for x in EXCLUDE):
        return None
    # 분유·단계·프레 같은 표기가 없는 상품(브랜드 검색에 섞여 들어온 다른 카테고리)은 뺀다.
    if not re.search(r"분유|\d+\s*단계|프레|킨더밀쉬|포뮬라|밀크|신생아|산양|토들러|100일"
                     r"|(?<![A-Za-z])(?:AC|AR|IT|HA|BK)(?![A-Za-z])", name, re.I):
        return None
    pack, pack_label = up.parse_formula_grams(name)
    if not pack:
        return None
    brand, rest = find_brand(name, brands)
    stage, stage_label = parse_stage(name)

    lineup = rest
    lineup = re.sub(r"\s+", " ", lineup)
    lineup = re.sub(r"\[\s*\d+\s*(?:개|캔|팩)\s*\]", " ", lineup)
    lineup = re.sub(r"\d+(?:\.\d+)?\s*(?:kg|g)", " ", lineup, flags=re.I)
    lineup = re.sub(r"\d+\s*(?:개|캔|팩)", " ", lineup)
    if stage_label:
        lineup = lineup.replace(stage_label, " ")
    lineup = re.sub(r"첫\s*100일|100일", " ", lineup)
    lineup = re.sub(r"\d+\s*[-~]\s*\d+\s*단계|\d+\s*단계", " ", lineup)
    lineup = YEAR_TOKEN.sub(" ", lineup)
    lineup = NEW_TOKEN.sub("", lineup)
    lineup = LINEUP_NOISE.sub(" ", lineup)
    lineup = re.sub(r"\s+", " ", lineup).strip(" -·,/")
    lineup = NOISE_SUFFIX.sub(" ", lineup)
    lineup = lineup.split("/")[0]
    lineup = tidy(lineup)
    if not lineup:
        lineup = brand
    return {
        "name": name, "kind": "formula", "brand": brand, "lineup": lineup, "line": lineup,
        "stage": stage if stage is not None else -1,
        "stage_label": stage_label or "특수",
        "type": None, "pack": pack, "pack_label": pack_label,
    }


def lineup_key(parsed: dict) -> str:
    """표기 차이(띄어쓰기)로 같은 라인업이 갈라지지 않도록 그룹 키를 만든다."""
    return re.sub(r"\s+", "", parsed["lineup"]).lower()


def must_tokens(parsed: dict) -> list[str]:
    """상세 페이지 제목에서 확인할 토큰(브랜드·라인업·단계·타입)."""
    tokens = [parsed["brand"]]
    for word in re.split(r"\s+", parsed["lineup"]):
        if len(word) >= 2 and word not in ("기본", "분유", "기저귀", "용"):
            tokens.append(word)
    stage_label = parsed["stage_label"]
    if stage_label and stage_label not in ("기타", "특수") and up.normalize(stage_label) in up.normalize(parsed.get("name", "")):
        tokens.append(stage_label)
    if parsed.get("type"):
        tokens.append(parsed["type"])
    # 중복·부분문자열 정리
    out: list[str] = []
    for t in tokens:
        if t and t not in out:
            out.append(t)
    return out


# ------------------------------------------------------------------ 선택·검증
def build_candidate(kind: str, parsed: dict, entry: dict) -> dict:
    unit = entry["price"] / parsed["pack"] * (100 if kind == "formula" else 1)
    c = dict(entry)
    c.update({
        "parsed": parsed,
        "unit": round(unit, 1),
        "must": must_tokens(parsed),
        "pack": parsed["pack"],
        "pack_label": parsed["pack_label"],
    })
    return c


def group_candidates(kind: str, entries: list[dict], brands: list[str]) -> dict[tuple, list[dict]]:
    groups: dict[tuple, list[dict]] = {}
    lo, hi = up.UNIT_BOUNDS[kind]
    for e in entries:
        parsed = parse_diaper(e["name"], brands) if kind == "diaper" else parse_formula(e["name"], brands)
        if not parsed:
            continue
        unit = e["price"] / parsed["pack"] * (100 if kind == "formula" else 1)
        if not lo <= unit <= hi:
            continue
        key = (parsed["brand"], lineup_key(parsed), parsed["stage"], parsed["type"])
        groups.setdefault(key, []).append(build_candidate(kind, parsed, e))
    for key in groups:
        groups[key].sort(key=lambda c: (c["unit"], -c["offer_count"]))
    return groups


def select_groups(groups: dict[tuple, list[dict]], limit: int, guarantee_min_offers: int = 5,
                  key_lineups: list[str] | None = None) -> dict[tuple, list[dict]]:
    """주요 라인업·브랜드 대표를 보장하고, 나머지는 판매처 수(인기) 순으로 채운다."""
    if not limit or len(groups) <= limit:
        return groups
    score = {k: max(c["offer_count"] for c in v) for k, v in groups.items()}

    # 1) 주요 라인업(브랜드+라인업)별 단계 상품
    key_stage: dict[tuple, tuple] = {}
    for k in groups:
        stage_label = groups[k][0]["parsed"].get("stage_label", "")
        name = up.normalize(f"{k[0]} {k[1]} {stage_label}")
        if key_lineups and any(up.normalize(kw) in name for kw in key_lineups):
            lk = (k[0], k[1], k[2])
            if lk not in key_stage or score[k] > score[key_stage[lk]]:
                key_stage[lk] = k
    # 2) 라인업마다 최소 1개 (브랜드·라인업 단위)
    key_once: dict[tuple, tuple] = {}
    for lk, k in key_stage.items():
        key = (k[0], k[1])
        if key not in key_once or score[k] > score[key_once[key]]:
            key_once[key] = k
    # 3) 브랜드별 대표
    brand_pick: dict[str, tuple] = {}
    for k in groups:
        if score[k] < guarantee_min_offers:
            continue
        b = k[0]
        if b not in brand_pick or score[k] > score[brand_pick[b]]:
            brand_pick[b] = k

    chosen: dict[tuple, list[dict]] = {}
    key_cap = max(int(limit * 0.6), 1)    # 주요 라인업에 줄 자리
    brand_cap = max(int(limit * 0.9), 1)  # 브랜드 대표까지 포함한 상한
    for k in sorted(key_once.values(), key=lambda k: -score[k]):
        if len(chosen) >= key_cap:
            break
        chosen[k] = groups[k]
    for k in sorted(key_stage.values(), key=lambda k: -score[k]):
        if len(chosen) >= key_cap:
            break
        chosen.setdefault(k, groups[k])
    for k in sorted(brand_pick.values(), key=lambda k: -score[k]):
        if len(chosen) >= brand_cap:
            break
        chosen.setdefault(k, groups[k])
    for k in sorted(groups, key=lambda k: -score[k]):
        if len(chosen) >= limit:
            break
        chosen.setdefault(k, groups[k])
    return chosen


def choose_and_verify(
    kind: str, groups: dict[tuple, list[dict]], delay: float, verify: bool,
    today: str, workers: int = 4,
) -> tuple[list[dict], list[dict]]:
    failed: list[dict] = []
    plan: list[tuple[tuple, list[dict]]] = []

    # 라인업(브랜드+라인업)별 단가 중앙값 — 옵션(수량) 매칭 오류를 걸러내는 기준
    lineup_medians: dict[tuple, float] = {}
    tmp: dict[tuple, list[float]] = {}
    if kind == "formula":
        for key, cands in groups.items():
            tmp.setdefault((key[0], key[1]), []).append(cands[0]["unit"])
        for k, units in tmp.items():
            if len(units) >= 2:
                lineup_medians[k] = statistics.median(units)

    for key, cands in groups.items():
        median = lineup_medians.get((key[0], key[1])) if kind == "formula" else None
        ordered = cands
        if median:
            floor = median * up.OUTLIER_RATIO
            ordered = [c for c in cands if c["unit"] >= floor]
            if not ordered:
                failed.append({"id": f"{kind}:{key[0]}:{key[1]}:{key[2]}",
                               "reason": f"가격 이상치 의심(라인업 중앙값 {median:,.0f} 대비 {cands[0]['unit']:,.0f})"})
                continue
            if len(ordered) != len(cands):
                print(f"  · 이상치 제외: {key[0]} {key[1]} {key[2]} "
                      f"{cands[0]['unit']:,.0f} (중앙값 {median:,.0f})", file=sys.stderr)

        if kind == "formula" and len(ordered) > 1:
            solid = [c for c in ordered if c["pack"] > 800 and c["offer_count"] < 2]
            if solid and len(solid) < len(ordered):
                ordered = [c for c in ordered if c not in solid]
        plan.append((key, ordered[:3]))

    picked: list[tuple[tuple, dict]] = []

    if not verify:
        picked = [(key, ordered[0]) for key, ordered in plan]
    else:
        # 1차: 각 상품의 최저가 후보를 병렬로 검증한다.
        def check(cand: dict) -> tuple[dict | None, str]:
            time.sleep(delay)
            try:
                html = fetch_parallel(cand["url"] or up.CATALOG_URL.format(sku=cand["sku"]))
            except Exception as exc:  # noqa: BLE001
                return None, f"상세 요청 실패 {exc}"
            ok, info = up.verify_catalog(html, {"must": cand["must"]})
            if not ok:
                return None, info
            cand["page_title"] = info
            cand["catalog"] = up.parse_catalog(html)
            return cand, ""

        pending: list[tuple[tuple, list[dict]]] = []
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
            futures = {pool.submit(check, ordered[0]): (key, ordered) for key, ordered in plan}
            for fut in concurrent.futures.as_completed(futures):
                key, ordered = futures[fut]
                cand, reason = fut.result()
                if cand:
                    picked.append((key, cand))
                else:
                    failed.append({"id": f"{kind}:{ordered[0]['sku']}", "reason": reason,
                                   "name": ordered[0]["name"]})
                    pending.append((key, ordered))

        # 2차: 실패한 상품은 다음 후보(최대 2개)를 차례로 확인한다.
        for key, ordered in pending:
            for cand in ordered[1:3]:
                c, reason = check(cand)
                if c:
                    picked.append((key, c))
                    failed = [f for f in failed if f["id"] != f"{kind}:{ordered[0]['sku']}"]
                    break
                failed.append({"id": f"{kind}:{cand['sku']}", "reason": reason, "name": cand["name"]})

    items: list[dict] = []
    for key, cand in picked:
        p = cand["parsed"]
        product = {"id": f"{p['kind']}-{cand['sku']}", "kind": p["kind"], "brand": p["brand"],
                   "line": p["lineup"], "stage": p["stage"], "type": p["type"]}
        item = up.build_item(product, cand, cand.get("catalog") or {}, today, cand.get("page_title", ""))
        item.update({
            "id": f"{p['kind']}-{cand['sku']}",
            "lineup": p["lineup"],
            "line": p["line"],
            "stage": p["stage"],
            "stage_label": p["stage_label"],
            "type": p["type"],
            "rating": cand.get("rating"),
            "must": cand["must"],
        })
        items.append(item)
    return items, failed


# ------------------------------------------------------------------ main
def main() -> int:
    ap = argparse.ArgumentParser(description="베베프라이스 카테고리 자동 수집")
    ap.add_argument("--kind", choices=["diaper", "formula"], help="한 종류만 수집")
    ap.add_argument("--dry-run", action="store_true", help="파일 저장 없이 결과만 출력")
    ap.add_argument("--no-verify", action="store_true", help="상세 페이지 검증 생략")
    ap.add_argument("--delay", type=float, default=1.1, help="요청 간 대기(초)")
    ap.add_argument("--max-per-kind", type=int, default=110, help="종류별 최대 상품 수(인기·판매처 수 기준)")
    ap.add_argument("--save-listings", action="store_true", help="수집한 목록을 tmp/에 저장(파싱 튜닝용)")
    ap.add_argument("--use-listings", action="store_true", help="tmp/에 저장된 목록 재사용")
    ap.add_argument("--show", action="store_true", help="선택된 상품 목록 출력")
    args = ap.parse_args()

    kinds = [args.kind] if args.kind else ["diaper", "formula"]
    started = time.time()

    cache = {k: ROOT / "tmp" / f"listings_{k}.json" for k in kinds}
    if args.use_listings and all(p.exists() for p in cache.values()):
        found, brand_map, stats = {}, {}, {"pages": 0, "queries": 0}
        for k, path in cache.items():
            blob = json.loads(path.read_text(encoding="utf-8"))
            found[k] = blob["items"]
            brand_map[k] = blob["brands"]
        print("=== 1) 저장된 목록 재사용 ===")
    else:
        print("=== 1) 카테고리·브랜드 목록 수집 ===")
        found, brand_map, stats = collect(kinds, args.delay)
        if args.save_listings:
            for k in kinds:
                cache[k].parent.mkdir(exist_ok=True)
                cache[k].write_text(json.dumps({"brands": brand_map[k], "items": found[k]}, ensure_ascii=False), encoding="utf-8")

    print("\n=== 2) 상품명 파싱·단가 계산 ===")
    now = dt.datetime.now(dt.timezone(dt.timedelta(hours=9)))
    today = now.strftime("%Y-%m-%d")
    all_items: list[dict] = []
    all_failed: list[dict] = []
    for kind in kinds:
        brands = brand_map.get(kind) or []
        if not brands:
            brands = category_brands(up.fetch(LIST_URL.format(cat=CATEGORIES[kind][0])))
        groups = group_candidates(kind, found[kind], brands)
        total_groups = len(groups)
        groups = select_groups(groups, args.max_per_kind, 1 if kind == "formula" else 5, KEY_LINEUPS.get(kind))
        print(f"· {kind}: 후보 {len(found[kind])}개 → 상품 조합 {total_groups}개 중 {len(groups)}개 수집")
        items, failed = choose_and_verify(kind, groups, args.delay, not args.no_verify, today)
        print(f"  → 살아있는 상품 {len(items)}개 · 실패 {len(failed)}건")
        all_items += items
        all_failed += failed
        time.sleep(args.delay)

    all_items.sort(key=lambda i: (0 if i["kind"] == "diaper" else 1, i["brand"], i["lineup"], i["stage"]))
    diapers = [i for i in all_items if i["kind"] == "diaper"]
    formulas = [i for i in all_items if i["kind"] == "formula"]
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
        "items": all_items,
        "errors": all_failed,
        "stats": stats,
        "duration_sec": round(time.time() - started, 1),
    }

    print(f"\n=== 결과: 기저귀 {len(diapers)}종 · 분유 {len(formulas)}종 · 총 {len(all_items)}종 "
          f"({payload['duration_sec']}초) ===")
    brands_by_kind = {k: sorted({i["brand"] for i in all_items if i["kind"] == k}) for k in ("diaper", "formula")}
    for k, v in brands_by_kind.items():
        print(f"- {k} 브랜드 {len(v)}개: {', '.join(v)}")
    if all_failed:
        print(f"- 실패·제외 {len(all_failed)}건")

    if args.show or args.dry_run:
        for it in all_items:
            print(f"  {it['kind'][0].upper()} {it['brand']} · {it['lineup']} · {it['stage_label']}"
                  f" {'· ' + it['type'] if it.get('type') else ''} | {it['pack_label']} | {it['total_price']:,}원"
                  f" | {it['unit_price']:,.0f}원/{'100g' if it['kind'] == 'formula' else '장'} | {it.get('offer_count')}곳")

    if args.dry_run:
        print("(dry-run: 파일을 쓰지 않았습니다)")
        return 0

    DATA_PATH.parent.mkdir(parents=True, exist_ok=True)
    DATA_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # products.json(링크 검증·단건 갱신용 색인)과 정적 산출물을 함께 갱신한다.
    try:
        import importlib.util
        spec = importlib.util.spec_from_file_location("gen_products", ROOT / "config" / "gen_products.py")
        gen = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(gen)
        gen.build()
    except Exception as exc:  # noqa: BLE001
        print(f"! products.json 갱신 실패: {exc}", file=sys.stderr)
    try:
        import build_static
        built = build_static.build()
        print(f"정적 산출물 갱신: index.html JSON-LD·요약 표, llms.txt ({built['updated_at']})")
    except Exception as exc:  # noqa: BLE001
        print(f"! 정적 산출물 갱신 실패: {exc}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
