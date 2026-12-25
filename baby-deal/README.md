# 베베프라이스 (BebePrice)

기저귀·분유·물티슈 가격비교 웹앱. 기저귀와 물티슈는 **1장당 가격**, 분유는 **100g당 가격**으로 환산해
구성이 달라도 같은 기준으로 최저가를 비교합니다.

- 정적 웹앱: `index.html` + `data/prices.json` + `img/` (빌드 도구·프레임워크 없음)
- 가격 수집: `collect_naver.py` — **네이버 모바일 통합검색의 쇼핑 결과**를 브랜드·라인업 검색어로 병렬 조회해
  상품 카드를 모으고, 상품명에서 브랜드·라인업·단계·매수(g/장)를 파싱해 단가를 계산합니다.
  (2026-12-25 전환: 에누리·다나와가 서버 IP를 HTTP 403으로 막아 네이버 쇼핑 검색으로 바꿨습니다. 기존 `collect_catalog.py`는 에누리용 레거시로 남겨 둡니다.)
  상품 썸네일도 함께 내려받아 `img/<sku>.jpg`(220px, ≒10KB)로 보관하므로 외부 CDN 차단·지연 없이 항상 뜹니다.
- AI 검색 최적화: JSON-LD, `llms.txt`, `robots.txt`, `sitemap.xml`, JS 없이 읽히는 정적 요약 표

## 구조

```
apps/baby-deal/
├── index.html          # 앱 화면 + <head> JSON-LD + 정적 요약(STATIC_GEO) 영역
├── data/prices.json    # 오늘자 가격 데이터 (스크립트가 생성)
├── img/<sku>.jpg       # 상품 썸네일 220px JPEG(수집 시 1회 저장, 이후 재사용)
├── config/products.json# 수집 결과 색인(상품 id·브랜드·라인업·단계·검증 토큰), site_url
├── config/gen_products.py # prices.json → products.json 색인 생성기(수동 목록 없음)
├── collect_naver.py    # 네이버 쇼핑 검색 기반 수집기(현행)
├── collect_catalog.py  # 카테고리·브랜드 자동 수집 + 링크 전수 검증 → prices.json 저장
├── update_prices.py    # (보조) 기존 상품 단건 재수집용
├── build_static.py     # JSON-LD·정적 표·FAQ·llms.txt·robots.txt·sitemap.xml 생성
├── sw.js               # 서비스워커 (캐시 접두사 baby-deal-, 다른 앱 캐시와 격리)
├── manifest.json       # PWA 매니페스트
├── icon.svg, icon-192.png, icon-512.png
├── llms.txt            # AI 크롤러용 사이트 요약(비교 기준·데이터·현재 최저가·FAQ)
├── robots.txt          # 주요 AI/검색 크롤러 허용 + Sitemap
├── sitemap.xml         # lastmod = prices.json 갱신일
└── tests/verify_ui.py  # Playwright 렌더링·탭·필터·정렬·콘솔 에러 검증
└── tests/verify_links.py # 상품 링크 전수 검증(없는 상품 화면 0건 확인)
```

## 실행

```bash
cd apps/baby-deal

# 1) 네이버 쇼핑 검색 자동 수집 + 정적 산출물 갱신 (update_prices.py 가 이 수집기를 부른다)
python3 collect_naver.py                 # 기저귀 + 물티슈 + 분유 전체(3~4분, 병렬 수집)
python3 collect_naver.py --kind wipes    # 물티슈만(다른 카테고리 데이터는 유지)
python3 collect_naver.py --kind formula  # 분유만
python3 collect_naver.py --workers 2     # 병렬 스레드 수(기본 4, 차단이 잦으면 2로)
python3 collect_naver.py --dry-run --show   # 파싱 결과만 미리 확인
python3 collect_naver.py --use-cache     # tmp/naver_raw_<kind>.json 캐시로 파싱만 다시
python3 collect_naver.py --max-per-kind 105   # 종류별 상한(인기·주요 라인업 우선)

# 2) 정적 산출물만 다시 만들기 (가격 데이터는 그대로)
python3 build_static.py

# 3) 로컬 확인
python3 -m http.server 8777
# 브라우저에서 http://127.0.0.1:8777/

# 4) UI 자동 검증 (로컬 서버가 8777에서 실행 중이어야 함)
python3 tests/verify_ui.py

# 5) 링크 전수 검증 (로컬 데이터 / 배포본)
python3 tests/verify_links.py            # data/prices.json
python3 tests/verify_links.py --live     # 배포된 prices.json
```

### 수집 동작 (자동)

