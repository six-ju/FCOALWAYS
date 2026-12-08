# FCOALWAYS v2

FC온라인 구단주를 위한 **전적 분석 · 강화 효율 · 스쿼드 메이커 · 선수 DB** 사이트.
기존 FCOALWAYS(MyFifa)의 기능을 모두 계승해 처음부터 다시 만든 버전입니다. 기획 배경과 상세 명세는 [docs/PLANNING.md](docs/PLANNING.md)를 보세요.

## 실행

```bash
npm install
cp .env.example .env   # NEXON_API_KEY 입력 (비워두면 데모 모드)
npm start              # http://localhost:3000
```

- Node.js 18 이상 (내장 `fetch` 사용)
- `NEXON_API_KEY` 가 없으면 **데모 모드**: 전적·거래 기록은 닉네임 기반 샘플 데이터, 선수/시즌 메타는 실제 넥슨 공개 데이터를 씁니다.

## 페이지

| 경로 | 기능 |
|---|---|
| `/` | 통합 검색, 최근 검색·즐겨찾기, 오늘의 선수, 실시간 응원 카운터 |
| `/user?n=닉네임` | 프로필·최고 등급, 모드 탭, 승률·폼·지표, 인사이트, 득실 시간대, 슈팅맵, 핵심 선수, 경기 상세 모달, 거래 기록 |
| `/compare?a=&b=` | 두 구단주 6지표 레이더 비교 |
| `/upgrade` | 강화 시뮬레이터(게이지·실패 규칙·기록 100건) + 1만 회 효율 계산기(직접 강화 vs 완제) + 확률표 편집 |
| `/squad` | 포메이션 9종 스쿼드 메이커, 로컬 저장, URL 공유 |
| `/players` | 9만+ 선수 카드 검색, 시즌 필터, 관심 선수, 시세 메모 그래프 |

## 구조

```
server.js          Express + socket.io (실시간 접속자/응원)
lib/nexon.js       넥슨 Open API 프록시 (키는 서버에서만 사용) + 경기 요약
lib/cache.js       TTL 메모리 캐시 + 중복 요청 방지
lib/demo.js        API 키 없을 때 샘플 데이터
public/            정적 프론트엔드 (빌드 없음, ES Module + Chart.js CDN)
docs/PLANNING.md   리뉴얼 기획서
```

## API

`GET /api/status` · `/api/meta/{seasons,divisions,matchtypes,positions}` · `/api/players?q=&season=&limit=` · `/api/players/by-spid?ids=` · `/api/players/random` · `/api/user?nickname=` · `/api/user/:ouid/matches?type=&offset=&limit=` · `/api/user/:ouid/trades?type=buy|sell`

## 기존 버전 대비

- 브라우저로 API 키를 내려주던 `/api/data` 제거 → 서버 프록시
- puppeteer · mssql · redis 등 미사용 의존성 제거 (express, socket.io, dotenv만 사용)
- 미완성이던 강화 시뮬레이션·이적시장 완성, 실시간 카운터·랜덤 선수 이미지 계승

데이터: NEXON Open API. FCOALWAYS는 NEXON·EA SPORTS와 무관한 팬 사이트입니다.
