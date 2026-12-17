# 베베프라이스 (BebePrice)

기저귀·분유·물티슈 가격비교 웹앱. 기저귀와 물티슈는 **1장당 가격**, 분유는 **100g당 가격**으로 환산해
구성이 달라도 같은 기준으로 최저가를 비교합니다.

- 정적 웹앱: `index.html` + `data/prices.json` + `img/` (빌드 도구·프레임워크 없음)
- 가격 수집: `collect_catalog.py` — 에누리 기저귀·물티슈·분유 **카테고리와 브랜드 목록을 병렬로 순회**해
  인기 상품을 모으고, 상품명에서 브랜드·라인업·단계·매수(g/장)를 파싱해 단가를 계산합니다.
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

# 1) 카테고리·브랜드 자동 수집 + 상세 페이지 전수 검증 + 정적 산출물 갱신
python3 collect_catalog.py                 # 기저귀 + 물티슈 + 분유 전체(2~3분, 병렬 수집)
python3 collect_catalog.py --kind wipes    # 물티슈만(다른 카테고리 데이터는 유지)
python3 collect_catalog.py --kind formula  # 분유만
python3 collect_catalog.py --workers 8     # 병렬 스레드 수(기본 6)
python3 collect_catalog.py --dry-run --no-verify --show   # 파싱 결과만 미리 확인
python3 collect_catalog.py --use-listings  # 방금 모은 목록(tmp/) 재사용해 검증만 다시
python3 collect_catalog.py --max-per-kind 105   # 종류별 상한(인기·주요 라인업 우선)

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

- **수집 경로**: 에누리 `price.enuri.com/list?category=...`(기저귀 1007, 분유 100506·국내분유·해외분유·
  압타밀·힙·산양분유·특수분유·임페리얼·앱솔루트·아이엠마더)의 인기순 목록과, 그 페이지에 함께 실린
  **브랜드 필터 목록**으로 `search?keyword=<브랜드>`를 돌린 결과를 합집합(SKU 중복 제거)으로 모읍니다.
  목록 페이지는 페이지네이션 URL을 제공하지 않아 카테고리·하위 카테고리·브랜드 검색을 합쳐 폭을 확보합니다.
- **상품명 파싱**: 상품명에서 브랜드(카테고리 브랜드 목록과 최장 일치), 라인업, 단계(1~8단계·신생아·프레·
  킨더밀쉬·소/중/대/특대형), 타입(밴드·팬티·일자형), 구성(`[208매]`, `800g [3개]`)을 뽑습니다.
  `연도·NEW·프리미엄` 같은 마케팅 문구는 라인업에서 제거해 같은 제품이 여러 이름으로 갈라지지 않게 합니다.
- **단가**: 총 가격 ÷ 총 매수(또는 총 g×100). 정상 범위(기저귀 140~1,000원/장, 분유 1,600~14,000원/100g)를
  벗어난 후보는 옵션 불일치·오표기로 보고 버립니다.
- **이상치 방어**: 같은 브랜드·라인업의 단계별 단가 중앙값 대비 62% 미만인 분유(예: 1캔 가격을 3캔 제목으로
  표기한 옵션 오류)는 제외하고, 다량 구성이면서 판매처가 1곳뿐인 후보는 후순위로 미룹니다.
- **선택**: 주요 라인업(노발락 골드/AC/IT/AR, 카브리타, 홀레, 압타밀 프로푸트라·프로누트라·킨더밀쉬,
  앱솔루트 명작/궁/센서티브, 임페리얼, 아이엠마더, 트루맘, 위드맘, 하기스 네이처메이드/맥스드라이, 팸퍼스,
  마미포코, 모모래빗 등)과 브랜드별 대표를 먼저 보장하고, 나머지는 판매처 수(인기) 순으로 채웁니다.
- **상품 링크 검증**: 상품별 최저가 후보부터 상세 페이지를 실제로 받아, `<title>`이 그 상품명인지·
  `Product` 구조화 데이터와 최저가가 있는지·필수 토큰(브랜드·라인업·단계·타입)이 제목에 모두 있는지
  확인한 뒤에만 저장합니다. 검증은 병렬(기본 4)로 처리하고, 실패하면 다음 후보로 넘어갑니다.
  에누리는 만료·삭제 상품코드에도 HTTP 200과 "존재하지 않는 상품입니다." 화면을 내려주기 때문에
  상태 코드만으로는 살아 있는 링크인지 알 수 없습니다. 검증에 실패하면 다음 후보로 넘어갑니다.
- 가장 낮은 단가 후보의 상세 페이지에서 최저 판매처·배송 조건·가격 유효일을 확인해 저장합니다.
- 이번 실행에서 실패한 상품은 **기존 값을 유지**하고 `stale: true` 로 표시하며 `errors` 에 사유를 남깁니다.
- 요청 간 1초 내외 대기, 실패 시 3회 재시도. 과도한 요청을 보내지 않습니다.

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
      "source_url": "https://mobile.enuri.com/catalog/...",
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