- **수집 경로**: 네이버 모바일 통합검색 `m.search.naver.com/search.naver?query=<검색어>` 결과 페이지 안의
  `naver.search.ext.newshopping["shopping"]._INITIAL_STATE`(JSON)에서 쇼핑 상품 카드(검색어당 최대 80개)를 읽습니다.
  브랜드 검색어(`BRANDS`)와 직전 데이터의 (브랜드+라인업) 검색어, 보강 검색어(`EXTRA_QUERIES`)를 합쳐
  기저귀 135 · 물티슈 96 · 분유 112개 검색어를 병렬(기본 4스레드)로 조회하고 nvMid 기준으로 중복을 제거합니다.
  카드 종류는 `CATALOG_CARD`(네이버 가격비교 — 옵션별 최저가 `purchaseOptions` 포함), `ORGANIC_CARD`/`AD_CARD`(판매처 상품 링크)입니다.
  가격비교 카드는 같은 상품의 다른 규격(예: 50매/200매, 1개/3개)도 옵션 최저가로 후보에 넣습니다.
- **상품명 파싱**: 상품명에서 브랜드(`BRANDS` 최장 일치, 표기 별칭 `BRAND_ALIASES`), 라인업(직전 데이터의 라인업 사전 →
  없으면 브랜드 뒤 1~2단어), 단계(1~8단계·신생아·프레·킨더밀쉬·소/중/대/특대형), 타입(밴드·팬티·일자형·캡형/리필형),
  총 매수(`120매`, `24매x6팩`, `44매X2팩`, `총288매`, `10팩+10팩`)와 분유 총량(`800g × 3`, `6개 800g`)을 뽑습니다.
  `3/4/6캔`, `1~4단계`, `2팩 120매`처럼 총량을 알 수 없는 표기는 제외합니다.
- **단가**: 총 가격 ÷ 총 매수(또는 총 g×100). 정상 범위(기저귀 140~1,000원/장, 물티슈 1.5~60원/장, 분유 1,600~14,000원/100g)를
  벗어난 후보는 옵션 불일치·오표기로 보고 버립니다.
- **이상치 방어**: 같은 판매처·같은 가격이 서로 다른 상품 3개 이상에 반복되면 옵션가 오염(예: 모든 규격에 같은 가격)으로 보고 제외합니다.
  분유는 같은 브랜드·라인업의 단계별 단가 중앙값 대비 62% 미만이면 옵션 매칭 오류로 제외합니다.
- **선택**: 주요 라인업(`KEY_LINEUPS`)과 브랜드별 대표를 먼저 보장하고, 나머지는 리뷰 수(인기) 순으로 채웁니다.
  같은 (브랜드·단계·타입·규격·가격) 상품이 라인업 표기만 다르게 겹치면 한 번만 담습니다.
- **링크**: 가격비교 카드는 `https://search.shopping.naver.com/catalog/<nvMid>`, 판매처 카드는 네이버가 준 판매처 상품 URL을 씁니다.
  수집 시점에 네이버 쇼핑 검색 결과에 노출된 상품 링크이므로 `link_verified: true` 로 저장합니다.
- **썸네일**: 네이버 이미지 CDN(`shopping-phinf.pstatic.net`)에서 `img/<sku>.jpg`(220px)로 내려받아 보관합니다.
- **수동 제휴 보존**: `config/connect_links.json`(페넬로페 네이버 쇼핑 커넥트)의 상품과 같은 (브랜드·라인업·단계·타입) 그룹은
  자동 수집에서 제외해 중복 없이 한 개만 남기고, `build_static.merge_curated_items` 가 매일 다시 병합합니다.
- **요청 예절**: 검색어당 0.3초 안팎 간격(스레드별)으로 조회하고, 네이버가 HTTP 403을 내면 점점 길게 쉬었다 재시도합니다.
  검색 결과(카드)는 `tmp/naver_raw_<kind>.json` 에 캐시해 같은 검색어를 다시 부르지 않습니다.

## 데이터 형식 (`data/prices.json`)

```json
{
  "updated_at": "2026-12-12T08:30:36+09:00",
  "counts": { "diaper": 37, "formula": 33, "stale": 0 },
  "items": [
    {
      "kind": "diaper",
      "brand": "팸퍼스", "lineup": "통잠팬티", "line": "통잠팬티",
      "stage_label": "5단계", "type": "팬티",
      "title": "팸퍼스 2024 통잠팬티 팬티형 5단계",
      "pack_count": 104, "pack_label": "104매",
      "total_price": 51210, "unit_price": 492.4,
      "seller": "옥션", "delivery": "무료배송",
      "source_url": "https://search.shopping.naver.com/catalog/...",
      "link_verified": true,
      "partner_url": null,
      "coupang_url": "https://www.coupang.com/np/search?q=...",
      "checked_at": "2026-12-12", "stale": false
    }
  ],
  "errors": []
}
```

