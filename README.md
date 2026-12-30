# 🎮 포켓몬 어휘 퀘스트 — 3~6학년 국어·사회·과학 어휘·퀴즈 웹앱

2022 개정 교육과정 초등 **3~6학년** 국어·사회·과학 교과 어휘를
카드 뒤집기 · 퀴즈 · 포켓몬 도감으로 익히는 정적 웹앱입니다.
GitHub Pages에 폴더째 올리면 그대로 동작하고, Supabase와 연결하면 기기끼리 진도가 이어집니다.

- **어휘 480개** (3학년 129개 / 4학년 149개 / 5학년 101개 / 6학년 101개 · 국어 95 · 사회 188 · 과학 197 · 108개 단원)
  - 기존 3·4학년 229개(ID·내용·보기 그대로 보존) + 3·4학년 기초 개념어 보강 49개 + 5·6학년 202개
- **내 학년(myGrade) 설정 + 스마트 기본 필터**: 3/4/5/6학년을 고르면 `기본(복습+내 학년)` 필터가 자동으로 맞춰져요
  (3학년→3 / 4학년→3·4 / 5학년→4·5 / 6학년→5·6학년)
- **외부 라이브러리 0개**: `index.html`, `style.css`, `app.js`, `vocab-data.js`, `img/` 만으로 동작
- **로컬 우선 + 클라우드 동기화**: SQL을 아직 안 만들었거나 오프라인이어도 100% 동작
- **AI 그림 0개**: 포켓몬 그림은 `mini-apps/pokemon-study/img/`의 공식 포켓몬 PNG 8종을 복사해 `img/` 상대경로로만 사용
- **개인정보 수집 0건**: 실명·이메일·전화번호·주소를 묻거나 저장하지 않습니다. 프로필은 `gw2027` 같은 익명 코드만 씁니다.

---

## 1. 파일 구성

```
web-apps/geonwoo-vocab/
├── index.html          메인 페이지 (html data-wide, safe-area-inset-bottom, 폰트 폴백)
├── style.css           크림 아이보리 + 파스텔 옐로우·스카이블루·네이비, 다크 모드 대응
├── app.js              화면·퀴즈·도감·localStorage·Supabase 동기화 (IIFE, 외부 호출 없음)
├── vocab-data.js       어휘 데이터 (window.VOCAB_DATA) — tools/build_vocab.py 로 생성
├── img/                공식 포켓몬 PNG 8종
│   ├── 1.png   이상해씨      ├── 133.png 이브이
│   ├── 6.png   리자몽        ├── 384.png 레쿠쟈
│   ├── 7.png   꼬부기        ├── 448.png 루카리오
│   ├── 25.png  피카츄        └── 658.png 개굴닌자
├── tools/
│   ├── build_vocab.py          어휘 데이터 생성 + 초성 자동 계산
│   ├── chosung_distractors.json 초성 퀴즈 오답 보기 (단어별 정답과 같은 초성 3개)
│   └── validate.py             정적 검증 (개수·중복·빈 필드·초성 100%·초성 오답 100% 일치·이미지 존재·개인정보 패턴)
└── README.md
```

