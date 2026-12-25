#!/usr/bin/env python3
"""베베프라이스 - 네이버 쇼핑 검색 기반 기저귀·물티슈·분유 최저가 수집기.

2026-12-25 전환: 에누리(price.enuri.com)·다나와가 이 서버(해외 데이터센터 IP)에서
HTTP 403(Akamai)으로 막혀, 공개 모바일 통합검색(m.search.naver.com) 페이지 안에
임베드된 '쇼핑' 결과(JSON 상태)를 읽어 최저가를 수집한다.

수집 경로
  1) 브랜드 검색어(하기스·팸퍼스·압타밀·베베숲 …)와 브랜드+라인업 검색어를 병렬로 조회
  2) 각 검색 결과 페이지의 `naver.search.ext.newshopping["shopping"]._INITIAL_STATE`
     안 pagedSlot[].slots[].data 에서 상품 카드(최대 80개/검색어)를 꺼낸다
  3) 카드 종류
     - CATALOG_CARD : 네이버 가격비교 상품(규격별 옵션 lowestPrice 포함)
     - ORGANIC_CARD / AD_CARD : 판매처(쿠팡·G마켓·스마트스토어 등) 상품 링크
  4) 상품명에서 브랜드·라인업·단계·타입·총 매수(g)를 파싱해 단가를 계산하고,
     (브랜드, 라인업, 단계, 타입) 그룹마다 가장 싼 단가를 고른다.

안전장치
  - 같은 판매처·같은 가격이 서로 다른 규격 상품 3개 이상에 반복되면 옵션가 오염으로 보고 제외
  - "3/4/6캔", "1~4단계", "2팩 120매" 처럼 총량을 알 수 없는 표기는 제외
  - 분유는 라인업 중앙값의 0.62배 미만 단가는 옵션 매칭 오류로 보고 제외
  - 수동 제휴 상품(config/connect_links.json, 페넬로페 커넥트)과 같은 그룹은 자동 수집에서 제외해
    중복 없이 1개만 남긴다(병합은 build_static.merge_curated_items 가 보존)

    python3 collect_naver.py                 # 전체 수집 + 정적 산출물 갱신
    python3 collect_naver.py --kind formula   # 분유만
    python3 collect_naver.py --dry-run        # 파일 저장 없이 결과만
    python3 collect_naver.py --use-cache      # 직전 tmp/naver_raw_*.json 재사용(파싱 점검용)
"""
from __future__ import annotations

import argparse
import collections
import concurrent.futures
import datetime as dt
import html as html_lib
import io
import json
import random
import re
import statistics
import sys
import threading
import time
import urllib.parse
from pathlib import Path

import requests
from PIL import Image

ROOT = Path(__file__).resolve().parent
DATA_PATH = ROOT / "data" / "prices.json"
IMG_DIR = ROOT / "img"
CONNECT_PATH = ROOT / "config" / "connect_links.json"
TMP_DIR = ROOT / "tmp"

sys.path.insert(0, str(ROOT))
import update_prices as up  # noqa: E402  (단가 범위·문자열 정규화 재사용)
import collect_catalog as CC  # noqa: E402  (라인업 키워드·제외 토큰 재사용)

SEARCH_URL = "https://m.search.naver.com/search.naver?query={q}"
CATALOG_URL = "https://search.shopping.naver.com/catalog/{mid}"
SOURCE = {
    "name": "네이버 쇼핑",
    "url": "https://search.shopping.naver.com",
    "method": "네이버 모바일 통합검색 쇼핑 결과(가격비교·판매처 최저가)를 수집·검증해 단가로 환산",
}

UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1"
)
HEADERS = {
    "User-Agent": UA,
    "Accept-Language": "ko-KR,ko;q=0.9",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
}

# ---------------------------------------------------------------- 브랜드 목록
# 2026-12-25 기준 data/prices.json(에누리 273종)의 브랜드 + 물티슈 고정 목록
BRANDS = {
    "diaper": [
        "OLOLA", "그린핑거", "나비잠", "네띠", "네추럴블라썸", "대디베이비", "데이데이비쥬", "라이프앤네이처",
        "로맘스", "리베로", "마미포코", "메이바이", "모모래빗", "몰텍스", "무미", "밤보", "밤보네이처",
        "베베몬", "베피스", "보솜이", "비니베베", "슈베스", "에코센", "엘프레리", "오로라", "카이야",
        "코디", "쿠잉", "킨도", "팸퍼스", "페넬로페", "포그니", "폴맘", "하기스", "하이디", "한예지",
        "해피블라썸",
    ],
    "wipes": [
        "궁중비책", "그린핑거", "깨끗한나라", "네이처러브메레", "네츄럴오가닉", "노브랜드", "누누베베", "동성",
        "땡큐", "리베로", "리벤스", "마더케이", "마미포코", "모나리자", "몰텍스", "미엘", "방그레",
        "베베드피노", "베베숲", "베베앙", "베피스", "보솜이", "브라운", "비브 어반네이처", "순둥이",
        "순수나라", "숨", "아기숲", "아망떼", "아이러브베베", "아토마일드", "앙블랑", "엘프레리",
        "잘풀리는집", "제이웨이브", "코디", "크리넥스", "킨도", "페넬로페", "하기스",
    ],
    "formula": [
        "Oli", "남양유업", "노발락", "뉴오리진", "뉴트리시아", "더에이투밀크", "뢰벤짠", "루트비", "매일유업",
        "메이지유업", "법스", "벨라미스오가닉", "씨밀락", "아이배냇", "아이엠뉴질랜드", "압타밀", "엔파밀",
        "와이어스", "와코도", "일동후디스", "카브리타", "캐리캐어", "파스퇴르", "퓨어랜드", "홀레", "힙",
    ],
}

