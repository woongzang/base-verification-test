# 오늘 — 작업관리 PWA

iPhone 홈 화면에 추가해서 쓰는 개인용 작업관리 앱. 빌드 과정이 없는 **정적 파일 5개**로 되어 있어 어디든 바로 올릴 수 있습니다.

```
apps/task-manager/
├── index.html               전체 앱 (HTML + CSS + JS, 외부 의존성 없음)
├── manifest.json            PWA 매니페스트 (standalone, 아이콘, 바로가기)
├── sw.js                    서비스 워커 (오프라인 캐시, stale-while-revalidate)
├── icon-192.png  icon-512.png  icon-maskable-512.png  apple-touch-icon.png
├── favicon.svg
└── tools/make_icons.py      아이콘 재생성 스크립트 (선택)
```

## 기능

- **오늘 할 일**: 상단 진행률 바(오늘 마감 기준), 마감 지남 표시, 빠른 추가 입력창(하단 고정).
- **프로젝트(카테고리)**: 가로 스크롤 칩, 프로젝트별 그룹 보기, 이모지·이름·색상 자유 편집, 삭제 시 할 일은 ‘미분류’로 이동.
- **할 일**: 제목 / 프로젝트 / 우선순위(높음·보통·낮음) / 마감일(오늘·내일·주말·직접 선택) / 메모 / 상태(할 일·진행 중·완료).
  체크 버튼으로 완료, 왼쪽으로 밀어 삭제(실행취소 가능), 오른쪽으로 밀어 진행 중, 완료 항목 접기/펼치기.
- **검색·필터**: 전체 / 오늘 / 진행 중 / 완료, 제목·메모·프로젝트 검색.
- **일상 반복 체크리스트(루틴)**: 날짜가 바뀌면(매일 자정) 체크가 자동으로 새로 시작. 오늘 달성률, 연속 달성일, 이번 주 월~일 달성 스트립. 항목 추가·수정·삭제 자유.
- **AI 비서 연동**
  - 각 할 일·루틴의 🤖 버튼 → `[비서 작업 요청] {프로젝트} - {제목} ({메모})` 형식으로 클립보드 복사, iOS에서는 토스트의 **공유**로 Web Share 시트를 열 수 있습니다.
  - 담당 태그 `👤 나 / 🤖 비서 / 🤝 함께` + 담당자 필터(상단 👥 버튼).
  - 설정 → **오늘 목록을 AI 비서에게 보내기**: 오늘 할 일·루틴을 마크다운 체크리스트로 복사.
  - 설정 → **GitHub Gist 동기화**: Gist ID + Personal Access Token(gist 권한)을 넣으면 `tasks.json`을 양방향 병합 동기화. 자동 동기화 옵션 포함.
- **데이터**: `localStorage` 자동 저장(오프라인 즉시 동작), JSON 내보내기/불러오기, 초기화.
- **디자인**: 모바일 퍼스트(최대 480px), 라이트/다크/시스템 테마, iOS 스타일 시트·세이프 에어리어(`env(safe-area-inset-*)`) 대응.

## 배포

정적 호스팅이면 어디든 됩니다. (HTTPS 필수 — Gist 동기화와 서비스 워커 때문)

**GitHub Pages**
```bash
cd apps/task-manager
git init && git add . && git commit -m "오늘 PWA"
git branch -M main
git remote add origin https://github.com/<user>/<repo>.git
git push -u origin main
# GitHub → Settings → Pages → Source: Deploy from a branch → main / (root)
```

**Vercel / Netlify**
```bash
npx vercel --prod apps/task-manager      # Vercel
npx netlify deploy --prod --dir apps/task-manager   # Netlify
```

**iPhone에 설치**: Safari에서 배포 주소 열기 → 공유 → **홈 화면에 추가**.
홈 화면 아이콘으로 열면 주소창 없이 전체 화면으로 실행되고, 비행기 모드에서도 열립니다.

## GitHub Gist 동기화 설정

1. GitHub → Settings → Developer settings → **Personal access tokens (classic)** → `gist` 스코프만 체크해 발급.
2. 앱 → 설정 → **🤖 AI 비서 연동** → 토큰 입력 → **새 Gist 만들기**(비공개 Gist 자동 생성) 또는 기존 Gist ID 입력.
3. **지금 동기화** → Gist의 `tasks.json`과 병합됩니다.

- 병합 규칙: 항목별 `updatedAt`이 더 최신인 쪽을 채택, 삭제는 `deleted` 타임스탬프로 전파.
- 토큰은 그 기기의 `localStorage`에만 저장되고 JSON 내보내기에는 포함되지 않습니다.
- Gist 파일 형식(`tasks.json`)은 `buildPayload()`가 만드는 그대로이며, AI 비서가 같은 파일을 읽고 쓰면 앱과 상태가 공유됩니다.

## 로컬 확인

```bash
cd apps/task-manager
python3 -m http.server 8000
# http://localhost:8000
```