`index.html`은 일반 `<script src="vocab-data.js">` → `<script src="app.js">` 순서로 불러오므로
ES 모듈 CORS 없이 **파일을 직접 열어도(file://)** 동작합니다.
(웹폰트 Pretendard·Jua 는 CDN `<link>` 이며, 인터넷이 없으면 시스템 폰트로 자동 대체됩니다.)

---

## 2. 로컬에서 열어 보기

```bash
cd web-apps/geonwoo-vocab
python3 -m http.server 8080
# 브라우저에서 http://localhost:8080 열기 (폰·태블릿은 http://<PC IP>:8080)
```

정적 검증:

```bash
python3 tools/build_vocab.py   # 어휘 데이터 다시 생성 (vocab-data.js)
python3 tools/validate.py      # 검증 기준 확인
```

---

## 3. 화면과 기능

| 탭 | 내용 |
| --- | --- |
| 🏠 **홈** | `내 학년`에 맞춘 진행률 바(예: 5학년이면 `4학년 복습` + `5학년 학습`, 3학년이면 `3학년 학습` + `4학년 예습`), 과목별 달성률, 오늘의 추천 단어 3개(내 학년 필터 기준), 연속 학습일(🔥), XP, 아래쪽 동기화 카드(상태·`🔄 지금 동기화`) |
| 📖 **어휘 카드** | 학년(**`기본(복습+내 학년)`** · 3 · 4 · 5 · 6 · 전체) · 과목(국어/사회/과학/전체) · 단원 필터 + 검색 + "안 외운 것만". 카드를 누르면 3D로 뒤집히며 뜻·예문·한자 풀이 표시. `외웠어요!` → XP +10 |
| 🎯 **퀴즈** | 학년(기본/3/4/5/6/전체)·과목·단원 선택 후 5문제/10문제. **4지선다 뜻 맞추기** + **초성 퀴즈(💡 힌트 보기)** 혼합. 초성 퀴즈는 **보기 4개가 모두 정답과 초성이 똑같은 실제 한국어 단어/구**(**vocab-data.js의 `chosungDistractors`** — 예: `사료` → `서류·소리·수리`)라 초성만 보고는 정답을 찍을 수 없어요. 기본 퀴즈·포켓몬 배틀 모두 동일. 정답 시 색종이·XP +5, 틀린 단어는 자동으로 **오답 노트**에 저장되고 다시 맞히면 **졸업** (+5 XP). 5문제 이상 만점 시 +20 XP. **오답 노트 도전** 버튼으로 틀린 단어만 다시 풀기 |
| ⭐ **포켓몬 도감** | 공식 포켓몬 PNG 8종. 조건을 채우면 해금, 아직 못 모은 친구는 `brightness(0)` 실루엣과 진행률 바로 표시 |

### 내 학년(myGrade)과 스마트 기본 필터

| 내 학년 | 기본 필터 (`기본(...)` 칩) | 홈 진행률 카드 | 비고 |
| --- | --- | --- | --- |
| 3학년 | 3학년 | `3학년 학습` + `4학년 예습` | 카드·퀴즈 화면에 "4학년 예습을 미리 보고 싶으면 4학년 버튼" 안내 |
| 4학년 | 3·4학년 (복습 + 내 학년) | `3학년 복습` + `4학년 학습` | 기존 기기·미설정 기본값 |
| 5학년 | 4·5학년 | `4학년 복습` + `5학년 학습` | |
| 6학년 | 5·6학년 | `5학년 복습` + `6학년 학습` | |

- **첫 접속 온보딩 모달**에서 학습 코드와 함께 **내 학년(3/4/5/6 버튼)** 을 한 번에 고릅니다(기본 선택 4학년).
- 상단 `👤 코드` 배지 → **내 학습 코드 모달** 안에서 **내 학년(3/4/5/6학년)** 을 언제든 바꿀 수 있어요(코드를 그대로 두고 학년만 바꿔 저장해도 됨).
- `stats.myGrade`(없으면 4로 보정) · `stats.myGradeAt`(바꾼 시각)에 저장되어 `localStorage`와 **Supabase `vocab_progress`의 `stats` 행에 자동 동기화**됩니다. 기기끼리 값이 다르면 `myGradeAt`이 더 최신인 쪽이 이겨요.
- 학년 선택 UI: **`기본(복습+내 학년)`**(디폴트) · `3` · `4` · `5` · `6` · `전체` — 어휘 카드·기본 퀴즈·배틀·짝 맞추기·OX 모두 동일.

### 포켓몬 해금 조건 (8종)

| 포켓몬 | 파일 | 조건 |
| --- | --- | --- |
| 이상해씨 | `img/1.png` | 외운 단어 5개 |
| 꼬부기 | `img/7.png` | 퀴즈 1번 끝까지 풀기 |
| 피카츄 | `img/25.png` | XP 100 모으기 |
| 이브이 | `img/133.png` | 만점 퀴즈 1번 (5문제 이상) |
| 루카리오 | `img/448.png` | 3학년 복습 어휘 20개 외우기 |
| 리자몽 | `img/6.png` | 4학년 예습 어휘 20개 외우기 |
| 개굴닌자 | `img/658.png` | 오답 노트 3개 졸업하기 |
| 레쿠쟈 | `img/384.png` | 국어·사회·과학 각각 40% 외우기 |

### 디자인

- 따뜻한 크림 아이보리 바탕(`#FBF4E6`) + 파스텔 옐로우(`#FFD45E`)·스카이블루(`#5CB4F5`)·네이비(`#1E3560`) 포인트
- 학년별 색: 3학년 옐로우 · 4학년 스카이블루 · 5학년 민트 · 6학년 코랄
- `@media (prefers-color-scheme: dark)` 로 다크 모드 전체 대응
- 본문 17px 기준의 큰 글씨, 모든 버튼·칩 최소 44px 터치 타깃, `env(safe-area-inset-bottom)` 하단 내비 대응
- 폰(2열 카드) · 태블릿 · PC 반응형, 가로 넘침 없음

---

## 4. Supabase 실시간 동기화

`app.js` 상단에 공개 클라이언트용 설정이 들어 있습니다.

```js
var SUPABASE_URL = 'https://lriipdqtbbrktufnawee.supabase.co';
var SUPABASE_KEY = 'sb_publishable_Xg--eThKdGCzWfDJnheUTg_DlO5Y_Yr';
var TABLE = 'vocab_progress';
```

### 4-1. SQL Editor에서 실행할 SQL

```sql
-- 1) 테이블
create table if not exists public.vocab_progress (
  profile_code text not null,
  key text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (profile_code, key)
);

-- 2) RLS 켜기 + publishable 키(anon)로 읽기/쓰기 허용
alter table public.vocab_progress enable row level security;

drop policy if exists "vocab_progress_select" on public.vocab_progress;
drop policy if exists "vocab_progress_insert" on public.vocab_progress;
drop policy if exists "vocab_progress_update" on public.vocab_progress;

create policy "vocab_progress_select" on public.vocab_progress
  for select using (true);

create policy "vocab_progress_insert" on public.vocab_progress
  for insert with check (true);

create policy "vocab_progress_update" on public.vocab_progress
  for update using (true) with check (true);
```

> ⚠️ publishable 키는 브라우저에 공개되는 키입니다. 이 정책은 "키를 아는 사람이면 누구나 읽고 쓸 수 있음"을 뜻하므로
> 학원·실명·전화번호·주소 같은 개인정보는 절대 넣지 마세요. 학습 진도와 익명 `profile_code`만 저장합니다.

### 4-2. 저장 구조 (행 3개)

| key | value(jsonb) |
| --- | --- |
| `mastered` | `{ "m": { "<단어 id>": timestamp }, "x": { "<단어 id>": timestamp } }` — 외운 단어 / 되돌린 기록 |
| `wrong` | `{ "<단어 id>": { "c": 틀린 횟수, "last": 마지막 오답 시각, "grad": 졸업 시각 } }` |
| `stats` | `{ xp, quizCount, perfectCount, attempts, correct, days: { "YYYY-MM-DD": 횟수 }, dexSeen: { "<포켓몬 id>": true }, myGrade: 3~6, myGradeAt: ms }` |

### 4-3. 동작 방식 (순수 `fetch`, Supabase JS 라이브러리 없음)

- **불러오기**: `GET {URL}/rest/v1/vocab_progress?profile_code=eq.<코드>&select=key,value,updated_at`
  - 헤더: `apikey: <publishable key>`, `Authorization: Bearer <publishable key>`
- **올리기**: `POST {URL}/rest/v1/vocab_progress?on_conflict=profile_code,key`
  - 헤더: `Prefer: resolution=merge-duplicates,return=minimal`, `Content-Type: application/json`
  - 본문: `[{ "profile_code": "...", "key": "...", "value": {...}, "updated_at": "<ISO 시각>" }, ...]`
- 모든 진도·도감·오답·점수는 `localStorage`(`gv_state_v1_<profile_code>`)에 **즉시** 저장되고,
  1.2초 뒤 클라우드로 자동 업로드됩니다.
- 앱을 열 때마다 클라우드 데이터를 불러와 **합치기(merge)** 한 뒤, 클라우드와 다른 항목만 올립니다.
  - 외운 단어: **합집합** (나중에 되돌린 기록이 있으면 그것이 이김)
  - 오답 노트: 단어별로 **더 최근 기록**이 이김
  - 통계: XP·횟수는 **큰 값**, 학습한 날짜는 **합집합**, `내 학년`은 `myGradeAt`이 **더 최신**인 쪽이 이김
- 상단 헤더: `피카츄 + 포켓몬 어휘 퀘스트` 한 줄 + `🔊` 음소거 + `👤 코드` 칩 (동기화 텍스트 배지는 헤더에서 뺐어요)
  - 평소 온라인이면 헤더에 아무 점도 보이지 않고, **오프라인·오류·동기화 중일 때만 작은 점**이 나타남(줄임, 누르면 수동 동기화)
  - 동기화 상태(`☁️ 클라우드 연결됨` / `💾 이 기기에 저장 중` / `🔄 지금 동기화`)는 **홈의 `☁️ 동기화` 카드**와 **`👤 내 학습 코드` 모달** 안에서 확인
- **프로필 코드**: 상단 `👤 gw2027` 배지를 눌러 변경(영어 소문자·숫자·`-`·`_`, 2~20자).
  코드마다 로컬 저장소와 클라우드 행이 따로 있어요. 기본값은 `gw2027`.
- SQL을 아직 실행하지 않았거나 오프라인이면 상태가 `💾 이 기기에 저장 중`으로 남고 앱은 그대로 동작합니다.

### 4-4. 연결 확인용 curl 예시

```bash
curl -s "https://lriipdqtbbrktufnawee.supabase.co/rest/v1/vocab_progress?profile_code=eq.gw2027&select=key,value,updated_at" \
  -H "apikey: sb_publishable_Xg--eThKdGCzWfDJnheUTg_DlO5Y_Yr" \
  -H "Authorization: Bearer sb_publishable_Xg--eThKdGCzWfDJnheUTg_DlO5Y_Yr"
```

---

## 5. GitHub Pages 배포 방법

1. GitHub에서 새 저장소(Public)를 만듭니다. 이름 예: `geonwoo-vocab`
2. 이 폴더(`web-apps/geonwoo-vocab/`)의 **안쪽 내용 전체**(index.html 이 저장소 루트에 오도록)를 올립니다.

   ```bash
   cd web-apps/geonwoo-vocab
   git init
   git add .
   git commit -m "feat: 3~6학년 포켓몬 어휘 퀴즈 웹앱 (내 학년 설정)"
   git branch -M main
   git remote add origin https://github.com/<GitHub아이디>/geonwoo-vocab.git
   git push -u origin main
   ```

3. 저장소 → **Settings → Pages → Build and deployment**
   - Source: `Deploy from a branch`
   - Branch: `main` / `/ (root)` → **Save**
4. 1~2분 뒤 `https://<GitHub아이디>.github.io/geonwoo-vocab/` 로 접속됩니다.
   (앱은 상대경로만 사용하므로 하위 경로 배포에서도 이미지·스크립트가 그대로 동작합니다.)
5. Supabase SQL을 실행하지 않아도 앱은 완전히 동작하고, 실행하면 진도가 기기 간에 이어집니다.

> 참고: "미니앱으로 만들기(`mini-app create`)"는 이번 범위가 아니므로 아직 하지 않았습니다.
> 정적 폴더 검증이 끝났으니 필요할 때 이 폴더를 그대로 올리면 됩니다.

---

## 6. 어휘 데이터 (2022 개정 교육과정 · 480개)

각 항목은 `{ id, grade, subject, unit, word, hanjaOrReading, meaning, example, quizHint, chosung, chosungDistractors }` 형태이며
`chosung`(초성)은 `tools/build_vocab.py`에서 한글 유니코드로 자동 계산합니다.
기존 3·4학년 229개는 **id(`g3-kor-01` …)·내용·보기가 그대로 보존**되어 기존 `mastered`/`wrong` 기록과 100% 호환됩니다.

### 국어 (95개) — 2022 개정 국어 교과서 단원명

- **3학년(37)**: 생생하게 표현해요(4) · 분명하고 유창하게(5) · 짜임새 있는 글, 재미와 감동이 있는 글(4) · 중요한 내용을 찾아요(4) · 인물에게 마음을 전해요(3) · 자신 있게 읽고 써요(2) · 경험과 관련지으며 이해해요(3) · 유창하게 읽고 발표해요(2) · 정확하게 글을 써요(3) · 서로 존중하며 대화해요(3) · 사전으로 여는 세상(2) · 감상과 표현의 즐거움(2)
- **4학년(38)**: 깊이 있게 읽어요(3) · 서로 다른 의견(3) · 자세하게 살펴요(2) · 인터넷에서 자료를 찾아요(3) · 뜻을 파악하며 읽어요(2) · 말과 글로 전하는 생각(2) · 경험을 표현해요(2) · 비교하며 읽어요(2) · 우리말 우리글(4) · 의견을 모아서(3) · 자료를 활용하여 발표해요(2) · 책 속의 길을 따라(5) · 오가는 마음(4) · 상상의 날개(1)
- **5학년(10)**: 작품을 즐겨요(4: 소설·직유·은유·의인법) · 여러 가지 매체 자료(1: 매체) · 타당성을 생각하며 토론해요(1: 반론) · 우리말 지킴이(4: 고유어·한자어·외래어·속담)
- **6학년(10)**: 자신의 삶과 관련지어 읽어요(1: 수필) · 상황에 맞게 표현해요(2: 목적어·호응) · 비판적으로 읽어요(3: 함축·객관적·비판적) · 관용 표현을 활용해요(1: 관용) · 타당한 근거로 글을 써요(1: 인용) · 글에 담긴 생각과 비교해요(1: 주관적) · 작품으로 경험하기(1: 희곡)

### 사회 (188개) — 2022 개정 사회 교과서 단원명

- **3학년(40)**: 우리가 사는 곳(11) · 일상에서 만나는 과거(7) · 사회 변화와 다양한 문화(12) · 옛날과 오늘날의 생활 모습(10) — 기존 32 + 보강 8(사회적·문화적·긍정적·부정적·역사적·전통적·현대적·공공시설)
- **4학년(56)**: 지도로 만나는 우리 지역(6) · 우리 지역의 국가유산(6) · 경제 활동과 지역 간 교류(16) · 민주주의와 자치(15) · 지역 문제를 해결하고 지역을 알리는 노력(5) · 다양한 환경과 삶의 모습(8) — 기존 38 + 보강 18(경제적·효율적·유통·물가·소득·저축·예산 / 권리·의무·책임·질서·제도·공정·협력·양보·타협 / 보존 / 환경적)
- **5학년(46)**: 우리나라 국토 여행(9) · 우리나라 지리 탐구(9) · 법과 인권의 보장(8) · 유적과 유물로 살펴본 옛 사람들의 생활(9) · 달라지는 시대, 변화하는 생활 모습(5) · 식민 통치와 저항, 전쟁이 바꾼 사회와 생활(6)
- **6학년(46)**: 평화 통일을 위한 노력, 민주화와 산업화(6) · 민주주의와 시민 참여(9) · 지구, 대륙 그리고 국가들(7) · 세계의 자연환경(7) · 시장경제와 국가 간 거래(11) · 지구촌 사람들(6)

### 과학 (197개) — 2022 개정 과학 교과서 단원명

- **3학년(52)**: 힘과 우리 생활(7) · 동물의 생활(6) · 식물의 생활(4) · 생물의 한살이(9) · 물체와 물질(9) · 지구와 바다(7) · 소리의 성질(4) · 감염병과 건강한 생활(6) — 기존 42 + 보강 10(탐구·과학적·연속·실험·특성·화학적·측정·유형·규칙·유지)
- **4학년(55)**: 자석의 이용(6) · 물의 상태 변화(9) · 땅의 변화(10) · 다양한 생물과 우리 생활(5) · 밤하늘 관찰(7) · 생물과 환경(6) · 여러 가지 기체(4) · 기후변화와 우리 생활(8) — 기존 42 + 보강 13(상태·현상·물리적·결론·작용·형성·변형·원인·구성·예상·회복·영향·오염)
- **5학년(45)**: 지층과 화석(6) · 빛의 성질(6) · 용해와 용액(6) · 우리 몸의 구조와 기능(7) · 혼합물의 분리(4) · 열과 우리 생활(5) · 날씨와 우리 생활(6) · 자원과 에너지(5)
- **6학년(45)**: 산과 염기(8) · 물체의 운동(4) · 식물의 구조와 기능(8) · 지구의 운동(4) · 계절의 변화(6) · 물질의 연소(4) · 전기의 이용(7) · 과학과 나의 진로(4)

### 어휘 추가/수정 방법

1. `tools/build_vocab.py` 의 해당 학년·과목 목록에
   `("단원", "낱말", "한자·읽기 풀이", "뜻", "예문", "초성 힌트")` 한 줄을 추가합니다.
2. `tools/chosung_distractors.json` 에 그 낱말의 **오답 보기 3개**(정답과 초성이 100% 같은 실제 한국어 단어/구)를 추가합니다.
3. `python3 tools/build_vocab.py` → `vocab-data.js` 재생성 (초성 자동 계산, 중복 검사)
4. `python3 tools/validate.py` → 검증 통과 확인 (초성 오답 3개·정답/중복 없음·초성 100% 일치까지 검사)

---

## 7. 검증 결과 (2026-12-30 · 3~6학년 확장 + 내 학년 설정)

| 검증 항목 | 결과 |
| --- | --- |
| `vocab-data.js` / `app.js` 문법 검사 | 통과 — esprima 파서 오류 0건 (샌드박스에 `node`가 없어 `node --check` 대신 사용) |
| 어휘 개수 | 480개 (3학년 129 · 4학년 149 · 5학년 101 · 6학년 101 / 국어 95 · 사회 188 · 과학 197 · 108개 단원) |
| 기존 229개 보존 | id·단어·학년·과목·단원·한자·뜻·예문·힌트·초성·보기 **전 항목 동일** (0건 변경) |
| 중복 ID / 중복 낱말(공백 무시) | 0건 / 0건 |
| 빈 필드 | 0건 |
| 초성 정확도 | 100% (480/480) |
| 초성 퀴즈 오답 보기(`chosungDistractors`) | 480개 × 3개 = 1,440개 — 정답과 초성 100% 일치 · 정답/오답 중복 0건 · 사전(국립국어원 표준국어대사전 목록) 표제어/자연스러운 구(109개) |
| QuickJS 초성·퀴즈 로직 | 480개 전부 초성 보기 4개 동일 초성·정답 1개 확인, 기본 퀴즈·배틀·짝맞추기·OX·오답 노트·졸업·도감 해금 동작 확인 |
| `myGrade` · 기본 필터(QuickJS) | 64개 항목 통과 — 3/4/5/6학년 기본 필터(카드 278/250/202/129개)·홈 카드 라벨·온보딩 학년 선택·프로필 모달 학년 변경·하위 호환(구 기기 4학년 보정)·동기화 `myGrade` 최신 우선·stats POST 포함 |
| 기존 흐름·게임 회귀 테스트(QuickJS) | 흐름 67개 · 게임 168개 전부 통과 (온보딩·프로필 전환·동기화·배틀·짝맞추기·OX·효과음) |
| 참조된 `img/` 파일 | 8/8 존재 |
| 개인정보 패턴 · 특정 아이 이름 문구 · AI 이미지 | 0건 |
| 실제 브라우저(Chrome) 로드 | GitHub Pages 배포 후 최종 확인 예정 |