# 브랜드 단독 검색어가 쇼핑 결과를 내지 않거나(제조사명 검색) 결과가 빈약한 브랜드의 보강 검색어
EXTRA_QUERIES = {
    "diaper": ["기저귀 신생아", "기저귀 밴드형", "기저귀 팬티형"],
    "wipes": ["아기 물티슈 캡형", "아기 물티슈 리필형", "신생아 물티슈"],
    "formula": [
        "매일유업 앱솔루트", "매일유업 앱솔루트 명작", "남양유업 아기사랑", "남양유업 임페리얼",
        "남양유업 임페리얼드림XO", "뉴오리진 분유", "루트비 분유", "캐리캐어 분유", "일동후디스 산양",
        "압타밀 프로푸트라", "압타밀 프로누트라", "노발락 골드", "힙 콤비오틱", "홀레 분유", "카브리타 산양유",
        "파스퇴르 위드맘", "아이엠마더 분유", "임페리얼 드림 XO", "앱솔루트 명작", "특수분유",
    ],
}

BRAND_ALIASES = {
    "NABIZAM": "나비잠",
    "퓨어락": "퓨어랜드",
    "Oli6": "Oli",
    "올리식스": "Oli",
}

KIND_KO = {"diaper": "기저귀", "formula": "분유", "wipes": "물티슈"}

# 라인업으로 쓰지 않는 홍보성 단어(이 단어가 들어간 조각은 버린다)
JUNK = re.compile(
    r"(무배|특가|세일|할인|쿠폰|사은품|증정|출고|발송|도착|제조|상품|모음|기획|세트|랜덤|정품|공식|당일|"
    r"최신|행사|단독|베스트|인기|한정|직구|병행|수입|적립|후기|리뷰|무료|체험|샘플|공병|박스|최대|최저|가격|원)",
    re.I,
)
NOISE_TOK = re.compile(
    r"^(?:NEW|리뉴얼|무배|특가|비밀특가|정품|공식|당일|무료|최신|행사|기획|단독|단독상품|베스트|인기|"
    r"한정|국내|해외|직구|병행|수입|초특가|[A-Z]?특가|\d{4}|\d{2}년|\d+월|\d+개월|\d+박스|\d+팩|\d+매|"
    r"\d+개|\d+g|\d+kg|\d+ml)$",
    re.I,
)
STOP_PARTS = (
    "기저귀", "분유", "물티슈", "티슈", "밴드", "팬티", "팬츠", "일자형", "공용", "남아", "여아",
    "단계", "매", "팩", "박스", "개입", "개월", "대형", "중형", "소형", "특대형", "점보", "신생아",
    "프레", "아기",
)
MEASURE = re.compile(r"^\d+(?:\.\d+)?\s*(?:매|장|팩|개|캔|박스|통|g|kg|ml|l)$", re.I)

KST = dt.timezone(dt.timedelta(hours=9))
_TLS = threading.local()


def _session() -> requests.Session:
    s = getattr(_TLS, "session", None)
    if s is None:
        s = _TLS.session = requests.Session()
        s.headers.update(HEADERS)
    return s


def fetch_search(query: str, tries: int = 3, timeout: int = 25) -> str:
    last = ""
    for attempt in range(1, tries + 1):
        try:
            res = _session().get(SEARCH_URL.format(q=urllib.parse.quote(query)), timeout=timeout)
            if res.status_code == 200 and len(res.text) > 50000:
                return res.text
            last = f"HTTP {res.status_code} ({len(res.text)}B)"
        except Exception as exc:  # noqa: BLE001 - 네트워크 오류는 재시도
            last = f"{type(exc).__name__}: {exc}"
        if attempt < tries:
            time.sleep(1.2 * attempt)
    raise RuntimeError(last or "fetch failed")


# ---------------------------------------------------------------- 카드 추출
def extract_cards(page: str) -> list[dict]:
    """검색 결과 페이지의 임베디드 상태에서 쇼핑 상품 카드만 꺼낸다."""
    m = re.search(r'naver\.search\.ext\.newshopping\["shopping"\]\._INITIAL_STATE=(\{.*?\});?\s*\n', page, re.S)
    if not m:
        return []
    try:
        state = json.loads(m.group(1))
    except json.JSONDecodeError:
        return []
    out = []
    for pg in state.get("initProps", {}).get("pagedSlot", []):
        for slot in pg.get("slots", []):
            data = slot.get("data") or {}
            if "productName" in data and data.get("nvMid"):
                out.append(data)
    return out


def compact_card(p: dict) -> dict:
    extra = p.get("shoppingExtraInfo") or {}
    sub = extra.get("subInfo") or {}
    opts = []
    for o in sub.get("purchaseOptions") or []:
        try:
            lowest = int(o.get("lowestPrice") or 0)
        except (TypeError, ValueError):
            lowest = 0
        opts.append({"name": o.get("name") or "", "lowest": lowest, "per": o.get("perPrice"), "unit": o.get("perPriceUnit")})
    name = html_lib.unescape(re.sub(r"<[^>]+>", "", p.get("productName", ""))).strip()
    name = re.sub(r"\s+", " ", name)
    return {
        "nvMid": str(p.get("nvMid")),
        "name": name,
        "price": int(p.get("discountedSalePrice") or p.get("salePrice") or 0),
        "mallName": p.get("mallName") or "",
        "cardType": p.get("cardType") or "",
        "url": (p.get("productUrl") or {}).get("pcUrl") or "",
        "murl": (p.get("productUrl") or {}).get("mobileUrl") or "",
        "image": ((p.get("images") or [{}])[0] or {}).get("imageUrl", ""),
        "deliveryFee": (p.get("productDeliveryInfo") or {}).get("deliveryFee") or 0,
        "review": p.get("totalReviewCount") or 0,
        "rating": p.get("averageReviewScore") or None,
        "oversea": bool(p.get("isOverseaProduct")),
        "rank": p.get("rank"),
        "opts": opts,
    }