- `unit_price`: 기저귀는 원/장, 분유는 원/100g.
- `lineup`: 화면에서 `브랜드 · 라인업`으로 보여 주는 세부 라인업(예: 압타밀 · 프로푸투라).
- `link_verified`: 수집 시점에 상품 상세 페이지 응답을 직접 확인한 링크라는 표시.
- `partner_url`: 제휴 단축 URL(`link.coupang.com`)이 들어가는 자리. `config/partner_links.json`의
  **브랜드별 링크**가 빌드 시 자동으로 채워지고, 카드의 '쿠팡에서 보기' 버튼이 이 링크로 연결됩니다.
  '최저가 보러가기'와 구조화 데이터의 offer URL은 계속 `source_url`(관측 최저가)입니다.
- 제휴 고지: 이 사이트는 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.
  (목록 상단·푸터·`llms.txt`에 표기, 가격·순위에는 영향 없음)

## 화면 기능

- 탭: 기저귀(장당) / 분유(100g당)
- 검색: 실시간 키워드 검색(브랜드·라인업·상품명·단계). 띄어쓰기·`프로푸투라/프로푸트라` 표기 차이는 무시합니다.
  다른 탭에만 있으면 "분유 탭에서 N개를 찾았어요" 안내와 이동 버튼을 보여 줍니다.
- 필터: 브랜드(상위 10개 + '브랜드 전체 N개' 펼치기) · 라인업(브랜드를 고르면 표시) · 단계(신생아~8단계 / 1~3단계) · 타입(밴드·팬티·일자형, 기저귀만)
- 정렬: 단가 낮은 순(기본) / 총액 낮은 순
- 카드: 상품명, 브랜드·라인업·단계·타입, 총 가격·구성, 단가 강조, 판매처·배송·기준일, 최저가 링크, 쿠팡 검색
- 하단: 제휴 안내, 가격 출처, 마지막 업데이트 시각

## AI 검색(GEO) 반영

1. **JSON-LD** — `<head>` 에 `WebApplication` + `Dataset`(dateModified, distribution=prices.json)
   + `ItemList`(기저귀·분유 각 10개 상품, Offer/단가 PropertyValue) + `FAQPage`(날짜·수치형 6문항).
2. **정적 베이킹** — `index.html` 의 `<!-- STATIC_GEO_START -->` ~ `<!-- STATIC_GEO_END -->` 안에
   오늘자 최저가 표(기저귀 10·분유 10), 브랜드별 최저 단가 표, 브랜드·라인업별 최저 단가 표, 날짜·수치형 FAQ를 HTML로 직접 기록.
   JavaScript를 실행하지 않는 크롤러도 그대로 읽습니다. (`<noscript>` 에서는 JS 전용 UI를 숨김)
3. **llms.txt** — 사이트 목적, 비교 공식, 데이터 필드, 현재 최저가 표, 브랜드별 최저가, FAQ, 인용 방법.
4. **robots.txt / sitemap.xml** — GPTBot·OAI-SearchBot·PerplexityBot·Google-Extended·Yeti·Googlebot 등 허용,
   `Sitemap:` 명시. sitemap의 `<lastmod>` 는 가격 갱신일로 자동 변경.

`update_prices.py` 는 마지막에 `build_static.py` 를 자동 호출하므로, 가격을 갱신하면
표·JSON-LD·llms.txt·sitemap이 한 번에 갱신됩니다.

## 배포 메모

- 정적 파일만 있으므로 하위 경로(`/baby-deal/`)에 그대로 올리면 됩니다. 모든 경로는 상대 경로입니다.
- `config/products.json` 의 `site_url` 을 실제 배포 주소로 맞춘 뒤 `python3 build_static.py` 를 실행하면
  JSON-LD `@id`·`url`, `llms.txt` 링크, `sitemap.xml` 이 그 주소로 갱신됩니다.
- 서비스워커 캐시는 `baby-deal-` 접두사만 사용·삭제하므로 같은 도메인의 다른 앱 캐시에 영향을 주지 않습니다.
- 개인정보 수집·로그인·추적 스크립트가 없습니다. 외부 요청은 가격 링크 이동뿐입니다.
- 가격은 공개 가격비교 최저가 기준이며 배송비는 포함하지 않습니다. 표시 가격은 수집 시점 기준입니다.
