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
- 선수 검색·선수 상세·현질 효율은 키 없이도 실데이터(데이터센터·확률 공개)로 동작해요.

### API 키 넣고 테스트하기 (Windows)

1. **키 발급**: [NEXON Open API](https://openapi.nexon.com) 로그인 → 상단 *애플리케이션* → *애플리케이션 등록* → 게임은 **FC온라인**, 단계는 **개발 단계**로 등록 → 발급된 API Key 복사.
2. **코드 받기** (PowerShell, 원하는 폴더에서):
   ```powershell
   git clone -b feature/v2-renewal https://github.com/six-ju/FCOALWAYS.git
   cd FCOALWAYS
   npm install
   copy .env.example .env
   notepad .env
   ```
3. 메모장에서 `NEXON_API_KEY=` 뒤에 복사한 키를 붙여넣고 저장 (따옴표·공백 없이).
4. `npm start` → 터미널에 `실데이터 모드` 가 보이면 성공. 브라우저에서 http://localhost:3000 을 열고 본인 구단주 닉네임으로 전적 검색.

`.env` 는 `.gitignore` 에 있어서 키가 커밋되지 않아요. 키는 서버에서만 쓰이고 브라우저로 내려가지 않습니다.

## 페이지

| 경로 | 기능 |
|---|---|
| `/` | 통합 검색, 최근 검색·즐겨찾기, 기능 바로가기, 오늘의 선수, 실시간 응원, 커뮤니티 최신글, 시세 TOP |
| `/user?n=닉네임` | 컴팩트 프로필, 고정 모드 탭, 요약 보드(승률·폼·6지표), 하위 탭(경기 기록 / 핵심 선수 / 플레이 분석), MOM 표시, 경기 상세 시트, 거래 기록 — 모바일 우선 레이아웃 |
| `/players` | 데이터센터 기반 선수 검색: 시즌 아이콘 그리드(전체 선택/해제), FW·MF·DF·GK 포지션, 리그→팀, 대륙→국가, 팀컬러(소속/특성 841종, 이름 검색), 클럽 경력 포함, 오버롤·급여·주요 능력치 합·시세 범위, 개인기·명성·주발·약발, 1~13강 시세, 가성비 정렬, 최대 3명 스탯 비교 |
| `/player?spid=&grade=` | 선수 상세: 강화 단계 전환(1~13), 34개 세부 능력치(그룹별), 요약 레이더, 특성, 클럽 경력, 강화 단계별 시세표(직전 대비 배수·OVR +1당 비용·1강 환산), 시세 추이 그래프 |
| `/upgrade` | 13강 공식 확률 강화 시뮬레이터(부스트 게이지 10% 단위) + 선수 선택 시 단계별 실시세 자동 입력 + 1만 회 효율 계산기 |
| `/cash` | 현질 효율: **넥슨 공식 확률표 × 데이터센터 실시간 시세**로 판매 상품별 1FC당 BP·기댓값·11강+ 확률·1억 BP당 원화 순위, 상품 상세(구성품 기댓값 → 팩 → 기준가 TOP k 선수까지 드릴다운), 직접 까보기, 1만 회 시뮬레이션(중간값·하위/상위 10%·상위 1% 쏠림), 내 상품 계산, 넥슨 확률표 붙여넣기 가져오기 |
| `/squad` | 포메이션 9종, 13강, 스쿼드 가치(실시세 합), **팀컬러 케미 자동 인식**(소속·관계·강화 팀컬러 단계·효과, 선수별 +N, "N명 더 넣으면" 힌트), 로컬 저장, URL 공유 |
| `/compare?a=&b=` | 두 구단주 6지표 레이더 비교 |
| `/community` | 게시판 6종 + 인기글, 글·댓글(닉네임+비밀번호, scrypt 해시), 좋아요, 검색·정렬·페이지 |

## 구조

```
server.js          Express + socket.io (실시간 접속자/응원)
lib/nexon.js       넥슨 Open API 프록시 (키는 서버에서만 사용) + 경기 요약
lib/cache.js       TTL 메모리 캐시 + 중복 요청 방지
lib/demo.js        API 키 없을 때 샘플 데이터
lib/datacenter.js  FC온라인 공식 데이터센터 파싱 (선수 능력치·특성·1~13강 시세·시세 추이·필터 목록)
lib/packs.js       현질 효율 엔진 (공식 확률표 칸마다 실시간 시세 매칭, 중첩 팩 재귀 평가, 11강 확률)
lib/seed/fco-packs.json  넥슨 확률 공개 페이지에서 정리한 판매 상품·팩 확률표 (운영자가 갱신)
lib/teamcolor.js   스쿼드 팀컬러 케미 (데이터센터 선수별 팀컬러 목록 + 팀컬러 단계별 조건·효과)
lib/community.js   커뮤니티 저장소 (data/community.json, 작성 쿨다운, 비밀번호 해시)
public/            정적 프론트엔드 (빌드 없음, ES Module + Chart.js CDN)
docs/PLANNING.md   리뉴얼 기획서
```

## API

`GET /api/status` · `/api/meta/{seasons,divisions,matchtypes,positions}` · `/api/players?q=&season=&limit=` · `/api/players/by-spid?ids=` · `/api/players/random` · `/api/user?nickname=` · `/api/user/:ouid/matches?type=&offset=&limit=` · `/api/user/:ouid/trades?type=buy|sell`

데이터센터: `/api/datacenter/options` · `/api/datacenter/players?name=&grade=&seasons=&positions=&league=&team=&nation=&ovrMin=…&sort=` · `/api/datacenter/players/:spid?grade=` · `/api/datacenter/players/:spid/price?grade=`

스쿼드: `GET /api/squad/chemistry?players=spid:grade,…` (포메이션 슬롯 순서, 빈 자리 0)

현질 효율: `GET /api/cash/products` · `GET /api/cash/products/:id` · `GET /api/cash/packs` · `POST /api/cash/evaluate` (가격 + 구성품 + 가져온 확률표)

커뮤니티: `GET /api/community/posts?board=&sort=&q=&page=` · `GET /api/community/latest` · `GET|DELETE /api/community/posts/:id` · `POST /api/community/posts` · `POST /api/community/posts/:id/like` · `POST|DELETE /api/community/posts/:id/comments[/:commentId]`

## 기존 버전 대비

- 브라우저로 API 키를 내려주던 `/api/data` 제거 → 서버 프록시
- puppeteer · mssql · redis 등 미사용 의존성 제거 (express, socket.io, dotenv만 사용)
- 미완성이던 강화 시뮬레이션·이적시장 완성, 실시간 카운터·랜덤 선수 이미지 계승

## 현질 효율 계산 방식

- 확률: [넥슨 확률형 아이템 공개](https://iteminfo.nexon.com/probability/fco) 표를 그대로 사용 (`lib/seed/fco-packs.json`).
- "개봉일 기준가 TOP k" 칸: 표의 등급 열(시즌 목록) + 팩 이름의 강화 범위·OVR 하한으로 후보를 모아 **지금 시세 내림차순 k번째** 선수 가격. OVR 은 1강 OVR + 공식 강화 보너스(11강 +21 등)로 계산.
- 확률 합이 100% 를 넘는 상자는 "모두 지급", 아니면 "하나 뽑기". 중첩 팩은 재귀로 평가.
- 효율 = 기댓값 ÷ FC 가격 (1 FC = 10캐시). 박씨·코인 같은 이벤트 재화는 0 BP 로 두고 화면에 표시.
- 새 상품이 나오면 `fco-packs.json` 의 `packs`(확률표)와 `products`(가격·구성)를 추가하면 돼요. 확률 페이지는 봇 차단이 있어서 서버가 자동으로 긁지 않습니다.

데이터: NEXON Open API, FC온라인 공식 데이터센터(선수 능력치·시세), 넥슨 확률형 아이템 공개. 커뮤니티 글은 `data/community.json`에 저장되며 git에는 포함되지 않아요. FCOALWAYS는 NEXON·EA SPORTS와 무관한 팬 사이트입니다.