# ---------------------------------------------------------------- 총 매수·중량 파싱
def _sheet_pack_pair(s: str):
    """(매수, 팩 수) 조합을 찾는다. 24매x6팩 · 24매 6팩 · 6팩x24매 · 24매[6팩] 형태."""
    m = re.search(r"(\d+)\s*(?:매|장)\s*[xX×*]\s*(\d+)\s*(?:팩|개|박스|포|봉|입)", s)
    if m:
        return int(m.group(1)), int(m.group(2))
    m = re.search(r"(\d+)\s*(?:팩|개|박스|포|봉|입)\s*[xX×*]\s*(\d+)\s*(?:매|장)", s)
    if m:
        return int(m.group(2)), int(m.group(1))
    m = re.search(r"(\d+)\s*(?:매|장)\s*\(?\s*(\d+)\s*(?:팩|개|박스|봉)\s*\)?", s)
    if m:
        return int(m.group(1)), int(m.group(2))
    return None


def _pack_label(sheets: int, packs: int) -> str:
    return f"{sheets}매 × {packs}팩" if packs > 1 else f"{sheets}매"


def parse_pack_naver(kind: str, name: str) -> tuple[int | None, str]:
    if kind == "diaper":
        return _pack_diaper(name)
    if kind == "wipes":
        return _pack_wipes(name)
    return _pack_formula(name)


def _pack_diaper(name: str):
    s = name
    m = re.search(r"총\s*(\d+)\s*(?:매|장|개입)", s)
    if m:
        total = int(m.group(1))
        if 10 <= total <= 600:
            return total, f"{total}매"
        return None, ""
    pair = _sheet_pack_pair(s)
    if pair:
        sheets, packs = pair
        total = sheets * packs
        if not (10 <= total <= 600):
            return None, ""
        return total, _pack_label(sheets, packs)
    # "1팩(18매)" 처럼 팩 수가 1일 때만 뒤의 매수를 총 매수로 본다.
    # "2팩 120매" 처럼 팩이 여러 개면 총 매수인지 팩당 매수인지 알 수 없어 제외한다.
    m = re.search(r"(?<!\d)1\s*(?:팩|박스|봉)\s*\(?\s*(\d+)\s*(?:매|장)\s*\)?", s)
    if m:
        total = int(m.group(1))
        if 10 <= total <= 600:
            return total, f"{total}매"
        return None, ""
    vals = sorted(set(int(x) for x in re.findall(r"(\d+)\s*(?:매|장)(?![a-zA-Z가-힣])", s)))
    if len(vals) == 1 and 10 <= vals[0] <= 600:
        return vals[0], f"{vals[0]}매"
    return None, ""


def _pack_wipes(name: str):
    s = name
    m = re.search(r"총\s*(\d+)\s*(?:매|장)", s)
    if m:
        total = int(m.group(1))
        if 10 <= total <= 6000:
            return total, f"{total}매"
        return None, ""
    pair = _sheet_pack_pair(s)
    if pair:
        sheets, packs = pair
        total = sheets * packs
        if 10 <= total <= 6000:
            return total, _pack_label(sheets, packs)
        return None, ""
    # "10팩+10팩" 합산 표기
    m = re.search(r"(\d+)\s*팩\s*\+\s*(\d+)\s*팩", s)
    per = re.search(r"(\d+)\s*(?:매|장)", s)
    if m and per:
        sheets, packs = int(per.group(1)), int(m.group(1)) + int(m.group(2))
        total = sheets * packs
        if 10 <= total <= 6000:
            return total, _pack_label(sheets, packs)
        return None, ""
    per = re.search(r"(\d+)\s*(?:매|장)", s)
    if per:
        sheets = int(per.group(1))
        packs = 1
        pk = re.search(r"(\d+)\s*(?:팩|개입|개|박스)(?![a-zA-Z가-힣])", s)
        if pk:
            packs = int(pk.group(1))
        else:
            tail = re.search(r"[xX×*]\s*(\d+)\s*$", s)
            if tail:
                packs = int(tail.group(1))
        total = sheets * packs
        if 10 <= total <= 6000:
            return total, _pack_label(sheets, packs)
    return None, ""


def _pack_formula(name: str):
    s = name
    # "3/4/6캔" 같은 다중 옵션 표기는 어느 옵션 가격인지 알 수 없어 제외
    if re.search(r"\d+\s*/\s*\d+\s*(?:/\s*\d+\s*)*(?:캔|개|팩|통)", s):
        return None, ""
    weights = list(re.finditer(r"(\d+(?:\.\d+)?)\s*(kg|g)(?![a-zA-Z])", s, re.I))
    if not weights:
        return None, ""
    wvals = {int(round(float(m.group(1)) * (1000 if m.group(2).lower() == "kg" else 1))) for m in weights}
    if len(wvals) != 1:  # 800g/900g 처럼 중량이 섞여 있으면 모호 → 제외
        return None, ""
    base = wvals.pop()
    if base < 300:
        return None, ""
    mult = 1
    m = re.search(r"총\s*(\d+)\s*(?:캔|개|팩|통|박스)", s)
    if m:
        mult = int(m.group(1))
    else:
        m = re.search(r"[xX×*]\s*(\d+)\s*(?:캔|개|팩|통|박스)?(?![a-zA-Z가-힣])", s)
        if m:
            mult = int(m.group(1))
        else:
            m = re.search(r"(\d+)\s*(?:캔|팩|통|박스|개(?![월입]))(?![a-zA-Z가-힣])", s)
            if m:
                mult = int(m.group(1))
            else:
                # 중량 앞에 개수가 오는 표기: "6개  800g"
                m = re.search(r"(\d+)\s*(?:캔|개|팩|통)\s*,?\s*(?:\d+(?:\.\d+)?\s*(?:g|kg))", s, re.I)
                if m:
                    mult = int(m.group(1))
    total = base * mult
    if not (300 <= total <= 12000):
        return None, ""
    if mult > 1:
        return total, f"{base}g × {mult}"
    return total, f"{base}g"


