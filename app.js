/* ==========================================================================
   포켓몬 어휘 퀘스트 — app.js
   - 로컬 우선(localStorage 즉시 저장) + Supabase PostgREST 자동 동기화(순수 fetch)
   - 의존성: vocab-data.js (window.VOCAB_DATA)
   ========================================================================== */
(function () {
  'use strict';

  /* ---------------------------------------------------------------- 설정 */
  var DATA = window.VOCAB_DATA || { words: [], units: {}, subjects: [], grades: [], curriculum: '2022 개정 교육과정' };
  var WORDS = DATA.words.slice();
  var WORDS_BY_ID = {};
  WORDS.forEach(function (w) { WORDS_BY_ID[w.id] = w; });

  var SUPABASE_URL = 'https://lriipdqtbbrktufnawee.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_Xg--eThKdGCzWfDJnheUTg_DlO5Y_Yr';
  var TABLE = 'vocab_progress';

  var DEFAULT_PROFILE = 'gw2027';
  var LS_PROFILE = 'gv_profile_v1';
  var LS_STATE_PREFIX = 'gv_state_v1_';
  var LS_META = 'gv_meta_v1';
  var LS_MUTE = 'gv_mute_v1';
  var SYNC_KEYS = ['mastered', 'wrong', 'stats'];
  var SUBJECT_CLASS = { '국어': 'kor', '사회': 'soc', '과학': 'sci' };

  /* 포켓몬 도감: img/ 폴더의 공식 포켓몬 PNG 42종만 사용 (기존 26종 + 신규 16종)
     - line: 진화 계보의 기본 id, stage: 0=기본 / 1=1차 진화 / 2=최종 진화
     - evoNext: 다음 진화 모습 — ✨ 진화하기! 버튼으로 🍬 이상한 사탕을 써서 진화해요 (1차 30 · 2차 80)
     - skill: 배틀 파트너 대표 기술명(moves[0]) — 기술 레벨 Lv.1~5는 포켓몬 계보별 🍬 사탕으로 강화 (회당 25 통일)
     - moves: 선택 가능한 기술 4개 (1번 안정형 · 2번 강타형 · 3번 콤보형 · 4번 보스킬러)
     - tier: normal(일반) / elite(강적) / legend(전설) / boss(보스) — HP·포획 보너스·합체 에너지가 달라요
     - hp: 야생 배틀 체력, recipeId: 합체·폼체인지 결과(완료 플래그는 stats.fusions)
     - 기본 해금은 피카츄(025) 단 1마리! 나머지는 어휘 활동·누적 XP·합체로 하나씩 열려요.
     - legend: true → 진화 없는 전설·환상 포켓몬 (상세 모달에 전설 안내 표시) */
  /* 합체·폼체인지 레시피 4종 — fusionEnergy는 누적 총량(줄지 않음), 소모는 fusionSpendLog에 기록, 완료 여부는 stats.fusions
     비용: 검왕/방패왕 80 · 화이트/블랙큐레무 120 (4종 전부 합치려면 총 400 에너지) */
  var FUSION_RECIPES = [
    { id: 'zacian-crowned', kind: 'form', energy: 80, req: ['zacian'], button: '👑 폼체인지!', title: '자시안 → 검왕 자시안' },
    { id: 'zamazenta-crowned', kind: 'form', energy: 80, req: ['zamazenta'], button: '👑 폼체인지!', title: '자마젠타 → 방패왕 자마젠타' },
    { id: 'kyurem-white', kind: 'fusion', energy: 120, req: ['kyurem', 'reshiram'], button: '⚡ 합체하기!', title: '큐레무 + 레시라무 → 화이트큐레무' },
    { id: 'kyurem-black', kind: 'fusion', energy: 120, req: ['kyurem', 'zekrom'], button: '⚡ 합체하기!', title: '큐레무 + 제크로무 → 블랙큐레무' }
  ];
  var FUSION_RECIPE_BY_ID = {};
  FUSION_RECIPES.forEach(function (r) { FUSION_RECIPE_BY_ID[r.id] = r; });

  /* 🎫 배틀 티켓: 하루 기본 3장 리필 · 최대 10장
     - 기본 퀴즈 · 짝 맞추기 · OX 스피드 1판 완료 시 +1장 (최대 10장)
     - 배틀 1판 시작 시 1장 소모 (승/패·중도 포기 무관) */
  var BATTLE_TICKET_DAILY = 3;
  var BATTLE_TICKET_MAX = 10;

  /* 배틀 상대 등급별 HP · 포획 보너스 XP · 합체 에너지 */
  var TIER_INFO = {
    normal: { key: 'normal', label: '일반', badge: '일반', hp: 100, captureXp: 10, energy: 1 },
    elite:  { key: 'elite', label: '강적', badge: '강적', hp: 150, captureXp: 15, energy: 2 },
    legend: { key: 'legend', label: '전설', badge: '전설', hp: 220, captureXp: 25, energy: 3 },
    boss:   { key: 'boss', label: '보스', badge: '👑 보스', hp: 300, captureXp: 35, energy: 5 }
  };

  /* 기술 4종: 1번(Lv.1 안정형) · 2번(Lv.2 강타형 +5) · 3번(Lv.3 콤보형 2콤보 이상 +10) · 4번(Lv.4 보스킬러 전설·보스 상대 +14)
     기술 해금은 포켓몬 계보별 기술 레벨(🍬 사탕 소모로 강화)을 따랐다 */
  var MOVE_KINDS = [
    { kind: 'stable', label: '안정형', badge: '기본', effect: '기본 데미지', reqLv: 1, reqCandy: 0 },
    { kind: 'power', label: '강타형', badge: '강타 +5', effect: '기본 데미지 +5', reqLv: 2, reqCandy: 15 },
    { kind: 'combo', label: '콤보형', badge: '2콤보 +10', effect: '2콤보 이상일 때 +10', reqLv: 3, reqCandy: 35 },
    { kind: 'boss', label: '보스킬러', badge: '보스 +14', effect: '전설·보스 상대 +14', reqLv: 4, reqCandy: 65 }
  ];

  var POKEMON = [
    {
      id: 'pikachu', no: '025', img: 'img/25.png', name: '피카츄',
      line: 'pikachu', stage: 0, evoNext: null, evoAt: 0, skill: '10만볼트',
      tier: 'normal', hp: 100, moves: ['10만볼트', '번개펀치', '볼트태클', '천둥의심판'],
      cond: '기본 해금', target: 1, unit: '',
      desc: '어휘 여행을 함께 시작하는 첫 번째 파트너! 번개처럼 빠르게 어휘를 맞혀요.',
      progress: function () { return [1, 1, '']; }
    },
    {
      id: 'bulbasaur', no: '001', img: 'img/1.png', name: '이상해씨',
      line: 'bulbasaur', stage: 0, evoNext: null, evoAt: 0, skill: '덩굴채찍',
      tier: 'normal', hp: 100, moves: ['덩굴채찍', '씨뿌리기', '리프스톰', '숲의심판'],
      cond: '카드 30개 외우기', target: 30, unit: '개',
      desc: '씨앗에서 싹이 트듯, 카드를 30개 외우면 어휘 공부의 첫걸음을 뗀 친구에게 찾아와요.',
      progress: function () { return [masteredCount(), 30, '개']; }
    },
    {
      id: 'squirtle', no: '007', img: 'img/7.png', name: '꼬부기',
      line: 'squirtle', stage: 0, evoNext: null, evoAt: 0, skill: '물대포',
      tier: 'normal', hp: 100, moves: ['물대포', '거품광선', '하이드로펌프', '파도의심판'],
      cond: '퀴즈 5번 끝까지 풀기', target: 5, unit: '번',
      desc: '퀴즈를 5번 끝까지 해내면 물결을 타고 등장해요.',
      progress: function () { return [state.stats.quizCount, 5, '번']; }
    },
    {
      id: 'eevee', no: '133', img: 'img/133.png', name: '이브이',
      line: 'eevee', stage: 0, evoNext: null, evoAt: 0, skill: '전광석화',
      tier: 'normal', hp: 100, moves: ['전광석화', '물기', '최후의수단', '진화의심판'],
      cond: '연속 출석 5일', target: 5, unit: '일',
      desc: '5일 연속으로 어휘 공부를 하면 여러 모습으로 변신하는 이브이를 만나요.',
      progress: function () { return [calcStreak(), 5, '일']; }
    },
    {
      id: 'charizard', no: '006', img: 'img/6.png', name: '리자몽',
      line: 'charizard', stage: 0, evoNext: null, evoAt: 0, skill: '화염방사',
      tier: 'elite', hp: 150, moves: ['화염방사', '에어슬래시', '오버히트', '불꽃의심판'],
      cond: '퀴즈 만점 15번', target: 15, unit: '번',
      desc: '퀴즈에서 만점을 15번 받으면 하늘 높이 날아와요.',
      progress: function () { return [state.stats.perfectCount, 15, '번']; }
    },
    {
      id: 'treecko', no: '252', img: 'img/252.png', name: '나무지기',
      line: 'treecko', stage: 0, evoNext: 'grovyle', evoAt: 600, skill: '풀베기',
      tier: 'normal', hp: 100, moves: ['풀베기', '에너지볼', '덩굴채찍', '숲의심판'],
      cond: 'XP 300 모으기', target: 300, unit: 'XP',
      desc: '호연 지방의 풀 타입 스타팅! 누적 XP 300을 모으면 날렵하게 뛰어나와요.',
      progress: function () { return [Math.min(state.stats.xp, 300), 300, 'XP']; }
    },
    {
      id: 'grovyle', no: '253', img: 'img/253.png', name: '나무돌이',
      line: 'treecko', stage: 1, evoNext: 'sceptile', evoAt: 1500, skill: '잎날가르기',
      tier: 'elite', hp: 150, moves: ['잎날가르기', '풀베기', '리프블레이드', '숲의심판'],
      cond: '나무지기 진화 (🍬 30)', target: 30, unit: '🍬',
      desc: '나무지기가 진화한 모습! 잎처럼 날카로운 머리로 어휘를 척척 베어 내요.',
      progress: function () {
        if (evoStage('treecko') >= 1) return [30, 30, '🍬'];
        return [Math.min(getCandyBalance(), 30), 30, '🍬'];
      }
    },
    {
      id: 'sceptile', no: '254', img: 'img/254.png', name: '나무킹',
      line: 'treecko', stage: 2, evoNext: null, evoAt: 0, skill: '리프블레이드',
      tier: 'elite', hp: 150, moves: ['리프블레이드', '리프스톰', '드래곤클로', '숲의심판'],
      cond: '나무돌이 진화 (🍬 80)', target: 80, unit: '🍬',
      desc: '나무돌이의 최종 진화! 숲을 지키는 리프블레이드의 달인!',
      progress: function () {
        if (evoStage('treecko') >= 2) return [80, 80, '🍬'];
        return [Math.min(getCandyBalance(), 80), 80, '🍬'];
      }
    },
    {
      id: 'torchic', no: '255', img: 'img/255.png', name: '아차모',
      line: 'torchic', stage: 0, evoNext: 'combusken', evoAt: 650, skill: '불꽃세례',
      tier: 'normal', hp: 100, moves: ['불꽃세례', '할퀴기', '불대문자', '불꽃의심판'],
      cond: 'XP 350 모으기', target: 350, unit: 'XP',
      desc: '호연 지방의 불꽃 타입 스타팅! 누적 XP 350을 모으면 작은 몸속에 뜨거운 불꽃을 피워 올려요.',
      progress: function () { return [Math.min(state.stats.xp, 350), 350, 'XP']; }
    },
    {
      id: 'combusken', no: '256', img: 'img/256.png', name: '영치코',
      line: 'torchic', stage: 1, evoNext: 'blaziken', evoAt: 1500, skill: '더블킥',
      tier: 'elite', hp: 150, moves: ['더블킥', '불꽃세례', '블레이즈킥', '불꽃의심판'],
      cond: '아차모 진화 (🍬 30)', target: 30, unit: '🍬',
      desc: '아차모가 진화한 모습! 불꽃과 격투를 함께 다루는 강한 친구!',
      progress: function () {
        if (evoStage('torchic') >= 1) return [30, 30, '🍬'];
        return [Math.min(getCandyBalance(), 30), 30, '🍬'];
      }
    },
    {
      id: 'blaziken', no: '257', img: 'img/257.png', name: '번치코',
      line: 'torchic', stage: 2, evoNext: null, evoAt: 0, skill: '블레이즈킥',
      tier: 'elite', hp: 150, moves: ['블레이즈킥', '불대문자', '브레이브버드', '불꽃의심판'],
      cond: '영치코 진화 (🍬 80)', target: 80, unit: '🍬',
      desc: '영치코의 최종 진화! 블레이즈킥으로 불꽃을 내뿜어요!',
      progress: function () {
        if (evoStage('torchic') >= 2) return [80, 80, '🍬'];
        return [Math.min(getCandyBalance(), 80), 80, '🍬'];
      }
    },
    {
      id: 'mudkip', no: '258', img: 'img/258.png', name: '물짱이',
      line: 'mudkip', stage: 0, evoNext: 'marshtomp', evoAt: 700, skill: '진흙뿌리기',
      tier: 'normal', hp: 100, moves: ['진흙뿌리기', '물대포', '머드샷', '파도의심판'],
      cond: 'XP 400 모으기', target: 400, unit: 'XP',
      desc: '호연 지방의 물 타입 스타팅! 누적 XP 400을 모으면 머리의 큰 지느러미로 물결을 느껴요.',
      progress: function () { return [Math.min(state.stats.xp, 400), 400, 'XP']; }
    },
    {
      id: 'marshtomp', no: '259', img: 'img/259.png', name: '늪짱이',
      line: 'mudkip', stage: 1, evoNext: 'swampert', evoAt: 1500, skill: '머드샷',
      tier: 'elite', hp: 150, moves: ['머드샷', '진흙뿌리기', '탁류', '파도의심판'],
      cond: '물짱이 진화 (🍬 30)', target: 30, unit: '🍬',
      desc: '물짱이가 진화한 모습! 흙과 물을 함께 다루는 늪의 친구!',
      progress: function () {
        if (evoStage('mudkip') >= 1) return [30, 30, '🍬'];
        return [Math.min(getCandyBalance(), 30), 30, '🍬'];
      }
    },
    {
      id: 'swampert', no: '260', img: 'img/260.png', name: '대짱이',
      line: 'mudkip', stage: 2, evoNext: null, evoAt: 0, skill: '탁류',
      tier: 'elite', hp: 150, moves: ['탁류', '지진', '머드샷', '파도의심판'],
      cond: '늪짱이 진화 (🍬 80)', target: 80, unit: '🍬',
      desc: '늪짱이의 최종 진화! 탁류처럼 밀어붙이는 힘을 가졌어요!',
      progress: function () {
        if (evoStage('mudkip') >= 2) return [80, 80, '🍬'];
        return [Math.min(getCandyBalance(), 80), 80, '🍬'];
      }
    },
    {
      id: 'blissey', no: '242', img: 'img/242.png', name: '해피너스',
      line: 'blissey', stage: 0, evoNext: null, evoAt: 0, skill: '알낳기',
      tier: 'elite', hp: 150, moves: ['알낳기', '매지컬샤인', '하이퍼빔', '회복의심판'],
      cond: 'XP 800 모으기', target: 800, unit: 'XP',
      desc: '따뜻한 마음으로 알을 나눠 주는 회복 포켓몬! 누적 XP 800을 모으면 함께 기운이 솟아나요.',
      progress: function () { return [Math.min(state.stats.xp, 800), 800, 'XP']; }
    },
    {
      id: 'lucario', no: '448', img: 'img/448.png', name: '루카리오',
      line: 'lucario', stage: 0, evoNext: null, evoAt: 0, skill: '파동탄',
      tier: 'elite', hp: 150, moves: ['파동탄', '스톤에지', '인파이트', '파동의심판'],
      cond: 'XP 1,200 모으기', target: 1200, unit: 'XP',
      desc: '누적 XP 1,200을 모으면 파동을 느끼고 당당하게 나타나요.',
      progress: function () { return [Math.min(state.stats.xp, 1200), 1200, 'XP']; }
    },
    {
      id: 'greninja', no: '658', img: 'img/658.png', name: '개굴닌자',
      line: 'greninja', stage: 0, evoNext: null, evoAt: 0, skill: '물수리검',
      tier: 'elite', hp: 150, moves: ['물수리검', '거품광선', '하이드로펌프', '닌자의심판'],
      cond: '배틀 10승 (또는 XP 1,400)', target: 10, unit: '승',
      desc: '배틀에서 10승을 거두면 닌자처럼 등장해요. 누적 XP 1,400을 모아도 만날 수 있어요!',
      progress: function () {
        if (state.stats.xp >= 1400) return [10, 10, '승'];
        return [state.stats.battleWins, 10, '승'];
      }
    },
    {
      id: 'mewtwo', no: '150', img: 'img/150.png', name: '뮤츠',
      line: 'mewtwo', stage: 0, evoNext: null, evoAt: 0, skill: '사이코브레이크', legend: true,
      tier: 'legend', hp: 250, moves: ['사이코브레이크', '염력', '냉동빔', '초전설의심판'],
      cond: 'XP 1,600 모으기', target: 1600, unit: 'XP',
      desc: '인간이 만든 최강의 유전자 포켓몬! 누적 XP 1,600을 모으면 염력으로 등장해요.',
      progress: function () { return [Math.min(state.stats.xp, 1600), 1600, 'XP']; }
    },
    {
      id: 'lugia', no: '249', img: 'img/249.png', name: '루기아',
      line: 'lugia', stage: 0, evoNext: null, evoAt: 0, skill: '에어로블라스트', legend: true,
      tier: 'legend', hp: 250, moves: ['에어로블라스트', '제비반환', '하이드로펌프', '바다의심판'],
      cond: 'XP 1,800 모으기', target: 1800, unit: 'XP',
      desc: '바다의 신이라 불리는 전설의 포켓몬! 누적 XP 1,800을 모으면 에어로블라스트가 빛나요.',
      progress: function () { return [Math.min(state.stats.xp, 1800), 1800, 'XP']; }
    },
    {
      id: 'rayquaza', no: '384', img: 'img/384.png', name: '레쿠쟈',
      line: 'rayquaza', stage: 0, evoNext: null, evoAt: 0, skill: '화룡점정', legend: true,
      tier: 'legend', hp: 260, moves: ['화룡점정', '드래곤크루', '용성군', '하늘의심판'],
      cond: 'XP 2,000 모으기', target: 2000, unit: 'XP',
      desc: '하늘을 지키는 초고대 전설의 포켓몬! 누적 XP 2,000을 모으면 대기를 가르며 나타나요.',
      progress: function () { return [Math.min(state.stats.xp, 2000), 2000, 'XP']; }
    },
    {
      id: 'dialga', no: '483', img: 'img/483.png', name: '디아루가',
      line: 'dialga', stage: 0, evoNext: null, evoAt: 0, skill: '시간의포효', legend: true,
      tier: 'legend', hp: 260, moves: ['시간의포효', '드래곤클로', '러스터캐논', '시간의심판'],
      cond: 'XP 2,400 모으기', target: 2400, unit: 'XP',
      desc: '시간을 다스리는 전설의 포켓몬! 누적 XP 2,400을 모으면 시간의포효가 울려 퍼져요.',
      progress: function () { return [Math.min(state.stats.xp, 2400), 2400, 'XP']; }
    },
    {
      id: 'palkia', no: '484', img: 'img/484.png', name: '펄기아',
      line: 'palkia', stage: 0, evoNext: null, evoAt: 0, skill: '공간절단', legend: true,
      tier: 'legend', hp: 260, moves: ['공간절단', '하이드로펌프', '러스터캐논', '공간의심판'],
      cond: 'XP 2,400 모으기', target: 2400, unit: 'XP',
      desc: '공간을 다스리는 전설의 포켓몬! 누적 XP 2,400을 모으면 공간절단이 빛나요.',
      progress: function () { return [Math.min(state.stats.xp, 2400), 2400, 'XP']; }
    },
    {
      id: 'giratina', no: '487', img: 'img/487.png', name: '기라티나',
      line: 'giratina', stage: 0, evoNext: null, evoAt: 0, skill: '섀도다이브', legend: true,
      tier: 'legend', hp: 260, moves: ['섀도다이브', '드래곤클로', '섀도볼', '뒤틀린심판'],
      cond: 'XP 2,800 모으기', target: 2800, unit: 'XP',
      desc: '뒤틀린 세계를 지키는 전설의 포켓몬! 누적 XP 2,800을 모으면 그림자 속에서 나타나요.',
      progress: function () { return [Math.min(state.stats.xp, 2800), 2800, 'XP']; }
    },
    {
      id: 'kyurem', no: '646', img: 'img/646.png', name: '큐레무',
      line: 'kyurem', stage: 0, evoNext: null, evoAt: 0, skill: '얼다세계', legend: true,
      tier: 'legend', hp: 250, moves: ['얼다세계', '얼음숨결', '드래곤클로', '빙룡의심판'],
      cond: 'XP 3,000 모으기', target: 3000, unit: 'XP',
      desc: '차가운 얼음과 전설의 기운을 품은 거대한 드래곤! 누적 XP 3,000을 모으면 나타나요.',
      progress: function () { return [Math.min(state.stats.xp, 3000), 3000, 'XP']; }
    },
    {
      id: 'zacian', no: '888', img: 'img/888.png', name: '자시안',
      line: 'zacian', stage: 0, evoNext: null, evoAt: 0, skill: '거수참', legend: true,
      tier: 'legend', hp: 250, moves: ['거수참', '베어가르기', '성검베기', '왕검의심판'],
      cond: 'XP 3,400 모으기', target: 3400, unit: 'XP',
      desc: '검을 물고 싸우는 갈라르의 전설! 누적 XP 3,400을 모으면 거수참이 빛나요.',
      progress: function () { return [Math.min(state.stats.xp, 3400), 3400, 'XP']; }
    },
    {
      id: 'arceus', no: '493', img: 'img/493.png', name: '아르세우스',
      line: 'arceus', stage: 0, evoNext: null, evoAt: 0, skill: '심판의뭉치', legend: true,
      tier: 'boss', hp: 350, moves: ['심판의뭉치', '신속', '파괴광선', '창조의심판'],
      cond: 'XP 4,000 모으기', target: 4000, unit: 'XP',
      desc: '모든 것을 창조했다는 최종 보스 전설의 포켓몬! 누적 XP 4,000을 모으면 심판의뭉치가 빛나요.',
      progress: function () { return [Math.min(state.stats.xp, 4000), 4000, 'XP']; }
    },
    {
      id: 'mimikyu', no: '778', img: 'img/778.png', name: '따라큐',
      line: 'mimikyu', stage: 0, evoNext: null, evoAt: 0, skill: '그림자클로',
      tier: 'elite', hp: 150, moves: ['그림자클로', '달래주기', '섀도스니크', '둔갑의습격'],
      cond: '최고 콤보 20콤보', target: 20, unit: '콤보',
      desc: '들키지 않으려 천을 뒤집어쓴 인기 포켓몬! 배틀이나 퀴즈에서 20콤보를 달성하면 모습을 보여요.',
      progress: function () { return [state.stats.bestCombo, 20, '콤보']; }
    },
    {
      id: 'snorlax', no: '143', img: 'img/143.png', name: '잠만보',
      line: 'snorlax', stage: 0, evoNext: null, evoAt: 0, skill: '누르기',
      tier: 'elite', hp: 150, moves: ['누르기', '몸통박치기', '파괴광선', '잠만보의심판'],
      cond: '카드 100개 외우기', target: 100, unit: '개',
      desc: '배고프면 잠도 못 자는 큼직한 포켓몬! 카드를 100개 외우면 든든하게 함께해요.',
      progress: function () { return [masteredCount(), 100, '개']; }
    },
    {
      id: 'gengar', no: '094', img: 'img/94.png', name: '팬텀',
      line: 'gengar', stage: 0, evoNext: null, evoAt: 0, skill: '섀도볼',
      tier: 'elite', hp: 150, moves: ['섀도볼', '오물폭탄', '꿈먹기', '저주의심판'],
      cond: '오답 노트 20개 졸업', target: 20, unit: '개',
      desc: '그림자 속에서 장난치는 유령 포켓몬! 오답 노트 20개를 졸업하면 나타나요.',
      progress: function () { return [graduatedCount(), 20, '개']; }
    },
    {
      id: 'gardevoir', no: '282', img: 'img/282.png', name: '가디안',
      line: 'gardevoir', stage: 0, evoNext: null, evoAt: 0, skill: '문포스',
      tier: 'elite', hp: 150, moves: ['문포스', '사이코키네시스', '매지컬샤인', '수호의심판'],
      cond: '국어 40개 외우기', target: 40, unit: '개',
      desc: '소중한 사람을 지키는 다정한 포켓몬! 국어 단어를 40개 외우면 찾아와요.',
      progress: function () { return [masteredSubjectCount('국어'), 40, '개']; }
    },
    {
      id: 'garchomp', no: '445', img: 'img/445.png', name: '한카리아스',
      line: 'garchomp', stage: 0, evoNext: null, evoAt: 0, skill: '역린',
      tier: 'elite', hp: 150, moves: ['역린', '드래곤클로', '지진', '모래폭풍의심판'],
      cond: '사회 50개 외우기', target: 50, unit: '개',
      desc: '모래 속을 빠르게 달리는 드래곤! 사회 단어를 50개 외우면 든든한 파트너가 돼요.',
      progress: function () { return [masteredSubjectCount('사회'), 50, '개']; }
    },
    {
      id: 'metagross', no: '376', img: 'img/376.png', name: '메타그로스',
      line: 'metagross', stage: 0, evoNext: null, evoAt: 0, skill: '코멧펀치',
      tier: 'elite', hp: 150, moves: ['코멧펀치', '메탈클로', '불릿펀치', '강철의심판'],
      cond: '과학 50개 외우기', target: 50, unit: '개',
      desc: '컴퓨터보다 빠르게 계산하는 강철 포켓몬! 과학 단어를 50개 외우면 나타나요.',
      progress: function () { return [masteredSubjectCount('과학'), 50, '개']; }
    },
    {
      id: 'sylveon', no: '700', img: 'img/700.png', name: '님피아',
      line: 'sylveon', stage: 0, evoNext: null, evoAt: 0, skill: '미스트버스트',
      tier: 'elite', hp: 150, moves: ['미스트버스트', '매지컬샤인', '달빛블래스트', '요정의심판'],
      cond: '연속 출석 7일 (또는 카드 60개)', target: 7, unit: '일',
      desc: '리본 같은 촉수로 마음을 읽는 요정 포켓몬! 7일 연속 출석하거나 카드 60개를 외우면 만나요.',
      progress: function () {
        if (masteredCount() >= 60) return [7, 7, '일'];
        return [calcStreak(), 7, '일'];
      }
    },
    {
      id: 'reshiram', no: '643', img: 'img/643.png', name: '레시라무',
      line: 'reshiram', stage: 0, evoNext: null, evoAt: 0, skill: '푸른불꽃', legend: true,
      tier: 'legend', hp: 250, moves: ['푸른불꽃', '불꽃세례', '크로스플레임', '진리의불꽃'],
      cond: '배틀 25승', target: 25, unit: '승',
      desc: '진리를 불태우는 전설의 드래곤! 배틀에서 25승을 거두면 나타나요.',
      progress: function () { return [state.stats.battleWins, 25, '승']; }
    },
    {
      id: 'zekrom', no: '644', img: 'img/644.png', name: '제크로무',
      line: 'zekrom', stage: 0, evoNext: null, evoAt: 0, skill: '뇌격', legend: true,
      tier: 'legend', hp: 250, moves: ['뇌격', '번개돌진', '크로스썬더', '이상의번개'],
      cond: '배틀 40승', target: 40, unit: '승',
      desc: '이상을 향해 번개를 내리는 전설의 드래곤! 배틀 40승을 거두면 도전할 수 있어요.',
      progress: function () { return [state.stats.battleWins, 40, '승']; }
    },
    {
      id: 'ho-oh', no: '250', img: 'img/250.png', name: '칠색조', legend: true,
      line: 'ho-oh', stage: 0, evoNext: null, evoAt: 0, skill: '성스러운불꽃',
      tier: 'legend', hp: 250, moves: ['성스러운불꽃', '불새', '제비반환', '무지개의심판'],
      cond: '최고 콤보 35콤보 (또는 짝맞추기 20초 이내)', target: 35, unit: '콤보',
      desc: '무지개 너머에서 행복을 부르는 전설의 새! 35콤보를 달성하거나 짝맞추기를 20초 안에 끝내면 나타나요.',
      progress: function () {
        if (state.stats.matchBestSec > 0 && state.stats.matchBestSec <= 20) return [35, 35, '콤보'];
        return [state.stats.bestCombo, 35, '콤보'];
      }
    },
    {
      id: 'mew', no: '151', img: 'img/151.png', name: '뮤', legend: true,
      line: 'mew', stage: 0, evoNext: null, evoAt: 0, skill: '사이코키네시스',
      tier: 'legend', hp: 220, moves: ['사이코키네시스', '메가펀치', '에너지볼', '환상의심판'],
      cond: '퀴즈 만점 30번 (또는 OX 20문제 이상)', target: 30, unit: '번',
      desc: '모든 기술을 배울 수 있다는 환상의 포켓몬! 퀴즈 만점 30번이나 OX 20문제에 도전해요.',
      progress: function () {
        if (state.stats.oxBestScore >= 20) return [30, 30, '번'];
        return [state.stats.perfectCount, 30, '번'];
      }
    },
    {
      id: 'zamazenta', no: '889', img: 'img/889.png', name: '자마젠타', legend: true,
      line: 'zamazenta', stage: 0, evoNext: null, evoAt: 0, skill: '거수탄',
      tier: 'legend', hp: 250, moves: ['거수탄', '아이언헤드', '메탈버스트', '방패의심판'],
      cond: '배틀 50승 (또는 오답 노트 40개 졸업)', target: 50, unit: '승',
      desc: '방패처럼 굳건한 갈라르의 전설! 배틀 50승을 거두거나 오답 노트 40개를 졸업하면 나타나요.',
      progress: function () {
        if (graduatedCount() >= 40) return [50, 50, '승'];
        return [state.stats.battleWins, 50, '승'];
      }
    },
    {
      id: 'zacian-crowned', no: '10188', img: 'img/10188.png', name: '검왕 자시안', legend: true,
      line: 'zacian-crowned', stage: 0, evoNext: null, evoAt: 0, skill: '거수참',
      tier: 'boss', hp: 300, moves: ['거수참', '성검베기', '달빛참격', '왕검의심판'],
      recipeId: 'zacian-crowned', fusionName: '검왕 자시안',
      cond: '자시안 + ⚡합체 에너지 80 (폼체인지)', target: 80, unit: '⚡',
      desc: '자시안이 검을 완전히 해방한 왕의 모습! 폼체인지로 도감에 등록하고 최강 파트너로 삼아요.',
      progress: function () {
        if (fused('zacian-crowned')) return [80, 80, '⚡'];
        return [Math.min(getEnergyBalance(), 80), 80, '⚡'];
      }
    },
    {
      id: 'zamazenta-crowned', no: '10189', img: 'img/10189.png', name: '방패왕 자마젠타', legend: true,
      line: 'zamazenta-crowned', stage: 0, evoNext: null, evoAt: 0, skill: '거수탄',
      tier: 'boss', hp: 300, moves: ['거수탄', '황금방패', '방패강타', '왕패의심판'],
      recipeId: 'zamazenta-crowned', fusionName: '방패왕 자마젠타',
      cond: '자마젠타 + ⚡합체 에너지 80 (폼체인지)', target: 80, unit: '⚡',
      desc: '자마젠타가 방패를 완전히 해방한 왕의 모습! 폼체인지로 도감에 등록하고 최강 파트너로 삼아요.',
      progress: function () {
        if (fused('zamazenta-crowned')) return [80, 80, '⚡'];
        return [Math.min(getEnergyBalance(), 80), 80, '⚡'];
      }
    },
    {
      id: 'kyurem-white', no: '10023', img: 'img/10023.png', name: '화이트큐레무', legend: true,
      line: 'kyurem-white', stage: 0, evoNext: null, evoAt: 0, skill: '콜드플레어',
      tier: 'boss', hp: 320, moves: ['콜드플레어', '얼음숨결', '블리자드', '백룡의심판'],
      recipeId: 'kyurem-white', fusionName: '화이트큐레무',
      cond: '큐레무 + 레시라무 + ⚡합체 에너지 120', target: 120, unit: '⚡',
      desc: '큐레무가 레시라무와 하나로 합체한 모습! 콜드플레어로 얼음 세계를 얼려 버려요.',
      progress: function () {
        if (fused('kyurem-white')) return [120, 120, '⚡'];
        return [Math.min(getEnergyBalance(), 120), 120, '⚡'];
      }
    },
    {
      id: 'kyurem-black', no: '10022', img: 'img/10022.png', name: '블랙큐레무', legend: true,
      line: 'kyurem-black', stage: 0, evoNext: null, evoAt: 0, skill: '프리즈볼트',
      tier: 'boss', hp: 320, moves: ['프리즈볼트', '냉동펀치', '번개얼음', '흑룡의심판'],
      recipeId: 'kyurem-black', fusionName: '블랙큐레무',
      cond: '큐레무 + 제크로무 + ⚡합체 에너지 120', target: 120, unit: '⚡',
      desc: '큐레무가 제크로무와 하나로 합체한 모습! 프리즈볼트로 번개와 얼음을 함께 내려요.',
      progress: function () {
        if (fused('kyurem-black')) return [120, 120, '⚡'];
        return [Math.min(getEnergyBalance(), 120), 120, '⚡'];
      }
    }
  ];

  /* 이상한 사탕(🍬) 소모 비용 · 기술 레벨 Lv.1~5
     - 진화: 1차 30 · 2차 80
     - 기술 강화(포켓몬 계보별 개별 레벨): Lv.2~Lv.5 회당 25 통일 */
  var TECH_MAX_LV = 5;
  var CANDY_EVO_COST = { 1: 30, 2: 80 };
  var CANDY_SKILL_COST = { 2: 25, 3: 25, 4: 25, 5: 25 };

  var POKEMON_BY_ID = {};
  POKEMON.forEach(function (p) { POKEMON_BY_ID[p.id] = p; });
  var LINE_IDS = {};
  POKEMON.forEach(function (p) { if (p.stage === 0) LINE_IDS[p.line] = true; });

  /* ---------------------------------------------------------------- 상태 */
  var profile = DEFAULT_PROFILE;
  var state = null;
  var currentTab = 'home';
  // 학년 필터: 'default' = 내 학년 기준 기본 필터(3학년→3 / 4학년→3·4 / 5학년→4·5 / 6학년→5·6)
  var GRADES = [3, 4, 5, 6];
  var cardFilter = { grade: 'default', subject: 'all', unit: 'all', q: '', onlyUnmastered: false };
  var quizSetup = { grade: 'default', subject: 'all', unit: 'all', count: 5 };
  var quizPhase = 'setup';
  var quizMode = 'battle'; // 'battle' | 'match' | 'ox' | 'basic'
  var quiz = null;
  var battleSetup = { grade: 'default', subject: 'all', useWrong: false, partner: 'pikachu', wildMode: 'auto' };
  var matchSetup = { grade: 'default', subject: 'all' };
  var oxSetup = { grade: 'default', subject: 'all', mode: 'count' };
  var pendingGrade = 4;
  var battle = null;
  var matchGame = null;
  var oxGame = null;
  var matchTimerId = null;
  var oxTimerId = null;
  var soundMuted = false;
  var audio = { ctx: null, master: null };
  var flipped = {};
  var dexDotOn = false;
  var searchTimer = null;
  var syncTimer = null;
  var meta = { lastSync: null };
  var syncState = { status: 'local', busy: false, message: '' };

  /* ---------------------------------------------------------------- 유틸 */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fmtXp(n) {
    n = Number(n) || 0;
    return (n >= 0 ? '+' : '') + n + ' XP';
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function dateStr(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function todayStr() { return dateStr(new Date()); }
  function addDaysStr(s, delta) {
    var p = s.split('-');
    var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    d.setDate(d.getDate() + delta);
    return dateStr(d);
  }
  var DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];
  function fmtDateKo(d) {
    return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + DAY_NAMES[d.getDay()] + '요일';
  }
  function fmtTime(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function shuffle(arr) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }
  function hashStr(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function stableStringify(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
    return '{' + Object.keys(v).sort().map(function (k) {
      return JSON.stringify(k) + ':' + stableStringify(v[k]);
    }).join(',') + '}';
  }
  function scrollTop() { try { window.scrollTo(0, 0); } catch (e) {} }
  function hasBatchim(s) {
    var str = String(s || '');
    if (!str) return false;
    var c = str.charCodeAt(str.length - 1);
    if (c < 0xAC00 || c > 0xD7A3) return false;
    return ((c - 0xAC00) % 28) !== 0;
  }
  // '을/를' 처럼 짝으로 넘기면 받침에 맞는 조사를 붙여 줘요.
  function withJosa(word, pair) {
    var parts = String(pair).split('/');
    return word + (hasBatchim(word) ? parts[0] : parts[1]);
  }
  // 학습 코드: 공백 제거, 소문자, 한글·영문 소문자·숫자·-·_ 2~20자
  function normalizeProfileCode(raw) {
    return String(raw == null ? '' : raw).replace(/\s+/g, '').toLowerCase();
  }
  function isValidProfileCode(code) {
    return /^[a-z0-9가-힣_-]{2,20}$/.test(String(code || ''));
  }

  /* ---------------------------------------------------------------- 초성 퀴즈 보기 */
  var CHOSUNG_LIST = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  var LETTER_READING = {
    N: '엔', S: '에스', M: '엠', L: '엘', X: '엑스', O: '오', T: '티', V: '브이', U: '유',
    A: '에이', B: '비', C: '씨', D: '디', E: '이', F: '에프', G: '지', H: '에이치',
    I: '아이', J: '제이', K: '케이', P: '피', Q: '큐', R: '알', W: '더블유', Y: '와이', Z: '제트'
  };
  // 퀴즈에 보여 줄 초성: 띄어쓰기 위치는 살리고, 라틴 문자는 한국어 이름(엔·에스…)의 초성으로 센다.
  function quizChosung(text) {
    var s = '';
    String(text == null ? '' : text).split('').forEach(function (ch) {
      if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')) s += (LETTER_READING[ch.toUpperCase()] || ch.toUpperCase());
      else s += ch;
    });
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i), code = ch.charCodeAt(0);
      if (code >= 0xAC00 && code <= 0xD7A3) out += CHOSUNG_LIST.charAt(Math.floor((code - 0xAC00) / 588));
      else if (ch === ' ') out += ' ';
      else if (/[A-Za-z]/.test(ch)) out += ch.toUpperCase();
      else if (/[0-9]/.test(ch)) out += ch;
      else return '';
    }
    return out;
  }
  function normNoSpace(s) { return String(s == null ? '' : s).replace(/\s+/g, ''); }
  function chosungKeyOf(text) { return normNoSpace(quizChosung(text).replace(/ /g, '')); }
  // 정답과 초성이 100% 같은 실제 한국어 오답 보기 목록 (vocab-data.js 의 chosungDistractors)
  function chosungDistractorsFor(w) {
    if (!w || !Array.isArray(w.chosungDistractors)) return [];
    var ans = chosungKeyOf(w.word);
    if (!ans) return [];
    var seen = {};
    seen[ans] = true;
    var out = [];
    w.chosungDistractors.forEach(function (d) {
      var text = String(d == null ? '' : d).trim();
      var key = normNoSpace(text);
      if (!key || seen[key]) return;
      if (chosungKeyOf(text) !== ans) return;
      seen[key] = true;
      out.push(text);
    });
    return out;
  }
  function hasChosungOptions(w) { return chosungDistractorsFor(w).length >= 3; }
  function buildChosungOptions(w) {
    var opts = [{ key: w.id, text: w.word }];
    shuffle(chosungDistractorsFor(w).slice()).slice(0, 3).forEach(function (d, i) {
      opts.push({ key: 'd' + i, text: d });
    });
    return shuffle(opts);
  }

  /* ---------------------------------------------------------------- 효과음 (Web Audio API 합성 · 외부 음원 0개) */
  function loadMute() {
    try { soundMuted = localStorage.getItem(LS_MUTE) === '1'; } catch (e) { soundMuted = false; }
  }
  function saveMute() {
    try { localStorage.setItem(LS_MUTE, soundMuted ? '1' : '0'); } catch (e) {}
  }
  function ensureAudio() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audio.ctx) {
      try {
        audio.ctx = new AC();
        audio.master = audio.ctx.createGain();
        audio.master.gain.value = 0.5;
        audio.master.connect(audio.ctx.destination);
      } catch (e) { audio.ctx = null; audio.master = null; return null; }
    }
    if (audio.ctx.state === 'suspended') { try { audio.ctx.resume(); } catch (e) {} }
    return audio.ctx;
  }
  function renderMuteBtn() {
    var btn = document.getElementById('muteBtn');
    if (!btn) return;
    var icon = document.getElementById('muteIcon');
    if (icon) icon.textContent = soundMuted ? '🔇' : '🔊';
    btn.classList.toggle('is-muted', soundMuted);
    btn.setAttribute('aria-pressed', soundMuted ? 'true' : 'false');
    btn.setAttribute('aria-label', soundMuted ? '효과음 꺼짐 · 누르면 켜기' : '효과음 켜짐 · 누르면 끄기');
    btn.title = soundMuted ? '효과음 켜기' : '효과음 끄기';
  }
  function toggleMute() {
    soundMuted = !soundMuted;
    saveMute();
    renderMuteBtn();
    if (!soundMuted) { ensureAudio(); sfxFlip(); }
    toast(soundMuted ? '🔇 효과음을 껐어요' : '🔊 효과음을 켰어요', 1100);
  }
  function playTones(notes) {
    if (soundMuted) return;
    var ctx = ensureAudio();
    if (!ctx) return;
    try {
      var base = ctx.currentTime + 0.005;
      for (var i = 0; i < notes.length; i++) {
        var n = notes[i];
        var osc = ctx.createOscillator();
        var g = ctx.createGain();
        var t0 = base + (n.at || 0);
        var dur = n.dur || 0.12;
        osc.type = n.type || 'triangle';
        osc.frequency.setValueAtTime(n.f, t0);
        if (n.to) { try { osc.frequency.exponentialRampToValueAtTime(n.to, t0 + dur); } catch (e) {} }
        var vol = n.vol || 0.2;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(g);
        g.connect(audio.master);
        osc.start(t0);
        osc.stop(t0 + dur + 0.04);
      }
    } catch (e) {}
  }
  function sfxFlip() { playTones([{ f: 560, to: 760, dur: 0.06, vol: 0.12, type: 'triangle' }]); }
  function sfxCorrect() {
    playTones([
      { f: 784, at: 0, dur: 0.12, vol: 0.22, type: 'sine' },
      { f: 1046.5, at: 0.09, dur: 0.2, vol: 0.22, type: 'sine' },
      { f: 1318.5, at: 0.18, dur: 0.22, vol: 0.10, type: 'triangle' }
    ]);
  }
  function sfxCombo(level) {
    var steps = Math.min(5, 3 + Math.floor((Number(level) || 1) / 2));
    var scale = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    var notes = [];
    for (var i = 0; i < steps; i++) {
      notes.push({ f: scale[i], at: i * 0.055, dur: i === steps - 1 ? 0.24 : 0.1, vol: 0.2, type: 'triangle' });
    }
    notes.push({ f: scale[steps - 1] * 1.5, at: steps * 0.055, dur: 0.28, vol: 0.1, type: 'sine' });
    playTones(notes);
  }
  function sfxWrong() {
    playTones([
      { f: 233, to: 140, dur: 0.26, vol: 0.2, type: 'triangle' },
      { f: 175, to: 110, at: 0.1, dur: 0.24, vol: 0.14, type: 'sine' }
    ]);
  }
  function sfxAttack() {
    playTones([
      { f: 190, to: 70, dur: 0.1, vol: 0.2, type: 'square' },
      { f: 110, dur: 0.12, vol: 0.2, type: 'triangle' }
    ]);
  }
  function sfxHit() {
    playTones([
      { f: 150, to: 55, dur: 0.14, vol: 0.24, type: 'triangle' },
      { f: 320, to: 120, dur: 0.07, vol: 0.12, type: 'square' }
    ]);
  }
  function sfxCounter() { playTones([{ f: 130, to: 50, dur: 0.16, vol: 0.22, type: 'square' }]); }
  function sfxEncounter() {
    playTones([
      { f: 392, dur: 0.09, vol: 0.18, type: 'triangle' },
      { f: 587.3, at: 0.08, dur: 0.14, vol: 0.18, type: 'triangle' }
    ]);
  }
  function sfxVictory() {
    playTones([
      { f: 523.25, at: 0, dur: 0.12, vol: 0.2, type: 'square' },
      { f: 659.25, at: 0.12, dur: 0.12, vol: 0.2, type: 'square' },
      { f: 783.99, at: 0.24, dur: 0.12, vol: 0.2, type: 'square' },
      { f: 1046.5, at: 0.36, dur: 0.3, vol: 0.22, type: 'square' },
      { f: 783.99, at: 0.7, dur: 0.14, vol: 0.18, type: 'triangle' },
      { f: 1046.5, at: 0.84, dur: 0.34, vol: 0.22, type: 'triangle' },
      { f: 1318.5, at: 0.84, dur: 0.34, vol: 0.12, type: 'sine' }
    ]);
  }
  function sfxRecord() {
    playTones([
      { f: 880, at: 0, dur: 0.08, vol: 0.16, type: 'triangle' },
      { f: 1174.7, at: 0.07, dur: 0.08, vol: 0.16, type: 'triangle' },
      { f: 1318.5, at: 0.14, dur: 0.08, vol: 0.16, type: 'triangle' },
      { f: 1568, at: 0.21, dur: 0.08, vol: 0.18, type: 'triangle' },
      { f: 2093, at: 0.28, dur: 0.3, vol: 0.18, type: 'sine' },
      { f: 1046.5, at: 0.28, dur: 0.3, vol: 0.14, type: 'triangle' }
    ]);
  }
  function sfxFever() {
    playTones([
      { f: 420, to: 1250, dur: 0.28, vol: 0.2, type: 'sawtooth' },
      { f: 659.25, at: 0.24, dur: 0.1, vol: 0.16, type: 'square' },
      { f: 880, at: 0.32, dur: 0.1, vol: 0.16, type: 'square' },
      { f: 1174.7, at: 0.4, dur: 0.22, vol: 0.18, type: 'square' }
    ]);
  }
  function sfxCaptureStart() {
    playTones([
      { f: 300, to: 900, dur: 0.18, vol: 0.18, type: 'sine' },
      { f: 880, at: 0.55, dur: 0.05, vol: 0.14, type: 'triangle' },
      { f: 880, at: 1.05, dur: 0.05, vol: 0.14, type: 'triangle' },
      { f: 880, at: 1.55, dur: 0.05, vol: 0.16, type: 'triangle' }
    ]);
  }
  function sfxDefeat() {
    playTones([
      { f: 392, at: 0, dur: 0.2, vol: 0.16, type: 'triangle' },
      { f: 329.6, at: 0.2, dur: 0.2, vol: 0.16, type: 'triangle' },
      { f: 261.6, at: 0.4, dur: 0.2, vol: 0.16, type: 'triangle' },
      { f: 196, at: 0.6, dur: 0.4, vol: 0.16, type: 'triangle' }
    ]);
  }
  // 진화 팡파레 (반짝반짝 상승음)
  function sfxEvolve() {
    playTones([
      { f: 523.25, at: 0, dur: 0.12, vol: 0.2, type: 'triangle' },
      { f: 659.25, at: 0.12, dur: 0.12, vol: 0.2, type: 'triangle' },
      { f: 783.99, at: 0.24, dur: 0.12, vol: 0.2, type: 'triangle' },
      { f: 1046.5, at: 0.36, dur: 0.16, vol: 0.22, type: 'triangle' },
      { f: 783.99, at: 0.54, dur: 0.1, vol: 0.18, type: 'sine' },
      { f: 1046.5, at: 0.64, dur: 0.12, vol: 0.22, type: 'sine' },
      { f: 1318.5, at: 0.76, dur: 0.14, vol: 0.22, type: 'sine' },
      { f: 1568, at: 0.9, dur: 0.4, vol: 0.24, type: 'sine' },
      { f: 2093, at: 0.9, dur: 0.4, vol: 0.12, type: 'triangle' }
    ]);
  }
  // 기술 강화 효과음 (파워업)
  function sfxPowerUp() {
    playTones([
      { f: 440, to: 880, dur: 0.18, vol: 0.18, type: 'triangle' },
      { f: 880, at: 0.16, dur: 0.1, vol: 0.18, type: 'square' },
      { f: 1174.7, at: 0.26, dur: 0.24, vol: 0.2, type: 'square' }
    ]);
  }

  /* ---------------------------------------------------------------- 토스트·색종이·모달 */
  function toast(msg, ms) {
    var wrap = document.getElementById('toastWrap');
    if (!wrap) return;
    var el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(function () {
      el.classList.add('out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 320);
    }, ms || 1900);
  }

  var CONFETTI_COLORS = ['#FFD45E', '#5CB4F5', '#F0645A', '#34C193', '#7E70F2', '#FF9F43'];
  function confettiBurst() {
    var layer = document.getElementById('confettiLayer');
    if (!layer) return;
    var prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;
    var cx = window.innerWidth / 2;
    var cy = window.innerHeight * 0.42;
    for (var i = 0; i < 18; i++) {
      var p = document.createElement('span');
      p.className = 'confetti-piece';
      var angle = (Math.PI * 2 * i) / 18 + Math.random() * 0.5;
      var dist = 90 + Math.random() * 150;
      p.style.left = (cx + (Math.random() * 40 - 20)) + 'px';
      p.style.top = (cy + (Math.random() * 30 - 15)) + 'px';
      p.style.background = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
      p.style.setProperty('--dx', Math.round(Math.cos(angle) * dist) + 'px');
      p.style.setProperty('--dy', Math.round(Math.sin(angle) * dist + 90) + 'px');
      p.style.setProperty('--rot', Math.round(Math.random() * 540 - 270) + 'deg');
      layer.appendChild(p);
      (function (node) { setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 1100); })(p);
    }
  }

  var modalRoot = null;
  var modalReturnFocus = null;
  var modalLocked = false;
  function openModal(html) {
    modalRoot = document.getElementById('modalRoot');
    modalReturnFocus = document.activeElement;
    modalRoot.innerHTML = '<div class="modal" role="dialog" aria-modal="true">' + html + '</div>';
    modalRoot.hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeModal() {
    modalRoot = document.getElementById('modalRoot');
    if (!modalRoot) return;
    modalRoot.hidden = true;
    modalRoot.innerHTML = '';
    document.body.style.overflow = '';
    if (modalReturnFocus && modalReturnFocus.focus) { try { modalReturnFocus.focus(); } catch (e) {} }
    modalReturnFocus = null;
  }
  function isModalOpen() { return modalRoot && !modalRoot.hidden; }

  /* ---------------------------------------------------------------- 상태 저장/불러오기 */
  function defaultStats() {
    return {
      xp: 0, quizCount: 0, perfectCount: 0, attempts: 0, correct: 0,
      battleWins: 0, bestCombo: 0, matchBestSec: 0, oxBestScore: 0,
      myGrade: 4, myGradeAt: 0,
      days: {}, dexSeen: {},
      evolutions: {}, skillLevels: {}, skillGlobalMigrated: false,
      fusionEnergy: 0, fusionSpendLog: {}, fusions: {}, selectedSkills: {}, selectedSkillsAt: {},
      candyEarned: 0, candyCardMilestones: 0, legacyCandyBonus: 0, candyMigrated: true, candySpendLog: {},
      battleTickets: 0, battleTicketDate: '', battleTicketBase: 0, battleTicketEarned: 0, battleTicketSpent: 0
    };
  }
  // 진화 단계(0/1/2) · 기술 레벨 저장 값(0~4 → Lv.1~5) 정리
  function sanitizeEvolutionMap(v) {
    var out = {};
    if (!v || typeof v !== 'object') return out;
    Object.keys(v).forEach(function (k) {
      if (!LINE_IDS[k]) return;
      var n = Number(v[k]);
      if (!isFinite(n) || n <= 0) return;
      out[k] = Math.max(0, Math.min(2, Math.floor(n)));
    });
    return out;
  }
  // 기술 레벨(포켓몬 계보별 개별 레벨, Lv.1~5) — 저장은 2 이상만 (값이 없으면 Lv.1)
  function sanitizeSkillLevels(v) {
    var out = {};
    if (!v || typeof v !== 'object') return out;
    Object.keys(v).forEach(function (k) {
      if (!LINE_IDS[k]) return;
      var n = Number(v[k]);
      if (!isFinite(n) || n <= 1) return;
      out[k] = Math.max(2, Math.min(TECH_MAX_LV, Math.floor(n)));
    });
    return out;
  }
  // 구버전 기술 맵(stats.skills, 0-based 0~4) → 신규 skillLevels(1-based Lv.2~5)로 변환해 보존
  function sanitizeSkillMap(v) {
    var out = {};
    if (!v || typeof v !== 'object') return out;
    Object.keys(v).forEach(function (k) {
      if (!LINE_IDS[k]) return;
      var n = Number(v[k]);
      if (!isFinite(n) || n <= 0) return;
      var lv = Math.max(1, Math.min(TECH_MAX_LV, Math.floor(n) + 1));
      if (lv > 1) out[k] = lv;
    });
    return out;
  }
  // 이상한 사탕 소모 원장: 'evo:<line>:<1|2>' · 'skill:<line>:<2..5>' 키만 유지
  function sanitizeCandySpendLog(v) {
    var out = {};
    if (!v || typeof v !== 'object') return out;
    Object.keys(v).forEach(function (k) {
      var parts = String(k).split(':');
      var ok = false;
      if (parts.length === 3 && LINE_IDS[parts[1]]) {
        if (parts[0] === 'evo' && (parts[2] === '1' || parts[2] === '2')) ok = true;
        if (parts[0] === 'skill') {
          var lv = Number(parts[2]);
          if (lv >= 2 && lv <= TECH_MAX_LV) ok = true;
        }
      }
      if (!ok) return;
      var amt = Number(v[k]);
      if (isFinite(amt) && amt > 0) out[k] = Math.floor(amt);
    });
    return out;
  }
  // 합체 에너지 소모 원장: 레시피 id별 소모량
  function sanitizeFusionSpendLog(v) {
    var out = {};
    if (!v || typeof v !== 'object') return out;
    Object.keys(v).forEach(function (k) {
      if (!FUSION_RECIPE_BY_ID[k]) return;
      var amt = Number(v[k]);
      if (isFinite(amt) && amt > 0) out[k] = Math.floor(amt);
    });
    return out;
  }
  // 합체·폼체인지 완료 플래그 (레시피 대상 id만 true로 정리)
  function sanitizeFusionMap(v) {
    var out = {};
    if (!v || typeof v !== 'object') return out;
    Object.keys(v).forEach(function (k) {
      if (!FUSION_RECIPE_BY_ID[k]) return;
      if (v[k]) out[k] = true;
    });
    return out;
  }
  // 선택한 기술 번호(0~3) — 포켓몬 계보(line)별로 저장
  function sanitizeSelectedSkills(v) {
    var out = {};
    if (!v || typeof v !== 'object') return out;
    Object.keys(v).forEach(function (k) {
      if (!LINE_IDS[k]) return;
      var n = Number(v[k]);
      if (!isFinite(n) || n < 0) return;
      out[k] = Math.max(0, Math.min(MOVE_KINDS.length - 1, Math.floor(n)));
    });
    return out;
  }
  function sanitizeSelectedSkillsAt(v) {
    var out = {};
    if (!v || typeof v !== 'object') return out;
    Object.keys(v).forEach(function (k) {
      if (!LINE_IDS[k]) return;
      var n = Number(v[k]);
      if (isFinite(n) && n > 0) out[k] = n;
    });
    return out;
  }
  function validGrade(g) {
    var n = Number(g);
    return GRADES.indexOf(n) !== -1 ? n : null;
  }
  // 내 학년 (기존 기기·미설정은 4학년으로 보정)
  function myGrade() {
    return validGrade(state && state.stats ? state.stats.myGrade : 4) || 4;
  }
  // 내 학년 기준 기본 필터: 3학년→3 / 4학년→3·4 / 5학년→4·5 / 6학년→5·6
  function defaultGrades() {
    var g = myGrade();
    return g === 3 ? [3] : [g - 1, g];
  }
  function gradesForFilter(v) {
    if (v === 'all') return null;
    if (v === 'default' || v == null || v === '') return defaultGrades();
    var n = Number(v);
    return GRADES.indexOf(n) !== -1 ? [n] : defaultGrades();
  }
  function gradeMatches(v, grade) {
    var arr = gradesForFilter(v);
    return !arr || arr.indexOf(Number(grade)) !== -1;
  }
  function defaultGradeChipLabel() {
    return '기본(' + defaultGrades().join('·') + '학년)';
  }
  function gradeFilterLabel(v) {
    if (v === 'all') return '전체 학년';
    if (v === 'default') return defaultGrades().join('·') + '학년(기본)';
    return v + '학년';
  }
  function gradeChipItems() {
    return [['default', defaultGradeChipLabel()], ['3', '3학년'], ['4', '4학년'], ['5', '5학년'], ['6', '6학년'], ['all', '전체']];
  }
  function gradeOptButtons(selected) {
    return GRADES.map(function (g) {
      var on = Number(selected) === g;
      return '<button type="button" class="fchip grade-opt' + (on ? ' active' : '') + '" data-grade-opt="' + g + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + g + '학년</button>';
    }).join('');
  }
  function updateGradeOptButtons() {
    $all('[data-grade-opt]').forEach(function (b) {
      var on = Number(b.getAttribute('data-grade-opt')) === Number(pendingGrade);
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  // 3학년에게는 4학년 예습 안내를 띄운다
  function gradePreviewHintHTML() {
    if (myGrade() !== 3) return '';
    return '<p class="setup-note grade-preview-hint">📗 3학년이에요. 4학년 예습을 미리 보고 싶으면 <b>4학년</b> 버튼을 눌러요.</p>';
  }
  function resetGradeFilters() {
    cardFilter.grade = 'default'; cardFilter.unit = 'all';
    quizSetup.grade = 'default'; quizSetup.unit = 'all';
    battleSetup.grade = 'default';
    matchSetup.grade = 'default';
    oxSetup.grade = 'default';
  }
  function setMyGradeValue(g, at) {
    g = validGrade(g) || 4;
    if (!state || !state.stats) return;
    state.stats.myGrade = g;
    state.stats.myGradeAt = Number(at) || Date.now();
  }
  function blankState(profileCode) {
    var st = defaultStats();
    return { profileCode: profileCode, mastered: {}, removed: {}, wrong: {}, stats: st, evolutions: st.evolutions };
  }
  function normalizeState(raw, profileCode) {
    var s = blankState(profileCode);
    if (!raw || typeof raw !== 'object') return s;
    s.mastered = (raw.mastered && typeof raw.mastered === 'object') ? raw.mastered : {};
    s.removed = (raw.removed && typeof raw.removed === 'object') ? raw.removed : {};
    s.wrong = (raw.wrong && typeof raw.wrong === 'object') ? raw.wrong : {};
    // 오답 노트 졸업 보너스(+5 XP)는 단어당 최초 1회: 이미 졸업한 기존 단어는 지급 완료로 표시
    Object.keys(s.wrong).forEach(function (id) {
      var wr = s.wrong[id];
      if (wr && typeof wr === 'object' && Number(wr.grad) > 0) wr.gradBonusPaid = true;
    });
    var st = raw.stats && typeof raw.stats === 'object' ? raw.stats : {};
    var d = defaultStats();
    ['xp', 'quizCount', 'perfectCount', 'attempts', 'correct', 'battleWins', 'bestCombo', 'oxBestScore'].forEach(function (k) {
      var v = Number(st[k]);
      d[k] = isFinite(v) && v > 0 ? v : 0;
    });
    var mb = Number(st.matchBestSec);
    d.matchBestSec = isFinite(mb) && mb > 0 ? Math.round(mb * 10) / 10 : 0;
    // 내 학년: 값이 없으면 기존 기기 기준 4학년으로 보정
    d.myGrade = validGrade(st.myGrade) || 4;
    d.myGradeAt = Number(st.myGradeAt) > 0 ? Number(st.myGradeAt) : 0;
    d.days = (st.days && typeof st.days === 'object') ? st.days : {};
    d.dexSeen = (st.dexSeen && typeof st.dexSeen === 'object') ? st.dexSeen : {};
    // 진화·기술 레벨: stats 안(구버전은 최상위)에 저장된 값을 정리해 불러와요
    d.evolutions = sanitizeEvolutionMap((st.evolutions && typeof st.evolutions === 'object') ? st.evolutions : raw.evolutions);
    // 기술 레벨(개별 계보): 신규 skillLevels(1~5) + 구버전 skills(0-based 맵)·전역 skillLevel 보존 마이그레이션
    d.skillLevels = sanitizeSkillLevels(st.skillLevels);
    var legacySk = (st.skills && typeof st.skills === 'object') ? st.skills : (raw.skills && typeof raw.skills === 'object' ? raw.skills : null);
    var legacySkLv = sanitizeSkillMap(legacySk);
    Object.keys(legacySkLv).forEach(function (k) {
      if (legacySkLv[k] > (d.skillLevels[k] || 1)) d.skillLevels[k] = legacySkLv[k];
    });
    d.skillGlobalMigrated = st.skillGlobalMigrated === true;
    var gslRaw = st.skillLevel != null ? st.skillLevel : raw.skillLevel;
    var gsl = Number(gslRaw);
    if (!d.skillGlobalMigrated && gslRaw != null && isFinite(gsl) && gsl > 1) {
      gsl = Math.min(TECH_MAX_LV, Math.floor(gsl));
      Object.keys(LINE_IDS).forEach(function (line) {
        var used = line === 'pikachu' || Number(d.evolutions[line] || 0) > 0;
        if (!used) {
          POKEMON.forEach(function (p) { if (p.line === line && d.dexSeen[p.id]) used = true; });
        }
        if (used && gsl > (d.skillLevels[line] || 1)) d.skillLevels[line] = gsl;
      });
      d.skillGlobalMigrated = true;
    }
    // 합체 에너지(누적 총량) · 합체 완료 플래그 · 선택한 기술 — 모두 stats 안에 저장
    var fe = Number(st.fusionEnergy);
    d.fusionEnergy = isFinite(fe) && fe > 0 ? Math.floor(fe) : 0;
    d.fusionSpendLog = sanitizeFusionSpendLog(st.fusionSpendLog);
    d.fusions = sanitizeFusionMap(st.fusions);
    d.selectedSkills = sanitizeSelectedSkills(st.selectedSkills);
    d.selectedSkillsAt = sanitizeSelectedSkillsAt(st.selectedSkillsAt);
    // 🍬 이상한 사탕: 활동 누적·마일스톤·기존 유저 1회 보정·소모 원장
    var ce = Number(st.candyEarned);
    d.candyEarned = isFinite(ce) && ce > 0 ? Math.floor(ce) : 0;
    var cm = Number(st.candyCardMilestones);
    d.candyCardMilestones = isFinite(cm) && cm > 0 ? Math.floor(cm) : 0;
    var lc = Number(st.legacyCandyBonus);
    d.legacyCandyBonus = isFinite(lc) && lc > 0 ? Math.floor(lc) : 0;
    d.candySpendLog = sanitizeCandySpendLog(st.candySpendLog);
    d.candyMigrated = st.candyMigrated === true;
    if (!d.candyMigrated) {
      // 기존 유저 1회 자동 보정: Math.floor(누적 XP / 100) 사탕 (재실행해도 중복 지급 없음)
      d.legacyCandyBonus = Math.max(d.legacyCandyBonus, Math.floor(d.xp / 100));
      // 이미 외운 카드의 10개 마일스톤은 소급 지급하지 않고 카운터만 맞춰 둠
      var mc = 0;
      WORDS.forEach(function (w) {
        var mv = Number(s.mastered[w.id] || 0), rv = Number(s.removed[w.id] || 0);
        if (mv > 0 && mv > rv) mc++;
      });
      d.candyCardMilestones = Math.max(d.candyCardMilestones, Math.floor(mc / 10));
      d.candyMigrated = true;
    }
    // 🎫 배틀 티켓: 날짜별 일일 원장(base + earned − spent) · 날짜가 바뀌었거나 첫 로드/기존 유저면 최소 3장 리필
    d.battleTicketDate = sanitizeTicketDate(st.battleTicketDate);
    d.battleTicketBase = clampTicketCount(st.battleTicketBase);
    var bte = Number(st.battleTicketEarned);
    d.battleTicketEarned = isFinite(bte) && bte > 0 ? Math.floor(bte) : 0;
    var bts = Number(st.battleTicketSpent);
    d.battleTicketSpent = isFinite(bts) && bts > 0 ? Math.floor(bts) : 0;
    var btt = Number(st.battleTickets);
    d.battleTickets = isFinite(btt) && btt > 0 ? clampTicketCount(btt) : 0;
    ensureBattleTicketDay(d);
    s.stats = d;
    s.evolutions = d.evolutions;
    // 알 수 없는 id 정리
    Object.keys(s.mastered).forEach(function (id) { if (!WORDS_BY_ID[id]) delete s.mastered[id]; });
    Object.keys(s.wrong).forEach(function (id) { if (!WORDS_BY_ID[id]) delete s.wrong[id]; });
    return s;
  }
  function loadState(profileCode) {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(LS_STATE_PREFIX + profileCode) || 'null'); } catch (e) { raw = null; }
    var s = normalizeState(raw, profileCode);
    return s;
  }
  function saveLocal() {
    try {
      localStorage.setItem(LS_STATE_PREFIX + state.profileCode, JSON.stringify({
        mastered: state.mastered, removed: state.removed, wrong: state.wrong, stats: state.stats,
        evolutions: state.evolutions, savedAt: Date.now()
      }));
    } catch (e) { /* 저장 공간이 없으면 조용히 넘어감 */ }
  }
  function loadMeta() {
    try {
      var m = JSON.parse(localStorage.getItem(LS_META) || 'null');
      if (m && typeof m === 'object') meta = { lastSync: m.lastSync || null };
    } catch (e) { meta = { lastSync: null }; }
  }
  function saveMeta() {
    try { localStorage.setItem(LS_META, JSON.stringify(meta)); } catch (e) {}
  }

  /* ---------------------------------------------------------------- 학습 지표 */
  function isMastered(id) {
    var m = Number(state.mastered[id] || 0);
    var r = Number(state.removed[id] || 0);
    return m > 0 && m > r;
  }
  function masteredCount(list) {
    var arr = list || WORDS;
    var n = 0;
    for (var i = 0; i < arr.length; i++) if (isMastered(arr[i].id)) n++;
    return n;
  }
  function masteredSubjectCount(subject) {
    return countWords(function (w) { return w.subject === subject && isMastered(w.id); });
  }
  function countWords(fn) {
    var n = 0;
    for (var i = 0; i < WORDS.length; i++) if (fn(WORDS[i])) n++;
    return n;
  }
  function masteredByGrade(g) { return countWords(function (w) { return w.grade === g && isMastered(w.id); }); }
  function pctOf(done, total) { return total > 0 ? Math.round((done * 100) / total) : 0; }
  function subjectStats(subject, grade) {
    var total = 0, done = 0;
    for (var i = 0; i < WORDS.length; i++) {
      var w = WORDS[i];
      if (w.subject !== subject) continue;
      if (grade && w.grade !== grade) continue;
      total++;
      if (isMastered(w.id)) done++;
    }
    return { total: total, done: done, pct: pctOf(done, total) };
  }
  function minSubjectPct() {
    var min = 100;
    DATA.subjects.forEach(function (subj) {
      var s = subjectStats(subj, null);
      if (s.pct < min) min = s.pct;
    });
    return min;
  }
  function activeWrongIds() {
    var out = [];
    Object.keys(state.wrong).forEach(function (id) {
      if (!WORDS_BY_ID[id]) return;
      var w = state.wrong[id] || {};
      var last = Number(w.last || 0), grad = Number(w.grad || 0);
      if (!grad || grad < last) out.push(id);
    });
    return out;
  }
  function graduatedCount() {
    var n = 0;
    Object.keys(state.wrong).forEach(function (id) {
      if (!WORDS_BY_ID[id]) return;
      var w = state.wrong[id] || {};
      var last = Number(w.last || 0), grad = Number(w.grad || 0);
      if (grad && grad >= last) n++;
    });
    return n;
  }
  function calcStreak() {
    var days = state.stats.days || {};
    var today = todayStr();
    var cur = days[today] ? today : addDaysStr(today, -1);
    var streak = 0;
    var guard = 0;
    while (days[cur] && guard < 3660) { streak++; cur = addDaysStr(cur, -1); guard++; }
    return streak;
  }
  function recordDay(ts) {
    var key = dateStr(new Date(ts));
    state.stats.days[key] = Number(state.stats.days[key] || 0) + 1;
  }
  function isUnlocked(p) {
    if (!p) return false;
    // 합체·폼체인지 결과는 합체를 완료해야 열려요
    if (p.recipeId) {
      if (fused(p.id)) return true;
      if (state && state.stats && state.stats.dexSeen && state.stats.dexSeen[p.id]) return true;
      return false;
    }
    // 진화체는 XP만으로가 아니라 ✨ 진화하기! 를 눌러 도감에 등록돼요
    if (p.stage > 0) return evoStage(p.line) >= p.stage;
    // 기존 해금 보존: 해금 조건이 상향돼도 이미 도감에 기록된 포켓몬은 잠기지 않아요
    if (state && state.stats && state.stats.dexSeen && state.stats.dexSeen[p.id]) return true;
    var pr = p.progress();
    return pr[0] >= pr[1];
  }
  function unlockedCount() {
    var n = 0;
    POKEMON.forEach(function (p) { if (isUnlocked(p)) n++; });
    return n;
  }

  /* ---------------------------------------------------------------- 성장 (진화·기술 레벨) */
  function evoStage(lineId) {
    if (!state || !state.evolutions) return 0;
    return Number(state.evolutions[lineId] || 0) || 0;
  }
  function formByStage(lineId, stage) {
    var found = null;
    POKEMON.forEach(function (p) { if (p.line === lineId && p.stage === stage) found = p; });
    return found;
  }
  function formById(id) { return POKEMON_BY_ID[id] || null; }
  function currentForm(lineId) {
    return formByStage(lineId, evoStage(lineId)) || formByStage(lineId, 0) || formById(lineId) || POKEMON[0];
  }
  function lineForms(lineId) {
    var out = POKEMON.filter(function (p) { return p.line === lineId; });
    return out.sort(function (a, b) { return a.stage - b.stage; });
  }
  function nextFormOf(p) {
    if (!p || !p.evoNext) return null;
    return formById(p.evoNext) || formByStage(p.line, p.stage + 1);
  }
  // 진화 비용: 현재 단계 0 → 1차 진화 30 🍬 · 1 → 2차 진화 80 🍬 (포켓몬 상세 모달에서 소모)
  function evoCostForStage(stage) {
    return CANDY_EVO_COST[Number(stage) + 1] || 0;
  }
  function canEvolveForm(p) {
    return !!(p && p.evoNext && state && state.stats && getCandyBalance() >= evoCostForStage(p.stage));
  }
  function techLevel(lineId) {
    var n = Number(state && state.stats && state.stats.skillLevels ? state.stats.skillLevels[lineId] || 1 : 1);
    if (!isFinite(n) || n < 1) n = 1;
    return Math.max(1, Math.min(TECH_MAX_LV, Math.floor(n)));
  }
  function techNextLevel(lineId) {
    var lv = techLevel(lineId);
    return lv < TECH_MAX_LV ? lv + 1 : null;
  }
  function techNextCost(lineId) {
    var nl = techNextLevel(lineId);
    return nl ? (CANDY_SKILL_COST[nl] || null) : null;
  }
  // 다음 기술 레벨까지 모아야 할 사탕 수 (최고 레벨이면 null)
  function canSkillUp(lineId) {
    var cost = techNextCost(lineId);
    return cost !== null && cost !== undefined && !!state && !!state.stats && getCandyBalance() >= cost;
  }
  // 기술 레벨에 따른 기본 데미지: Lv.1 22 · Lv.2 24 · Lv.3 26 · Lv.4 28 · Lv.5 30
  function battleBaseDamage(lineId) {
    return BATTLE_BASE_DMG + 2 * (techLevel(lineId) - 1);
  }

  /* ---------------------------------------------------------------- 기술 선택 (4종) · 합체 에너지 */
  // 포켓몬마다 기술 4개: 1번 안정형(+0) · 2번 강타형(+5) · 3번 콤보형(2콤보 이상 +10) · 4번 보스킬러(전설·보스 상대 +14)
  function movesFor(pokemonOrLine) {
    var p;
    if (typeof pokemonOrLine === 'string') {
      // 계보(line)로 부르면 지금 파트너 모습(진화 후 모습)의 기술을 돌려줘요
      p = currentForm(pokemonOrLine) || formByStage(pokemonOrLine, 0) || formById(pokemonOrLine);
    } else {
      p = pokemonOrLine;
    }
    var fallback = (p && p.skill) ? p.skill : '어휘 공격';
    var names = (p && Array.isArray(p.moves) && p.moves.length) ? p.moves : [fallback];
    var out = [];
    for (var i = 0; i < MOVE_KINDS.length; i++) {
      var k = MOVE_KINDS[i];
      out.push({
        idx: i, name: names[i] || fallback,
        kind: k.kind, label: k.label, badge: k.badge, effect: k.effect,
        reqLv: k.reqLv, reqCandy: k.reqCandy
      });
    }
    return out;
  }
  function selectedSkillIndex(lineId) {
    var n = Number(state && state.stats && state.stats.selectedSkills ? state.stats.selectedSkills[lineId] : 0);
    if (!isFinite(n) || n < 0) n = 0;
    return Math.max(0, Math.min(MOVE_KINDS.length - 1, Math.floor(n)));
  }
  function selectedMove(lineId) {
    var arr = movesFor(lineId);
    var lv = techLevel(lineId);
    var idx = selectedSkillIndex(lineId);
    if (arr[idx] && arr[idx].reqLv > lv) idx = 0; // 아직 안 열린 기술이면 1번 기술로
    return arr[idx] || arr[0];
  }
  function moveBonus(move, combo, targetTier) {
    if (!move) return 0;
    if (move.kind === 'power') return 5;
    if (move.kind === 'combo') return (Number(combo) || 0) >= 2 ? 10 : 0;
    if (move.kind === 'boss') return (targetTier === 'legend' || targetTier === 'boss') ? 14 : 0;
    return 0;
  }
  function canSelectMove(lineId, idx) {
    var arr = movesFor(lineId);
    var mv = arr[idx];
    if (!mv) return false;
    if (mv.reqLv > techLevel(lineId)) return false;
    var base = formByStage(lineId, 0);
    if (base && !partnerAvailable(base)) return false;
    return true;
  }
  function selectMove(lineId, idx) {
    if (!LINE_IDS[lineId]) return false;
    idx = Math.floor(Number(idx));
    if (!canSelectMove(lineId, idx)) {
      var arr = movesFor(lineId);
      var locked = arr[idx];
      if (locked && locked.reqLv > techLevel(lineId)) {
        toast('🎯 ' + (idx + 1) + '번 기술은 Lv.' + locked.reqLv + ' (🍬 ' + (CANDY_SKILL_COST[locked.reqLv] || 0) + ' 소모)부터 열려요!');
      }
      return false;
    }
    state.stats.selectedSkills[lineId] = idx;
    state.stats.selectedSkillsAt[lineId] = Date.now();
    var chosen = movesFor(lineId)[idx];
    sfxFlip();
    toast('🎯 ' + chosen.name + ' (' + chosen.label + ') 선택!', 1600);
    saveLocal();
    scheduleSyncUp();
    renderHeader();
    renderActiveView();
    return true;
  }

  // 소모 원장 합계 (candySpendLog / fusionSpendLog 공용)
  function sumSpendLog(log) {
    var total = 0;
    if (log && typeof log === 'object') {
      Object.keys(log).forEach(function (k) {
        var v = Number(log[k]);
        if (isFinite(v) && v > 0) total += Math.floor(v);
      });
    }
    return total;
  }
  function mergeSpendLog(target, incoming) {
    if (!target || typeof target !== 'object' || !incoming || typeof incoming !== 'object') return;
    Object.keys(incoming).forEach(function (k) {
      var v = Math.max(0, Math.floor(Number(incoming[k]) || 0));
      if (v > Math.max(0, Math.floor(Number(target[k]) || 0))) target[k] = v;
    });
  }

  /* 🎫 배틀 티켓 (일일 리필형 재화)
     - 날짜별 원장: stats.battleTicketDate / base(그날 시작 잔액) / earned(그날 충전) / spent(그날 소모)
     - 현재 보유량 = clamp(base + earned − spent, 0, 10) → 같은 날 여러 기기를 합쳐도 소모가 되살아나거나 획득이 사라지지 않음 */
  function clampTicketCount(n) {
    n = Math.floor(Number(n) || 0);
    return Math.max(0, Math.min(BATTLE_TICKET_MAX, n));
  }
  function sanitizeTicketDate(v) {
    return (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) ? v : '';
  }
  function ticketLedgerBalance(s) {
    var raw = Math.max(0, Math.floor(Number(s.battleTicketBase) || 0)) +
      Math.max(0, Math.floor(Number(s.battleTicketEarned) || 0)) -
      Math.max(0, Math.floor(Number(s.battleTicketSpent) || 0));
    return clampTicketCount(raw);
  }
  // 병합 등으로 원장 합이 0~10을 벗어나면 현재 잔액을 새 기준 잔액으로 정리
  function settleTicketLedger(s) {
    var raw = Math.max(0, Math.floor(Number(s.battleTicketBase) || 0)) +
      Math.max(0, Math.floor(Number(s.battleTicketEarned) || 0)) -
      Math.max(0, Math.floor(Number(s.battleTicketSpent) || 0));
    if (raw > BATTLE_TICKET_MAX || raw < 0) {
      s.battleTicketBase = clampTicketCount(raw);
      s.battleTicketEarned = 0;
      s.battleTicketSpent = 0;
    }
    s.battleTickets = ticketLedgerBalance(s);
    return s.battleTickets;
  }
  // 날짜가 바뀌면 하루 1회 최소 3장까지 리필 (모아 둔 3장 이상은 깎지 않음·레거시/첫 로드도 3장)
  function ensureBattleTicketDay(s) {
    if (!s || typeof s !== 'object') return false;
    var today = todayStr();
    s.battleTicketDate = sanitizeTicketDate(s.battleTicketDate);
    s.battleTicketBase = clampTicketCount(s.battleTicketBase);
    s.battleTicketEarned = Math.max(0, Math.floor(Number(s.battleTicketEarned) || 0));
    s.battleTicketSpent = Math.max(0, Math.floor(Number(s.battleTicketSpent) || 0));
    if (s.battleTicketDate === today) {
      settleTicketLedger(s);
      return false;
    }
    var prev = s.battleTicketDate ? ticketLedgerBalance(s) : clampTicketCount(s.battleTickets);
    var base = clampTicketCount(Math.max(prev, BATTLE_TICKET_DAILY));
    s.battleTicketDate = today;
    s.battleTicketBase = base;
    s.battleTicketEarned = 0;
    s.battleTicketSpent = 0;
    s.battleTickets = base;
    return true;
  }
  function ensureBattleTickets() {
    return (state && state.stats) ? ensureBattleTicketDay(state.stats) : false;
  }
  function getBattleTickets() {
    if (!state || !state.stats) return 0;
    ensureBattleTickets();
    return settleTicketLedger(state.stats);
  }
  // 기본 퀴즈 · 짝 맞추기 · OX 스피드 1판 완료 시 +1장 (최대 10장)
  function addBattleTicket(n) {
    if (!state || !state.stats) return { gained: 0, maxed: true, balance: 0 };
    ensureBattleTickets();
    var s = state.stats;
    settleTicketLedger(s);
    n = Math.max(1, Math.floor(Number(n) || 1));
    var before = clampTicketCount(s.battleTickets);
    if (before >= BATTLE_TICKET_MAX) return { gained: 0, maxed: true, balance: before };
    var add = Math.min(n, BATTLE_TICKET_MAX - before);
    s.battleTicketEarned = Math.max(0, Math.floor(Number(s.battleTicketEarned) || 0)) + add;
    settleTicketLedger(s);
    return { gained: add, maxed: false, balance: s.battleTickets };
  }
  // 배틀 1판 시작 시 1장 소모 (승/패 무관, 중도 포기 후 재시작해도 다시 1장)
  function spendBattleTicket() {
    if (!state || !state.stats) return false;
    ensureBattleTickets();
    var s = state.stats;
    settleTicketLedger(s);
    if (clampTicketCount(s.battleTickets) <= 0) return false;
    s.battleTicketSpent = Math.max(0, Math.floor(Number(s.battleTicketSpent) || 0)) + 1;
    settleTicketLedger(s);
    return true;
  }

  /* 🍬 이상한 사탕 (소비형 재화) — 누적 획득·보정에서 소모 원장(candySpendLog)을 뺀 것이 보유량 */
  function getCandyBalance() {
    if (!state || !state.stats) return 0;
    var s = state.stats;
    var earned = Math.max(0, Math.floor(Number(s.candyEarned) || 0)) + Math.max(0, Math.floor(Number(s.legacyCandyBonus) || 0));
    return Math.max(0, earned - sumSpendLog(s.candySpendLog));
  }
  function addCandy(n) {
    n = Math.max(0, Math.floor(Number(n) || 0));
    if (!n || !state || !state.stats) return 0;
    state.stats.candyEarned = Math.max(0, Math.floor(Number(state.stats.candyEarned) || 0)) + n;
    return n;
  }
  // 카드 10개 외우기 마일스톤: Math.floor(masteredCount/10)의 최댓값까지만 지급 (취소→재체크 파밍 방지)
  function syncCandyMilestones() {
    if (!state || !state.stats) return 0;
    var target = Math.floor(masteredCount() / 10);
    var have = Math.max(0, Math.floor(Number(state.stats.candyCardMilestones) || 0));
    if (target > have) {
      var gain = target - have;
      state.stats.candyCardMilestones = target;
      addCandy(gain);
      return gain;
    }
    return 0;
  }
  function candySpend(key, amount) {
    if (!state || !state.stats || !key) return false;
    if (!state.stats.candySpendLog || typeof state.stats.candySpendLog !== 'object') state.stats.candySpendLog = {};
    if (state.stats.candySpendLog[key]) return false;
    state.stats.candySpendLog[key] = Math.max(0, Math.floor(Number(amount) || 0));
    return true;
  }

  // 합체·폼체인지: fusionEnergy는 누적 총량 유지 · 소모는 fusionSpendLog에 기록 · 완료 플래그는 stats.fusions
  function fused(id) {
    return !!(state && state.stats && state.stats.fusions && state.stats.fusions[id]);
  }
  function fusionEnergyEarned() {
    var n = Number(state && state.stats ? state.stats.fusionEnergy : 0);
    return isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }
  // ⚡ 보유 합체 에너지 = 누적 획득 - 소모 원장 합계
  function getEnergyBalance() {
    if (!state || !state.stats) return 0;
    return Math.max(0, fusionEnergyEarned() - sumSpendLog(state.stats.fusionSpendLog));
  }
  function fusionEnergyNow() { return getEnergyBalance(); }
  function addFusionEnergy(n) {
    n = Math.max(0, Math.floor(Number(n) || 0));
    if (!n || !state || !state.stats) return 0;
    state.stats.fusionEnergy = fusionEnergyEarned() + n;
    return n;
  }
  function recipeReqReady(r) {
    if (!r) return false;
    for (var i = 0; i < r.req.length; i++) {
      var q = formById(r.req[i]);
      if (!q || !isUnlocked(q)) return false;
    }
    return true;
  }
  function recipeEnergyReady(r) { return !!r && fusionEnergyNow() >= Number(r.energy || 0); }
  function canFuse(r) { return !!r && !fused(r.id) && recipeReqReady(r) && recipeEnergyReady(r); }
  function recipesForPokemon(id) {
    return FUSION_RECIPES.filter(function (r) {
      if (r.id === id) return true;
      return r.req.indexOf(id) !== -1;
    });
  }
  function performFusion(recipeId) {
    var r = FUSION_RECIPE_BY_ID[recipeId];
    if (!r) return false;
    if (fused(r.id)) { toast('이미 합체했어요!'); return false; }
    if (!recipeReqReady(r)) { toast('재료 포켓몬이 아직 부족해요!'); return false; }
    if (!recipeEnergyReady(r)) {
      toast('⚡ 합체 에너지가 부족해요! (보유 ' + fusionEnergyNow() + ' / 필요 ' + r.energy + ')');
      return false;
    }
    var target = formById(r.id);
    var cost = Math.max(0, Math.floor(Number(r.energy) || 0));
    state.stats.fusionSpendLog = state.stats.fusionSpendLog || {};
    state.stats.fusionSpendLog[r.id] = cost;
    state.stats.fusions[r.id] = true;
    state.stats.dexSeen[r.id] = true;
    sfxEvolve();
    setTimeout(function () { sfxVictory(); }, 650);
    confettiBurst();
    if (target) playEvolveEffect(target);
    toast((r.kind === 'form' ? '👑 ' : '⚡ ') + (target ? target.name : r.title) + (r.kind === 'form' ? ' 폼체인지!' : ' 합체!') + ' (⚡ ' + cost + ' 사용!) 도감에 등록됐어요!', 2800);
    commitChange({ skipUnlock: true });
    return true;
  }
  function playEvolveEffect(next) {
    try {
      if (!document.body) return;
      var layer = document.createElement('div');
      layer.className = 'evo-overlay';
      layer.setAttribute('aria-hidden', 'true');
      layer.innerHTML = '<div class="evo-flash"><img src="' + next.img + '" alt=""><span class="evo-spark s1">✨</span><span class="evo-spark s2">✨</span><span class="evo-spark s3">✨</span><span class="evo-spark s4">⭐</span></div>';
      document.body.appendChild(layer);
      setTimeout(function () { if (layer.parentNode) layer.parentNode.removeChild(layer); }, 1500);
    } catch (e) {}
  }
  // ✨ 진화: 🍬 1차 30 · 2차 80 소모 (XP는 차감 없음)
  function evolve(lineId) {
    if (!LINE_IDS[lineId]) return false;
    var cur = formByStage(lineId, evoStage(lineId));
    if (!cur || !cur.evoNext) return false;
    var next = nextFormOf(cur);
    if (!next) return false;
    var cost = evoCostForStage(cur.stage);
    var key = 'evo:' + lineId + ':' + (cur.stage + 1);
    var bal = getCandyBalance();
    if (state.stats.candySpendLog && state.stats.candySpendLog[key]) {
      toast('이미 진화했어요!');
      return false;
    }
    if (!cost || bal < cost) {
      toast('🍬 이상한 사탕이 ' + Math.max(0, cost - bal) + '개 더 필요해요! (' + bal + ' / ' + cost + ')');
      return false;
    }
    candySpend(key, cost);
    state.evolutions[lineId] = cur.stage + 1;
    sfxEvolve();
    confettiBurst();
    playEvolveEffect(next);
    toast('✨ ' + cur.name + withJosa(cur.name, '이/가') + ' ' + next.name + withJosa(next.name, '으로/로') + ' 진화했어요! (🍬 ' + cost + '개 사용!)', 2600);
    commitChange();
    return true;
  }
  // ⬆️ 기술 강화: 포켓몬 계보별 개별 레벨, Lv.2~Lv.5 회당 25 🍬 소모
  function skillUp(lineId) {
    if (!LINE_IDS[lineId]) return false;
    var cur = currentForm(lineId);
    var lv = techLevel(lineId);
    if (lv >= TECH_MAX_LV) {
      toast('이미 최고 레벨이에요!');
      return false;
    }
    var targetLv = lv + 1;
    var cost = CANDY_SKILL_COST[targetLv] || 0;
    var key = 'skill:' + lineId + ':' + targetLv;
    var bal = getCandyBalance();
    if (state.stats.candySpendLog && state.stats.candySpendLog[key]) {
      toast('이미 강화했어요!');
      return false;
    }
    if (!cost || bal < cost) {
      toast('🍬 이상한 사탕이 ' + Math.max(0, cost - bal) + '개 더 필요해요! (' + bal + ' / ' + cost + ')');
      return false;
    }
    candySpend(key, cost);
    state.stats.skillLevels = state.stats.skillLevels || {};
    state.stats.skillLevels[lineId] = targetLv;
    sfxPowerUp();
    confettiBurst();
    toast('⚡ ' + cur.name + '의 ' + cur.skill + ' Lv.' + targetLv + ' 강화! (🍬 ' + cost + '개 사용!)', 2400);
    commitChange();
    return true;
  }
  function handleGrowthClick(t) {
    if (!t || !t.closest) return false;
    var fu = t.closest('[data-fuse]');
    if (fu) {
      var rid = fu.getAttribute('data-fuse');
      var ok = performFusion(rid);
      if (ok) {
        var rec = FUSION_RECIPE_BY_ID[rid];
        openPokemonModal(rec ? rec.id : rid, true);
      }
      return true;
    }
    var msel = t.closest('[data-movesel]');
    if (msel) {
      var parts = String(msel.getAttribute('data-movesel')).split('|');
      if (selectMove(parts[0], Number(parts[1]))) {
        var keepId = lastPokemonModalId || parts[0];
        if (isModalOpen()) openPokemonModal(keepId);
      }
      return true;
    }
    var ev = t.closest('[data-evolve]');
    if (ev) {
      var lineId = ev.getAttribute('data-evolve');
      if (ev.closest('#modalRoot')) closeModal();
      evolve(lineId);
      return true;
    }
    var su = t.closest('[data-skillup]');
    if (su) {
      var sid = su.getAttribute('data-skillup');
      if (su.closest('#modalRoot')) closeModal();
      skillUp(sid);
      return true;
    }
    return false;
  }
  // 홈 '다음 목표': 다음 진화 / 다음 기술 Lv / 다음 도감 해금 중 가장 가까운 1개
  function nextGoalInfo() {
    var candyBal = getCandyBalance();
    var goals = [];
    POKEMON.forEach(function (p) {
      if (p.stage !== 0) return;
      if (!partnerAvailable(p)) return; // 기본 해금 전 계보는 진화 목표로 안내하지 않아요
      var cur = currentForm(p.line);
      if (!cur || !cur.evoNext) return;
      var next = nextFormOf(cur);
      if (!next) return;
      var cost = evoCostForStage(cur.stage);
      if (!cost) return;
      var ready = candyBal >= cost;
      goals.push({
        kind: 'evo', priority: 3, ref: cur.line, ready: ready,
        ratio: cost > 0 ? Math.min(1, candyBal / cost) : 1,
        gap: Math.max(0, cost - candyBal),
        title: cur.name + ' → ' + next.name + ' 진화',
        detail: ready ? '지금 진화할 수 있어요! (🍬 ' + cost + '개)' : ('🍬 ' + candyBal + ' / ' + cost),
        btn: '✨ 진화하기!', tag: '진화'
      });
    });
    POKEMON.forEach(function (p) {
      if (p.stage !== 0) return;
      if (!partnerAvailable(p)) return;
      var lv = techLevel(p.line);
      if (lv >= TECH_MAX_LV) return;
      var cost = CANDY_SKILL_COST[lv + 1];
      if (!cost) return;
      var cur = currentForm(p.line);
      var ready = candyBal >= cost;
      goals.push({
        kind: 'skill', priority: 2, ref: p.line, ready: ready,
        ratio: Math.min(1, candyBal / cost),
        gap: Math.max(0, cost - candyBal),
        title: cur.name + ' · ' + cur.skill + ' Lv.' + (lv + 1) + ' 강화',
        detail: ready ? '지금 강화할 수 있어요! (🍬 ' + cost + '개)' : ('🍬 ' + candyBal + ' / ' + cost),
        btn: '⬆️ 기술 강화!', tag: '기술'
      });
    });
    POKEMON.forEach(function (p) {
      if (p.stage > 0) return; // 진화체 해금은 진화 목표로 안내해요
      if (p.recipeId) return; // 합체·폼체인지 결과는 해당 포켓몬 상세 모달에서 안내해요
      if (isUnlocked(p)) return;
      var pr = p.progress();
      var target = Math.max(1, Number(pr[1]) || 1);
      var curV = Math.max(0, Number(pr[0]) || 0);
      goals.push({
        kind: 'dex', priority: 1, ref: p.id, ready: false,
        ratio: Math.min(1, curV / target),
        gap: Math.max(0, target - curV),
        title: p.name + ' 해금',
        detail: curV + ' / ' + target + (pr[2] || ''),
        btn: '', tag: '도감'
      });
    });
    if (!goals.length) return null;
    goals.sort(function (a, b) {
      if (a.ready !== b.ready) return a.ready ? -1 : 1;
      if (b.ratio !== a.ratio) return b.ratio - a.ratio;
      if (a.gap !== b.gap) return a.gap - b.gap;
      if (b.priority !== a.priority) return b.priority - a.priority;
      return 0;
    });
    return goals[0];
  }

  /* ---------------------------------------------------------------- 클라우드 동기화 (Supabase PostgREST) */
  function authHeaders(extra) {
    var h = {
      'apikey': SUPABASE_KEY,
      'Authorization': 'Bearer ' + SUPABASE_KEY,
      'Content-Type': 'application/json'
    };
    if (extra) Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
    return h;
  }
  function sbFetch(path, options) {
    var url = SUPABASE_URL + '/rest/v1/' + TABLE + path;
    var timeout = new Promise(function (_, reject) {
      setTimeout(function () { reject(new Error('timeout')); }, 9000);
    });
    return Promise.race([fetch(url, options), timeout]).then(function (res) {
      return res.text().then(function (text) {
        if (!res.ok) throw new Error('HTTP ' + res.status + (text ? ' · ' + String(text).slice(0, 100) : ''));
        if (!text) return null;
        try { return JSON.parse(text); } catch (e) { return null; }
      });
    });
  }
  function cloudValue(key) {
    if (key === 'mastered') return { m: state.mastered, x: state.removed };
    if (key === 'wrong') return state.wrong;
    if (key === 'stats') return state.stats;
    return null;
  }
  function mergeMastered(val) {
    if (!val || typeof val !== 'object') return;
    var m = val.m || {}, x = val.x || {};
    Object.keys(m).forEach(function (id) {
      if (!WORDS_BY_ID[id]) return;
      var v = Number(m[id]) || 0;
      if (v > Number(state.mastered[id] || 0)) state.mastered[id] = v;
    });
    Object.keys(x).forEach(function (id) {
      if (!WORDS_BY_ID[id]) return;
      var v = Number(x[id]) || 0;
      if (v > Number(state.removed[id] || 0)) state.removed[id] = v;
    });
  }
  function mergeWrong(val) {
    if (!val || typeof val !== 'object') return;
    Object.keys(val).forEach(function (id) {
      if (!WORDS_BY_ID[id]) return;
      var c = val[id] || {};
      var cLast = Number(c.last) || 0, cGrad = Number(c.grad) || 0;
      var cur = state.wrong[id] || { c: 0, last: 0, grad: 0 };
      var curLast = Number(cur.last) || 0, curGrad = Number(cur.grad) || 0;
      // 졸업 보너스 지급 여부(gradBonusPaid)는 || 합집합 — 여러 기기에서 중복 지급 방지
      var paid = c.gradBonusPaid === true || cur.gradBonusPaid === true || cGrad > 0 || curGrad > 0;
      var cTime = Math.max(cLast, cGrad), curTime = Math.max(curLast, curGrad);
      if (cTime > curTime) {
        var rec = { c: Math.max(Number(c.c) || 0, Number(cur.c) || 0), last: cLast, grad: cGrad };
        if (paid) rec.gradBonusPaid = true;
        state.wrong[id] = rec;
      } else {
        if ((Number(c.c) || 0) > (Number(cur.c) || 0)) cur.c = Number(c.c) || 0;
        if (paid) cur.gradBonusPaid = true;
      }
    });
  }
  function mergeStats(val) {
    if (!val || typeof val !== 'object') return;
    var s = state.stats;
    if (!s.candySpendLog || typeof s.candySpendLog !== 'object') s.candySpendLog = {};
    if (!s.fusionSpendLog || typeof s.fusionSpendLog !== 'object') s.fusionSpendLog = {};
    if (!s.skillLevels || typeof s.skillLevels !== 'object') s.skillLevels = {};
    ['xp', 'quizCount', 'perfectCount', 'attempts', 'correct', 'battleWins', 'bestCombo', 'oxBestScore'].forEach(function (k) {
      var v = Number(val[k]) || 0;
      if (v > Number(s[k] || 0)) s[k] = v;
    });
    var mb = Number(val.matchBestSec) || 0;
    if (mb > 0 && (!Number(s.matchBestSec) || mb < Number(s.matchBestSec))) {
      s.matchBestSec = Math.round(mb * 10) / 10;
    }
    var d = val.days || {};
    Object.keys(d).forEach(function (day) {
      var v = Number(d[day]) || 0;
      if (v > Number(s.days[day] || 0)) s.days[day] = v;
    });
    var seen = val.dexSeen || {};
    Object.keys(seen).forEach(function (id) { if (seen[id]) s.dexSeen[id] = true; });
    // 진화 단계·기술 레벨: 기기끼리 큰 값(더 발전한 쪽)이 이긴다
    var evo = val.evolutions || {};
    Object.keys(evo).forEach(function (k) {
      if (!LINE_IDS[k]) return;
      var n = Math.max(0, Math.min(2, Number(evo[k]) || 0));
      if (n > Number(s.evolutions[k] || 0)) s.evolutions[k] = n;
    });
    // 기술 레벨(개별 계보): 큰 값이 이긴다 — 신규 skillLevels(1~5) + 구버전 skills(0-based) 변환
    var sl = val.skillLevels || {};
    Object.keys(sl).forEach(function (k) {
      if (!LINE_IDS[k]) return;
      var n = Math.floor(Number(sl[k]) || 0);
      if (n < 1) return;
      n = Math.min(TECH_MAX_LV, n);
      if (n > (Number(s.skillLevels[k]) || 1)) s.skillLevels[k] = n;
    });
    var sk = val.skills || {};
    Object.keys(sk).forEach(function (k) {
      if (!LINE_IDS[k]) return;
      var n = Math.floor(Number(sk[k]) || 0) + 1;
      if (n < 2) return;
      n = Math.min(TECH_MAX_LV, n);
      if (n > (Number(s.skillLevels[k]) || 1)) s.skillLevels[k] = n;
    });
    if (val.skillGlobalMigrated) s.skillGlobalMigrated = true;
    // 🍬 이상한 사탕: 누적 획득·마일스톤·보정은 max, 마이그레이션 플래그는 OR, 소모 원장은 키별 max
    ['candyEarned', 'candyCardMilestones', 'legacyCandyBonus'].forEach(function (k) {
      var v = Math.max(0, Math.floor(Number(val[k]) || 0));
      if (v > Math.max(0, Math.floor(Number(s[k]) || 0))) s[k] = v;
    });
    if (val.candyMigrated) s.candyMigrated = true;
    mergeSpendLog(s.candySpendLog, sanitizeCandySpendLog(val.candySpendLog));
    // 구버전 클라우드 stats(candyMigrated 없음)에서도 기존 유저 1회 보정을 동일하게 계산 (멱등)
    if (val.candyMigrated !== true) {
      var xpForBonus = Math.max(Number(s.xp) || 0, Number(val.xp) || 0);
      var legBonus = Math.floor(xpForBonus / 100);
      if (legBonus > Math.max(0, Math.floor(Number(s.legacyCandyBonus) || 0))) s.legacyCandyBonus = legBonus;
      var mcNow = Math.floor(masteredCount() / 10);
      if (mcNow > Math.max(0, Math.floor(Number(s.candyCardMilestones) || 0))) s.candyCardMilestones = mcNow;
      s.candyMigrated = true;
    }
    // 합체 에너지: 누적 획득 총량은 max · 소모 원장은 키별 합집합(max) → 중복 차감 없음
    var fe = Number(val.fusionEnergy) || 0;
    if (fe > Number(s.fusionEnergy || 0)) s.fusionEnergy = Math.max(0, Math.floor(fe));
    mergeSpendLog(s.fusionSpendLog, sanitizeFusionSpendLog(val.fusionSpendLog));
    // 합체 완료 플래그: 합집합 (한 번 합체하면 영구 유지)
    var fu = val.fusions || {};
    Object.keys(fu).forEach(function (k) { if (FUSION_RECIPE_BY_ID[k] && fu[k]) s.fusions[k] = true; });
    // 선택한 기술: 기기별로 바꾼 시각(selectedSkillsAt)이 더 최신인 쪽이 이긴다
    var ss = val.selectedSkills || {};
    var sat = val.selectedSkillsAt || {};
    Object.keys(ss).forEach(function (k) {
      if (!LINE_IDS[k]) return;
      var idx = Math.max(0, Math.min(MOVE_KINDS.length - 1, Math.floor(Number(ss[k]) || 0)));
      var cAt = Number(sat[k]) || 0;
      var lAt = Number(s.selectedSkillsAt[k]) || 0;
      if (!Object.prototype.hasOwnProperty.call(s.selectedSkills, k) || cAt > lAt) {
        s.selectedSkills[k] = idx;
        if (cAt > lAt) s.selectedSkillsAt[k] = cAt;
      }
    });
    Object.keys(sat).forEach(function (k) {
      if (!LINE_IDS[k]) return;
      var cAt = Number(sat[k]) || 0;
      if (cAt > Number(s.selectedSkillsAt[k] || 0)) s.selectedSkillsAt[k] = cAt;
    });
    // 내 학년: 명시적으로 바꾼 시각(myGradeAt)이 더 최신인 쪽이 이긴다
    var cg = validGrade(val.myGrade);
    var lAt = Number(s.myGradeAt) || 0, cAt = Number(val.myGradeAt) || 0;
    if (cg && (cAt > lAt || (lAt === 0 && cAt > 0))) {
      s.myGrade = cg;
      s.myGradeAt = cAt;
    }
    // 🎫 배틀 티켓: 날짜가 같으면 일일 원장(base/earned/spent) 항목별 max로 합쳐요
    // → 한쪽 기기에서 쓴 티켓이 되살아나지 않고, 다른 기기에서 충전한 티켓도 사라지지 않아요
    ensureBattleTicketDay(s);
    var vDate = sanitizeTicketDate(val.battleTicketDate);
    if (vDate) {
      var vBase = clampTicketCount(val.battleTicketBase);
      var vEarned = Math.max(0, Math.floor(Number(val.battleTicketEarned) || 0));
      var vSpent = Math.max(0, Math.floor(Number(val.battleTicketSpent) || 0));
      if (vDate === s.battleTicketDate) {
        s.battleTicketBase = Math.max(clampTicketCount(s.battleTicketBase), vBase);
        s.battleTicketEarned = Math.max(Math.max(0, Math.floor(Number(s.battleTicketEarned) || 0)), vEarned);
        s.battleTicketSpent = Math.max(Math.max(0, Math.floor(Number(s.battleTicketSpent) || 0)), vSpent);
        settleTicketLedger(s);
      } else if (vDate > s.battleTicketDate) {
        // 클라우드가 더 최신 날짜: 그날 원장을 그대로 받고 오늘 날짜로 리필
        s.battleTicketDate = vDate;
        s.battleTicketBase = vBase;
        s.battleTicketEarned = vEarned;
        s.battleTicketSpent = vSpent;
        ensureBattleTicketDay(s);
      } else {
        // 클라우드가 이전 날짜: 그날 종료 잔액이 오늘 시작 잔액보다 크면 오늘 시작 잔액을 올려요
        var cloudPrev = clampTicketCount(Math.max(0, Math.floor(Number(val.battleTicketBase) || 0)) + vEarned - vSpent);
        if (cloudPrev > s.battleTicketBase) {
          s.battleTicketBase = cloudPrev;
          settleTicketLedger(s);
        }
      }
    }
  }
  function pushKeys(keys) {
    var nowIso = new Date().toISOString();
    var body = keys.map(function (k) {
      return { profile_code: state.profileCode, key: k, value: cloudValue(k), updated_at: nowIso };
    });
    return sbFetch('?on_conflict=profile_code,key', {
      method: 'POST',
      headers: authHeaders({ 'Prefer': 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify(body)
    });
  }
  function pullAndMerge() {
    var path = '?profile_code=eq.' + encodeURIComponent(state.profileCode) + '&select=key,value,updated_at';
    return sbFetch(path, { method: 'GET', headers: authHeaders() }).then(function (rows) {
      var cloud = {};
      (rows || []).forEach(function (r) { if (r && r.key) cloud[r.key] = r.value; });
      mergeMastered(cloud.mastered);
      mergeWrong(cloud.wrong);
      mergeStats(cloud.stats);
      saveLocal();
      var toPush = [];
      SYNC_KEYS.forEach(function (k) {
        if (!Object.prototype.hasOwnProperty.call(cloud, k) || stableStringify(cloud[k]) !== stableStringify(cloudValue(k))) {
          toPush.push(k);
        }
      });
      if (toPush.length) return pushKeys(toPush);
      return null;
    });
  }
  function syncStatusInfo() {
    if (syncState.busy) {
      return { cls: 'is-syncing', label: '☁️ 동기화 중…', title: '클라우드와 동기화하는 중이에요' };
    }
    if (syncState.status === 'online') {
      return {
        cls: 'is-online', label: '☁️ 클라우드 연결됨',
        title: '클라우드에 저장돼 있어요' + (meta.lastSync ? ' · 마지막 동기화 ' + fmtTime(meta.lastSync) : '')
      };
    }
    return {
      cls: 'is-local', label: '💾 이 기기에 저장 중',
      title: '이 기기에만 저장돼 있어요 (클라우드 연결 안 됨)' + (syncState.message ? ' · ' + syncState.message : '')
    };
  }
  function renderSyncBadge() {
    var info = syncStatusInfo();
    // 상단 헤더: 평소엔 숨기고, 오프라인·오류·동기화 중일 때만 작은 점으로 알려요.
    var mini = document.getElementById('syncMini');
    if (mini) {
      var showMini = !!syncState.busy || syncState.status !== 'online';
      mini.hidden = !showMini;
      mini.className = 'sync-mini ' + info.cls;
      mini.title = info.title;
      mini.setAttribute('aria-label', info.label + ' · 눌러서 지금 동기화');
    }
    // 홈 대시보드 아래 동기화 카드
    var t = document.getElementById('homeSyncTitle');
    var tm = document.getElementById('homeSyncTime');
    if (t) t.textContent = info.label;
    if (tm) {
      var txt = meta.lastSync ? '마지막 동기화: ' + fmtTime(meta.lastSync) + ' · 아이디 ' + (state.profileCode || '만들기 전') : '아직 클라우드와 동기화하지 않았어요 · ' + (state.profileCode ? '아이디 ' + state.profileCode : '아이디 만들기 전');
      if (syncState.status !== 'online' && syncState.message && !syncState.busy) txt += ' · ' + syncState.message;
      tm.textContent = txt;
    }
    // '내 학습 코드' 모달 안의 동기화 상태
    var ms = document.getElementById('modalSyncBox');
    if (ms) {
      ms.className = 'modal-sync ' + info.cls;
      var mt = document.getElementById('modalSyncTitle');
      if (mt) mt.textContent = info.label;
      var md = document.getElementById('modalSyncDetail');
      if (md) md.textContent = info.title + (meta.lastSync && !syncState.busy ? ' · 마지막 동기화 ' + fmtTime(meta.lastSync) : '');
      var mb = document.getElementById('modalSyncBtn');
      if (mb) mb.disabled = !!syncState.busy;
    }
  }
  function markOnline() {
    syncState.status = 'online';
    syncState.message = '';
    meta.lastSync = Date.now();
    saveMeta();
  }
  function markLocal(err) {
    syncState.status = 'local';
    syncState.message = err ? String((err && err.message) || err) : '';
  }
  function fullSync(opts) {
    opts = opts || {};
    if (!state || !state.profileCode) {
      if (!isModalOpen()) openOnboardingModal();
      return Promise.resolve();
    }
    if (syncState.busy) {
      if (opts.manual) toast('지금 동기화하고 있어요 잠깐만!');
      return Promise.resolve();
    }
    syncState.busy = true;
    renderSyncBadge();
    return pullAndMerge().then(function () {
      syncState.busy = false;
      markOnline();
      renderSyncBadge();
      refreshAfterRemote();
      if (opts.manual) toast('🔄 동기화 완료!');
    }).catch(function (err) {
      syncState.busy = false;
      markLocal(err);
      renderSyncBadge();
      if (opts.manual) toast('클라우드에 연결하지 못해 이 기기에 저장했어요');
    });
  }
  function scheduleSyncUp() {
    if (!state || !state.profileCode) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(function () {
      syncTimer = null;
      if (syncState.busy) { scheduleSyncUp(); return; }
      syncState.busy = true;
      renderSyncBadge();
      pushKeys(SYNC_KEYS).then(function () {
        syncState.busy = false;
        markOnline();
        renderSyncBadge();
      }).catch(function (err) {
        syncState.busy = false;
        markLocal(err);
        renderSyncBadge();
      });
    }, 1200);
  }
  function refreshAfterRemote() {
    renderHeader();
    renderActiveView();
  }

  /* ---------------------------------------------------------------- 해금 확인 */
  function markAllUnlockedSeenSilently() {
    POKEMON.forEach(function (p) {
      if (isUnlocked(p)) state.stats.dexSeen[p.id] = true;
    });
  }
  function checkNewUnlocks() {
    var newly = [];
    POKEMON.forEach(function (p) {
      if (isUnlocked(p) && !state.stats.dexSeen[p.id]) {
        state.stats.dexSeen[p.id] = true;
        newly.push(p);
      }
    });
    if (newly.length) {
      saveLocal();
      dexDotOn = true;
      updateDexDot();
      confettiBurst();
      newly.forEach(function (p, i) {
        setTimeout(function () { toast('🎉 ' + p.name + ' 해금! 도감에서 확인해 보세요'); }, 260 + i * 800);
      });
    }
  }
  function updateDexDot() {
    var dot = document.getElementById('dexDot');
    if (dot) dot.hidden = !dexDotOn;
  }

  /* ---------------------------------------------------------------- 헤더·탭 */
  function updateTopbarHeight() {
    var tb = document.querySelector('.topbar');
    if (!tb) return;
    try { document.documentElement.style.setProperty('--topbar-h', (tb.offsetHeight || 52) + 'px'); } catch (e) {}
  }
  // 배틀 진행 중에만 body.in-battle (슬림 헤더 + 컴팩트 무대 + 고정 무대)
  function setInBattle(on) {
    if (!document.body) return;
    var has = document.body.classList.contains('in-battle');
    if (!!on === has) return;
    document.body.classList.toggle('in-battle', !!on);
    updateTopbarHeight();
  }
  function renderHeader() {
    var pl = document.getElementById('profileLabel');
    if (pl) pl.textContent = state.profileCode || '내 코드';
    renderSyncBadge();
    renderMuteBtn();
    updateTopbarHeight();
  }
  function switchTab(tab) {
    currentTab = tab;
    if (tab !== 'quiz') setInBattle(false);
    $all('.nav-btn').forEach(function (b) {
      var on = b.getAttribute('data-tab') === tab;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    $all('.view').forEach(function (v) {
      v.classList.toggle('active', v.getAttribute('data-view') === tab);
    });
    if (tab === 'dex') { dexDotOn = false; updateDexDot(); }
    renderActiveView();
    try { window.scrollTo(0, 0); } catch (e) {}
  }
  function renderActiveView() {
    if (currentTab === 'home') renderHome();
    else if (currentTab === 'cards') renderCards();
    else if (currentTab === 'quiz') renderQuiz();
    else if (currentTab === 'dex') renderDex();
  }
  function commitChange(opts) {
    opts = opts || {};
    saveLocal();
    scheduleSyncUp();
    if (!opts.skipUnlock) checkNewUnlocks();
    renderHeader();
    renderActiveView();
  }

  /* ---------------------------------------------------------------- 홈 화면 */
  function pickRecommended(n) {
    // 날짜+프로필 코드로 고정된 시드 → 하루 동안은 같은 추천 단어가 보여요.
    var rnd = mulberry32(hashStr(todayStr() + '|' + state.profileCode));
    var grades = defaultGrades();
    var scored = WORDS.filter(function (w) { return grades.indexOf(w.grade) !== -1; }).map(function (w) {
      return { w: w, r: rnd(), done: isMastered(w.id) ? 1 : 0 };
    });
    scored.sort(function (a, b) { return (a.done - b.done) || (a.r - b.r); });
    var pool = scored.map(function (x) { return x.w; });
    var picked = [];
    // 복습 학년(또는 3학년)에서 1개, 내 학년(또는 예습)에서 나머지를 먼저 채워요.
    grades.forEach(function (g) {
      var list = pool.filter(function (w) { return w.grade === g; });
      if (list.length) picked.push(list[0]);
    });
    for (var j = 0; j < pool.length && picked.length < n; j++) {
      if (picked.indexOf(pool[j]) === -1) picked.push(pool[j]);
    }
    return picked.slice(0, n);
  }

  function recCardHTML(w) {
    var done = isMastered(w.id);
    return '' +
      '<article class="rec-card">' +
        '<div class="rec-meta">' +
          '<span class="chip grade g' + w.grade + '">' + w.grade + '학년</span>' +
          '<span class="chip ' + SUBJECT_CLASS[w.subject] + '">' + esc(w.subject) + '</span>' +
          (done ? '<span class="chip done">✓ 외움</span>' : '') +
        '</div>' +
        '<div class="rec-word">' + esc(w.word) + '</div>' +
        '<div class="rec-chosung">' + esc(w.chosung) + '</div>' +
        '<p class="rec-meaning">' + esc(w.meaning) + '</p>' +
        '<p class="rec-example">예: ' + esc(w.example) + '</p>' +
        '<button type="button" class="btn ' + (done ? 'ghost' : 'yellow') + ' small" data-master="' + w.id + '"' + (done ? ' disabled' : '') + '>' +
          (done ? '✓ 외웠어요!' : '외웠어요! +2 XP') +
        '</button>' +
      '</article>';
  }

  function renderHome() {
    var el = document.getElementById('view-home');
    if (!el) return;
    var now = new Date();
    // 360px 좁은 화면에서도 겹치지 않는 슬림 재화 칩 2개 (🍬 이상한 사탕 · ⚡ 합체 에너지)
    var mg = myGrade();
    // 홈 진행률 카드: 내 학년에 맞춰 동적으로 (3학년→3 학습+4 예습 / 4→3 복습+4 학습 / 5→4 복습+5 학습 / 6→5 복습+6 학습)
    var progRows = (mg === 3)
      ? [{ grade: 3, name: '📘 3학년 학습' }, { grade: 4, name: '🚀 4학년 예습' }]
      : [{ grade: mg - 1, name: '🔁 ' + (mg - 1) + '학년 복습' }, { grade: mg, name: '📘 ' + mg + '학년 학습' }];
    var totalMastered = masteredCount();
    var totalAll = WORDS.length;
    var streak = calcStreak();
    var wrongActive = activeWrongIds().length;
    var graduated = graduatedCount();
    var unlocked = unlockedCount();

    function gradeMini(g) {
      return DATA.subjects.map(function (subj) {
        var s = subjectStats(subj, g);
        return '<span class="dot ' + SUBJECT_CLASS[subj] + '"></span>' + esc(subj) + ' <b>' + s.done + '/' + s.total + '</b>';
      }).join(' &nbsp;·&nbsp; ');
    }

    var subjectBars = DATA.subjects.map(function (subj) {
      var s = subjectStats(subj, null);
      return '' +
        '<div class="subj-row">' +
          '<div class="prog-head">' +
            '<span class="subj-chip"><span class="dot ' + SUBJECT_CLASS[subj] + '"></span>' + esc(subj) + '</span>' +
            '<span class="prog-val"><b>' + s.pct + '%</b> · ' + s.done + '/' + s.total + '개</span>' +
          '</div>' +
          '<div class="bar ' + SUBJECT_CLASS[subj] + '" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + s.pct + '" aria-label="' + esc(subj) + ' 달성률">' +
            '<span style="width:' + s.pct + '%"></span>' +
          '</div>' +
        '</div>';
    }).join('');

    var rec = pickRecommended(3).map(recCardHTML).join('');
    var goal = nextGoalInfo();
    var goalHTML = '';
    if (goal) {
      var goalAction = '';
      if (goal.ready) {
        goalAction = goal.kind === 'evo'
          ? '<button type="button" class="btn yellow small" data-evolve="' + esc(goal.ref) + '">' + goal.btn + '</button>'
          : '<button type="button" class="btn sky small" data-skillup="' + esc(goal.ref) + '">' + goal.btn + '</button>';
      }
      goalHTML = '' +
        '<div class="panel next-goal" id="nextGoalPanel" aria-label="다음 목표">' +
          '<div class="ng-info">' +
            '<span class="ng-tag">🎯 다음 목표 · ' + esc(goal.tag) + '</span>' +
            '<strong class="ng-title">' + esc(goal.title) + '</strong>' +
            '<span class="ng-detail">' + esc(goal.detail) + '</span>' +
            '<div class="bar mini ng-bar"><span style="width:' + Math.round(goal.ratio * 100) + '%"></span></div>' +
          '</div>' +
          goalAction +
        '</div>';
    }

    el.innerHTML = '' +
      '<section class="hero" aria-label="오늘의 요약">' +
        '<div class="hero-top">' +
          '<div>' +
            '<h2 class="hero-greeting">오늘도 어휘 한 조각! 👋</h2>' +
            '<p class="hero-date">' + esc(fmtDateKo(now)) + ' · ' + esc(DATA.curriculum) + '</p>' +
          '</div>' +
          '<img class="hero-mascot" src="img/25.png" alt="">' +
        '</div>' +
        '<div class="hero-pills">' +
          '<span class="pill xp">⭐ XP <b>' + state.stats.xp + '</b></span>' +
          '<span class="pill candy-pill" title="이상한 사탕 · 진화와 기술 강화에 써요" aria-label="이상한 사탕 ' + getCandyBalance() + '개">🍬 <b>' + getCandyBalance() + '</b></span>' +
          '<span class="pill energy-pill" title="합체 에너지 · 합체와 폼체인지에 써요" aria-label="합체 에너지 ' + getEnergyBalance() + '">⚡ <b>' + getEnergyBalance() + '</b></span>' +
          '<span class="pill ticket-pill' + (getBattleTickets() <= 0 ? ' empty' : '') + '" title="배틀 티켓 · 배틀 1판 시작에 1장, 매일 3장까지 충전·최대 10장" aria-label="배틀 티켓 ' + getBattleTickets() + '장 (최대 ' + BATTLE_TICKET_MAX + '장)">🎫 <b>' + getBattleTickets() + '/' + BATTLE_TICKET_MAX + '</b></span>' +
          '<span class="pill streak">🔥 연속 학습 <b>' + streak + '일</b></span>' +
          '<span class="pill wrong-pill">📕 오답 노트 <b>' + wrongActive + '개</b></span>' +
          '<span class="pill">⭐ 도감 <b>' + unlocked + '/' + POKEMON.length + '</b></span>' +
        '</div>' +
        '<div class="hero-actions">' +
          '<button type="button" class="btn yellow" data-go="quiz">🎮 어배 게임 도전!</button>' +
          '<button type="button" class="btn ghost" data-go="cards">📖 어휘 카드 보기</button>' +
        '</div>' +
      '</section>' +

      goalHTML +

      '<div class="sec-head"><h2 class="sec-title">🏆 게임 기록</h2><span class="sec-sub">배틀·짝맞추기·OX에서 세운 기록</span></div>' +
      '<div class="panel game-rec-panel">' +
        '<div class="game-rec-grid">' +
          '<div class="game-rec"><span class="gr-ico" aria-hidden="true">⚔️</span><b>' + state.stats.battleWins + '승</b><span>배틀 승리</span>' + (state.stats.battleWins > 0 ? '<em class="gr-badge" title="최고 기록 보유">🏅</em>' : '') + '</div>' +
          '<div class="game-rec"><span class="gr-ico" aria-hidden="true">🔥</span><b>' + state.stats.bestCombo + '콤보</b><span>최고 콤보</span>' + (state.stats.bestCombo > 0 ? '<em class="gr-badge" title="최고 기록 보유">🏅</em>' : '') + '</div>' +
          '<div class="game-rec"><span class="gr-ico" aria-hidden="true">🃏</span><b>' + (state.stats.matchBestSec > 0 ? fmtSec(state.stats.matchBestSec) : '–') + '</b><span>짝맞추기 최고</span>' + (state.stats.matchBestSec > 0 ? '<em class="gr-badge" title="최고 기록 보유">🏅</em>' : '') + '</div>' +
          '<div class="game-rec"><span class="gr-ico" aria-hidden="true">⭕❌</span><b>' + (state.stats.oxBestScore > 0 ? state.stats.oxBestScore + '문제' : '–') + '</b><span>OX 최고</span>' + (state.stats.oxBestScore > 0 ? '<em class="gr-badge" title="최고 기록 보유">🏅</em>' : '') + '</div>' +
        '</div>' +
      '</div>' +

      '<div class="sec-head"><h2 class="sec-title">📊 학습 진행률</h2><span class="sec-sub">' + totalMastered + ' / ' + totalAll + '개 외움</span></div>' +
      '<div class="panel">' +
        '<div class="progress-list">' +
          progRows.map(function (row) {
            var t = countWords(function (w) { return w.grade === row.grade; });
            var m = masteredByGrade(row.grade);
            var p = pctOf(m, t);
            return '<div class="prog-row">' +
              '<div class="prog-head"><span class="prog-name">' + row.name + '</span><span class="prog-val"><b>' + p + '%</b> · ' + m + '/' + t + '개</span></div>' +
              '<div class="bar g' + row.grade + '" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + p + '" aria-label="' + row.name.replace(/[^0-9가-힣 ]/g, '').trim() + ' 진행률"><span style="width:' + p + '%"></span></div>' +
              '<div class="grade-mini">' + gradeMini(row.grade) + '</div>' +
            '</div>';
          }).join('') +
        '</div>' +
      '</div>' +

      '<div class="sec-head"><h2 class="sec-title">📚 과목별 달성률</h2></div>' +
      '<div class="panel"><div class="subject-grid">' + subjectBars + '</div></div>' +

      '<div class="sec-head"><h2 class="sec-title">✨ 오늘의 추천 단어</h2><button type="button" class="btn ghost small" data-go="cards">전체 보기 →</button></div>' +
      '<div class="rec-grid">' + rec + '</div>' +

      '<div class="sec-head"><h2 class="sec-title">☁️ 동기화</h2>' + (graduated > 0 ? '<span class="sec-sub">오답 노트 졸업 ' + graduated + '개</span>' : '') + '</div>' +
      '<div class="panel sync-panel">' +
        '<div class="sync-info">' +
          '<strong id="homeSyncTitle">' + (syncState.busy ? '클라우드와 동기화하는 중…' : (syncState.status === 'online' ? '☁️ 클라우드 연결됨' : '💾 이 기기에 저장 중')) + '</strong>' +
          '<span id="homeSyncTime"></span>' +
        '</div>' +
        '<button type="button" class="btn sky small" id="syncNowBtn">🔄 지금 동기화</button>' +
      '</div>';

    renderSyncBadge();
  }

  /* ---------------------------------------------------------------- 어휘 카드 화면 */
  function unitOptionsFor(grade, subject) {
    var list = [];
    DATA.subjects.forEach(function (subj) {
      if (subject !== 'all' && subject !== subj) return;
      DATA.grades.forEach(function (g) {
        if (!gradeMatches(grade, g)) return;
        var units = (DATA.units[subj] && DATA.units[subj][String(g)]) || [];
        units.forEach(function (u) {
          list.push({
            value: subj + '|' + g + '|' + u,
            label: (subject === 'all' ? subj + ' · ' : '') + (grade === 'all' ? g + '학년 · ' : '') + u
          });
        });
      });
    });
    return list;
  }

  function cardHTML(w) {
    var done = isMastered(w.id);
    var isFlipped = !!flipped[w.id];
    return '' +
      '<article class="flip-card' + (isFlipped ? ' flipped' : '') + (done ? ' is-mastered' : '') + '" data-id="' + w.id + '">' +
        '<div class="flip-inner">' +
          '<button type="button" class="flip-face flip-front" aria-label="' + esc(w.word) + ' 카드 뒤집어 뜻 보기" aria-pressed="' + (isFlipped ? 'true' : 'false') + '">' +
            '<span class="card-top">' +
              '<span class="chip grade g' + w.grade + '">' + w.grade + '학년</span>' +
              '<span class="chip ' + SUBJECT_CLASS[w.subject] + '">' + esc(w.subject) + '</span>' +
              (done ? '<span class="chip done">✓ 외움</span>' : '') +
            '</span>' +
            '<span class="card-word">' + esc(w.word) + '</span>' +
            '<span class="card-chosung">' + esc(w.chosung) + '</span>' +
            '<span class="card-unit">' + esc(w.unit) + '</span>' +
            '<span class="card-hint">' + (done ? '✓ 외운 단어 · 눌러서 다시 보기' : '탭해서 뜻 보기 →') + '</span>' +
          '</button>' +
          '<div class="flip-face flip-back">' +
            '<div class="back-word">' + esc(w.word) + ' <small>(' + esc(w.chosung) + ')</small></div>' +
            '<p class="back-meaning">' + esc(w.meaning) + '</p>' +
            '<div class="back-dict">' +
              '<span class="back-dict-label">📖 사전적 의미</span>' +
              '<p class="back-dict-text">' + esc(w.dictMeaning || '') + '</p>' +
            '</div>' +
            '<p class="back-example">예: ' + esc(w.example) + '</p>' +
            '<p class="back-hanja">한자·읽기: ' + esc(w.hanjaOrReading) + '</p>' +
            '<div class="back-actions">' +
              '<button type="button" class="btn primary btn-master" data-master="' + w.id + '"' + (done ? ' disabled' : '') + '>' + (done ? '✓ 외웠어요!' : '외웠어요! +2 XP') + '</button>' +
              '<button type="button" class="btn ghost btn-flip-back">닫기</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</article>';
  }

  function filteredWords() {
    var q = String(cardFilter.q || '').trim().toLowerCase();
    var unitFilter = cardFilter.unit;
    return WORDS.filter(function (w) {
      if (!gradeMatches(cardFilter.grade, w.grade)) return false;
      if (cardFilter.subject !== 'all' && w.subject !== cardFilter.subject) return false;
      if (unitFilter !== 'all') {
        var parts = unitFilter.split('|');
        var uSubject = parts[0], uGrade = Number(parts[1]), uName = parts.slice(2).join('|');
        if (w.subject !== uSubject || w.grade !== uGrade || w.unit !== uName) return false;
      }
      if (cardFilter.onlyUnmastered && isMastered(w.id)) return false;
      if (q) {
        var hay = (w.word + ' ' + w.meaning + ' ' + (w.dictMeaning || '') + ' ' + w.example + ' ' + w.hanjaOrReading + ' ' + w.unit + ' ' + w.quizHint).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function renderCards() {
    var el = document.getElementById('view-cards');
    if (!el) return;
    var gradeChips = gradeChipItems().map(function (c) {
      return '<button type="button" class="fchip' + (cardFilter.grade === c[0] ? ' active' : '') + '" data-filter="grade" data-value="' + c[0] + '" aria-pressed="' + (cardFilter.grade === c[0] ? 'true' : 'false') + '">' + c[1] + '</button>';
    }).join('');
    var subjChips = [['all', '전체'], ['국어', '국어'], ['사회', '사회'], ['과학', '과학']].map(function (c) {
      return '<button type="button" class="fchip' + (cardFilter.subject === c[0] ? ' active' : '') + '" data-filter="subject" data-value="' + c[0] + '" aria-pressed="' + (cardFilter.subject === c[0] ? 'true' : 'false') + '">' + c[1] + '</button>';
    }).join('');
    var opts = unitOptionsFor(cardFilter.grade, cardFilter.subject);
    var exists = opts.some(function (o) { return o.value === cardFilter.unit; });
    if (cardFilter.unit !== 'all' && !exists) cardFilter.unit = 'all';
    var unitSelect = '<option value="all">전체 단원</option>' + opts.map(function (o) {
      return '<option value="' + esc(o.value) + '"' + (cardFilter.unit === o.value ? ' selected' : '') + '>' + esc(o.label) + '</option>';
    }).join('');

    el.innerHTML = '' +
      '<div class="sec-head"><div><h2 class="sec-title">📖 어휘 카드</h2><p class="sec-sub">카드를 누르면 뒤집혀서 뜻·예문·한자 풀이가 보여요.</p></div></div>' +
      '<div class="filters" role="search">' +
        '<div class="filter-row"><span class="filter-label">학년</span>' + gradeChips + '</div>' +
        gradePreviewHintHTML() +
        '<div class="filter-row"><span class="filter-label">과목</span>' + subjChips + '</div>' +
        '<div class="filter-row">' +
          '<div class="search-wrap"><input type="search" id="cardSearch" class="search-input" placeholder="단어나 뜻으로 검색" value="' + esc(cardFilter.q) + '" aria-label="단어 검색" autocomplete="off"></div>' +
        '</div>' +
        '<div class="filter-row">' +
          '<select id="unitSelect" class="unit-select" aria-label="단원 선택">' + unitSelect + '</select>' +
        '</div>' +
      '</div>' +
      '<div class="cards-meta">' +
        '<span id="cardsCount"></span>' +
        '<label class="toggle-chip' + (cardFilter.onlyUnmastered ? ' on' : '') + '"><input type="checkbox" id="onlyUnmastered"' + (cardFilter.onlyUnmastered ? ' checked' : '') + '> 안 외운 것만</label>' +
      '</div>' +
      '<div class="cards-grid" id="cardsGrid"></div>';

    renderCardsGrid();
  }

  function renderCardsGrid() {
    var grid = document.getElementById('cardsGrid');
    if (!grid) return;
    var list = filteredWords();
    var masteredInList = masteredCount(list);
    var countEl = document.getElementById('cardsCount');
    if (countEl) countEl.innerHTML = '총 <b>' + list.length + '</b>개 · 외운 것 <b>' + masteredInList + '</b>개';
    if (!list.length) {
      grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1"><span class="big-emoji">🔍</span>조건에 맞는 단어가 없어요.<br>검색어나 필터를 바꿔 보세요.</div>';
      return;
    }
    grid.innerHTML = list.map(cardHTML).join('');
  }

  function updateCardFilterChips() {
    $all('#view-cards .fchip').forEach(function (b) {
      var key = b.getAttribute('data-filter');
      var val = b.getAttribute('data-value');
      var on = cardFilter[key] === val;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var toggle = $all('#view-cards .toggle-chip')[0];
    if (toggle) toggle.classList.toggle('on', cardFilter.onlyUnmastered);
  }

  /* ---------------------------------------------------------------- 퀴즈 */
  function quizPoolFor(setup) {
    return WORDS.filter(function (w) {
      if (!gradeMatches(setup.grade, w.grade)) return false;
      if (setup.subject !== 'all' && w.subject !== setup.subject) return false;
      if (setup.unit !== 'all' && w.unit !== setup.unit) return false;
      return true;
    });
  }
  function quizUnitOptions(grade, subject) {
    var list = [];
    DATA.subjects.forEach(function (subj) {
      if (subject !== 'all' && subject !== subj) return;
      DATA.grades.forEach(function (g) {
        if (!gradeMatches(grade, g)) return;
        var units = (DATA.units[subj] && DATA.units[subj][String(g)]) || [];
        units.forEach(function (u) {
          list.push({ value: u, label: (subject === 'all' ? subj + ' · ' : '') + (grade === 'all' ? g + '학년 · ' : '') + u });
        });
      });
    });
    return list;
  }

  function poolByGradeSubject(grade, subject, list) {
    var src = list || WORDS;
    return src.filter(function (w) {
      if (!gradeMatches(grade, w.grade)) return false;
      if (subject !== 'all' && w.subject !== subject) return false;
      return true;
    });
  }

  function renderQuiz() {
    setInBattle(quizMode === 'battle' && quizPhase === 'play' && !!battle);
    if (quizMode === 'battle') {
      if (quizPhase === 'play' && battle) { renderBattlePlay(); return; }
      if (quizPhase === 'result' && battle) { renderBattleResult(); return; }
      quizPhase = 'setup';
      renderBattleSetup();
      return;
    }
    if (quizMode === 'match') {
      if (quizPhase === 'play' && matchGame) { renderMatchPlay(); return; }
      if (quizPhase === 'result' && matchGame) { renderMatchResult(); return; }
      quizPhase = 'setup';
      renderMatchSetup();
      return;
    }
    if (quizMode === 'ox') {
      if (quizPhase === 'play' && oxGame) { renderOxPlay(); return; }
      if (quizPhase === 'result' && oxGame) { renderOxResult(); return; }
      quizPhase = 'setup';
      renderOxSetup();
      return;
    }
    if (quizPhase === 'play' && quiz) { renderQuizPlay(); return; }
    if (quizPhase === 'result' && quiz) { renderQuizResult(); return; }
    renderQuizSetup();
  }

  function renderQuizSetup() {
    var el = document.getElementById('view-quiz');
    if (!el) return;
    var opts = quizUnitOptions(quizSetup.grade, quizSetup.subject);
    if (quizSetup.unit !== 'all' && !opts.some(function (o) { return o.value === quizSetup.unit; })) quizSetup.unit = 'all';
    var pool = quizPoolFor(quizSetup);
    var wrong = activeWrongIds();
    var graduated = graduatedCount();
    var count = Math.min(quizSetup.count, pool.length);

    function chips(filterKey, items) {
      return items.map(function (c) {
        var on = String(quizSetup[filterKey]) === c[0];
        return '<button type="button" class="fchip' + (on ? ' active' : '') + '" data-qsetup="' + filterKey + '" data-value="' + c[0] + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + c[1] + '</button>';
      }).join('');
    }

    el.innerHTML = '' +
      quizHubHead() +
      '<div class="sec-head sub-head"><div><h3 class="sec-title sub">📝 기본 퀴즈 설정</h3><p class="sec-sub">뜻 맞추기와 초성 퀴즈가 섞여 나와요. 틀린 단어는 오답 노트에 쏙!</p></div></div>' +
      '<div class="quiz-setup">' +
        (wrong.length ? '' :
          '<div class="wrong-banner"><div class="wrong-banner-info"><strong>📕 오답 노트가 비어 있어요</strong><span>퀴즈에서 틀린 단어가 자동으로 여기에 모여요.</span></div></div>') +
        (wrong.length ? '' :
          '<div class="wrong-banner" style="background:linear-gradient(135deg,var(--yellow-soft),var(--surface))">' +
            '<div class="wrong-banner-info"><strong>🏅 아직 졸업한 단어가 없어요</strong><span>오답 노트 단어를 다시 맞히면 졸업 도장이 찍혀요.</span></div>' +
          '</div>') +
        '<div class="panel">' +
          '<div class="setup-block"><p class="setup-title">학년</p><div class="filter-row">' + chips('grade', gradeChipItems()) + '</div>' + gradePreviewHintHTML() + '</div>' +
          '<div class="setup-block" style="margin-top:12px"><p class="setup-title">과목</p><div class="filter-row">' + chips('subject', [['all', '전체'], ['국어', '국어'], ['사회', '사회'], ['과학', '과학']]) + '</div></div>' +
          '<div class="setup-block" style="margin-top:12px"><p class="setup-title">단원</p><select id="quizUnitSelect" class="unit-select" aria-label="퀴즈 단원 선택"><option value="all">전체 단원</option>' +
            opts.map(function (o) { return '<option value="' + esc(o.value) + '"' + (quizSetup.unit === o.value ? ' selected' : '') + '>' + esc(o.label) + '</option>'; }).join('') +
          '</select></div>' +
          '<div class="setup-block" style="margin-top:12px"><p class="setup-title">문제 수</p><div class="filter-row">' +
            [5, 10].map(function (n) {
              var on = quizSetup.count === n;
              return '<button type="button" class="fchip' + (on ? ' active' : '') + '" data-qsetup="count" data-value="' + n + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + n + '문제</button>';
            }).join('') +
          '</div></div>' +
          '<p class="setup-note" style="margin-top:14px">이 조건에 맞는 단어 <b>' + pool.length + '개</b>' + (pool.length ? ' · <b>' + count + '문제</b>로 도전!' : '') + '</p>' +
        '</div>' +
        '<button type="button" class="btn primary big" id="quizStartBtn"' + (pool.length < 1 ? ' disabled' : '') + '>🎯 퀴즈 시작! (' + count + '문제)</button>' +
        (pool.length < 1 ? '<p class="setup-note" style="text-align:center">이 조건에는 단어가 없어요. 다른 단원을 골라 보세요.</p>' : '') +
        '<div class="wrong-banner">' +
          '<div class="wrong-banner-info">' +
            '<strong>📕 오답 노트 · ' + wrong.length + '개</strong>' +
            '<span>' + (graduated ? '졸업한 단어 ' + graduated + '개 · ' : '') + (wrong.length ? '틀린 단어만 모아서 다시 도전해요!' : '틀린 단어가 생기면 여기에서 다시 풀 수 있어요.') + '</span>' +
          '</div>' +
          '<button type="button" class="btn yellow small" id="quizWrongBtn"' + (wrong.length ? '' : ' disabled') + '>오답 노트 도전</button>' +
        '</div>' +
      '</div>';
  }

  function relatedWord(a, b) {
    return a.word.indexOf(b.word) !== -1 || b.word.indexOf(a.word) !== -1;
  }
  function pickDistractors(answer, needDiffChosung, count) {
    var answerCs = normNoSpace(answer.chosung);
    var base = WORDS.filter(function (x) {
      if (x.id === answer.id) return false;
      if (relatedWord(x, answer)) return false;
      if (needDiffChosung && normNoSpace(x.chosung) === answerCs) return false;
      if (!needDiffChosung && x.meaning === answer.meaning) return false;
      return true;
    });
    // 같은 과목·같은 학년·같은 단원의 단어를 우선 오답 보기로 골라요.
    function prio(x) {
      var score = 0;
      if (x.subject === answer.subject) score += 3;
      if (x.grade === answer.grade) score += 2;
      if (x.unit === answer.unit) score += 1;
      return score;
    }
    var groups = {};
    base.forEach(function (x) {
      var k = prio(x);
      if (!groups[k]) groups[k] = [];
      groups[k].push(x);
    });
    var pool = [];
    Object.keys(groups).map(Number).sort(function (a, b) { return b - a; }).forEach(function (k) {
      pool = pool.concat(shuffle(groups[k]));
    });
    var out = [];
    var seenText = {};
    seenText[answer.meaning] = true;
    seenText[answer.word] = true;
    for (var i = 0; i < pool.length && out.length < count; i++) {
      var c = pool[i];
      var text = needDiffChosung ? c.word : c.meaning;
      if (seenText[text]) continue;
      seenText[text] = true;
      out.push(c);
    }
    return out;
  }

  function buildQuiz(pool, count, label) {
    var total = Math.min(count, pool.length);
    var chosen = shuffle(pool.slice()).slice(0, total);
    var questions = chosen.map(function (w) {
      // 초성 퀴즈: 보기 4개가 모두 정답과 똑같은 초성인 실제 한국어 단어/구 (초성만 보고는 못 찍어요!)
      var useChosung = Math.random() < 0.5 && hasChosungOptions(w);
      var type = useChosung ? 'chosung' : 'meaning';
      var opts;
      if (type === 'chosung') {
        opts = buildChosungOptions(w);
      } else {
        var distractors = pickDistractors(w, false, 3);
        opts = [w].concat(distractors).map(function (x) {
          return { key: x.id, text: x.meaning };
        });
        shuffle(opts);
      }
      return { wordId: w.id, type: type, options: opts, answered: false, selected: null, correct: null, hintShown: false };
    });
    return {
      questions: questions, index: 0, score: 0, xpGain: 0, wrongIds: [],
      total: total, label: label || '', countSetting: count, poolIds: pool.map(function (w) { return w.id; }),
      perfectBonus: 0, graduatedThisQuiz: 0, energyGain: 0, candyGain: 0
    };
  }

  function startQuiz(pool, count, label) {
    if (!pool.length) { toast('이 조건에는 단어가 없어요'); return; }
    quiz = buildQuiz(pool, count, label);
    quizPhase = 'play';
    renderQuiz();
    try { window.scrollTo(0, 0); } catch (e) {}
  }

  function renderQuizPlay() {
    var el = document.getElementById('view-quiz');
    if (!el || !quiz) return;
    var q = quiz.questions[quiz.index];
    var w = WORDS_BY_ID[q.wordId];
    var answered = !!q.answered;
    var pct = Math.round(((quiz.index + (answered ? 1 : 0)) / quiz.total) * 100);

    var head = '' +
      '<div class="quiz-head">' +
        '<button type="button" class="btn ghost small" id="quizQuitBtn">← 그만하기</button>' +
        '<div class="bar mini" style="width:100%"><span style="width:' + pct + '%"></span></div>' +
        '<span class="quiz-count">' + (quiz.index + 1) + ' / ' + quiz.total + ' · <span class="quiz-xp">⭐ ' + fmtXp(quiz.xpGain) + '</span></span>' +
      '</div>';

    var prompt = '';
    if (q.type === 'meaning') {
      prompt = '' +
        '<span class="qtype">📖 뜻 맞추기</span>' +
        '<div class="qword">' + esc(w.word) + '</div>' +
        '<div class="qsub">' + esc(w.hanjaOrReading) + ' · ' + w.grade + '학년 ' + esc(w.subject) + '</div>' +
        '<p class="qask">이 단어의 뜻은 무엇일까요?</p>';
    } else {
      prompt = '' +
        '<span class="qtype chosung">🔤 초성 퀴즈</span>' +
        '<div class="chosung-display">' + quizChosung(w.word).split(' ').map(function (part) {
          return '<span class="cs-word">' + part.split('').map(function (ch) { return '<span class="cs-tile">' + esc(ch) + '</span>'; }).join('') + '</span>';
        }).join('') + '</div>' +
        '<p class="qask" style="font-weight:700;">' + esc(w.meaning) + '</p>' +
        '<p class="qsub" style="margin-top:2px;">이 뜻에 맞는 교과 낱말을 골라 보세요!</p>' +
        '<div class="hint-row"><button type="button" class="btn ghost small" id="quizHintBtn"' + (q.hintShown ? ' disabled' : '') + '>' + (q.hintShown ? '💡 힌트 확인했어요' : '💡 힌트 보기') + '</button></div>' +
        (q.hintShown ? '<div class="hint-box"><small>' + w.grade + '학년 ' + esc(w.subject) + ' · ' + esc(w.unit) + '</small>' + esc(w.quizHint) + '</div>' : '');
    }

    var optionsHTML = q.options.map(function (o, i) {
      var cls = 'opt';
      var isSel = !answered && o.key === q.selected;
      if (answered) {
        if (o.key === q.wordId) cls += ' correct';
        else if (o.key === q.selected) cls += ' wrong';
        else cls += ' dim';
      } else if (isSel) {
        cls += ' selected';
      }
      return '<button type="button" class="' + cls + '" data-opt="' + esc(o.key) + '" aria-pressed="' + (isSel ? 'true' : 'false') + '"' + (answered ? ' disabled' : '') + '>' +
        '<span class="opt-no">' + (i + 1) + '</span><span class="opt-text">' + esc(o.text) + '</span></button>';
    }).join('');

    // 2단계 선택·제출: 보기를 먼저 고르고 아래 큰 제출 버튼을 눌러야 채점돼요!
    var submitHTML = answered ? '' :
      '<button type="button" class="btn primary big submit-btn" id="quizSubmitBtn"' + (q.selected ? '' : ' disabled') + '>정답 확인</button>';

    var feedback = '';
    if (answered) {
      var graduated = !!q.graduatedThisQuestion;
      var title = q.correct ? ['정답이에요! 🎉', '딱 맞았어요! ⚡', '최고예요! 🌟', '완벽해요! 🏆'][quiz.index % 4] : '아쉬워요! 정답을 확인해요';
      var more = '';
      if (q.correct) {
        more = '<p class="fb-note">⭐ +5 XP' + (graduated ? ' · 오답 노트 졸업! 🎓' + (q.gradBonus ? ' +5 XP' : '') : '') + '</p>';
      } else {
        more = '<p class="fb-note">' + (q.xpPenalty ? '⭐ -' + q.xpPenalty + ' XP · ' : '') + '📕 오답 노트에 저장했어요. 나중에 다시 맞히면 졸업!</p>';
      }
      feedback = '' +
        '<div class="feedback ' + (q.correct ? 'ok' : 'no') + '">' +
          '<div class="fb-title">' + title + '</div>' +
          '<div class="fb-word">' + esc(w.word) + '<small>' + esc(w.chosung) + '</small></div>' +
          '<p>' + esc(w.meaning) + '</p>' +
          '<p class="fb-ex">예: ' + esc(w.example) + '</p>' +
          more +
          '<button type="button" class="btn primary" id="quizNextBtn">' + (quiz.index + 1 >= quiz.total ? '결과 보기 →' : '다음 문제 →') + '</button>' +
        '</div>';
    }

    el.innerHTML = '' +
      head +
      '<div class="qcard' + (answered ? (q.correct ? ' correct' : ' wrong') : '') + '">' +
        prompt +
        '<div class="options">' + optionsHTML + '</div>' +
        submitHTML +
        feedback +
      '</div>';
  }

  function renderQuizResult() {
    var el = document.getElementById('view-quiz');
    if (!el || !quiz) return;
    var total = quiz.total, score = quiz.score;
    var pct = pctOf(score, total);
    var emoji = score === total ? '🏆' : (pct >= 70 ? '🎉' : (pct >= 40 ? '💪' : '🌱'));
    var msg = score === total ? '만점이에요! 완벽해요!' : (pct >= 70 ? '정말 잘했어요! 조금만 더 하면 만점!' : (pct >= 40 ? '절반 넘게 맞혔어요. 오답 노트로 다시 도전해 봐요!' : '틀린 단어를 오답 노트에서 다시 만나 보면 금방 외워져요!'));
    var wrongList = quiz.wrongIds.map(function (id) {
      var w = WORDS_BY_ID[id];
      return '<li><b>' + esc(w.word) + '</b> <span>· ' + esc(w.meaning) + '</span></li>';
    }).join('');
    var ticketBadge = quiz.ticketGained
      ? '<div class="ticket-earn-badge">🎫 배틀 티켓 +' + quiz.ticketGained + '</div>'
      : (quiz.ticketMaxed ? '<div class="ticket-earn-badge maxed">🎫 배틀 티켓 이미 최대 ' + BATTLE_TICKET_MAX + '장이에요</div>' : '');

    el.innerHTML = '' +
      '<div class="result-card">' +
        '<div class="result-emoji">' + emoji + '</div>' +
        '<h2 class="result-score">' + score + ' / ' + total + ' 문제 맞혔어요!</h2>' +
        '<p class="result-msg">' + msg + '</p>' +
        '<div class="result-stats">' +
          '<div class="result-stat"><b>' + fmtXp(quiz.xpGain) + '</b><span>획득 XP</span></div>' +
          '<div class="result-stat candy-stat"><b>+' + (quiz.candyGain || 0) + ' 🍬</b><span>이상한 사탕</span></div>' +
          '<div class="result-stat"><b>' + pct + '%</b><span>정답률</span></div>' +
          (quiz.perfectBonus ? '<div class="result-stat"><b>+' + quiz.perfectBonus + ' XP</b><span>만점 보너스</span></div>' : '') +
          (quiz.energyGain ? '<div class="result-stat energy-stat"><b>+' + quiz.energyGain + ' ⚡</b><span>합체 에너지</span></div>' : '') +
          (quiz.graduatedThisQuiz ? '<div class="result-stat"><b>' + quiz.graduatedThisQuiz + '개</b><span>오답 노트 졸업</span></div>' : '') +
        '</div>' +
        ticketBadge +
        (wrongList ? '<div class="result-wrong"><h3>📕 오답 노트에 담긴 단어</h3><ul>' + wrongList + '</ul></div>' : '') +
        '<div class="result-actions">' +
          '<button type="button" class="btn yellow" data-qact="retry">🔁 한 번 더!</button>' +
          '<button type="button" class="btn ghost" data-qact="setup">⚙️ 조건 바꾸기</button>' +
          '<button type="button" class="btn primary" data-qact="home">🏠 홈으로</button>' +
        '</div>' +
      '</div>';
  }

  function selectQuizOption(key) {
    if (!quiz) return;
    var q = quiz.questions[quiz.index];
    if (!q || q.answered) return;
    if (q.selected === key) return;
    q.selected = key;
    sfxFlip();
    $all('#view-quiz [data-opt]').forEach(function (b) {
      var on = b.getAttribute('data-opt') === key;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var sb = document.getElementById('quizSubmitBtn');
    if (sb) sb.disabled = false;
  }
  function submitQuizAnswer() {
    if (!quiz) return;
    var q = quiz.questions[quiz.index];
    if (!q || q.answered || !q.selected) return;
    answerQuestion(q.selected);
  }

  function answerQuestion(key) {
    if (!quiz) return;
    var q = quiz.questions[quiz.index];
    if (q.answered) return;
    var w = WORDS_BY_ID[q.wordId];
    var now = Date.now();
    q.answered = true;
    q.selected = key;
    q.correct = key === q.wordId;
    q.graduatedThisQuestion = false;
    q.gradBonus = 0;
    q.xpPenalty = 0;
    q.xpGain = 0;
    recordDay(now);
    state.stats.attempts += 1;
    if (q.correct) {
      quiz.score += 1;
      state.stats.correct += 1;
      state.stats.xp += 5;
      quiz.xpGain += 5;
      q.xpGain += 5;
      var wr = state.wrong[w.id];
      if (wr && (!wr.grad || Number(wr.grad) < Number(wr.last || 0))) {
        wr.grad = now;
        quiz.graduatedThisQuiz += 1;
        q.graduatedThisQuestion = true;
        // 졸업 보너스 +5 XP는 단어당 최초 1회만
        if (!wr.gradBonusPaid) {
          wr.gradBonusPaid = true;
          state.stats.xp += 5;
          quiz.xpGain += 5;
          q.xpGain += 5;
          q.gradBonus = 5;
        }
      }
      confettiBurst();
      sfxCorrect();
    } else {
      // 오답 시 XP -2 (최소 0 유지)
      var penalty = Math.min(2, state.stats.xp);
      if (penalty > 0) {
        state.stats.xp -= penalty;
        quiz.xpGain -= penalty;
        q.xpGain -= penalty;
      }
      q.xpPenalty = penalty;
      var cur = state.wrong[w.id] || { c: 0, last: 0, grad: 0 };
      cur.c = Number(cur.c || 0) + 1;
      cur.last = now;
      state.wrong[w.id] = cur;
      if (quiz.wrongIds.indexOf(w.id) === -1) quiz.wrongIds.push(w.id);
      sfxWrong();
    }
    saveLocal();
    scheduleSyncUp();
    checkNewUnlocks();
    renderHeader();
    renderQuizPlay();
  }

  function nextQuestion() {
    if (!quiz) return;
    if (quiz.index + 1 >= quiz.total) { finishQuiz(); return; }
    quiz.index += 1;
    renderQuizPlay();
    try { window.scrollTo(0, 0); } catch (e) {}
  }

  function finishQuiz() {
    state.stats.quizCount += 1;
    var perfect = quiz.score === quiz.total && quiz.total >= 5;
    if (perfect) {
      state.stats.perfectCount += 1;
      state.stats.xp += 20;
      quiz.xpGain += 20;
      quiz.perfectBonus = 20;
      sfxVictory();
      confettiBurst();
    }
    // 기본 퀴즈 완료: ⚡ 에너지 +1 · 만점 +2 / 🍬 사탕 +1 · 만점 +3 / 🎫 배틀 티켓 +1 (최대 10장)
    quiz.energyGain = addFusionEnergy(perfect ? 2 : 1);
    quiz.candyGain = addCandy(perfect ? 3 : 1);
    var qTicket = addBattleTicket(1);
    quiz.ticketGained = qTicket.gained;
    quiz.ticketMaxed = qTicket.maxed;
    quizPhase = 'result';
    commitChange();
  }

  /* ---------------------------------------------------------------- 퀴즈 게임 모드 공통 */
  var QUIZ_MODES = [
    { id: 'battle', ico: '⚔️', name: '포켓몬 배틀', desc: '파트너와 함께 야생 포켓몬 포획!', tag: '대표 게임' },
    { id: 'match', ico: '🃏', name: '짝 맞추기', desc: '단어와 뜻을 짝지어 빠르게!', tag: '' },
    { id: 'ox', ico: '⭕❌', name: 'OX 스피드', desc: '맞을까? 큰 O·X로 빠르게!', tag: '' },
    { id: 'basic', ico: '📝', name: '기본 퀴즈', desc: '4지선다 뜻·초성 퀴즈', tag: '' }
  ];

  function fmtSec(sec) {
    var s = Number(sec) || 0;
    return (Math.round(s * 10) / 10).toFixed(1) + '초';
  }

  function modeRecordText(id) {
    if (id === 'battle') return state.stats.battleWins > 0 ? '🏆 ' + state.stats.battleWins + '승' : '';
    if (id === 'match') return state.stats.matchBestSec > 0 ? '🏅 ' + fmtSec(state.stats.matchBestSec) : '';
    if (id === 'ox') return state.stats.oxBestScore > 0 ? '🏅 ' + state.stats.oxBestScore + '문제' : '';
    if (id === 'basic') return state.stats.quizCount > 0 ? '✅ ' + state.stats.quizCount + '판' : '';
    return '';
  }

  function modeCardsHTML(active) {
    var tkt = getBattleTickets();
    return '<div class="mode-cards" role="group" aria-label="게임 모드 선택">' +
      QUIZ_MODES.map(function (m) {
        var on = m.id === active;
        var rec = modeRecordText(m.id);
        return '<button type="button" class="mode-card' + (on ? ' active' : '') + (m.id === 'battle' ? ' featured' : '') + '" data-gmode="' + m.id + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
          (m.tag ? '<span class="mode-badge">' + m.tag + '</span>' : '') +
          '<span class="mode-ico" aria-hidden="true">' + m.ico + '</span>' +
          '<span class="mode-name">' + m.name + '</span>' +
          '<span class="mode-desc">' + m.desc + '</span>' +
          (m.id === 'battle' ? '<span class="mode-ticket' + (tkt <= 0 ? ' empty' : '') + '" aria-label="배틀 티켓 ' + tkt + '장 / 최대 ' + BATTLE_TICKET_MAX + '장">🎫 ' + tkt + '/' + BATTLE_TICKET_MAX + '</span>' : '') +
          (rec ? '<span class="mode-rec">' + rec + '</span>' : '') +
        '</button>';
      }).join('') +
    '</div>';
  }

  function quizHubHead() {
    return '<div class="sec-head"><div><h2 class="sec-title">🎮 어휘 게임</h2><p class="sec-sub">모드를 고르고 신나게 어휘를 익혀요!</p></div></div>' + modeCardsHTML(quizMode);
  }

  // 진행 상황을 저장하고 클라우드 동기화를 예약해요 (화면 전체를 다시 그리지 않음)
  function persistProgress() {
    saveLocal();
    scheduleSyncUp();
    checkNewUnlocks();
    renderHeader();
  }

  function setupChipsHTML(attr, key, items, current) {
    return items.map(function (c) {
      var on = String(current[key]) === c[0];
      return '<button type="button" class="fchip' + (on ? ' active' : '') + '" data-' + attr + '="' + key + '" data-value="' + c[0] + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + c[1] + '</button>';
    }).join('');
  }

  /* ---------------------------------------------------------------- ⚔️ 포켓몬 배틀 모드 */
  var BATTLE_MAX_HP = 100; // 기본 일반 등급 체력 (등급별 체력은 POKEMON.hp · TIER_INFO 사용)
  var BATTLE_BASE_DMG = 22;  // 기술 Lv.1 기본 데미지 (Lv.1 22 · Lv.2 24 · Lv.3 26 · Lv.4 28 · Lv.5 30)
  var BATTLE_CRIT_DMG = 33;  // 3콤보 이상 크리티컬 1.5배 (Lv.1 기준 · 레벨이 오르면 함께 상승)

  // 상대 등급별 HP · 포획 보너스 XP · 합체 에너지
  function wildHpOf(p) {
    var n = Number(p && p.hp);
    if (isFinite(n) && n > 0) return Math.floor(n);
    var ti = TIER_INFO[p && p.tier] || TIER_INFO.normal;
    return ti.hp;
  }
  function tierOf(p) {
    var k = p && p.tier;
    return TIER_INFO[k] ? k : 'normal';
  }
  // 내 XP와 도전 모드에 따라 야생 상대 등급 가중치를 정해요 (기본: 자동 추천)
  function wildTierWeights() {
    if (battleSetup.wildMode === 'legend') return { legend: 0.65, boss: 0.35 };
    var xp = Number(state && state.stats ? state.stats.xp : 0) || 0;
    if (xp < 500) return { normal: 1 };
    if (xp < 1500) return { normal: 0.55, elite: 0.35, legend: 0.10 };
    if (xp < 3000) return { normal: 0.35, elite: 0.35, legend: 0.22, boss: 0.08 };
    return { normal: 0.20, elite: 0.32, legend: 0.30, boss: 0.18 };
  }
  function pickWildOpponent(partner) {
    var weights = wildTierWeights();
    var pLine = partner ? partner.line : '';
    var pool = POKEMON.filter(function (p) { return p.line !== pLine && weights[tierOf(p)] > 0; });
    if (!pool.length) pool = POKEMON.filter(function (p) { return p.line !== pLine; });
    if (!pool.length) pool = POKEMON.slice();
    var total = 0;
    var items = pool.map(function (p) {
      var w = weights[tierOf(p)] || 0.01;
      total += w;
      return { p: p, w: w };
    });
    var r = Math.random() * total;
    var acc = 0;
    for (var i = 0; i < items.length; i++) {
      acc += items[i].w;
      if (r < acc) return items[i].p;
    }
    return items[items.length - 1].p;
  }

  function partnerAvailable(p) {
    // 기본 해금은 피카츄 1마리! 나머지는 도감에서 해금되면 파트너로 선택할 수 있어요.
    // (이미 진화를 마친 기존 진도는 그대로 이어 씁니다)
    return p.id === 'pikachu' || isUnlocked(p) || evoStage(p.line) > 0;
  }
  function partnerLines() {
    return POKEMON.filter(function (p) { return p.stage === 0 && partnerAvailable(p); });
  }
  // 파트너 목록: 진화 계보별로 '현재 모습'을 돌려줘요 (나무지기 → 나무돌이 → 나무킹)
  function partnerList() {
    return partnerLines().map(function (p) { return currentForm(p.line); });
  }
  function battlePartner() {
    var base = formByStage(battleSetup.partner, 0);
    if (base && partnerAvailable(base)) return currentForm(base.line);
    battleSetup.partner = 'pikachu';
    return currentForm('pikachu') || POKEMON[0];
  }
  function battleWrongPool() {
    return activeWrongIds().map(function (id) { return WORDS_BY_ID[id]; }).filter(function (w) {
      if (!w) return false;
      if (!gradeMatches(battleSetup.grade, w.grade)) return false;
      if (battleSetup.subject !== 'all' && w.subject !== battleSetup.subject) return false;
      return true;
    });
  }
  function battlePool() {
    if (battleSetup.useWrong) return battleWrongPool();
    return poolByGradeSubject(battleSetup.grade, battleSetup.subject, WORDS);
  }
  function battleLabel() {
    var g = gradeFilterLabel(battleSetup.grade);
    var subj = battleSetup.subject === 'all' ? '전체 과목' : battleSetup.subject;
    return g + ' · ' + subj + (battleSetup.useWrong ? ' · 오답 노트' : '');
  }

  function renderBattleSetup() {
    var el = document.getElementById('view-quiz');
    if (!el) return;
    var wrongPool = battleWrongPool();
    if (battleSetup.useWrong && wrongPool.length === 0) battleSetup.useWrong = false;
    var pool = battlePool();
    var partners = partnerList();
    battlePartner(); // 저장된 파트너 id 보정(해금 안 됐으면 피카츄로)
    var unlocked = unlockedCount();
    var cur = battlePartner();

    // 파트너 카드: 이미지 + 이름 + 작은 배지(Lv.N · ✨)만 깔끔하게! 성장·진화 버튼은 요약 바로 이동
    var partnerHTML = partners.map(function (p) {
      var lineId = p.line;
      var on = lineId === battleSetup.partner;
      var lv = techLevel(lineId);
      var ready = canEvolveForm(p) || canSkillUp(lineId);
      return '<button type="button" class="partner-card partner-pick' + (on ? ' active' : '') + '" data-partner="' + lineId + '" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + esc(p.name) + ' 파트너 선택 · 이미 선택된 카드를 한 번 더 누르면 성장·진화 보기">' +
        '<img src="' + p.img + '" alt="" loading="lazy">' +
        '<span class="partner-name">' + esc(p.name) + '</span>' +
        '<span class="partner-badge">Lv.' + lv + '</span>' +
        (ready ? '<span class="partner-ready" aria-label="성장 준비 완료">✨</span>' : '') +
      '</button>';
    }).join('');

    var curLv = techLevel(cur.line);
    var curMoveName = selectedMove(cur.line).name;
    var curReady = canEvolveForm(cur) || canSkillUp(cur.line);
    var anyReady = partners.some(function (p) { return canEvolveForm(p) || canSkillUp(p.line); });
    var tkt = getBattleTickets();
    // 🎫 배틀 티켓: 현재 보유량/상한과 0장일 때 다른 모드로 바로 가는 버튼
    var ticketBarHTML = '<div class="battle-ticket-bar' + (tkt <= 0 ? ' empty' : '') + '" id="battleTicketBar">' +
      '<div class="btb-head">' +
        '<span class="btb-pill" aria-label="배틀 티켓 ' + tkt + '장 / 최대 ' + BATTLE_TICKET_MAX + '장">🎫 배틀 티켓 <b>' + tkt + '/' + BATTLE_TICKET_MAX + '</b></span>' +
        '<span class="btb-note">' + (tkt > 0 ? '배틀 1판 시작에 1장을 써요' : '티켓이 없어요!') + '</span>' +
      '</div>' +
      (tkt <= 0
        ? '<p class="btb-msg">🎫 배틀 티켓이 없어요! 기본 퀴즈·짝 맞추기·OX를 한 판 하면 티켓 +1장이 충전돼요.</p>' +
          '<div class="ticket-shortcuts" role="group" aria-label="티켓 충전하러 가기">' +
            '<button type="button" class="btn sky small" data-gmode="basic">📝 기본 퀴즈</button>' +
            '<button type="button" class="btn sky small" data-gmode="match">🃏 짝 맞추기</button>' +
            '<button type="button" class="btn sky small" data-gmode="ox">⭕❌ OX 스피드</button>' +
          '</div>'
        : '<p class="btb-msg">기본 퀴즈·짝 맞추기·OX 1판을 끝내면 +1장 충전 (매일 ' + BATTLE_TICKET_DAILY + '장까지 자동 리필)</p>') +
    '</div>';
    var summaryHTML = '' +
      '<div class="partner-summary' + (curReady ? ' ready' : '') + '">' +
        '<span class="ps-text">내 파트너: <b>' + esc(cur.name) + '</b> · <span class="ps-skill">' + esc(curMoveName) + ' Lv.' + curLv + '</span></span>' +
        '<button type="button" class="btn yellow small partner-growth-btn' + (anyReady ? ' has-ready' : '') + '" data-partner-detail="' + cur.id + '">✨ 성장·진화 보기' + (anyReady ? '<span class="ps-ready-dot" aria-label="준비된 성장 있음">!</span>' : '') + '</button>' +
      '</div>';

    el.innerHTML = '' +
      quizHubHead() +
      '<div class="sec-head sub-head"><div><h3 class="sec-title sub">⚔️ 배틀 준비</h3><p class="sec-sub">파트너를 고르고 야생 포켓몬에게 도전해요! 카드를 한 번 더 누르면 성장·진화를 볼 수 있어요.</p></div></div>' +
      ticketBarHTML +
      '<div class="quiz-setup">' +
        '<div class="panel">' +
          '<div class="setup-block"><p class="setup-title">학년</p><div class="filter-row">' + setupChipsHTML('bsetup', 'grade', gradeChipItems(), battleSetup) + '</div>' + gradePreviewHintHTML() + '</div>' +
          '<div class="setup-block" style="margin-top:12px"><p class="setup-title">과목</p><div class="filter-row">' + setupChipsHTML('bsetup', 'subject', [['all', '전체'], ['국어', '국어'], ['사회', '사회'], ['과학', '과학']], battleSetup) + '</div></div>' +
          '<div class="setup-block" style="margin-top:12px"><p class="setup-title">야생 포켓몬</p><div class="filter-row">' +
            setupChipsHTML('bsetup', 'wildMode', [['auto', '🌿 자동 추천 (야생)'], ['legend', '👑 전설·보스 도전']], battleSetup) +
          '</div>' +
          '<p class="setup-note" style="margin-top:6px">' + (battleSetup.wildMode === 'legend'
            ? '전설·보스는 HP가 높지만 포획 XP와 합체 에너지를 많이 줘요!'
            : 'XP가 오를수록 강한 상대가 자연스럽게 나타나요.') + '</p></div>' +
          '<div class="setup-block" style="margin-top:12px"><p class="setup-title">출제 범위</p><div class="filter-row">' +
            '<label class="toggle-chip' + (battleSetup.useWrong ? ' on' : '') + (wrongPool.length ? '' : ' disabled') + '"><input type="checkbox" id="battleWrongToggle"' + (battleSetup.useWrong ? ' checked' : '') + (wrongPool.length ? '' : ' disabled') + '> 📕 오답 노트만 (' + wrongPool.length + '개)</label>' +
          '</div>' +
          (wrongPool.length ? '' : '<p class="setup-note" style="margin-top:8px">오답 노트에 이 조건의 단어가 없어요. 퀴즈에서 틀린 단어가 여기에 모여요.</p>') +
          '</div>' +
          '<div class="setup-block" style="margin-top:12px"><p class="setup-title">내 파트너 포켓몬 <span class="setup-sub">해금 ' + unlocked + '/' + POKEMON.length + '마리</span></p>' +
            '<div class="partner-grid">' + partnerHTML + '</div>' +
            summaryHTML +
          '</div>' +
          '<p class="setup-note" style="margin-top:14px">이 조건에 맞는 단어 <b>' + pool.length + '개</b>' + (pool.length ? ' · 4~5문제면 포획!' : '') + '</p>' +
        '</div>' +
        '<button type="button" class="btn primary big" id="battleStartBtn"' + (pool.length < 1 ? ' disabled' : '') + '>⚔️ 배틀 시작!</button>' +
        (pool.length < 1 ? '<p class="setup-note" style="text-align:center">이 조건에는 단어가 없어요. 다른 조건을 골라 보세요.</p>' : '') +
      '</div>';
  }

  function buildBattleQuestion(w) {
    // 초성 퀴즈: 보기 4개 모두 정답과 똑같은 초성 (기본 퀴즈와 동일)
    var type = (Math.random() < 0.5 && hasChosungOptions(w)) ? 'chosung' : 'meaning';
    var opts;
    if (type === 'chosung') {
      opts = buildChosungOptions(w);
    } else {
      var distractors = pickDistractors(w, false, 3);
      opts = [w].concat(distractors).map(function (x) {
        return { key: x.id, text: x.meaning };
      });
      shuffle(opts);
    }
    return {
      wordId: w.id, type: type, options: opts, answered: false, selected: null, correct: null,
      hintShown: false, graduated: false, dmg: 0, crit: false, combo: 0, finish: false, xpGain: 0
    };
  }

  function nextBattleQuestion() {
    if (!battle) return null;
    if (!battle.queue.length) {
      battle.queue = shuffle(battle.pool.slice()).map(function (w) { return w.id; });
    }
    var id = battle.queue.pop();
    return buildBattleQuestion(WORDS_BY_ID[id]);
  }

  function openBattleTicketModal() {
    modalLocked = false;
    var html = '' +
      '<div class="ticket-modal">' +
        '<div class="ticket-modal-emoji" aria-hidden="true">🎫</div>' +
        '<h2>🎫 배틀 티켓이 없어요!</h2>' +
        '<p>기본 퀴즈·짝 맞추기·OX를 한 판 하면 티켓 +1장이 충전돼요.</p>' +
        '<p class="ticket-modal-sub">배틀 티켓은 매일 ' + BATTLE_TICKET_DAILY + '장까지 새로 충전되고, 최대 ' + BATTLE_TICKET_MAX + '장까지 모을 수 있어요. 지금 ' + getBattleTickets() + '/' + BATTLE_TICKET_MAX + '장</p>' +
        '<div class="ticket-shortcuts" role="group" aria-label="티켓 충전하러 가기">' +
          '<button type="button" class="btn primary" data-ticket-go="basic">📝 기본 퀴즈</button>' +
          '<button type="button" class="btn yellow" data-ticket-go="match">🃏 짝 맞추기</button>' +
          '<button type="button" class="btn sky" data-ticket-go="ox">⭕❌ OX 스피드</button>' +
        '</div>' +
        '<div class="modal-actions"><button type="button" class="btn ghost" data-modal="close">닫기</button></div>' +
      '</div>';
    openModal(html);
  }

  function startBattle() {
    var pool = battlePool();
    if (!pool.length) { toast('이 조건에는 단어가 없어요'); return; }
    // 티켓이 0장이면 배틀 시작을 막고 충전 안내(기본 퀴즈·짝 맞추기·OX 바로가기)를 보여 줘요
    if (getBattleTickets() <= 0) { openBattleTicketModal(); return; }
    // 배틀 1판 시작 시 🎫 1장 소모 (승/패 무관 · 중도 포기 후 재시작해도 다시 1장 · 재렌더로는 중복 차감 없음)
    spendBattleTicket();
    var partner = battlePartner();
    var wild = pickWildOpponent(partner);
    var maxHp = wildHpOf(wild);
    battle = {
      pool: pool, queue: [], partner: partner, wild: wild, tier: tierOf(wild),
      maxHp: maxHp, hp: maxHp,
      maxHearts: 3, hearts: 3,
      combo: 0, maxCombo: 0, score: 0, xpGain: 0, wrongIds: [], graduatedCount: 0,
      q: null, phase: 'question', win: false, newComboRecord: false,
      startBestCombo: Number(state.stats.bestCombo || 0),
      captureBonus: 0, energyGain: 0, candyGain: 0, token: 1, timerId: null
    };
    battle.q = nextBattleQuestion();
    quizPhase = 'play';
    saveLocal();
    scheduleSyncUp();
    sfxEncounter();
    renderQuiz();
    scrollTop();
  }

  function answerBattle(key) {
    if (!battle || quizPhase !== 'play' || battle.phase !== 'question') return;
    var q = battle.q;
    if (!q || q.answered) return;
    var w = WORDS_BY_ID[q.wordId];
    if (!w) return;
    var now = Date.now();
    q.answered = true;
    q.selected = key;
    q.correct = key === q.wordId;
    q.graduated = false;
    q.gradBonus = 0;
    q.xpPenalty = 0;
    recordDay(now);
    state.stats.attempts += 1;
    if (q.correct) {
      state.stats.correct += 1;
      battle.score += 1;
      battle.combo += 1;
      if (battle.combo > battle.maxCombo) battle.maxCombo = battle.combo;
      q.combo = battle.combo;
      q.crit = battle.combo >= 3;
      var plv = techLevel(battle.partner.line);
      var move = selectedMove(battle.partner.line); // 선택한 기술 (1~4번)
      var baseDmg = BATTLE_BASE_DMG + 2 * (plv - 1);
      var bonus = moveBonus(move, battle.combo, tierOf(battle.wild));
      var flat = baseDmg + bonus;
      q.skillName = move.name || battle.partner.skill || '어휘 공격';
      q.skillLabel = move.label;
      q.skillKind = move.kind;
      q.skillBonus = bonus;
      q.skillLv = plv;
      q.dmg = q.crit ? Math.round(flat * 1.5) : flat;
      q.baseDmg = baseDmg;
      battle.hp = Math.max(0, battle.hp - q.dmg);
      var gain = q.crit ? 5 : 2; // 정답 +2 XP · 3콤보 크리티컬 +5 XP
      var wr = state.wrong[w.id];
      if (wr && (!wr.grad || Number(wr.grad) < Number(wr.last || 0))) {
        wr.grad = now;
        q.graduated = true;
        battle.graduatedCount += 1;
        // 졸업 보너스 +5 XP는 단어당 최초 1회만
        if (!wr.gradBonusPaid) {
          wr.gradBonusPaid = true;
          gain += 5;
          q.gradBonus = 5;
        }
      }
      state.stats.xp += gain;
      battle.xpGain += gain;
      q.xpGain = gain;
      if (battle.maxCombo > state.stats.bestCombo) state.stats.bestCombo = battle.maxCombo;
      q.finish = battle.hp <= 0;
      battle.phase = 'correct';
      sfxAttack();
      sfxHit();
      if (q.crit) sfxCombo(battle.combo);
      else sfxCorrect();
    } else {
      battle.combo = 0;
      battle.hearts = Math.max(0, battle.hearts - 1);
      // 오답 시 XP -2 (최소 0 유지)
      var penalty = Math.min(2, state.stats.xp);
      if (penalty > 0) {
        state.stats.xp -= penalty;
        battle.xpGain -= penalty;
      }
      q.xpPenalty = penalty;
      var cur = state.wrong[w.id] || { c: 0, last: 0, grad: 0 };
      cur.c = Number(cur.c || 0) + 1;
      cur.last = now;
      state.wrong[w.id] = cur;
      if (battle.wrongIds.indexOf(w.id) === -1) battle.wrongIds.push(w.id);
      battle.phase = 'wrong';
      sfxCounter();
      sfxWrong();
    }
    persistProgress();
    renderBattlePlay();
  }

  function battleNext() {
    if (!battle) return;
    var q = battle.q;
    if (q && q.answered && !q.correct && battle.hearts <= 0) { finishBattle(false); return; }
    if (battle.hp <= 0) return;
    battle.q = nextBattleQuestion();
    battle.phase = 'question';
    renderBattlePlay();
  }

  function startCapture() {
    if (!battle || battle.phase !== 'correct' || battle.hp > 0) return;
    battle.phase = 'capturing';
    renderBattlePlay();
    sfxCaptureStart();
    var tok = battle.token;
    clearTimeout(battle.timerId);
    battle.timerId = setTimeout(function () {
      if (!battle || battle.token !== tok) return;
      finishBattle(true);
    }, 1900);
  }

  function finishBattle(win) {
    if (!battle) return;
    clearTimeout(battle.timerId);
    battle.timerId = null;
    battle.token += 1;
    battle.win = !!win;
    if (win) {
      var ti = TIER_INFO[tierOf(battle.wild)] || TIER_INFO.normal;
      battle.captureBonus = ti.captureXp;
      state.stats.xp += ti.captureXp;
      battle.xpGain += ti.captureXp;
      state.stats.battleWins += 1;
      battle.energyGain = addFusionEnergy(ti.energy); // 등급별 ⚡ +1/+2/+3/+5
      battle.candyGain = addCandy(ti.energy); // 등급별 🍬 +1/+2/+3/+5
    }
    if (battle.maxCombo > state.stats.bestCombo) state.stats.bestCombo = battle.maxCombo;
    battle.newComboRecord = battle.maxCombo > battle.startBestCombo && battle.maxCombo >= 2;
    battle.phase = 'result';
    quizPhase = 'result';
    commitChange();
    scrollTop();
    if (win) {
      confettiBurst();
      sfxVictory();
      if (battle.newComboRecord) setTimeout(function () { if (battle) sfxRecord(); }, 900);
    } else {
      sfxDefeat();
    }
  }

  function heartsHTML(n, max) {
    var out = '';
    for (var i = 0; i < max; i++) out += i < n ? '❤️' : '🤍';
    return out;
  }

  function renderBattlePlay() {
    var el = document.getElementById('view-quiz');
    if (!el || !battle) return;
    setInBattle(true);
    var b = battle;
    var q = b.q;
    var w = WORDS_BY_ID[q.wordId];
    var answered = !!q.answered;
    var hpPct = Math.max(0, Math.min(100, Math.round((b.hp / b.maxHp) * 100)));
    var hpCls = hpPct > 50 ? '' : (hpPct > 25 ? ' mid' : ' low');
    var capturing = b.phase === 'capturing';
    var wrongHit = b.phase === 'wrong';

    var comboPill = b.combo >= 2
      ? '<span class="combo-pill">🔥 ' + b.combo + '콤보</span>'
      : '<span class="combo-pill off">콤보 ' + b.combo + '</span>';

    var head = '<div class="quiz-head">' +
      '<button type="button" class="btn ghost small" id="battleQuitBtn">← 그만하기</button>' +
      '<div class="battle-status">' + comboPill + '</div>' +
      '<span class="quiz-count">⭐ ' + fmtXp(b.xpGain) + '</span>' +
    '</div>';

    var ti = TIER_INFO[tierOf(b.wild)] || TIER_INFO.normal;
    var curMove = selectedMove(b.partner.line);
    var dmgPop = '';
    var critLine = '';
    var skillLine = '';
    if (b.phase === 'correct') {
      dmgPop = '<span class="dmg-pop' + (q.crit ? ' crit' : '') + '">-' + q.dmg + '</span>';
      var slv = q.skillLv || techLevel(b.partner.line);
      var bonusTxt = q.skillBonus ? ' <span class="skill-bonus">+' + q.skillBonus + ' ' + esc(q.skillLabel || '') + '</span>' : '';
      skillLine = '<div class="skill-line">⚡ ' + esc(b.partner.name) + '의 ' + esc(q.skillName || b.partner.skill || '어휘 공격') + ' Lv.' + slv + '!' + bonusTxt + '</div>';
      if (q.crit) critLine = '<div class="crit-line crit">💥 3콤보 이상 크리티컬! 효과가 굉장했다!</div>';
      else if (b.combo >= 2) critLine = '<div class="crit-line">🔥 ' + b.combo + '콤보! 다음 공격은 크리티컬!</div>';
    }

    var arena = '<div class="battle-arena' + (wrongHit ? ' shake-screen' : '') + '">' +
      '<div class="wild-zone' + (capturing ? ' capturing' : '') + '">' +
        '<div class="combatant-bar">' +
          '<div class="wild-head"><span class="tier-badge ' + tierOf(b.wild) + '">' + ti.badge + '</span><span class="combatant-name">야생 ' + esc(b.wild.name) + '</span></div>' +
          '<div class="hp-row"><span class="hp-tag">HP</span><div class="hp-bar' + hpCls + '" role="progressbar" aria-valuemin="0" aria-valuemax="' + b.maxHp + '" aria-valuenow="' + b.hp + '" aria-label="야생 포켓몬 체력"><span style="width:' + hpPct + '%"></span></div><span class="hp-num">' + b.hp + ' / ' + b.maxHp + '</span></div>' +
        '</div>' +
        (capturing
          ? '<div class="capture-stage"><div class="monball" role="img" aria-label="몬스터볼"><span class="monball-btn"></span></div><p class="capture-text">몬스터볼이 흔들흔들…</p></div>'
          : '<div class="wild-sprite' + (b.phase === 'correct' ? ' hit' : '') + (wrongHit ? ' attacking' : '') + '"><img src="' + b.wild.img + '" alt="야생 ' + esc(b.wild.name) + '"></div>' + dmgPop) +
      '</div>' +
      '<div class="partner-zone">' +
        '<div class="partner-sprite' + (b.phase === 'correct' ? ' attacking' : '') + (wrongHit ? ' hit' : '') + '"><img src="' + b.partner.img + '" alt="' + esc(b.partner.name) + '"></div>' +
        '<div class="partner-info"><span class="combatant-name">' + esc(b.partner.name) + '</span><span class="heart-row" aria-label="하트 ' + b.hearts + '개 남음">' + heartsHTML(b.hearts, b.maxHearts) + '</span>' +
          '<span class="fighter-skill" aria-label="선택한 기술 ' + esc(curMove.name) + '"><span class="fs-ico" aria-hidden="true">⚡</span>' + esc(curMove.name) + '<em>' + esc(curMove.badge) + '</em></span>' +
        '</div>' +
      '</div>' +
    '</div>';

    var card = '';
    if (!capturing) {
      var optionsHTML = q.options.map(function (o, i) {
        var cls = 'opt';
        var isSel = !answered && o.key === q.selected;
        if (answered) {
          if (o.key === q.wordId) cls += ' correct';
          else if (o.key === q.selected) cls += ' wrong';
          else cls += ' dim';
        } else if (isSel) {
          cls += ' selected';
        }
        return '<button type="button" class="' + cls + '" data-bopt="' + esc(o.key) + '" aria-pressed="' + (isSel ? 'true' : 'false') + '"' + (answered ? ' disabled' : '') + '>' +
          '<span class="opt-no">' + (i + 1) + '</span><span class="opt-text">' + esc(o.text) + '</span></button>';
      }).join('');

      // 2단계 선택·제출: 보기를 먼저 고르고 ⚔️ 공격하기! 를 눌러야 공격해요!
      var submitHTML = answered ? '' :
        '<button type="button" class="btn primary big submit-btn" id="battleSubmitBtn"' + (q.selected ? '' : ' disabled') + '>⚔️ 공격하기!</button>';

      var prompt = '';
      if (q.type === 'meaning') {
        prompt = '<span class="qtype">📖 뜻 맞추기</span>' +
          '<div class="qword">' + esc(w.word) + '</div>' +
          '<div class="qsub">' + esc(w.hanjaOrReading) + ' · ' + w.grade + '학년 ' + esc(w.subject) + '</div>' +
          '<p class="qask">이 단어의 뜻은 무엇일까요?</p>';
      } else {
        prompt = '<span class="qtype chosung">🔤 초성 퀴즈</span>' +
          '<div class="chosung-display">' + quizChosung(w.word).split(' ').map(function (part) {
            return '<span class="cs-word">' + part.split('').map(function (ch) { return '<span class="cs-tile">' + esc(ch) + '</span>'; }).join('') + '</span>';
          }).join('') + '</div>' +
          '<p class="qask" style="font-weight:700;">' + esc(w.meaning) + '</p>' +
          '<p class="qsub" style="margin-top:2px;">이 뜻에 맞는 교과 낱말을 골라 보세요!</p>' +
          '<div class="hint-row"><button type="button" class="btn ghost small" id="battleHintBtn"' + (q.hintShown ? ' disabled' : '') + '>' + (q.hintShown ? '💡 힌트 확인했어요' : '💡 힌트 보기') + '</button></div>' +
          (q.hintShown ? '<div class="hint-box"><small>' + w.grade + '학년 ' + esc(w.subject) + ' · ' + esc(w.unit) + '</small>' + esc(w.quizHint) + '</div>' : '');
      }

      var feedback = '';
      if (answered) {
        if (q.correct) {
          var note = '⭐ +' + q.xpGain + ' XP' + (q.graduated ? ' · 오답 노트 졸업! 🎓' + (q.gradBonus ? ' +5 XP' : '') : '');
          var nextLabel = q.finish ? '🔴 몬스터볼 던지기!' : '다음 문제 →';
          var nextId = q.finish ? 'battleThrowBtn' : 'battleNextBtn';
          feedback = '<div class="feedback ok">' +
            '<div class="fb-title">' + (q.finish ? '야생 포켓몬의 기운이 약해졌어요!' : (q.crit ? '크리티컬 명중! 💥' : '명중! ⚡')) + '</div>' +
            '<div class="fb-word">' + esc(w.word) + '<small>' + esc(w.chosung) + '</small></div>' +
            '<p>' + esc(w.meaning) + '</p>' +
            '<p class="fb-note">' + note + '</p>' +
            '<button type="button" class="btn primary" id="' + nextId + '">' + nextLabel + '</button>' +
          '</div>';
        } else {
          var dead = b.hearts <= 0;
          feedback = '<div class="feedback no">' +
            '<div class="fb-title">앗! 야생의 반격! 💥</div>' +
            '<p class="fb-answer">정답: <b>' + esc(q.type === 'meaning' ? w.meaning : w.word) + '</b></p>' +
            '<div class="fb-word">' + esc(w.word) + '<small>' + esc(w.chosung) + '</small></div>' +
            '<p>' + esc(w.meaning) + '</p>' +
            '<p class="fb-note">' + (q.xpPenalty ? '⭐ -' + q.xpPenalty + ' XP · ' : '') + '📕 오답 노트에 저장했어요. ' + (dead ? '하트를 모두 잃었어요…' : '하트 ' + b.hearts + '개 남음!') + '</p>' +
            '<button type="button" class="btn primary" id="battleNextBtn">' + (dead ? '배틀 결과 보기 →' : '다음 문제 →') + '</button>' +
          '</div>';
        }
      }
      card = '<div class="qcard battle-q' + (answered ? (q.correct ? ' correct' : ' wrong') : '') + '">' + prompt + '<div class="options">' + optionsHTML + '</div>' + submitHTML + feedback + '</div>';
    } else {
      card = '<div class="panel capture-panel"><p class="capture-hint">🔴 몬스터볼이 흔들흔들… 두근두근!</p></div>';
    }

    el.innerHTML = head + arena + skillLine + critLine + card;
  }

  function renderBattleResult() {
    var el = document.getElementById('view-quiz');
    if (!el || !battle) return;
    setInBattle(false);
    var b = battle;
    var wrongList = b.wrongIds.map(function (id) {
      var w = WORDS_BY_ID[id];
      return '<li><b>' + esc(w.word) + '</b> <span>· ' + esc(w.meaning) + '</span></li>';
    }).join('');
    var hero;
    if (b.win) {
      hero = '<div class="capture-hero"><div class="monball small done" aria-hidden="true"><span class="monball-btn"></span></div><img class="captured-img" src="' + b.wild.img + '" alt="' + esc(b.wild.name) + '"></div>' +
        '<h2 class="result-score">포획 성공! 🎉</h2>' +
        '<p class="result-msg">' + esc(withJosa('야생 ' + b.wild.name, '을/를')) + ' ' + esc(withJosa('몬스터볼', '으로/로')) + ' 잡았어요!</p>';
    } else {
      hero = '<div class="result-emoji">💫</div>' +
        '<h2 class="result-score">아쉽게 쓰러졌어요…</h2>' +
        '<p class="result-msg">야생 ' + esc(b.wild.name) + '에게 져 버렸어요. 다시 도전해 봐요!</p>';
    }
    var statsHTML = '<div class="result-stats">' +
      '<div class="result-stat"><b>' + fmtXp(b.xpGain) + '</b><span>획득 XP</span></div>' +
      (b.win && b.candyGain ? '<div class="result-stat candy-stat"><b>+' + b.candyGain + ' 🍬</b><span>이상한 사탕</span></div>' : '') +
      '<div class="result-stat"><b>' + b.score + '방</b><span>맞힌 문제</span></div>' +
      '<div class="result-stat"><b>' + b.maxCombo + '콤보</b><span>최고 콤보</span></div>' +
      (b.win ? '<div class="result-stat"><b>+' + b.captureBonus + ' XP</b><span>포획 보너스</span></div>' : '') +
      (b.win ? '<div class="result-stat energy-stat"><b>+' + b.energyGain + ' ⚡</b><span>합체 에너지</span></div>' : '') +
      (b.win ? '<div class="result-stat"><b>' + state.stats.battleWins + '승</b><span>배틀 승리</span></div>' : '') +
      (b.graduatedCount ? '<div class="result-stat"><b>' + b.graduatedCount + '개</b><span>오답 노트 졸업</span></div>' : '') +
    '</div>';
    var recordBadge = b.newComboRecord ? '<div class="record-badge">🏅 신기록! 최고 콤보 ' + b.maxCombo + '콤보!</div>' : '';
    var tktNow = getBattleTickets();
    var ticketNote = '<div class="battle-ticket-note' + (tktNow <= 0 ? ' empty' : '') + '">🎫 남은 배틀 티켓 <b>' + tktNow + '/' + BATTLE_TICKET_MAX + '</b>' + (tktNow <= 0 ? ' · 기본 퀴즈·짝 맞추기·OX 한 판으로 +1장 충전!' : '') + '</div>';

    el.innerHTML = '<div class="result-card battle-result">' +
      hero +
      recordBadge +
      statsHTML +
      ticketNote +
      (wrongList ? '<div class="result-wrong"><h3>📕 오답 노트에 담긴 단어</h3><ul>' + wrongList + '</ul></div>' : '') +
      '<div class="result-actions">' +
        '<button type="button" class="btn yellow" data-qact="retry">🔁 ' + (b.win ? '다시 배틀!' : '다시 도전!') + '</button>' +
        '<button type="button" class="btn ghost" data-qact="setup">⚙️ 조건 바꾸기</button>' +
        '<button type="button" class="btn primary" data-qact="home">🏠 홈으로</button>' +
      '</div>' +
    '</div>';
  }

  function handleBattleClick(t) {
    if (quizPhase === 'setup') {
      var chip = t.closest ? t.closest('[data-bsetup]') : null;
      if (chip) {
        battleSetup[chip.getAttribute('data-bsetup')] = chip.getAttribute('data-value');
        sfxFlip();
        renderBattleSetup();
        return;
      }
      var pdetail = t.closest ? t.closest('[data-partner-detail]') : null;
      if (pdetail) {
        openPokemonModal(pdetail.getAttribute('data-partner-detail'));
        return;
      }
      var pk = t.closest ? t.closest('[data-partner]') : null;
      if (pk) {
        var pid = pk.getAttribute('data-partner');
        if (battleSetup.partner === pid) {
          // 이미 선택된 파트너 카드를 한 번 더 누르면 전용 상세 모달(성장·진화)
          openPokemonModal(pid);
          return;
        }
        battleSetup.partner = pid;
        sfxFlip();
        renderBattleSetup();
        return;
      }
      if (t.closest && t.closest('#battleStartBtn')) { startBattle(); return; }
      return;
    }
    if (quizPhase === 'play') {
      if (t.closest && t.closest('#battleQuitBtn')) {
        if (window.confirm('배틀을 그만할까요? 지금까지 받은 XP는 그대로 남아요.')) {
          if (battle) { clearTimeout(battle.timerId); battle.timerId = null; battle.token += 1; }
          battle = null;
          quizPhase = 'setup';
          renderQuiz();
          scrollTop();
        }
        return;
      }
      if (t.closest && t.closest('#battleHintBtn')) {
        if (battle && battle.q) { battle.q.hintShown = true; renderBattlePlay(); }
        return;
      }
      var opt = t.closest ? t.closest('[data-bopt]') : null;
      if (opt) { selectBattleOption(opt.getAttribute('data-bopt')); return; }
      if (t.closest && t.closest('#battleSubmitBtn')) { submitBattleAttack(); return; }
      if (t.closest && t.closest('#battleNextBtn')) { battleNext(); return; }
      if (t.closest && t.closest('#battleThrowBtn')) { startCapture(); return; }
      return;
    }
  }

  function selectBattleOption(key) {
    if (!battle || quizPhase !== 'play' || battle.phase !== 'question') return;
    var q = battle.q;
    if (!q || q.answered) return;
    if (q.selected === key) return;
    q.selected = key;
    sfxFlip();
    $all('#view-quiz [data-bopt]').forEach(function (b) {
      var on = b.getAttribute('data-bopt') === key;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var sb = document.getElementById('battleSubmitBtn');
    if (sb) sb.disabled = false;
  }
  function submitBattleAttack() {
    if (!battle || quizPhase !== 'play' || battle.phase !== 'question') return;
    var q = battle.q;
    if (!q || q.answered || !q.selected) return;
    answerBattle(q.selected);
  }

  /* ---------------------------------------------------------------- 🃏 단어↔뜻 짝 맞추기 */
  function matchLabel() {
    var g = gradeFilterLabel(matchSetup.grade);
    var subj = matchSetup.subject === 'all' ? '전체 과목' : matchSetup.subject;
    return g + ' · ' + subj;
  }
  function clearMatchTimer() {
    if (matchTimerId) { clearInterval(matchTimerId); matchTimerId = null; }
  }

  function renderMatchSetup() {
    var el = document.getElementById('view-quiz');
    if (!el) return;
    var pool = poolByGradeSubject(matchSetup.grade, matchSetup.subject, WORDS);
    el.innerHTML = '' +
      quizHubHead() +
      '<div class="sec-head sub-head"><div><h3 class="sec-title sub">🃏 단어↔뜻 짝 맞추기</h3><p class="sec-sub">8장 카드 중 단어 4장과 뜻 4장을 짝지어요. 빠를수록 신기록!</p></div></div>' +
      '<div class="quiz-setup">' +
        '<div class="panel">' +
          '<div class="setup-block"><p class="setup-title">학년</p><div class="filter-row">' + setupChipsHTML('msetup', 'grade', gradeChipItems(), matchSetup) + '</div>' + gradePreviewHintHTML() + '</div>' +
          '<div class="setup-block" style="margin-top:12px"><p class="setup-title">과목</p><div class="filter-row">' + setupChipsHTML('msetup', 'subject', [['all', '전체'], ['국어', '국어'], ['사회', '사회'], ['과학', '과학']], matchSetup) + '</div></div>' +
          (state.stats.matchBestSec > 0
            ? '<div class="setup-record"><span>🏅 최고 기록</span><b>' + fmtSec(state.stats.matchBestSec) + '</b></div>'
            : '<p class="setup-note" style="margin-top:12px">아직 기록이 없어요. 첫 기록에 도전해 보세요!</p>') +
        '</div>' +
        '<button type="button" class="btn primary big" id="matchStartBtn"' + (pool.length < 4 ? ' disabled' : '') + '>🃏 짝 맞추기 시작!</button>' +
        (pool.length < 4 ? '<p class="setup-note" style="text-align:center">이 조건에는 단어가 4개 미만이라 시작할 수 없어요.</p>' : '') +
      '</div>';
  }

  function startMatch() {
    var pool = poolByGradeSubject(matchSetup.grade, matchSetup.subject, WORDS);
    if (pool.length < 4) { toast('단어가 4개 이상 있어야 짝을 맞출 수 있어요'); return; }
    clearMatchTimer();
    var picked = shuffle(pool.slice()).slice(0, 4);
    var cards = [];
    picked.forEach(function (w, i) {
      cards.push({ id: 'w' + i, pairId: w.id, type: 'word', wordId: w.id, text: w.word });
      cards.push({ id: 'm' + i, pairId: w.id, type: 'meaning', wordId: w.id, text: w.meaning });
    });
    shuffle(cards);
    matchGame = {
      cards: cards, open: [], matched: {}, matchedPairs: 0, combo: 0, maxCombo: 0, xpGain: 0, energyGain: 0, candyGain: 0,
      wrongAttempts: 0, locked: false, endLock: false, startAt: Date.now(), elapsed: 0, finishAt: 0,
      phase: 'play', newRecord: false, bonus: 0
    };
    quizPhase = 'play';
    recordDay(Date.now());
    renderMatchPlay();
    matchTimerId = setInterval(function () {
      if (!matchGame || matchGame.phase !== 'play' || matchGame.endLock) return;
      matchGame.elapsed = (Date.now() - matchGame.startAt) / 1000;
      var t = document.getElementById('matchTimer');
      if (t) t.textContent = fmtSec(matchGame.elapsed);
    }, 100);
    sfxFlip();
    scrollTop();
  }

  function renderMatchPlay() {
    var el = document.getElementById('view-quiz');
    if (!el || !matchGame) return;
    var mg = matchGame;
    var cardsHTML = mg.cards.map(function (c, i) {
      var isOpen = mg.open.indexOf(i) !== -1;
      var isMatched = !!mg.matched[c.id];
      var shown = isOpen || isMatched;
      return '<button type="button" class="mcard' + (shown ? ' flipped' : '') + (isMatched ? ' matched' : '') + '" data-mcard="' + i + '" aria-pressed="' + (shown ? 'true' : 'false') + '" aria-label="' + (shown ? esc(c.text) : '카드 ' + (i + 1) + ' 뒤집기') + '">' +
        '<span class="mcard-inner">' +
          '<span class="mcard-face mcard-back" aria-hidden="true"><span class="mcard-q">?</span></span>' +
          '<span class="mcard-face mcard-front ' + c.type + '">' +
            '<span class="mcard-tag">' + (c.type === 'word' ? '단어' : '뜻') + '</span>' +
            '<span class="mcard-text">' + esc(c.text) + '</span>' +
          '</span>' +
        '</span>' +
      '</button>';
    }).join('');
    el.innerHTML = '' +
      '<div class="quiz-head">' +
        '<button type="button" class="btn ghost small" id="matchQuitBtn">← 그만하기</button>' +
        '<div class="match-hud"><span class="match-timer" id="matchTimer">' + fmtSec(mg.elapsed) + '</span><span class="match-combo" id="matchCombo">' + (mg.combo >= 2 ? '🔥 ' + mg.combo + '콤보' : mg.matchedPairs + ' / 4 짝') + '</span></div>' +
        '<span class="quiz-xp" id="matchXp">⭐ ' + fmtXp(mg.xpGain) + '</span>' +
      '</div>' +
      '<div class="match-grid" id="matchGrid">' + cardsHTML + '</div>' +
      '<p class="match-tip">카드를 눌러 뒤집고, 단어와 뜻을 짝지어 보세요! 짝을 맞추면 파스텔 초록색으로 고정돼요.</p>';
  }

  function updateMatchHud() {
    if (!matchGame) return;
    var mg = matchGame;
    var c = document.getElementById('matchCombo');
    if (c) c.textContent = mg.combo >= 2 ? '🔥 ' + mg.combo + '콤보' : mg.matchedPairs + ' / 4 짝';
    var x = document.getElementById('matchXp');
    if (x) x.textContent = '⭐ ' + fmtXp(mg.xpGain);
  }

  function flipMatchCard(idx) {
    var mg = matchGame;
    if (!mg || mg.phase !== 'play' || mg.locked || mg.endLock) return;
    if (mg.open.indexOf(idx) !== -1) return;
    var c = mg.cards[idx];
    if (!c || mg.matched[c.id]) return;
    var cardEl = document.querySelector('#view-quiz [data-mcard="' + idx + '"]');
    if (!cardEl) return;
    cardEl.classList.add('flipped');
    cardEl.setAttribute('aria-pressed', 'true');
    cardEl.setAttribute('aria-label', c.text);
    sfxFlip();
    mg.open.push(idx);
    if (mg.open.length < 2) return;
    var a = mg.open[0], b = mg.open[1];
    var ca = mg.cards[a], cb = mg.cards[b];
    var elA = document.querySelector('#view-quiz [data-mcard="' + a + '"]');
    var elB = cardEl;
    var isMatch = ca.pairId === cb.pairId && ca.id !== cb.id;
    state.stats.attempts += 1;
    if (isMatch) {
      mg.matched[ca.id] = true;
      mg.matched[cb.id] = true;
      mg.matchedPairs += 1;
      mg.combo += 1;
      if (mg.combo > mg.maxCombo) mg.maxCombo = mg.combo;
      if (mg.maxCombo > state.stats.bestCombo) state.stats.bestCombo = mg.maxCombo;
      mg.xpGain += 5;
      state.stats.xp += 5;
      state.stats.correct += 1;
      mg.open = [];
      if (elA) { elA.classList.add('matched'); elA.setAttribute('aria-pressed', 'true'); }
      if (elB) { elB.classList.add('matched'); elB.setAttribute('aria-pressed', 'true'); }
      sfxCorrect();
      persistProgress();
      updateMatchHud();
      if (mg.matchedPairs >= 4) {
        mg.endLock = true;
        mg.finishAt = Date.now();
        mg.elapsed = (mg.finishAt - mg.startAt) / 1000;
        clearMatchTimer();
        var saved = mg;
        setTimeout(function () { if (matchGame === saved) finishMatch(); }, 520);
      }
    } else {
      mg.locked = true;
      mg.combo = 0;
      mg.wrongAttempts += 1;
      if (elA) elA.classList.add('wrong');
      if (elB) elB.classList.add('wrong');
      sfxWrong();
      persistProgress();
      updateMatchHud();
      setTimeout(function () {
        if (matchGame !== mg) return;
        [a, b].forEach(function (i) {
          var e2 = document.querySelector('#view-quiz [data-mcard="' + i + '"]');
          if (e2) {
            e2.classList.remove('flipped', 'wrong');
            e2.setAttribute('aria-pressed', 'false');
            e2.setAttribute('aria-label', '카드 ' + (i + 1) + ' 뒤집기');
          }
        });
        mg.open = [];
        mg.locked = false;
      }, 650);
    }
  }

  function finishMatch() {
    var mg = matchGame;
    if (!mg || mg.phase !== 'play' || !mg.endLock) return;
    clearMatchTimer();
    mg.elapsed = Math.max(0.1, ((mg.finishAt || Date.now()) - mg.startAt) / 1000);
    mg.elapsedDisplay = Math.max(0.1, Math.round(mg.elapsed * 10) / 10);
    mg.phase = 'result';
    mg.bonus = 15;
    mg.xpGain += 15;
    state.stats.xp += 15;
    if (mg.maxCombo > state.stats.bestCombo) state.stats.bestCombo = mg.maxCombo;
    var prev = Number(state.stats.matchBestSec || 0);
    if (!prev || mg.elapsedDisplay < prev) {
      mg.newRecord = true;
      state.stats.matchBestSec = mg.elapsedDisplay;
    }
    // 짝 맞추기 클리어: ⚡ 합체 에너지 +1 · 🍬 이상한 사탕 +1 / 🎫 배틀 티켓 +1 (최대 10장)
    mg.energyGain = addFusionEnergy(1);
    mg.candyGain = addCandy(1);
    var mTicket = addBattleTicket(1);
    mg.ticketGained = mTicket.gained;
    mg.ticketMaxed = mTicket.maxed;
    quizPhase = 'result';
    commitChange();
    scrollTop();
    confettiBurst();
    if (mg.newRecord) {
      sfxRecord();
      setTimeout(function () { if (matchGame === mg) sfxVictory(); }, 650);
    } else {
      sfxVictory();
    }
  }

  function renderMatchResult() {
    var el = document.getElementById('view-quiz');
    if (!el || !matchGame) return;
    var mg = matchGame;
    var ticketBadge = mg.ticketGained
      ? '<div class="ticket-earn-badge">🎫 배틀 티켓 +' + mg.ticketGained + '</div>'
      : (mg.ticketMaxed ? '<div class="ticket-earn-badge maxed">🎫 배틀 티켓 이미 최대 ' + BATTLE_TICKET_MAX + '장이에요</div>' : '');
    el.innerHTML = '<div class="result-card">' +
      '<div class="result-emoji">🃏</div>' +
      '<h2 class="result-score">짝을 모두 맞췄어요!</h2>' +
      (mg.newRecord ? '<div class="record-badge">🏅 신기록! ' + fmtSec(mg.elapsedDisplay) + '</div>' : '') +
      '<div class="result-stats">' +
        '<div class="result-stat"><b>' + fmtSec(mg.elapsedDisplay) + '</b><span>걸린 시간</span></div>' +
        '<div class="result-stat"><b>' + (state.stats.matchBestSec > 0 ? fmtSec(state.stats.matchBestSec) : '-') + '</b><span>최고 기록</span></div>' +
        '<div class="result-stat"><b>' + mg.maxCombo + '콤보</b><span>최고 콤보</span></div>' +
        '<div class="result-stat"><b>' + fmtXp(mg.xpGain) + '</b><span>획득 XP</span></div>' +
        (mg.candyGain ? '<div class="result-stat candy-stat"><b>+' + mg.candyGain + ' 🍬</b><span>이상한 사탕</span></div>' : '') +
        (mg.energyGain ? '<div class="result-stat energy-stat"><b>+' + mg.energyGain + ' ⚡</b><span>합체 에너지</span></div>' : '') +
        '<div class="result-stat"><b>' + mg.wrongAttempts + '번</b><span>틀린 횟수</span></div>' +
      '</div>' +
      ticketBadge +
      '<div class="result-actions">' +
        '<button type="button" class="btn yellow" data-qact="retry">🔁 한 판 더!</button>' +
        '<button type="button" class="btn ghost" data-qact="setup">⚙️ 조건 바꾸기</button>' +
        '<button type="button" class="btn primary" data-qact="home">🏠 홈으로</button>' +
      '</div>' +
    '</div>';
  }

  function handleMatchClick(t) {
    if (quizPhase === 'setup') {
      var chip = t.closest ? t.closest('[data-msetup]') : null;
      if (chip) {
        matchSetup[chip.getAttribute('data-msetup')] = chip.getAttribute('data-value');
        sfxFlip();
        renderMatchSetup();
        return;
      }
      if (t.closest && t.closest('#matchStartBtn')) { startMatch(); return; }
      return;
    }
    if (quizPhase === 'play') {
      if (t.closest && t.closest('#matchQuitBtn')) {
        if (window.confirm('짝 맞추기를 그만할까요? 지금까지 받은 XP는 그대로 남아요.')) {
          clearMatchTimer();
          if (matchGame) matchGame.phase = 'quit';
          matchGame = null;
          quizPhase = 'setup';
          renderQuiz();
          scrollTop();
        }
        return;
      }
      var card = t.closest ? t.closest('[data-mcard]') : null;
      if (card) flipMatchCard(Number(card.getAttribute('data-mcard')));
      return;
    }
  }

  /* ---------------------------------------------------------------- ⭕❌ OX 스피드 퀴즈 */
  function oxPool() { return poolByGradeSubject(oxSetup.grade, oxSetup.subject, WORDS); }

  function buildOxQuestion(w, pool, candPool) {
    var isTrue = Math.random() < 0.5;
    var statement = w.meaning;
    var otherId = null;
    if (!isTrue) {
      var src = candPool || pool;
      var cands = src.filter(function (x) {
        return x.id !== w.id && x.meaning !== w.meaning && !relatedWord(x, w);
      });
      if (!cands.length) {
        cands = WORDS.filter(function (x) { return x.id !== w.id && x.meaning !== w.meaning && !relatedWord(x, w); });
      }
      if (cands.length) {
        var other = cands[Math.floor(Math.random() * cands.length)];
        statement = other.meaning;
        otherId = other.id;
      } else {
        isTrue = true;
      }
    }
    return { wordId: w.id, statement: statement, isTrue: isTrue, sourceWordId: otherId, answered: null, correct: null, gained: 0, feverBonus: false };
  }

  function buildOxQuestions(pool, need, candPool) {
    var out = [];
    var bag = [];
    var guard = 0;
    while (out.length < need && guard < need * 4 + 50) {
      if (!bag.length) bag = shuffle(pool.slice());
      var w = bag.pop();
      if (!w) break;
      out.push(buildOxQuestion(w, pool, candPool));
      guard++;
    }
    return out;
  }

  function oxUsedSec(g) {
    var now = Date.now();
    var paused = g.pausedTotal || 0;
    if (g.lockAt) paused += now - g.lockAt;
    return (now - g.startAt - paused) / 1000;
  }

  function clearOxTimers() {
    if (oxTimerId) { clearInterval(oxTimerId); oxTimerId = null; }
    if (oxGame) {
      if (oxGame.nextTimer) { clearTimeout(oxGame.nextTimer); oxGame.nextTimer = null; }
      if (oxGame.lockAt) { oxGame.pausedTotal = (oxGame.pausedTotal || 0) + (Date.now() - oxGame.lockAt); oxGame.lockAt = 0; }
    }
  }

  function renderOxSetup() {
    var el = document.getElementById('view-quiz');
    if (!el) return;
    var pool = oxPool();
    el.innerHTML = '' +
      quizHubHead() +
      '<div class="sec-head sub-head"><div><h3 class="sec-title sub">⭕❌ OX 스피드 퀴즈</h3><p class="sec-sub">“이 단어의 뜻이 맞을까?” 큰 O·X 버튼으로 빠르게 판단해요!</p></div></div>' +
      '<div class="quiz-setup">' +
        '<div class="panel">' +
          '<div class="setup-block"><p class="setup-title">학년</p><div class="filter-row">' + setupChipsHTML('oxsetup', 'grade', gradeChipItems(), oxSetup) + '</div>' + gradePreviewHintHTML() + '</div>' +
          '<div class="setup-block" style="margin-top:12px"><p class="setup-title">과목</p><div class="filter-row">' + setupChipsHTML('oxsetup', 'subject', [['all', '전체'], ['국어', '국어'], ['사회', '사회'], ['과학', '과학']], oxSetup) + '</div></div>' +
          '<div class="setup-block" style="margin-top:12px"><p class="setup-title">도전 방식</p><div class="filter-row">' + setupChipsHTML('oxsetup', 'mode', [['count', '10문제'], ['time', '60초 타임어택']], oxSetup) + '</div></div>' +
          (state.stats.oxBestScore > 0
            ? '<div class="setup-record"><span>🏅 최고 기록</span><b>' + state.stats.oxBestScore + '문제</b></div>'
            : '<p class="setup-note" style="margin-top:12px">아직 기록이 없어요. 첫 기록에 도전해 보세요!</p>') +
          '<p class="setup-note" style="margin-top:12px">이 조건에 맞는 단어 <b>' + pool.length + '개</b>' + (pool.length ? ' · 3연속 정답부터 🔥 피버 타임(XP 2배)!' : '') + '</p>' +
        '</div>' +
        '<button type="button" class="btn primary big" id="oxStartBtn"' + (pool.length < 1 ? ' disabled' : '') + '>⭕❌ OX 퀴즈 시작!</button>' +
        (pool.length < 1 ? '<p class="setup-note" style="text-align:center">이 조건에는 단어가 없어요. 다른 조건을 골라 보세요.</p>' : '') +
      '</div>';
  }

  function startOx(opts) {
    opts = opts || {};
    var pool = opts.pool || oxPool();
    if (!pool.length) { toast('이 조건에는 단어가 없어요'); return; }
    clearOxTimers();
    var mode = opts.mode || oxSetup.mode;
    var limit = opts.limit || (mode === 'time' ? 60 : 10);
    var candPool = opts.candPool || (opts.review ? oxPool() : pool);
    var need = mode === 'time' ? 120 : limit;
    var qs = buildOxQuestions(pool, need, candPool);
    if (!qs.length) { toast('문제를 만들 단어가 부족해요'); return; }
    oxGame = {
      pool: pool, candPool: candPool, poolIds: pool.map(function (w) { return w.id; }),
      mode: mode, limit: limit, index: 0, answeredCount: 0, correctCount: 0,
      combo: 0, maxCombo: 0, fever: false, xpGain: 0, energyGain: 0, candyGain: 0, wrongIds: [], graduated: 0,
      questions: qs, q: qs[0], locked: false, lockAt: 0, pausedTotal: 0,
      startAt: Date.now(), timeLeft: limit, phase: 'play', newRecord: false,
      nextTimer: null, review: !!opts.review, label: opts.label || '',
      config: { poolIds: pool.map(function (w) { return w.id; }), mode: mode, limit: limit, review: !!opts.review, label: opts.label || '' }
    };
    quizPhase = 'play';
    recordDay(Date.now());
    renderOxPlay();
    if (oxGame.mode === 'time') {
      oxTimerId = setInterval(function () {
        var g = oxGame;
        if (!g || g.phase !== 'play') return;
        if (g.lockAt) return;
        updateOxTimerText();
        if (oxUsedSec(g) >= g.limit) finishOx();
      }, 100);
    }
    scrollTop();
  }

  function updateOxTimerText() {
    var g = oxGame;
    if (!g) return;
    var t = document.getElementById('oxTimer');
    if (!t) return;
    if (g.mode === 'time') t.textContent = '⏱ ' + Math.max(0, g.limit - oxUsedSec(g)).toFixed(1) + '초';
    else t.textContent = Math.min(g.index + 1, g.limit) + ' / ' + g.limit + '문제';
  }

  function renderOxPlay() {
    var el = document.getElementById('view-quiz');
    if (!el || !oxGame) return;
    var g = oxGame;
    var q = g.q;
    var w = WORDS_BY_ID[q.wordId];
    var answered = q.answered !== null && q.answered !== undefined;
    var fever = g.combo >= 3;
    var timeTxt = g.mode === 'time'
      ? '⏱ ' + Math.max(0, g.limit - oxUsedSec(g)).toFixed(1) + '초'
      : (Math.min(g.index + 1, g.limit)) + ' / ' + g.limit + '문제';
    var comboBadge = g.combo >= 2
      ? '<span class="combo-pill">🔥 ' + g.combo + '콤보</span>'
      : '<span class="combo-pill off">콤보 ' + g.combo + '</span>';
    var head = '<div class="quiz-head">' +
      '<button type="button" class="btn ghost small" id="oxQuitBtn">← 그만하기</button>' +
      '<div class="match-hud"><span class="match-timer" id="oxTimer">' + timeTxt + '</span>' + comboBadge + '</div>' +
      '<span class="quiz-count">정답 <b>' + g.correctCount + '</b></span>' +
    '</div>';
    var feverBanner = fever ? '<div class="fever-banner">🔥 피버 타임! 연속 ' + g.combo + '정답 · XP 2배!</div>' : '';
    var cardCls = 'ox-card' + (answered ? (q.correct ? ' correct' : ' wrong') : '');
    var feedback = '';
    if (answered) {
      feedback = q.correct
        ? '<div class="ox-feedback ok">' + (q.feverBonus ? '🔥 피버! ' : '') + '정답! <b>+' + (q.gained - (q.gradBonus || 0)) + ' XP</b>' + (q.graduated ? ' · 🎓 오답 노트 졸업' + (q.gradBonus ? ' +5 XP' : '') : '') + '</div>'
        : '<div class="ox-feedback no">아쉬워요! 정답은 ' + (q.isTrue ? '⭕' : '❌') + ' · <b>' + esc(w.word) + '</b>의 뜻은 ' + esc(w.meaning) + ' 📕 오답 노트 저장' + (q.xpPenalty ? ' · ⭐ -' + q.xpPenalty + ' XP' : '') + '</div>';
    }
    var oAnswered = answered && q.answered === true;
    var xAnswered = answered && q.answered === false;
    var obCls = 'ox-btn o' + (answered ? (oAnswered ? (q.correct ? ' picked-correct' : ' picked-wrong') : (q.isTrue ? ' reveal-correct' : '')) : '');
    var xbCls = 'ox-btn x' + (answered ? (xAnswered ? (q.correct ? ' picked-correct' : ' picked-wrong') : (!q.isTrue ? ' reveal-correct' : '')) : '');
    el.innerHTML = head + feverBanner +
      '<div class="' + cardCls + '">' +
        '<span class="qtype">⭕❌ 이 단어의 뜻이 맞을까요?</span>' +
        '<div class="ox-word">' + esc(w.word) + '</div>' +
        '<p class="ox-statement">“' + esc(q.statement) + '”</p>' +
      '</div>' +
      '<div class="ox-buttons">' +
        '<button type="button" class="' + obCls + '" data-ox="1"' + (answered ? ' disabled' : '') + ' aria-label="맞아요 O"><span class="ox-sym">O</span><span class="ox-label">맞아요</span></button>' +
        '<button type="button" class="' + xbCls + '" data-ox="0"' + (answered ? ' disabled' : '') + ' aria-label="아니에요 X"><span class="ox-sym">X</span><span class="ox-label">아니에요</span></button>' +
      '</div>' +
      feedback +
      '<p class="ox-tip">' + (g.mode === 'time' ? '60초 안에 최대한 많이 맞혀 보세요!' : '큰 O·X 버튼을 눌러 빠르게 넘겨요!') + '</p>';
  }

  function answerOx(sayTrue) {
    var g = oxGame;
    if (!g || g.phase !== 'play' || g.locked) return;
    var q = g.q;
    if (!q || (q.answered !== null && q.answered !== undefined)) return;
    var w = WORDS_BY_ID[q.wordId];
    if (!w) return;
    var now = Date.now();
    q.answered = sayTrue;
    q.correct = sayTrue === q.isTrue;
    q.graduated = false;
    q.gradBonus = 0;
    q.xpPenalty = 0;
    g.answeredCount += 1;
    g.locked = true;
    if (g.mode === 'time') g.lockAt = Date.now();
    recordDay(now);
    state.stats.attempts += 1;
    if (q.correct) {
      state.stats.correct += 1;
      g.correctCount += 1;
      g.combo += 1;
      if (g.combo > g.maxCombo) g.maxCombo = g.combo;
      var wasFever = g.fever;
      g.fever = g.combo >= 3;
      var gain = g.fever ? 10 : 5;
      q.feverBonus = g.fever;
      var wr = state.wrong[w.id];
      if (wr && (!wr.grad || Number(wr.grad) < Number(wr.last || 0))) {
        wr.grad = now;
        q.graduated = true;
        g.graduated += 1;
        // 졸업 보너스 +5 XP는 단어당 최초 1회만
        if (!wr.gradBonusPaid) {
          wr.gradBonusPaid = true;
          gain += 5;
          q.gradBonus = 5;
        }
      }
      state.stats.xp += gain;
      g.xpGain += gain;
      q.gained = gain;
      if (g.maxCombo > state.stats.bestCombo) state.stats.bestCombo = g.maxCombo;
      if (g.fever && !wasFever) sfxFever();
      else if (g.fever) sfxCombo(g.combo);
      else sfxCorrect();
    } else {
      g.combo = 0;
      g.fever = false;
      // 오답 시 XP -2 (최소 0 유지)
      var penalty = Math.min(2, state.stats.xp);
      if (penalty > 0) {
        state.stats.xp -= penalty;
        g.xpGain -= penalty;
      }
      q.xpPenalty = penalty;
      var cur = state.wrong[w.id] || { c: 0, last: 0, grad: 0 };
      cur.c = Number(cur.c || 0) + 1;
      cur.last = now;
      state.wrong[w.id] = cur;
      if (g.wrongIds.indexOf(w.id) === -1) g.wrongIds.push(w.id);
      sfxWrong();
    }
    persistProgress();
    renderOxPlay();
    var delay = q.correct ? 520 : 950;
    if (g.nextTimer) clearTimeout(g.nextTimer);
    g.nextTimer = setTimeout(function () {
      if (oxGame !== g || g.phase !== 'play') return;
      if (g.mode === 'time' && g.lockAt) { g.pausedTotal += Date.now() - g.lockAt; g.lockAt = 0; }
      g.locked = false;
      g.index += 1;
      if (g.mode === 'count' && g.index >= g.limit) { finishOx(); return; }
      if (g.mode === 'time' && oxUsedSec(g) >= g.limit) { finishOx(); return; }
      if (g.index >= g.questions.length) {
        g.questions = g.questions.concat(buildOxQuestions(g.pool, 60, g.candPool));
      }
      g.q = g.questions[g.index];
      renderOxPlay();
    }, delay);
  }

  function finishOx() {
    var g = oxGame;
    if (!g || g.phase !== 'play') return;
    if (g.mode === 'time') g.timeLeft = Math.max(0, g.limit - oxUsedSec(g));
    clearOxTimers();
    g.phase = 'result';
    quizPhase = 'result';
    if (g.maxCombo > state.stats.bestCombo) state.stats.bestCombo = g.maxCombo;
    var prev = Number(state.stats.oxBestScore || 0);
    if (g.correctCount > prev) {
      g.newRecord = g.correctCount > 0;
      state.stats.oxBestScore = g.correctCount;
    }
    g.accuracy = g.answeredCount ? Math.round((g.correctCount * 100) / g.answeredCount) : 0;
    // OX 완료: 5문제 이상 정답 ⚡+1 · 15문제 이상 정답 ⚡+2 / 🍬 사탕도 같은 값 / 🎫 배틀 티켓 +1 (최대 10장)
    var oxEnergy = g.correctCount >= 15 ? 2 : (g.correctCount >= 5 ? 1 : 0);
    g.energyGain = oxEnergy ? addFusionEnergy(oxEnergy) : 0;
    g.candyGain = oxEnergy ? addCandy(oxEnergy) : 0;
    var oTicket = addBattleTicket(1);
    g.ticketGained = oTicket.gained;
    g.ticketMaxed = oTicket.maxed;
    commitChange();
    scrollTop();
    if (g.newRecord) {
      confettiBurst();
      sfxRecord();
      var saved = g;
      setTimeout(function () { if (oxGame === saved) sfxVictory(); }, 650);
    } else if (g.correctCount > 0) {
      confettiBurst();
      sfxVictory();
    } else {
      sfxDefeat();
    }
  }

  function renderOxResult() {
    var el = document.getElementById('view-quiz');
    if (!el || !oxGame) return;
    var g = oxGame;
    var title = g.mode === 'time'
      ? '60초 동안 ' + g.correctCount + '개 맞혔어요!'
      : g.limit + '문제 중 ' + g.correctCount + '개 맞혔어요!';
    var pct = g.accuracy;
    var emoji = g.newRecord ? '🏆' : (pct >= 80 ? '🔥' : (pct >= 50 ? '💪' : '🌱'));
    var msg = g.newRecord ? '신기록이에요! 정말 빠르고 정확해요!' : (pct >= 80 ? '정말 잘했어요! 다음엔 신기록 도전!' : (pct >= 50 ? '좋아요! 오답을 복습하면 더 빨라져요!' : '틀린 단어를 오답 노트에서 다시 만나 보면 금방 외워져요!'));
    var wrongList = g.wrongIds.map(function (id) {
      var w = WORDS_BY_ID[id];
      return '<li><b>' + esc(w.word) + '</b> <span>· ' + esc(w.meaning) + '</span></li>';
    }).join('');
    var totalQ = g.mode === 'time' ? g.answeredCount : g.limit;
    var ticketBadge = g.ticketGained
      ? '<div class="ticket-earn-badge">🎫 배틀 티켓 +' + g.ticketGained + '</div>'
      : (g.ticketMaxed ? '<div class="ticket-earn-badge maxed">🎫 배틀 티켓 이미 최대 ' + BATTLE_TICKET_MAX + '장이에요</div>' : '');
    el.innerHTML = '<div class="result-card">' +
      '<div class="result-emoji">' + emoji + '</div>' +
      '<h2 class="result-score">' + title + '</h2>' +
      '<p class="result-msg">' + msg + '</p>' +
      (g.newRecord ? '<div class="record-badge">🏅 신기록! OX 최고 ' + state.stats.oxBestScore + '문제!</div>' : '') +
      '<div class="result-stats">' +
        '<div class="result-stat"><b>' + g.correctCount + ' / ' + totalQ + '</b><span>정답 수</span></div>' +
        '<div class="result-stat"><b>' + pct + '%</b><span>정답률</span></div>' +
        '<div class="result-stat"><b>' + g.maxCombo + '콤보</b><span>최고 콤보</span></div>' +
        '<div class="result-stat"><b>' + fmtXp(g.xpGain) + '</b><span>획득 XP</span></div>' +
        (g.candyGain ? '<div class="result-stat candy-stat"><b>+' + g.candyGain + ' 🍬</b><span>이상한 사탕</span></div>' : '') +
        (g.energyGain ? '<div class="result-stat energy-stat"><b>+' + g.energyGain + ' ⚡</b><span>합체 에너지</span></div>' : '') +
        (g.graduated ? '<div class="result-stat"><b>' + g.graduated + '개</b><span>오답 노트 졸업</span></div>' : '') +
      '</div>' +
      ticketBadge +
      (wrongList ? '<div class="result-wrong"><h3>📕 오답 노트에 담긴 단어</h3><ul>' + wrongList + '</ul></div>' : '') +
      '<div class="result-actions">' +
        (g.wrongIds.length ? '<button type="button" class="btn primary" data-qact="review">📕 오답 복습</button>' : '') +
        '<button type="button" class="btn yellow" data-qact="retry">🔁 한 번 더!</button>' +
        '<button type="button" class="btn ghost" data-qact="setup">⚙️ 조건 바꾸기</button>' +
        '<button type="button" class="btn primary" data-qact="home">🏠 홈으로</button>' +
      '</div>' +
    '</div>';
  }

  function handleOxClick(t) {
    if (quizPhase === 'setup') {
      var chip = t.closest ? t.closest('[data-oxsetup]') : null;
      if (chip) {
        oxSetup[chip.getAttribute('data-oxsetup')] = chip.getAttribute('data-value');
        sfxFlip();
        renderOxSetup();
        return;
      }
      if (t.closest && t.closest('#oxStartBtn')) { startOx(); return; }
      return;
    }
    if (quizPhase === 'play') {
      if (t.closest && t.closest('#oxQuitBtn')) {
        if (window.confirm('OX 퀴즈를 그만할까요? 지금까지 받은 XP는 그대로 남아요.')) {
          clearOxTimers();
          oxGame = null;
          quizPhase = 'setup';
          renderQuiz();
          scrollTop();
        }
        return;
      }
      var b = t.closest ? t.closest('[data-ox]') : null;
      if (b) { answerOx(b.getAttribute('data-ox') === '1'); return; }
      return;
    }
  }

  function handleQuizResultAction(a) {
    if (a === 'home') { quizPhase = 'setup'; switchTab('home'); return; }
    if (a === 'setup') { quizPhase = 'setup'; renderQuiz(); scrollTop(); return; }
    if (a === 'retry') {
      if (quizMode === 'battle') { startBattle(); return; }
      if (quizMode === 'match') { startMatch(); return; }
      if (quizMode === 'ox') {
        var g = oxGame;
        if (!g) { quizPhase = 'setup'; renderQuiz(); return; }
        var opool = g.config.poolIds.map(function (id) { return WORDS_BY_ID[id]; }).filter(Boolean);
        startOx({
          pool: opool.length ? opool : null, mode: g.config.mode, limit: g.config.limit,
          review: g.config.review, label: g.config.label, candPool: oxPool()
        });
        return;
      }
      if (quiz) {
        var bpool = quiz.poolIds.map(function (id) { return WORDS_BY_ID[id]; }).filter(Boolean);
        if (bpool.length) { startQuiz(bpool, quiz.countSetting, quiz.label); return; }
      }
      quizPhase = 'setup';
      renderQuiz();
      return;
    }
    if (a === 'review' && quizMode === 'ox' && oxGame) {
      var wrongWords = oxGame.wrongIds.map(function (id) { return WORDS_BY_ID[id]; }).filter(Boolean);
      if (!wrongWords.length) { toast('복습할 오답이 없어요'); return; }
      startOx({
        pool: wrongWords, mode: 'count', limit: Math.min(10, wrongWords.length),
        review: true, label: '오답 복습', candPool: oxPool()
      });
    }
  }

  /* ---------------------------------------------------------------- 도감 */
  function dexCardHTML(p) {
    var pr = p.progress();
    var done = isUnlocked(p);
    var pct = Math.min(100, Math.round((pr[0] * 100) / pr[1]));
    var cur = currentForm(p.line);
    var evoBtn = (cur && cur.id === p.id && canEvolveForm(p))
      ? '<button type="button" class="btn yellow small dex-evo-btn" data-evolve="' + p.line + '">✨ 진화하기!</button>'
      : '';
    var stageTag = p.stage > 0 ? '<span class="dex-stage">✦ ' + (p.stage === 1 ? '1차 진화' : '최종 진화') + '</span>' : '';
    var lockedPctText;
    if (p.stage > 0 && pct >= 100) lockedPctText = '✨ 진화 준비 완료!';
    else if (p.recipeId && pct >= 100) lockedPctText = '재료 포켓몬을 모아요!';
    else lockedPctText = pr[0] + ' / ' + pr[1] + esc(pr[2]) + ' (' + pct + '%)';
    var card;
    if (done) {
      card = '' +
        '<button type="button" class="dex-card unlocked" data-dex="' + p.id + '" aria-label="' + esc(p.name) + ' 도감 카드 보기">' +
          '<span class="dex-badge">해금!</span>' +
          stageTag +
          '<span class="dex-img-wrap"><img class="dex-img" src="' + p.img + '" alt="' + esc(p.name) + '" loading="lazy"></span>' +
          '<span class="dex-no">No.' + p.no + '</span>' +
          '<span class="dex-name">' + esc(p.name) + '</span>' +
          '<span class="dex-cond">✅ ' + esc(p.cond) + '</span>' +
          '<span class="dex-pbar"><span class="bar mini"><span style="width:100%"></span></span></span>' +
          '<span class="dex-pct">' + pr[0] + ' / ' + pr[1] + esc(pr[2]) + ' 달성</span>' +
        '</button>';
    } else {
      card = '' +
        '<div class="dex-card locked" aria-label="잠긴 포켓몬">' +
          '<span class="dex-badge">🔒 잠김</span>' +
          stageTag +
          '<span class="dex-img-wrap"><img class="dex-img" src="' + p.img + '" alt="" loading="lazy"></span>' +
          '<span class="dex-no">No.' + p.no + '</span>' +
          '<span class="dex-name">???</span>' +
          '<span class="dex-cond">' + esc(p.cond) + '</span>' +
          '<div class="dex-pbar"><div class="bar mini"><span style="width:' + pct + '%"></span></div></div>' +
          '<span class="dex-pct">' + lockedPctText + '</span>' +
        '</div>';
    }
    if (!evoBtn) return card;
    return '<div class="dex-cell">' + card + evoBtn + '</div>';
  }

  function renderDex() {
    var el = document.getElementById('view-dex');
    if (!el) return;
    var unlocked = unlockedCount();
    var pct = pctOf(unlocked, POKEMON.length);
    el.innerHTML = '' +
      '<div class="sec-head"><div><h2 class="sec-title">⭐ 포켓몬 도감</h2><p class="sec-sub">어휘를 외우고 퀴즈를 풀면 포켓몬 친구들이 해금돼요!</p></div></div>' +
      '<div class="panel">' +
          '<div class="dex-progress">' +
            '<div class="prog-head"><span class="prog-name">도감 완성도</span><span class="prog-val"><b>' + unlocked + '/' + POKEMON.length + '</b>마리</span></div>' +
            '<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" aria-label="도감 완성도"><span style="width:' + pct + '%"></span></div>' +
          '</div>' +
          '<div class="dex-energy-bar resource-bar">' +
            '<span class="energy-badge candy-badge" title="이상한 사탕 · 진화와 기술 강화에 써요" aria-label="이상한 사탕 ' + getCandyBalance() + '개">🍬 <b>' + getCandyBalance() + '</b></span>' +
            '<span class="energy-badge energy-chip" title="합체 에너지 · 합체와 폼체인지에 써요" aria-label="합체 에너지 ' + getEnergyBalance() + '">⚡ <b>' + getEnergyBalance() + '</b></span>' +
            '<span class="energy-hint">🍬 진화·기술 강화 · ⚡ 합체·폼체인지에 써요!</span>' +
          '</div>' +
        '</div>' +
      '<div class="sec-head"><h2 class="sec-title">포켓몬 친구들</h2><span class="sec-sub">🔒 잠긴 친구는 실루엣으로 보여요</span></div>' +
      '<div class="dex-grid">' + POKEMON.map(dexCardHTML).join('') + '</div>' +
      '<p class="dex-tip" style="margin-top:14px">공식 포켓몬 그림 ' + POKEMON.length + '종 · 조건을 채우면 해금되고, 도감 카드를 누르면 성장·진화를 볼 수 있어요.</p>';
  }

  /* 합체·폼체인지 카드 (상세 모달 안) — 에너지 게이지 · 조건 체크리스트 · 실행 버튼 */
  var lastPokemonModalId = null;
  function fusionChecksHTML(r) {
    var out = r.req.map(function (id) {
      var q = formById(id);
      if (!q) return '';
      var ok = isUnlocked(q);
      return '<li class="fusion-check ' + (ok ? 'ok' : 'no') + '">' + (ok ? '✅' : '🔒') + ' ' + esc(q.name) + (ok ? ' 보유' : ' 필요') + '</li>';
    }).join('');
    var eOk = recipeEnergyReady(r);
    out += '<li class="fusion-check ' + (eOk ? 'ok' : 'no') + '">' + (eOk ? '✅' : '⏳') + ' ⚡ 합체 에너지 ' + Math.min(fusionEnergyNow(), r.energy) + ' / ' + r.energy + '</li>';
    return out;
  }
  function fusionCardHTML(r) {
    var done = fused(r.id);
    var target = formById(r.id);
    var eNow = Math.min(fusionEnergyNow(), r.energy);
    var ePct = Math.min(100, Math.round((eNow * 100) / r.energy));
    var ready = canFuse(r);
    var eBal = fusionEnergyNow();
    var eNeed = Math.max(0, Number(r.energy || 0) - eBal);
    var btn = done
      ? '<div class="fusion-done">✅ ' + esc(target ? target.name : r.title) + ' 합체 완료! 도감에 등록됐어요</div>'
      : '<button type="button" class="btn yellow big fusion-btn" data-fuse="' + r.id + '"' + (ready ? '' : ' disabled') + '>' + r.button + (target ? ' ' + esc(target.name) : '') + ' (⚡ ' + r.energy + ' 소모 · 보유 ' + eBal + ')</button>' +
        (ready ? '' : '<span class="poke-sub fusion-hint">' + (eNeed > 0 ? '⚡ ' + eNeed + ' 더 필요해요! ' : '') + '재료와 에너지를 모두 모으면 버튼이 열여요!</span>');
    return '<div class="poke-row fusion-card' + (done ? ' done' : '') + '" data-recipe="' + r.id + '">' +
      '<div class="poke-row-head"><span>' + (r.kind === 'form' ? '👑 폼체인지' : '⚡ 합체') + '</span><b>' + esc(r.title) + '</b></div>' +
      (target ? '<img class="fusion-target-img" src="' + target.img + '" alt="' + esc(target.name) + '">' : '') +
      '<div class="fusion-gauge">' +
        '<div class="bar mini"><span style="width:' + ePct + '%"></span></div>' +
        '<span class="poke-sub">필요 에너지 ' + r.energy + ' / 현재 ' + fusionEnergyNow() + '</span>' +
      '</div>' +
      '<ul class="fusion-checks">' + fusionChecksHTML(r) + '</ul>' +
      btn +
    '</div>';
  }

  /* 전용 포켓몬 상세 모달 — 도감 카드 탭 / 배틀 파트너 ‘✨ 성장·진화 보기’ 공통 사용 */
  function openPokemonModal(id, justFused) {
    var p = formById(id);
    if (!p) return;
    lastPokemonModalId = p.id;
    var pr = p.progress();
    var cur = currentForm(p.line);
    var base = formByStage(p.line, 0);
    var lv = techLevel(p.line);
    var forms = lineForms(p.line);
    var pct = Math.min(100, Math.round((Math.max(0, Number(pr[0]) || 0) * 100) / Math.max(1, Number(pr[1]) || 1)));
    var chainHTML = '';
    if (forms.length > 1) {
      chainHTML = '<div class="dex-chain" aria-label="진화 계보">' + forms.map(function (f, i) {
        var on = f.id === cur.id;
        return (i ? '<span class="chain-arrow">→</span>' : '') +
          '<span class="chain-form' + (on ? ' current' : '') + (evoStage(p.line) >= f.stage ? ' unlocked' : '') + '">' +
            '<img src="' + f.img + '" alt="' + esc(f.name) + '"><span>' + esc(f.name) + '</span></span>';
      }).join('') + '</div>';
    } else {
      chainHTML = '<p class="dex-note">' + (p.legend ? '진화 없는 전설 포켓몬 · 기술 강화로 성장' : '진화 없는 포켓몬 · 기술 강화로 성장') + '</p>';
    }

    var baseDmgNow = battleBaseDamage(p.line);
    var selIdx = selectedSkillIndex(p.line);
    var moveList = movesFor(p);
    var curMove = moveList[selIdx] || moveList[0];
    if (curMove.reqLv > lv) curMove = moveList[0];
    var dmg = baseDmgNow + (curMove && curMove.kind === 'power' ? 5 : 0);
    var nextCost = techNextCost(p.line);
    var candyBal = getCandyBalance();
    var nextHTML = (nextCost === null || nextCost === undefined)
      ? '최고 레벨이에요!'
      : ('다음 Lv.' + (lv + 1) + '까지 🍬 ' + nextCost + ' (보유 ' + candyBal + ')');

    // 기술 선택 카드 4개 (1번 안정형 · 2번 강타형 · 3번 콤보형 · 4번 보스킬러)
    var canPickPartner = !!(base && partnerAvailable(base));
    var movesHTML = '<div class="poke-row move-box">' +
      '<div class="poke-row-head"><span>🎯 기술 선택</span><b>' + esc(curMove.name) + ' · ' + esc(curMove.label) + '</b></div>' +
      '<div class="move-grid">' + moveList.map(function (mv) {
        var usable = mv.reqLv <= lv && canPickPartner;
        var active = usable && mv.idx === selIdx;
        return '<button type="button" class="move-card ' + mv.kind + (active ? ' active' : '') + (usable ? '' : ' locked') + '" data-movesel="' + p.line + '|' + mv.idx + '" aria-pressed="' + (active ? 'true' : 'false') + '"' + (usable ? '' : ' disabled') + '>' +
          '<span class="move-no">' + (mv.idx + 1) + '번</span>' +
          '<span class="move-name">' + esc(mv.name) + '</span>' +
          '<span class="move-eff">' + esc(mv.effect) + '</span>' +
          '<span class="move-req">' + (usable ? (active ? '✓ 선택됨' : '눌러서 선택') : '🔒 Lv.' + mv.reqLv + ' · 🍬 ' + (CANDY_SKILL_COST[mv.reqLv] || 0)) + '</span>' +
        '</button>';
      }).join('') + '</div>' +
    '</div>';

    var fusionHTML = '';
    var recipes = recipesForPokemon(p.id);
    if (recipes.length) fusionHTML = recipes.map(fusionCardHTML).join('');

    var actions = '';
    if (base && partnerAvailable(base)) {
      actions += '<button type="button" class="btn primary big modal-pick-btn" data-use-partner="' + p.line + '">⚔️ 이 파트너로 선택</button>';
    }
    var nf = nextFormOf(cur);
    if (nf) {
      var evoCost = evoCostForStage(cur.stage);
      var evoOk = candyBal >= evoCost;
      actions += '<button type="button" class="btn yellow big evo-modal-btn" data-evolve="' + p.line + '"' + (evoOk ? '' : ' disabled') + '>' +
        (evoOk
          ? '✨ 진화하기 (🍬 ' + evoCost + ' 소모 · 보유 ' + candyBal + ')'
          : '🍬 ' + Math.max(0, evoCost - candyBal) + '개 더 필요 (진화 · 🍬 ' + evoCost + ' 소모)') +
        '</button>';
    }
    if (lv < TECH_MAX_LV) {
      var sCost = CANDY_SKILL_COST[lv + 1] || 0;
      var sOk = candyBal >= sCost;
      actions += '<button type="button" class="btn sky big skill-modal-btn" data-skillup="' + p.line + '"' + (sOk ? '' : ' disabled') + '>' +
        '⬆️ 기술 강화 Lv.' + (lv + 1) + ' (🍬 ' + sCost + ' 소모 · 보유 ' + candyBal + ')' +
        (sOk ? '' : ' · 🍬 ' + Math.max(0, sCost - candyBal) + '개 더 필요') +
        '</button>';
    }

    var html = '' +
      '<div class="poke-modal">' +
        (justFused ? '<div class="fusion-success" role="status">🎉 ' + esc(p.name) + (p.recipeId ? ' 등장!' : ' 합체 성공!') + ' 도감에 등록됐어요 · 이제 배틀 파트너로 선택할 수 있어요!</div>' : '') +
        '<div class="dex-hero">' +
          '<img src="' + p.img + '" alt="' + esc(p.name) + '">' +
          '<div class="poke-hero-chips"><span class="chip grade">No.' + p.no + '</span><span class="chip tier-chip ' + tierOf(p) + '">' + TIER_INFO[tierOf(p)].badge + ' · HP ' + wildHpOf(p) + '</span></div>' +
          '<h3>' + esc(p.name) + '</h3>' +
          '<p>' + esc(p.desc) + '</p>' +
        '</div>' +
        chainHTML +
        '<div class="poke-info">' +
          '<div class="poke-row">' +
            '<div class="poke-row-head"><span>✅ 해금 조건</span><b>' + esc(p.cond) + '</b></div>' +
            '<div class="bar mini" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" aria-label="해금 진행률"><span style="width:' + pct + '%"></span></div>' +
            '<span class="poke-sub">' + pr[0] + ' / ' + pr[1] + esc(pr[2]) + ' (' + pct + '%)</span>' +
          '</div>' +
          '<div class="poke-row">' +
            '<div class="poke-row-head"><span>⚡ 대표 기술</span><b>' + esc(p.skill || '-') + ' Lv.' + lv + '</b></div>' +
            '<div class="poke-stats">' +
              '<span class="poke-stat">배틀 데미지 <b>' + dmg + '</b></span>' +
              '<span class="poke-stat">' + nextHTML + '</span>' +
            '</div>' +
          '</div>' +
          movesHTML +
          fusionHTML +
        '</div>' +
        (actions ? '<div class="poke-actions">' + actions + '</div>' : '') +
        '<div class="modal-actions"><button type="button" class="btn ghost" data-modal="close">닫기</button></div>' +
      '</div>';
    modalLocked = false;
    openModal(html);
  }
  // 도감 카드 탭에서도 같은 상세 모달을 열어요
  function openDexModal(id) { openPokemonModal(id); }

  // 상세 모달의 ‘⚔️ 이 파트너로 선택’ → 배틀 준비 화면으로 이동
  function usePartnerFromModal(lineId) {
    var base = formByStage(lineId, 0);
    if (!base || !partnerAvailable(base)) {
      toast('아직 파트너로 선택할 수 없어요');
      return;
    }
    battleSetup.partner = lineId;
    closeModal();
    if (quizPhase !== 'play' && quizPhase !== 'result') { quizMode = 'battle'; quizPhase = 'setup'; }
    switchTab('quiz');
    var cur = currentForm(lineId);
    sfxPowerUp();
    toast('⚔️ ' + cur.name + withJosa(cur.name, '을/를') + ' 파트너로 선택했어요!');
  }

  /* ---------------------------------------------------------------- 내 학습 코드 (첫 접속·전환) */
  function openOnboardingModal() {
    modalLocked = true;
    pendingGrade = 4; // 첫 접속 기본값: 4학년 (버튼으로 3/4/5/6 선택)
    var html = '' +
      '<div class="onboard-hero">' +
        '<img class="onboard-mascot" src="img/25.png" alt="">' +
        '<h2>👋 나만의 아이디(ID) 만들기</h2>' +
        '<p>처음이라면 <b>원하는 아이디를 새로 만들어 주세요!</b><br>진도·오답·도감이 따로 저장돼요. 다른 기기에서 이어 할 때는 <b>같은 아이디</b>를 입력하면 돼요.</p>' +
      '</div>' +
      '<input id="onboardInput" type="text" placeholder="영어+숫자로 자유롭게 (예: pikachu7, tom123)" maxlength="20" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="내 아이디(ID)">' +
      '<div class="setup-block grade-block"><p class="setup-title">내 학년</p>' +
        '<div class="filter-row grade-opts" id="onboardGradeRow" role="group" aria-label="내 학년 선택">' + gradeOptButtons(pendingGrade) + '</div>' +
        '<p class="onboard-hint">내 학년을 고르면 <b>복습(이전 학년) + 내 학년</b> 어휘가 먼저 보여요. 나중에 아이디 배지에서 바꿀 수 있어요.</p>' +
      '</div>' +
      '<p class="onboard-err" id="onboardErr" role="alert" hidden></p>' +
      '<p class="onboard-hint">영어+숫자 2~20자 추천 (예: tom123) · 실명·전화번호·주소는 넣지 마세요.</p>' +
      '<div class="modal-actions"><button type="button" class="btn primary big" id="onboardStartBtn">🚀 시작하기</button></div>';
    openModal(html);
    setTimeout(function () {
      var inp = document.getElementById('onboardInput');
      if (inp) inp.focus();
    }, 80);
  }
  function showOnboardError(msg) {
    var err = document.getElementById('onboardErr');
    if (err) { err.textContent = msg; err.hidden = false; }
  }
  function saveOnboardFromModal() {
    var inp = document.getElementById('onboardInput');
    if (!inp) return;
    var code = normalizeProfileCode(inp.value);
    if (!code) { showOnboardError('사용할 아이디를 입력해 주세요! (예: pikachu7)'); inp.focus(); return; }
    if (!isValidProfileCode(code)) { showOnboardError('영어·숫자(또는 -·_·한글) 2~20자로 만들어 주세요!'); inp.focus(); return; }
    modalLocked = false;
    closeModal();
    profile = code;
    try { localStorage.setItem(LS_PROFILE, profile); } catch (e) {}
    state = loadState(profile);
    setMyGradeValue(pendingGrade || 4);
    resetGradeFilters();
    markAllUnlockedSeenSilently();
    saveLocal();
    renderHeader();
    switchTab('home');
    toast('🎉 "' + code + '" 코드 · ' + myGrade() + '학년으로 시작할게요!');
    fullSync({ silent: true });
  }
  function resetGames() {
    clearMatchTimer();
    if (oxTimerId) { clearInterval(oxTimerId); oxTimerId = null; }
    if (battle && battle.timerId) { clearTimeout(battle.timerId); battle.timerId = null; }
    if (oxGame && oxGame.nextTimer) { clearTimeout(oxGame.nextTimer); oxGame.nextTimer = null; }
    battle = null;
    matchGame = null;
    oxGame = null;
    quiz = null;
    quizPhase = 'setup';
  }

  /* ---------------------------------------------------------------- 프로필 */
  function openProfileModal() {
    if (!state.profileCode) { openOnboardingModal(); return; }
    modalLocked = false;
    pendingGrade = myGrade();
    var html = '' +
      '<h2>👤 내 아이디(ID)</h2>' +
      '<p>같은 아이디를 쓰는 기기끼리 학습 진도를 클라우드로 함께 이어요. 아이디마다 진도·오답·도감이 따로 저장돼요.</p>' +
      '<input id="profileInput" type="text" value="' + esc(state.profileCode) + '" maxlength="20" placeholder="예: pikachu7, tom123" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="내 아이디">' +
      '<p>영어+숫자 2~20자 추천 (실명·전화번호·주소 같은 개인정보는 넣지 마세요).</p>' +
      '<div class="setup-block grade-block"><p class="setup-title">내 학년</p>' +
        '<div class="filter-row grade-opts" id="profileGradeRow" role="group" aria-label="내 학년 선택">' + gradeOptButtons(pendingGrade) + '</div>' +
        '<p class="onboard-hint">내 학년에 맞춰 기본 필터가 바뀌어요 (4학년 → 3·4학년 / 5학년 → 4·5학년 / 6학년 → 5·6학년 / 3학년 → 3학년).</p>' +
      '</div>' +
      '<div class="modal-sync is-local" id="modalSyncBox">' +
        '<span class="sync-dot" aria-hidden="true"></span>' +
        '<div class="modal-sync-text"><strong id="modalSyncTitle">💾 이 기기에 저장 중</strong><small id="modalSyncDetail"></small></div>' +
        '<button type="button" class="btn sky small" id="modalSyncBtn">🔄 지금 동기화</button>' +
      '</div>' +
      '<div class="modal-actions">' +
        '<button type="button" class="btn ghost" data-modal="close">취소</button>' +
        '<button type="button" class="btn primary" id="profileSaveBtn">저장하고 동기화</button>' +
      '</div>';
    openModal(html);
    renderSyncBadge();
    setTimeout(function () {
      var inp = document.getElementById('profileInput');
      if (inp) { inp.focus(); inp.select(); }
    }, 60);
  }
  function saveProfileFromModal() {
    var inp = document.getElementById('profileInput');
    if (!inp) return;
    var code = normalizeProfileCode(inp.value);
    if (!isValidProfileCode(code)) {
      toast('코드는 영어 소문자·숫자·-·_ 또는 한글 2~20자로 써요');
      return;
    }
    var chosenGrade = validGrade(pendingGrade) || myGrade();
    closeModal();
    if (code === state.profileCode) {
      if (chosenGrade !== myGrade()) {
        setMyGradeValue(chosenGrade);
        resetGradeFilters();
        saveLocal();
        renderHeader();
        renderActiveView();
        toast('내 학년을 ' + chosenGrade + '학년으로 바꿨어요');
        scheduleSyncUp();
        return;
      }
      fullSync({ manual: true });
      return;
    }
    profile = code;
    try { localStorage.setItem(LS_PROFILE, profile); } catch (e) {}
    resetGames();
    state = loadState(profile);
    setMyGradeValue(chosenGrade);
    resetGradeFilters();
    markAllUnlockedSeenSilently();
    saveLocal();
    renderHeader();
    renderActiveView();
    toast('아이디를 "' + code + '"·' + chosenGrade + '학년으로 바꿨어요');
    fullSync({ silent: true });
  }

  /* ---------------------------------------------------------------- 외우기 */
  function masterWord(id) {
    var w = WORDS_BY_ID[id];
    if (!w || isMastered(id)) return;
    var now = Date.now();
    state.mastered[id] = now;
    delete state.removed[id];
    state.stats.xp += 2;
    // 카드 10개 마일스톤: 🍬 +1 (마일스톤 최댓값까지만)
    var milestoneGain = syncCandyMilestones();
    recordDay(now);
    toast('⭐ +2 XP' + (milestoneGain ? ' · 🍬 +' + milestoneGain : '') + ' · "' + w.word + '" 외웠어요!');
    commitChange();
  }

  /* ---------------------------------------------------------------- 이벤트 */
  function bindEvents() {
    // 하단 탭
    $all('.nav-btn').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
    });

    // 상단 배지
    var syncMiniBtn = document.getElementById('syncMini');
    if (syncMiniBtn) syncMiniBtn.addEventListener('click', function () { fullSync({ manual: true }); });
    var muteBtn = document.getElementById('muteBtn');
    if (muteBtn) muteBtn.addEventListener('click', toggleMute);
    var profileBadge = document.getElementById('profileBadge');
    if (profileBadge) profileBadge.addEventListener('click', function () {
      if (!state.profileCode) openOnboardingModal(); else openProfileModal();
    });
    // 첫 사용자 탭·키 입력에서 AudioContext를 깨워요 (iOS/모바일 사파리 호환)
    document.addEventListener('pointerdown', function () { if (!soundMuted) ensureAudio(); }, { passive: true });
    document.addEventListener('keydown', function () { if (!soundMuted) ensureAudio(); });
    window.addEventListener('resize', updateTopbarHeight);

    // 홈 화면 클릭 위임
    var home = document.getElementById('view-home');
    home.addEventListener('click', function (e) {
      var go = e.target.closest ? e.target.closest('[data-go]') : null;
      if (go) { switchTab(go.getAttribute('data-go')); return; }
      var masterBtn = e.target.closest ? e.target.closest('[data-master]') : null;
      if (masterBtn) { masterWord(masterBtn.getAttribute('data-master')); return; }
      if (e.target.closest && e.target.closest('#syncNowBtn')) fullSync({ manual: true });
    });

    // 카드 화면
    var cardsView = document.getElementById('view-cards');
    cardsView.addEventListener('click', function (e) {
      var fchip = e.target.closest ? e.target.closest('.fchip[data-filter]') : null;
      if (fchip) {
        var key = fchip.getAttribute('data-filter');
        cardFilter[key] = fchip.getAttribute('data-value');
        cardFilter.unit = 'all';
        renderCards();
        return;
      }
    });
    cardsView.addEventListener('change', function (e) {
      if (e.target && e.target.id === 'unitSelect') {
        cardFilter.unit = e.target.value;
        renderCardsGrid();
      } else if (e.target && e.target.id === 'onlyUnmastered') {
        cardFilter.onlyUnmastered = !!e.target.checked;
        updateCardFilterChips();
        renderCardsGrid();
      }
    });
    cardsView.addEventListener('input', function (e) {
      if (e.target && e.target.id === 'cardSearch') {
        cardFilter.q = e.target.value;
        if (searchTimer) clearTimeout(searchTimer);
        searchTimer = setTimeout(function () { renderCardsGrid(); }, 160);
      }
    });

    // 퀴즈 화면
    var quizView = document.getElementById('view-quiz');
    quizView.addEventListener('click', function (e) {
      var t = e.target;
      // 진화·기술 강화 버튼은 document 위임 핸들러 한 곳에서만 처리해요 (중복 발동 방지)
      if (t.closest && (t.closest('[data-evolve]') || t.closest('[data-skillup]'))) return;
      if (quizPhase === 'result') {
        var act = t.closest ? t.closest('[data-qact]') : null;
        if (act) handleQuizResultAction(act.getAttribute('data-qact'));
        return;
      }
      if (quizPhase === 'setup') {
        var mcard = t.closest ? t.closest('[data-gmode]') : null;
        if (mcard) {
          var m = mcard.getAttribute('data-gmode');
          if (m !== quizMode) {
            clearMatchTimer();
            if (oxTimerId) { clearInterval(oxTimerId); oxTimerId = null; }
            quizMode = m;
            quizPhase = 'setup';
            sfxFlip();
            renderQuiz();
            scrollTop();
          }
          return;
        }
      }
      if (quizMode === 'battle') { handleBattleClick(t); return; }
      if (quizMode === 'match') { handleMatchClick(t); return; }
      if (quizMode === 'ox') { handleOxClick(t); return; }
      if (quizPhase === 'setup') {
        var chip = t.closest ? t.closest('[data-qsetup]') : null;
        if (chip) {
          var key = chip.getAttribute('data-qsetup');
          var val = chip.getAttribute('data-value');
          if (key === 'count') quizSetup.count = Number(val);
          else { quizSetup[key] = val; quizSetup.unit = 'all'; }
          sfxFlip();
          renderQuizSetup();
          return;
        }
        if (t.closest && t.closest('#quizStartBtn')) {
          startQuiz(quizPoolFor(quizSetup), quizSetup.count, labelForSetup(quizSetup));
          return;
        }
        if (t.closest && t.closest('#quizWrongBtn')) {
          var wrongPool = activeWrongIds().map(function (id) { return WORDS_BY_ID[id]; });
          startQuiz(wrongPool, Math.min(10, wrongPool.length), '오답 노트');
          return;
        }
        return;
      }
      if (quizPhase === 'play') {
        if (t.closest && t.closest('#quizQuitBtn')) {
          if (window.confirm('퀴즈를 그만할까요? 지금까지 받은 XP는 그대로 남아요.')) {
            quizPhase = 'setup';
            renderQuiz();
          }
          return;
        }
        if (t.closest && t.closest('#quizHintBtn')) {
          var q = quiz.questions[quiz.index];
          q.hintShown = true;
          renderQuizPlay();
          return;
        }
        var opt = t.closest ? t.closest('[data-opt]') : null;
        if (opt) { selectQuizOption(opt.getAttribute('data-opt')); return; }
        if (t.closest && t.closest('#quizSubmitBtn')) { submitQuizAnswer(); return; }
        if (t.closest && t.closest('#quizNextBtn')) { nextQuestion(); return; }
        return;
      }
    });
    quizView.addEventListener('change', function (e) {
      if (e.target && e.target.id === 'quizUnitSelect' && quizPhase === 'setup' && quizMode === 'basic') {
        quizSetup.unit = e.target.value;
        renderQuizSetup();
      } else if (e.target && e.target.id === 'battleWrongToggle') {
        battleSetup.useWrong = !!e.target.checked;
        renderBattleSetup();
      }
    });

    // 도감 화면
    var dexView = document.getElementById('view-dex');
    dexView.addEventListener('click', function (e) {
      if (e.target.closest && (e.target.closest('[data-evolve]') || e.target.closest('[data-skillup]'))) return;
      var card = e.target.closest ? e.target.closest('[data-dex]') : null;
      if (card) openDexModal(card.getAttribute('data-dex'));
    });

    // 카드 뒤집기 · 외웠어요 (홈 추천 카드의 data-master 는 홈 위임에서 처리)
    document.addEventListener('click', function (e) {
      var ticketGo = e.target.closest ? e.target.closest('[data-ticket-go]') : null;
      if (ticketGo) {
        var gm = ticketGo.getAttribute('data-ticket-go');
        modalLocked = false;
        closeModal();
        clearMatchTimer();
        if (oxTimerId) { clearInterval(oxTimerId); oxTimerId = null; }
        resetGames();
        quizMode = gm;
        quizPhase = 'setup';
        sfxFlip();
        switchTab('quiz');
        return;
      }
      if (handleGrowthClick(e.target)) return;
      var usePartnerBtn = e.target.closest ? e.target.closest('[data-use-partner]') : null;
      if (usePartnerBtn) { usePartnerFromModal(usePartnerBtn.getAttribute('data-use-partner')); return; }
      var front = e.target.closest ? e.target.closest('.flip-front') : null;
      if (front) {
        var card = front.closest('.flip-card');
        if (!card) return;
        var id = card.getAttribute('data-id');
        var willFlip = !card.classList.contains('flipped');
        card.classList.toggle('flipped', willFlip);
        front.setAttribute('aria-pressed', willFlip ? 'true' : 'false');
        if (willFlip) { flipped[id] = true; sfxFlip(); } else delete flipped[id];
        return;
      }
      var backBtn = e.target.closest ? e.target.closest('.btn-flip-back') : null;
      if (backBtn) {
        var c2 = backBtn.closest('.flip-card');
        if (c2) {
          c2.classList.remove('flipped');
          var id2 = c2.getAttribute('data-id');
          delete flipped[id2];
          var f2 = c2.querySelector('.flip-front');
          if (f2) { f2.setAttribute('aria-pressed', 'false'); try { f2.focus(); } catch (err) {} }
        }
        return;
      }
      var masterBtn = e.target.closest ? e.target.closest('#view-cards [data-master]') : null;
      if (masterBtn) { masterWord(masterBtn.getAttribute('data-master')); return; }

      // 모달 내부 처리
      var gopt = e.target.closest ? e.target.closest('[data-grade-opt]') : null;
      if (gopt) {
        pendingGrade = validGrade(gopt.getAttribute('data-grade-opt')) || pendingGrade;
        updateGradeOptButtons();
        sfxFlip();
        return;
      }
      var modalBtn = e.target.closest ? e.target.closest('[data-modal]') : null;
      if (modalBtn && modalBtn.getAttribute('data-modal') === 'close' && !modalLocked) { closeModal(); return; }
      if (e.target.closest && e.target.closest('#modalSyncBtn')) { fullSync({ manual: true }); return; }
      if (e.target.closest && e.target.closest('#profileSaveBtn')) { saveProfileFromModal(); return; }
      if (e.target.closest && e.target.closest('#onboardStartBtn')) { saveOnboardFromModal(); return; }
      var mroot = document.getElementById('modalRoot');
      if (mroot && e.target === mroot && !modalLocked) closeModal();
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && isModalOpen() && !modalLocked) closeModal();
      if (e.key === 'Enter' && isModalOpen() && document.activeElement && document.activeElement.id === 'profileInput') {
        e.preventDefault();
        saveProfileFromModal();
      }
      if (e.key === 'Enter' && isModalOpen() && document.activeElement && document.activeElement.id === 'onboardInput') {
        e.preventDefault();
        saveOnboardFromModal();
      }
    });
  }

  function labelForSetup(s) {
    var g = gradeFilterLabel(s.grade);
    var subj = s.subject === 'all' ? '전체 과목' : s.subject;
    var unit = s.unit === 'all' ? '전체 단원' : s.unit;
    return g + ' · ' + subj + ' · ' + unit;
  }

  /* ---------------------------------------------------------------- 시작 */
  function init() {
    loadMute();
    loadMeta();
    var savedProfile = null;
    try { savedProfile = localStorage.getItem(LS_PROFILE); } catch (e) { savedProfile = null; }
    bindEvents();
    if (savedProfile) {
      // 이미 코드를 입력한 기기: 그 코드로 바로 홈 화면으로!
      profile = savedProfile;
      state = loadState(profile);
      markAllUnlockedSeenSilently();
      renderHeader();
      switchTab('home');
      // 앱 시작 시 클라우드에서 불러와 합치고, 다르면 올려요.
      fullSync({ silent: true });
    } else {
      // 처음 접속한 기기: 기본 코드(gw2027)를 자동으로 쓰지 않고 내 학습 코드를 먼저 받아요.
      profile = '';
      state = blankState('');
      renderHeader();
      switchTab('home');
      openOnboardingModal();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