def formula_unit_grams(name: str) -> int | None:
    """분유 상품명의 1캔 중량(g). 중량 표기가 하나뿐일 때만 값을 돌려준다."""
    w = {int(round(float(m.group(1)) * (1000 if m.group(2).lower() == "kg" else 1)))
         for m in re.finditer(r"(\d+(?:\.\d+)?)\s*(kg|g)(?![a-zA-Z])", name, re.I)}
    return w.pop() if len(w) == 1 else None


# ---------------------------------------------------------------- 브랜드·라인업
def norm(text: str) -> str:
    return re.sub(r"\s+", "", text).lower()


def find_brand_naver(name: str, brands: list[str]) -> str | None:
    head_n = norm(name)[:30]
    for alias, real in BRAND_ALIASES.items():
        if norm(alias) in head_n:
            return real
    nn = norm(name)
    for b in sorted(brands, key=len, reverse=True):
        nb = norm(b)
        if not nb:
            continue
        if len(nb) <= 2:
            # 짧은 브랜드(예: '숨')는 앞쪽 토큰 경계에서만 인정한다
            if re.search(r"(^|[\s\[\(/·,:])" + re.escape(b) + r"($|[\s\]\)/·,:0-9])", name[:20]):
                return b
            continue
        idx = nn.find(nb)
        if 0 <= idx <= 24:  # 제품명 뒤쪽의 우연한 일치(예: '통잠 기저귀 속 …')는 제외
            return b
    return None


def load_vocab() -> dict[tuple[str, str], set[str]]:
    """직전 data/prices.json 의 (종류, 브랜드)별 라인업 표기를 라인업 사전으로 쓴다."""
    vocab: dict[tuple[str, str], set[str]] = collections.defaultdict(set)
    if DATA_PATH.exists():
        try:
            data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            data = {}
        for i in data.get("items", []):
            lu = (i.get("lineup") or "").strip()
            if lu and lu != "기본":
                vocab[(i["kind"], i["brand"])].add(lu)
    # 주요 라인업 키워드는 사전이 비어 있어도 잡히도록 보강
    for kind, kws in CC.KEY_LINEUPS.items():
        for kw in kws:
            for b in BRANDS.get(kind, []):
                pass  # 브랜드 매핑이 모호해 자동 추가는 하지 않는다
    return vocab


def find_lineup(name: str, kind: str, brand: str, vocab: dict) -> str:
    nn = norm(name)
    cands = sorted(
        ((len(norm(lu)), lu) for lu in vocab.get((kind, brand), ()) if len(norm(lu)) >= 3 and norm(lu) in nn),
        reverse=True,
    )
    if cands:
        return cands[0][1]
    return _fallback_lineup(name, brand)


def _is_stop(tok: str) -> bool:
    if MEASURE.match(tok):
        return True
    if re.search(r"\d", tok) and re.search(r"(매|팩|개|캔|박스|단계|kg|g|ml|%)", tok):
        return True
    return any(s in tok for s in STOP_PARTS)


def _fallback_lineup(name: str, brand: str) -> str:
    """브랜드 뒤 첫 1~2 단어를 라인업으로 쓴다(사전에 없는 신상품 라인업)."""
    toks = name.split()
    nb = norm(brand)
    for i, t in enumerate(toks):
        if nb in norm(t):
            flat = re.sub(r"\s+", "", t)
            pos = flat.lower().find(nb)
            tail = flat[pos + len(nb):] if pos >= 0 else ""
            tail = tail.strip("·,/[]()")
            out: list[str] = []
            if tail and len(tail) >= 2 and not _is_stop(tail) and not NOISE_TOK.match(tail) and not JUNK.search(tail):
                out.append(tail)
            for u in toks[i + 1:]:
                u = u.strip("·,/[]()")
                if not u or len(u) < 2:
                    continue
                if NOISE_TOK.match(u) or JUNK.search(u):
                    continue
                if _is_stop(u):
                    if out:
                        break
                    continue
                if norm(u) == nb:
                    continue
                out.append(u)
                if len(out) >= 2:
                    break
            return " ".join(out) if out else "기본"
    return "기본"


# ---------------------------------------------------------------- 카드 → 후보
def kind_matches(kind: str, name: str) -> bool:
    low = name.lower()
    ex = CC.EXCLUDE if kind != "wipes" else CC.WIPES_EXCLUDE
    if any(x.lower() in low for x in ex):
        return False
    if kind == "diaper":
        return bool(re.search(r"기저귀|밴드|팬티|팬츠|일자형", name))
    if kind == "wipes":
        return bool(re.search(r"물티슈|아기티슈|티슈", name))
    return bool(re.search(r"분유|포뮬러|포뮬라|밀크|산양|킨더밀쉬|프레|신생아|100일", name))


def card_to_candidates(kind: str, c: dict, vocab: dict, brands: list[str]) -> list[dict]:
    """카드 1개 → 후보 0~N개(카드 자체 + 가격비교 옵션별 규격)."""
    name = c["name"]
    if not name or c["price"] <= 0:
        return []
    if not kind_matches(kind, name):
        return []
    if re.search(r"\d+\s*[/~-]\s*\d+\s*(?:단계|캔|개)", name):  # 단계·수량 범위 표기
        return []
    if len(set(re.findall(r"(\d+)\s*단계", name))) >= 2:  # "1단계 2단계 3단계" 모음 상품 → 어느 단계인지 모호
        return []
    brand = find_brand_naver(name, brands)
    if not brand:
        return []
    stage, stage_label = CC.parse_stage(name)
    if kind == "diaper" and stage is None:
        return []
    base_pack, base_label = parse_pack_naver(kind, name)
    if not base_pack:
        return []
    lineup = find_lineup(name, kind, brand, vocab)
    type_ = None
    if kind == "diaper":
        m = CC.DIAPER_TYPE.search(name)
        if m:
            type_ = {"밴드형": "밴드", "밴드": "밴드", "팬티형": "팬티", "팬티": "팬티", "팬츠": "팬티", "일자형": "일자형"}.get(m.group(1))
    elif kind == "wipes":
        m = CC.WIPE_TYPE.search(name)
        if m:
            type_ = CC.WIPE_TYPE_MAP.get(m.group(1))
    lo, hi = up.UNIT_BOUNDS[kind]
    out: list[dict] = []
    # 판매처 카드에 배송비가 붙어 있으면 실제 결제액(상품가+배송비)으로 단가를 계산한다.
    # (해외직구 상품이 낮은 상품가 + 높은 배송비로 1위를 차지하는 것을 막는다)
    fee = 0 if c.get("cardType") == "CATALOG_CARD" else int(c.get("deliveryFee") or 0)

    def add(pack, label, price, sku, opt_name=None):
        if not pack or price <= 0:
            return
        total = int(price) + fee
        unit = total / pack * (100 if kind == "formula" else 1)
        if not lo <= unit <= hi:
            return
        out.append({
            "name": name, "kind": kind, "brand": brand, "lineup": lineup,
            "stage": stage if stage is not None else -1,
            "stage_label": stage_label or ("" if kind == "wipes" else ("특수" if kind == "formula" else "기타")),
            "type": type_, "pack": pack, "pack_label": label, "unit": round(unit, 1),
            "price": total, "raw_price": int(price), "delivery_fee": fee,
            "sku": sku, "card": c, "option": opt_name,
        })

    # 가격비교(CATALOG) 카드: 옵션별 최저가가 있으면 같은 상품의 다른 규격도 후보로 추가
    if c.get("cardType") == "CATALOG_CARD" and c.get("opts"):
        for o in c["opts"]:
            on = (o.get("name") or "").strip()
            op = int(o.get("lowest") or 0)
            if not op:
                continue
            if kind in ("diaper", "wipes"):
                mm = re.fullmatch(r"(\d{1,3})\s*(?:매|장)", on)
                if mm:
                    pk = int(mm.group(1))
                    sku = c["nvMid"] if pk == base_pack else f"{c['nvMid']}-{pk}"
                    add(pk, f"{pk}매", op, sku, on)
                elif kind == "wipes":
                    # 물티슈 가격비교 옵션은 팩 수("10개", "20개")로 온다 → 매수 × 팩 수
                    mm = re.fullmatch(r"(\d{1,3})\s*(?:개|팩)", on)
                    sm = re.search(r"(\d+)\s*(?:매|장)", name)
                    if mm and sm:
                        sheets, n = int(sm.group(1)), int(mm.group(1))
                        pk = sheets * n
                        sku = c["nvMid"] if pk == base_pack else f"{c['nvMid']}-{n}"
                        add(pk, _pack_label(sheets, n), op, sku, on)
            else:
                mm = re.fullmatch(r"(\d{1,2})\s*(?:개|캔|통|팩)", on)
                unit_g = formula_unit_grams(name)
                if mm and unit_g:
                    n = int(mm.group(1))
                    pack = unit_g * n
                    sku = c["nvMid"] if pack == base_pack else f"{c['nvMid']}-{n}"
                    add(pack, f"{unit_g}g" if n == 1 else f"{unit_g}g × {n}", op, sku, on)
    add(base_pack, base_label, c["price"], c["nvMid"])
    # 같은 규격은 하나만
    seen: set[int] = set()
    uniq: list[dict] = []
    for x in out:
        if x["pack"] in seen:
            continue
        seen.add(x["pack"])
        uniq.append(x)
    return uniq


# ---------------------------------------------------------------- 수집
def build_queries(kind: str, vocab: dict) -> list[str]:
    qs = list(BRANDS.get(kind, []))
    for (k, b), lineups in vocab.items():
        if k != kind:
            continue
        for lu in sorted(lineups):
            qs.append(f"{b} {lu}")
    qs += EXTRA_QUERIES.get(kind, [])
    # 중복 제거(순서 유지)
    return list(dict.fromkeys(q.strip() for q in qs if q.strip()))


def collect_kind(kind: str, queries: list[str], delay: float, workers: int,
                 cache_path: Path | None = None, use_cache: bool = False) -> tuple[list[dict], list[dict], dict]:
    """검색어들을 조회해 카드(중복 nvMid 제거)를 모은다.

    캐시(tmp/naver_raw_<kind>.json)에 있는 검색어는 다시 부르지 않는다. 네이버가
    짧은 시간에 많은 요청을 보내면 HTTP 403을 돌려주므로, 403이면 잠시 쉬었다 다시 시도한다.
    """
    cache: dict[str, list[dict]] = {}
    if cache_path and cache_path.exists():
        # 캐시는 만든 날에만 쓴다. 다음 날 실행하면 새로 조회한다(--use-cache 를 주면 무시).
        mtime = dt.datetime.fromtimestamp(cache_path.stat().st_mtime, KST)
        fresh = mtime.date() == dt.datetime.now(KST).date()
        if fresh or use_cache:
            try:
                cache = json.loads(cache_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                cache = {}
    if not isinstance(cache, dict):
        cache = {}
    todo = [q for q in queries if not isinstance(cache.get(q), list)]
    cards: dict[str, dict] = {}
    for q in queries:
        if isinstance(cache.get(q), list):
            for c in cache[q]:
                cards.setdefault(c["nvMid"], c)
    errors: list[dict] = []
    stats = {"queries": len(queries) - len(todo), "pages": len(queries) - len(todo), "fetched": 0, "failed": 0}
    if not todo:
        return list(cards.values()), errors, stats

    lock = threading.Lock()
    done = [0]

    def task(q: str):
        last = ""
        for attempt in range(1, 5):
            time.sleep(delay * (0.5 + random.random()) * (1 + (attempt - 1)))
            try:
                page = fetch_search(q, tries=1)
                return q, extract_cards(page), ""
            except Exception as exc:  # noqa: BLE001
                last = str(exc)
                if "403" in last:
                    time.sleep(20 * attempt)   # 과도 요청 차단 → 점점 길게 쉰다
                else:
                    time.sleep(2 * attempt)
        return q, None, last

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        futures = [pool.submit(task, q) for q in todo]
        for fut in concurrent.futures.as_completed(futures):
            q, raw_cards, err = fut.result()
            with lock:
                done[0] += 1
                if raw_cards is None:
                    errors.append({"query": q, "reason": err})
                    stats["failed"] += 1
                    print(f"! 검색 '{q}' 실패: {err} ({done[0]}/{len(todo)})", file=sys.stderr, flush=True)
                    continue
                stats["queries"] += 1
                stats["pages"] += 1
                stats["fetched"] += 1
                cache[q] = [compact_card(p) for p in raw_cards]
                for c in cache[q]:
                    cards.setdefault(c["nvMid"], c)
                if cache_path and done[0] % 10 == 0:
                    cache_path.parent.mkdir(parents=True, exist_ok=True)
                    cache_path.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
                if stats["fetched"] % 10 == 0:
                    print(f"  … {kind} {stats['fetched']}/{len(todo)} 검색 완료 (카드 {len(cards)}개)", flush=True)
    if cache_path:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        cache_path.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
    return list(cards.values()), errors, stats


# ---------------------------------------------------------------- 이미지
def cache_image(sku: str, url: str, size: int = 220) -> str:
    """썸네일을 내려받아 img/<sku>.jpg 로 줄여 저장한다(외부 CDN 핫링크 방지)."""
    if not url:
        return ""
    IMG_DIR.mkdir(parents=True, exist_ok=True)
    path = IMG_DIR / f"{sku}.jpg"
    if path.exists() and path.stat().st_size > 800:
        return f"img/{path.name}"
    try:
        res = _session().get(url, timeout=20, headers={"Referer": "https://m.search.naver.com/"})
        if res.status_code != 200 or len(res.content) < 500:
            return ""
        img = Image.open(io.BytesIO(res.content)).convert("RGBA")
        canvas = Image.new("RGB", img.size, "#FFFFFF")
        canvas.paste(img, mask=img.split()[-1])
        canvas.thumbnail((size, size), Image.LANCZOS)
        canvas.save(path, "JPEG", quality=82, optimize=True, progressive=True)
        return f"img/{path.name}"
    except Exception:  # noqa: BLE001 - 썸네일 실패는 카드 플레이스홀더로 대체
        return ""


# ---------------------------------------------------------------- 그룹·선택
def trap_cards(cards: list[dict]) -> set[str]:
    """같은 판매처·같은 가격이 서로 다른 상품 3개 이상에 반복되면 옵션가 오염으로 본다."""
    bucket: dict[tuple[str, int], set[str]] = collections.defaultdict(set)
    for c in cards:
        if c["cardType"] in ("AD_CARD", "ORGANIC_CARD") and c["mallName"] and c["price"] > 0:
            bucket[(c["mallName"], c["price"])].add(c["nvMid"])
    bad: set[str] = set()
    for ids in bucket.values():
        if len(ids) >= 3:
            bad |= ids
    return bad


def curated_groups() -> set[tuple]:
    """수동 보존 제휴 상품(connect_links.json)과 같은 (브랜드, 라인업, 단계, 타입) 그룹."""
    if not CONNECT_PATH.exists():
        return set()
    try:
        items = json.loads(CONNECT_PATH.read_text(encoding="utf-8")).get("items", [])
    except (OSError, json.JSONDecodeError):
        return set()
    out = set()
    for i in items:
        out.add((i.get("kind"), norm(i.get("brand") or ""), norm(i.get("lineup") or i.get("line") or ""),
                 i.get("stage"), i.get("type")))
    return out


def build_groups(kind: str, cards: list[dict], vocab: dict, skip_groups: set[tuple]) -> dict[tuple, list[dict]]:
    brands = BRANDS[kind]
    bad = trap_cards(cards)
    groups: dict[tuple, list[dict]] = collections.defaultdict(list)
    for c in cards:
        if c["nvMid"] in bad:
            continue
        for p in card_to_candidates(kind, c, vocab, brands):
            key = (p["brand"], norm(p["lineup"]), p["stage"], p["type"])
            if (kind, key[0], key[1], key[2], key[3]) in skip_groups:
                continue
            p["score"] = c.get("review") or 0
            p["offer_count"] = 0
            groups[key].append(p)
    for key in groups:
        groups[key].sort(key=lambda x: (x["unit"], -x["score"]))
    return groups


def select_groups(groups: dict[tuple, list[dict]], limit: int, guarantee_min_reviews: int = 5,
                  key_lineups: list[str] | None = None) -> dict[tuple, list[dict]]:
    """주요 라인업·브랜드 대표를 보장하고, 나머지는 리뷰 수(인기) 순으로 채운다."""
    if not limit or len(groups) <= limit:
        return groups
    score = {k: max(c["score"] for c in v) for k, v in groups.items()}

    key_stage: dict[tuple, tuple] = {}
    for k in groups:
        stage_label = groups[k][0].get("stage_label", "")
        name = up.normalize(f"{k[0]} {k[1]} {stage_label}")
        if key_lineups and any(up.normalize(kw) in name for kw in key_lineups):
            lk = (k[0], k[1], k[2])
            if lk not in key_stage or score[k] > score[key_stage[lk]]:
                key_stage[lk] = k
    key_once: dict[tuple, tuple] = {}
    for lk, k in key_stage.items():
        kk = (k[0], k[1])
        if kk not in key_once or score[k] > score[key_once[kk]]:
            key_once[kk] = k
    brand_pick: dict[str, tuple] = {}
    for k in groups:
        if score[k] < guarantee_min_reviews:
            continue
        b = k[0]
        if b not in brand_pick or score[k] > score[brand_pick[b]]:
            brand_pick[b] = k

    chosen: dict[tuple, list[dict]] = {}
    key_cap = max(int(limit * 0.6), 1)
    brand_cap = max(int(limit * 0.9), 1)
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


def _lineup_medians(kind: str, groups: dict[tuple, list[dict]]) -> dict[tuple, float]:
    """분유: (브랜드, 라인업)별 대표 단가의 중앙값 — 옵션 매칭 오류를 거르는 기준."""
    medians: dict[tuple, float] = {}
    if kind != "formula":
        return medians
    tmp: dict[tuple, list[float]] = {}
    for key, cands in groups.items():
        tmp.setdefault((key[0], key[1]), []).append(cands[0]["unit"])
    for k, units in tmp.items():
        if len(units) >= 2:
            medians[k] = statistics.median(units)
    return medians


def pick_candidates(kind: str, groups: dict[tuple, list[dict]],
                    chosen: dict[tuple, list[dict]] | None = None,
                    limit: int | None = None) -> tuple[list[tuple[tuple, dict]], list[dict]]:
    """그룹마다 최저 단가 후보를 고른다.

    chosen(select_groups 결과)을 먼저 보고, 같은 (브랜드·단계·타입·규격·가격) 상품이
    라인업 표기만 다르게 중복되면 한 번만 담는다. 자리가 남으면 나머지 그룹에서 점수순으로 채운다.
    """
    failed: list[dict] = []
    medians = _lineup_medians(kind, groups)

    def best(key, cands):
        ordered = cands
        median = medians.get((key[0], key[1])) if kind == "formula" else None
        if median:
            floor = median * up.OUTLIER_RATIO
            ordered = [c for c in cands if c["unit"] >= floor]
            if not ordered:
                failed.append({"id": f"{kind}:{key[0]}:{key[1]}:{key[2]}",
                               "reason": f"가격 이상치 의심(라인업 중앙값 {median:,.0f} 대비 {cands[0]['unit']:,.0f})"})
                return None
        return ordered[0]

    first = list((chosen or groups).items())
    rest = [(k, v) for k, v in groups.items() if k not in (chosen or {})]
    rest.sort(key=lambda kv: -max(c["score"] for c in kv[1]))
    picked: list[tuple[tuple, dict]] = []
    seen: set[tuple] = set()
    for key, cands in first + rest:
        if limit and len(picked) >= limit:
            break
        cand = best(key, cands)
        if cand is None:
            continue
        sig = (cand["brand"], cand["stage"], cand["type"], cand["pack"], cand["price"])
        if sig in seen:
            continue
        seen.add(sig)
        picked.append((key, cand))
    return picked, failed


def make_title(kind: str, cand: dict) -> str:
    lu = "" if cand["lineup"] == "기본" else cand["lineup"]
    parts = [cand["brand"], lu]
    if kind == "diaper":
        parts += [cand.get("type") or "", cand["stage_label"] if cand["stage_label"] not in ("기타",) else ""]
    elif kind == "formula":
        parts += [cand["stage_label"] if cand["stage_label"] != "특수" else "특수분유"]
    else:
        parts += [cand.get("type") or "", "물티슈"]
    return re.sub(r"\s+", " ", " ".join(p for p in parts if p)).strip()


def must_tokens(cand: dict) -> list[str]:
    toks = [cand["brand"]]
    for w in re.split(r"\s+", cand["lineup"]):
        if len(w) >= 2 and w not in ("기본", "분유", "기저귀", "물티슈"):
            toks.append(w)
    if cand["stage_label"] and cand["stage_label"] not in ("기타", "특수"):
        toks.append(cand["stage_label"])
    if cand.get("type"):
        toks.append(cand["type"])
    out: list[str] = []
    for t in toks:
        if t and t not in out:
            out.append(t)
    return out


def build_item(kind: str, cand: dict, today: str) -> dict:
    c = cand["card"]
    is_catalog = c.get("cardType") == "CATALOG_CARD"
    if is_catalog:
        url = CATALOG_URL.format(mid=c["nvMid"])
        seller = "네이버 최저가"
        delivery = "배송비 판매처별 상이"
    else:
        url = c.get("url") or c.get("murl") or CATALOG_URL.format(mid=c["nvMid"])
        seller = c.get("mallName") or "판매처"
        fee = int(cand.get("delivery_fee") or 0)
        delivery = "무료배송" if fee == 0 else f"배송비 {fee:,}원 포함"
    stage = cand["stage"]
    return {
        "id": f"{kind}-{cand['sku']}",
        "kind": kind,
        "brand": cand["brand"],
        "lineup": cand["lineup"],
        "line": cand["lineup"],
        "stage": stage,
        "stage_label": cand["stage_label"],
        "type": cand.get("type"),
        "title": make_title(kind, cand),
        "page_title": cand["name"],
        "image": cand.get("image_local") or "",
        "image_source": c.get("image") or "",
        "pack_count": cand["pack"],
        "pack_label": cand["pack_label"],
        "unit_price": cand["unit"],
        "total_price": cand["price"],
        "seller": seller,
        "delivery": delivery,
        "offer_count": 0,
        "description": " / ".join(p for p in (KIND_KO[kind], cand["stage_label"], cand.get("type") or "", cand["pack_label"]) if p),
        "sku": cand["sku"],
        "source_url": url,
        "link_verified": True,  # 네이버 쇼핑 검색 결과에 실시간으로 노출된 상품 링크
        "partner_url": None,
        "coupang_url": up.coupang_search_url(
            {"kind": kind, "brand": cand["brand"], "line": cand["lineup"], "stage": stage, "type": cand.get("type") or ""},
            cand["name"],
        ),
        "checked_at": today,
        "stale": False,
        "stage_display": CC.stage_display(stage, cand["stage_label"]),
        "rating": (round(c["rating"], 2) if c.get("rating") else None),
        "must": must_tokens(cand),
    }


# ---------------------------------------------------------------- main
def main() -> int:
    ap = argparse.ArgumentParser(description="베베프라이스 네이버 쇼핑 최저가 수집")
    ap.add_argument("--kind", choices=["diaper", "formula", "wipes"], help="한 종류만 수집")
    ap.add_argument("--dry-run", action="store_true", help="파일 저장 없이 결과만 출력")
    ap.add_argument("--delay", type=float, default=0.3, help="스레드별 요청 간 대기(초)")
    ap.add_argument("--workers", type=int, default=4, help="병렬 스레드 수")
    ap.add_argument("--max-per-kind", type=int, default=110, help="기저귀·분유 최대 상품 수")
    ap.add_argument("--wipes-max", type=int, default=60, help="물티슈 최대 상품 수")
    ap.add_argument("--use-cache", action="store_true", help="tmp/naver_raw_<kind>.json 재사용")
    ap.add_argument("--show", action="store_true", help="선택된 상품 목록 출력")
    args = ap.parse_args()

    kinds = [args.kind] if args.kind else ["diaper", "wipes", "formula"]
    started = time.time()
    now = dt.datetime.now(dt.timezone(dt.timedelta(hours=9)))
    today = now.strftime("%Y-%m-%d")
    vocab = load_vocab()
    skip = curated_groups()

    all_items: list[dict] = []
    all_failed: list[dict] = []
    all_errors: list[dict] = []
    stats = {"queries": 0, "pages": 0}

    for kind in kinds:
        queries = build_queries(kind, vocab)
        cache_path = TMP_DIR / f"naver_raw_{kind}.json"
        print(f"=== {kind}: 검색어 {len(queries)}개 ===", flush=True)
        cards, errs, st = collect_kind(kind, queries, args.delay, args.workers, cache_path, args.use_cache)
        stats["queries"] += st.get("queries", 0)
        stats["pages"] += st.get("pages", 0)
        all_errors += errs
        print(f"  카드 {len(cards)}개(중복 제거) · 검색 {st.get('queries', 0)}회 · 실패 {len(errs)} · {time.time()-started:.0f}초", flush=True)

        groups = build_groups(kind, cards, vocab, skip)
        limit = args.wipes_max if kind == "wipes" else args.max_per_kind
        floor = 1 if kind == "formula" else (3 if kind == "wipes" else 5)
        total_groups = len(groups)
        chosen = select_groups(groups, limit, floor, CC.KEY_LINEUPS.get(kind))
        picked, failed = pick_candidates(kind, groups, chosen, limit)
        all_failed += failed

        # 썸네일 내려받기(병렬)
        def thumb(pair):
            key, cand = pair
            if cand["sku"] == cand["card"]["nvMid"] or not cand.get("image_local"):
                cand["image_local"] = cache_image(cand["sku"], cand["card"].get("image") or "")
            return cand
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            list(pool.map(thumb, picked))

        items = [build_item(kind, cand, today) for _, cand in picked]
        items.sort(key=lambda x: x["unit_price"])
        print(f"  후보 그룹 {total_groups}개 → 선택 {len(items)}종 · 이상치 제외 {len(failed)}건")
        all_items += items

    if args.kind and DATA_PATH.exists():
        try:
            prev = json.loads(DATA_PATH.read_text(encoding="utf-8"))
            keep = [i for i in prev.get("items", []) if i["kind"] != args.kind]
            if keep:
                all_items += keep
                print(f"· 기존 {len(keep)}종(다른 카테고리) 유지")
        except (OSError, json.JSONDecodeError):
            pass

    order = {"diaper": 0, "wipes": 1, "formula": 2}
    all_items.sort(key=lambda i: (order.get(i["kind"], 9), i["brand"], i["lineup"], i["stage"]))
    diapers = [i for i in all_items if i["kind"] == "diaper"]
    wipes = [i for i in all_items if i["kind"] == "wipes"]
    formulas = [i for i in all_items if i["kind"] == "formula"]
    payload = {
        "service": "베베프라이스",
        "locale": "ko-KR",
        "currency": "KRW",
        "updated_at": now.isoformat(timespec="seconds"),
        "source": SOURCE,
        "counts": {"diaper": len(diapers), "wipes": len(wipes), "formula": len(formulas), "stale": 0},
        "notice": "표시 가격은 수집 시점의 최저가이며, 배송비·쿠폰·재고에 따라 달라질 수 있습니다.",
        "items": all_items,
        "errors": all_failed + all_errors,
        "stats": stats,
        "duration_sec": round(time.time() - started, 1),
    }

    print(f"\n=== 결과: 기저귀 {len(diapers)}종 · 물티슈 {len(wipes)}종 · 분유 {len(formulas)}종 · 총 {len(all_items)}종 ({payload['duration_sec']}초) ===")
    for k in ("diaper", "wipes", "formula"):
        print(f"- {k} 브랜드 {len({i['brand'] for i in all_items if i['kind'] == k})}개")
    if args.show or args.dry_run:
        for it in all_items:
            print(f"  {it['kind'][0].upper()} {it['brand']} · {it['lineup']} · {it['stage_label']}"
                  f" {'· ' + it['type'] if it.get('type') else ''} | {it['pack_label']} | {it['total_price']:,}원"
                  f" | {it['unit_price']:,.0f}{up.UNIT_TEXT[it['kind']]} | {it['seller']} | {it['source_url'][:70]}")
    if args.dry_run:
        print("(dry-run: 파일을 쓰지 않았습니다)")
        return 0

    try:
        import build_static
        merged = build_static.merge_curated_items(payload)
        if merged:
            print(f"· 수동 제휴 상품 {merged}종 병합(보존)")
    except Exception as exc:  # noqa: BLE001
        print(f"! 제휴 상품 병합 실패: {exc}", file=sys.stderr)

    DATA_PATH.parent.mkdir(parents=True, exist_ok=True)
    DATA_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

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
