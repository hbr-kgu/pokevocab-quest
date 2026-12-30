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
  var SYNC_KEYS = ['mastered', 'wrong', 'stats'];
  var SUBJECT_CLASS = { '국어': 'kor', '사회': 'soc', '과학': 'sci' };

  /* 포켓몬 도감: img/ 폴더의 공식 포켓몬 PNG 8종만 사용 */
  var POKEMON = [
    {
      id: 'bulbasaur', no: '001', img: 'img/1.png', name: '이상해씨',
      cond: '외운 단어 5개', target: 5, unit: '개',
      desc: '씨앗에서 싹이 트듯, 어휘 공부의 첫걸음을 뗀 친구에게 찾아와요.',
      progress: function () { return [masteredCount(), 5, '개']; }
    },
    {
      id: 'squirtle', no: '007', img: 'img/7.png', name: '꼬부기',
      cond: '퀴즈 1번 끝까지 풀기', target: 1, unit: '번',
      desc: '첫 퀴즈를 끝까지 해내면 물결을 타고 등장해요.',
      progress: function () { return [state.stats.quizCount, 1, '번']; }
    },
    {
      id: 'pikachu', no: '025', img: 'img/25.png', name: '피카츄',
      cond: 'XP 100 모으기', target: 100, unit: 'XP',
      desc: '어휘를 외우고 퀴즈를 맞혀 XP 100을 모으면 번개처럼 달려와요.',
      progress: function () { return [state.stats.xp, 100, 'XP']; }
    },
    {
      id: 'eevee', no: '133', img: 'img/133.png', name: '이브이',
      cond: '만점 퀴즈 1번 (5문제 이상)', target: 1, unit: '번',
      desc: '5문제 이상 퀴즈에서 만점을 받으면 여러 모습으로 변신하는 이브이를 만나요.',
      progress: function () { return [state.stats.perfectCount, 1, '번']; }
    },
    {
      id: 'lucario', no: '448', img: 'img/448.png', name: '루카리오',
      cond: '3학년 복습 어휘 20개 외우기', target: 20, unit: '개',
      desc: '3학년 복습 어휘를 20개 외우면 파동을 느끼고 나타나요.',
      progress: function () { return [masteredByGrade(3), 20, '개']; }
    },
    {
      id: 'charizard', no: '006', img: 'img/6.png', name: '리자몽',
      cond: '4학년 예습 어휘 20개 외우기', target: 20, unit: '개',
      desc: '4학년 예습 어휘를 20개 외우면 하늘 높이 날아와요.',
      progress: function () { return [masteredByGrade(4), 20, '개']; }
    },
    {
      id: 'greninja', no: '658', img: 'img/658.png', name: '개굴닌자',
      cond: '오답 노트 3개 졸업하기', target: 3, unit: '개',
      desc: '틀린 단어를 다시 맞혀 오답 노트 3개를 졸업시키면 닌자처럼 등장해요.',
      progress: function () { return [graduatedCount(), 3, '개']; }
    },
    {
      id: 'rayquaza', no: '384', img: 'img/384.png', name: '레쿠쟈',
      cond: '국어·사회·과학 각각 40% 외우기', target: 40, unit: '%',
      desc: '국어, 사회, 과학을 골고루 40% 이상 외우면 전설의 포켓몬 레쿠쟈가 나타나요!',
      progress: function () { return [minSubjectPct(), 40, '%']; }
    }
  ];

  /* ---------------------------------------------------------------- 상태 */
  var profile = DEFAULT_PROFILE;
  var state = null;
  var currentTab = 'home';
  var cardFilter = { grade: 'all', subject: 'all', unit: 'all', q: '', onlyUnmastered: false };
  var quizSetup = { grade: 'all', subject: 'all', unit: 'all', count: 5 };
  var quizPhase = 'setup';
  var quiz = null;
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
    return { xp: 0, quizCount: 0, perfectCount: 0, attempts: 0, correct: 0, days: {}, dexSeen: {} };
  }
  function blankState(profileCode) {
    return { profileCode: profileCode, mastered: {}, removed: {}, wrong: {}, stats: defaultStats() };
  }
  function normalizeState(raw, profileCode) {
    var s = blankState(profileCode);
    if (!raw || typeof raw !== 'object') return s;
    s.mastered = (raw.mastered && typeof raw.mastered === 'object') ? raw.mastered : {};
    s.removed = (raw.removed && typeof raw.removed === 'object') ? raw.removed : {};
    s.wrong = (raw.wrong && typeof raw.wrong === 'object') ? raw.wrong : {};
    var st = raw.stats && typeof raw.stats === 'object' ? raw.stats : {};
    var d = defaultStats();
    ['xp', 'quizCount', 'perfectCount', 'attempts', 'correct'].forEach(function (k) {
      var v = Number(st[k]);
      d[k] = isFinite(v) && v > 0 ? v : 0;
    });
    d.days = (st.days && typeof st.days === 'object') ? st.days : {};
    d.dexSeen = (st.dexSeen && typeof st.dexSeen === 'object') ? st.dexSeen : {};
    s.stats = d;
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
        mastered: state.mastered, removed: state.removed, wrong: state.wrong, stats: state.stats, savedAt: Date.now()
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
    var pr = p.progress();
    return pr[0] >= pr[1];
  }
  function unlockedCount() {
    var n = 0;
    POKEMON.forEach(function (p) { if (isUnlocked(p)) n++; });
    return n;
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
      var cTime = Math.max(cLast, cGrad), curTime = Math.max(curLast, curGrad);
      if (cTime > curTime) {
        state.wrong[id] = { c: Math.max(Number(c.c) || 0, Number(cur.c) || 0), last: cLast, grad: cGrad };
      } else if ((Number(c.c) || 0) > (Number(cur.c) || 0)) {
        cur.c = Number(c.c) || 0;
      }
    });
  }
  function mergeStats(val) {
    if (!val || typeof val !== 'object') return;
    var s = state.stats;
    ['xp', 'quizCount', 'perfectCount', 'attempts', 'correct'].forEach(function (k) {
      var v = Number(val[k]) || 0;
      if (v > Number(s[k] || 0)) s[k] = v;
    });
    var d = val.days || {};
    Object.keys(d).forEach(function (day) {
      var v = Number(d[day]) || 0;
      if (v > Number(s.days[day] || 0)) s.days[day] = v;
    });
    var seen = val.dexSeen || {};
    Object.keys(seen).forEach(function (id) { if (seen[id]) s.dexSeen[id] = true; });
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
  function renderSyncBadge() {
    var badge = document.getElementById('syncBadge');
    var label = document.getElementById('syncLabel');
    if (!badge || !label) return;
    badge.classList.remove('is-online', 'is-local', 'is-syncing');
    if (syncState.busy) {
      badge.classList.add('is-syncing');
      label.textContent = '동기화 중…';
      badge.title = '클라우드와 동기화하는 중이에요';
    } else if (syncState.status === 'online') {
      badge.classList.add('is-online');
      label.textContent = '클라우드 연결됨';
      badge.title = '클라우드에 저장돼 있어요' + (meta.lastSync ? ' · 마지막 동기화 ' + fmtTime(meta.lastSync) : '');
    } else {
      badge.classList.add('is-local');
      label.textContent = '이 기기 저장 중';
      badge.title = '이 기기에만 저장돼 있어요 (클라우드 연결 안 됨)' + (syncState.message ? ' · ' + syncState.message : '');
    }
    var t = document.getElementById('homeSyncTitle');
    var tm = document.getElementById('homeSyncTime');
    if (t) t.textContent = syncState.busy ? '클라우드와 동기화하는 중…' : (syncState.status === 'online' ? '☁️ 클라우드 연결됨' : '💾 이 기기에 저장 중');
    if (tm) {
      var txt = meta.lastSync ? '마지막 동기화: ' + fmtTime(meta.lastSync) + ' · 프로필 ' + state.profileCode : '아직 클라우드와 동기화하지 않았어요 · 프로필 ' + state.profileCode;
      if (syncState.status !== 'online' && syncState.message && !syncState.busy) txt += ' · ' + syncState.message;
      tm.textContent = txt;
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
      var pr = p.progress();
      if (pr[0] >= pr[1]) state.stats.dexSeen[p.id] = true;
    });
  }
  function checkNewUnlocks() {
    var newly = [];
    POKEMON.forEach(function (p) {
      var pr = p.progress();
      if (pr[0] >= pr[1] && !state.stats.dexSeen[p.id]) {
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
  function renderHeader() {
    var pl = document.getElementById('profileLabel');
    if (pl) pl.textContent = state.profileCode;
    renderSyncBadge();
  }
  function switchTab(tab) {
    currentTab = tab;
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
    var scored = WORDS.map(function (w) {
      return { w: w, r: rnd(), done: isMastered(w.id) ? 1 : 0 };
    });
    scored.sort(function (a, b) { return (a.done - b.done) || (a.r - b.r); });
    var pool = scored.map(function (x) { return x.w; });
    var picked = [];
    var g3 = pool.filter(function (w) { return w.grade === 3; });
    var g4 = pool.filter(function (w) { return w.grade === 4; });
    if (g3.length) picked.push(g3[0]);
    for (var i = 0; i < g4.length && picked.length < n; i++) {
      if (picked.indexOf(g4[i]) === -1) picked.push(g4[i]);
    }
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
          (done ? '✓ 외웠어요!' : '외웠어요! +10 XP') +
        '</button>' +
      '</article>';
  }

  function renderHome() {
    var el = document.getElementById('view-home');
    if (!el) return;
    var now = new Date();
    var t3 = countWords(function (w) { return w.grade === 3; });
    var t4 = countWords(function (w) { return w.grade === 4; });
    var m3 = masteredByGrade(3), m4 = masteredByGrade(4);
    var p3 = pctOf(m3, t3), p4 = pctOf(m4, t4);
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

    el.innerHTML = '' +
      '<section class="hero" aria-label="오늘의 요약">' +
        '<div class="hero-top">' +
          '<div>' +
            '<h2 class="hero-greeting">건우야, 오늘도 어휘 한 조각! 👋</h2>' +
            '<p class="hero-date">' + esc(fmtDateKo(now)) + ' · ' + esc(DATA.curriculum) + '</p>' +
          '</div>' +
          '<img class="hero-mascot" src="img/25.png" alt="">' +
        '</div>' +
        '<div class="hero-pills">' +
          '<span class="pill xp">⭐ XP <b>' + state.stats.xp + '</b></span>' +
          '<span class="pill streak">🔥 연속 학습 <b>' + streak + '일</b></span>' +
          '<span class="pill wrong-pill">📕 오답 노트 <b>' + wrongActive + '개</b></span>' +
          '<span class="pill">⭐ 도감 <b>' + unlocked + '/' + POKEMON.length + '</b></span>' +
        '</div>' +
        '<div class="hero-actions">' +
          '<button type="button" class="btn yellow" data-go="quiz">🎯 오늘의 퀴즈 풀기</button>' +
          '<button type="button" class="btn ghost" data-go="cards">📖 어휘 카드 보기</button>' +
        '</div>' +
      '</section>' +

      '<div class="sec-head"><h2 class="sec-title">📊 학습 진행률</h2><span class="sec-sub">' + totalMastered + ' / ' + totalAll + '개 외움</span></div>' +
      '<div class="panel">' +
        '<div class="progress-list">' +
          '<div class="prog-row">' +
            '<div class="prog-head"><span class="prog-name">🔁 3학년 복습</span><span class="prog-val"><b>' + p3 + '%</b> · ' + m3 + '/' + t3 + '개</span></div>' +
            '<div class="bar g3" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + p3 + '" aria-label="3학년 복습 진행률"><span style="width:' + p3 + '%"></span></div>' +
            '<div class="grade-mini">' + gradeMini(3) + '</div>' +
          '</div>' +
          '<div class="prog-row">' +
            '<div class="prog-head"><span class="prog-name">🚀 4학년 예습</span><span class="prog-val"><b>' + p4 + '%</b> · ' + m4 + '/' + t4 + '개</span></div>' +
            '<div class="bar g4" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + p4 + '" aria-label="4학년 예습 진행률"><span style="width:' + p4 + '%"></span></div>' +
            '<div class="grade-mini">' + gradeMini(4) + '</div>' +
          '</div>' +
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
        if (grade !== 'all' && Number(grade) !== g) return;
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
            '<p class="back-example">예: ' + esc(w.example) + '</p>' +
            '<p class="back-hanja">한자·읽기: ' + esc(w.hanjaOrReading) + '</p>' +
            '<div class="back-actions">' +
              '<button type="button" class="btn primary btn-master" data-master="' + w.id + '"' + (done ? ' disabled' : '') + '>' + (done ? '✓ 외웠어요!' : '외웠어요! +10 XP') + '</button>' +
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
      if (cardFilter.grade !== 'all' && w.grade !== Number(cardFilter.grade)) return false;
      if (cardFilter.subject !== 'all' && w.subject !== cardFilter.subject) return false;
      if (unitFilter !== 'all') {
        var parts = unitFilter.split('|');
        var uSubject = parts[0], uGrade = Number(parts[1]), uName = parts.slice(2).join('|');
        if (w.subject !== uSubject || w.grade !== uGrade || w.unit !== uName) return false;
      }
      if (cardFilter.onlyUnmastered && isMastered(w.id)) return false;
      if (q) {
        var hay = (w.word + ' ' + w.meaning + ' ' + w.example + ' ' + w.hanjaOrReading + ' ' + w.unit + ' ' + w.quizHint).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function renderCards() {
    var el = document.getElementById('view-cards');
    if (!el) return;
    var gradeChips = [['all', '전체'], ['3', '3학년'], ['4', '4학년']].map(function (c) {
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
      if (setup.grade !== 'all' && w.grade !== Number(setup.grade)) return false;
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
        if (grade !== 'all' && Number(grade) !== g) return;
        var units = (DATA.units[subj] && DATA.units[subj][String(g)]) || [];
        units.forEach(function (u) {
          list.push({ value: u, label: (subject === 'all' ? subj + ' · ' : '') + (grade === 'all' ? g + '학년 · ' : '') + u });
        });
      });
    });
    return list;
  }

  function renderQuiz() {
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
      '<div class="sec-head"><div><h2 class="sec-title">🎯 어휘 퀴즈</h2><p class="sec-sub">뜻 맞추기와 초성 퀴즈가 섞여 나와요. 틀린 단어는 오답 노트에 쏙!</p></div></div>' +
      '<div class="quiz-setup">' +
        (wrong.length ? '' :
          '<div class="wrong-banner"><div class="wrong-banner-info"><strong>📕 오답 노트가 비어 있어요</strong><span>퀴즈에서 틀린 단어가 자동으로 여기에 모여요.</span></div></div>') +
        (wrong.length ? '' :
          '<div class="wrong-banner" style="background:linear-gradient(135deg,var(--yellow-soft),var(--surface))">' +
            '<div class="wrong-banner-info"><strong>🏅 아직 졸업한 단어가 없어요</strong><span>오답 노트 단어를 다시 맞히면 졸업 도장이 찍혀요.</span></div>' +
          '</div>') +
        '<div class="panel">' +
          '<div class="setup-block"><p class="setup-title">학년</p><div class="filter-row">' + chips('grade', [['all', '전체'], ['3', '3학년 복습'], ['4', '4학년 예습']]) + '</div></div>' +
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
    var norm = function (s) { return String(s).replace(/\s+/g, ''); };
    var answerCs = norm(answer.chosung);
    var pool = WORDS.filter(function (x) {
      if (x.id === answer.id) return false;
      if (relatedWord(x, answer)) return false;
      if (needDiffChosung && norm(x.chosung) === answerCs) return false;
      if (!needDiffChosung && x.meaning === answer.meaning) return false;
      return true;
    });
    shuffle(pool);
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
      var type = Math.random() < 0.5 ? 'meaning' : 'chosung';
      var distractors = pickDistractors(w, type === 'chosung', 3);
      var opts = [w].concat(distractors).map(function (x) {
        return { key: x.id, text: type === 'meaning' ? x.meaning : x.word };
      });
      shuffle(opts);
      return { wordId: w.id, type: type, options: opts, answered: false, selected: null, correct: null, hintShown: false };
    });
    return {
      questions: questions, index: 0, score: 0, xpGain: 0, wrongIds: [],
      total: total, label: label || '', countSetting: count, poolIds: pool.map(function (w) { return w.id; }),
      perfectBonus: 0, graduatedThisQuiz: 0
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
        '<span class="quiz-count">' + (quiz.index + 1) + ' / ' + quiz.total + ' · <span class="quiz-xp">⭐ +' + quiz.xpGain + ' XP</span></span>' +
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
        '<div class="chosung-display">' + w.chosung.split(' ').map(function (part) {
          return '<span class="cs-word">' + part.split('').map(function (ch) { return '<span class="cs-tile">' + esc(ch) + '</span>'; }).join('') + '</span>';
        }).join('') + '</div>' +
        '<p class="qask">초성을 보고 낱말을 맞혀 보세요!</p>' +
        '<div class="hint-row"><button type="button" class="btn ghost small" id="quizHintBtn"' + (q.hintShown ? ' disabled' : '') + '>' + (q.hintShown ? '💡 힌트 확인했어요' : '💡 힌트 보기') + '</button></div>' +
        (q.hintShown ? '<div class="hint-box"><small>' + w.grade + '학년 ' + esc(w.subject) + ' · ' + esc(w.unit) + '</small>' + esc(w.quizHint) + '</div>' : '');
    }

    var optionsHTML = q.options.map(function (o, i) {
      var cls = 'opt';
      if (answered) {
        if (o.key === q.wordId) cls += ' correct';
        else if (o.key === q.selected) cls += ' wrong';
        else cls += ' dim';
      }
      return '<button type="button" class="' + cls + '" data-opt="' + esc(o.key) + '"' + (answered ? ' disabled' : '') + '>' +
        '<span class="opt-no">' + (i + 1) + '</span><span class="opt-text">' + esc(o.text) + '</span></button>';
    }).join('');

    var feedback = '';
    if (answered) {
      var graduated = !!q.graduatedThisQuestion;
      var title = q.correct ? ['정답이에요! 🎉', '딱 맞았어요! ⚡', '최고예요! 🌟', '역시 건우! 🏆'][quiz.index % 4] : '아쉬워요! 정답을 확인해요';
      var more = '';
      if (q.correct) {
        more = '<p class="fb-note">⭐ +5 XP' + (graduated ? ' · 오답 노트 졸업! 🎓 +5 XP' : '') + '</p>';
      } else {
        more = '<p class="fb-note">📕 오답 노트에 저장했어요. 나중에 다시 맞히면 졸업!</p>';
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

    el.innerHTML = '' +
      '<div class="result-card">' +
        '<div class="result-emoji">' + emoji + '</div>' +
        '<h2 class="result-score">' + score + ' / ' + total + ' 문제 맞혔어요!</h2>' +
        '<p class="result-msg">' + msg + '</p>' +
        '<div class="result-stats">' +
          '<div class="result-stat"><b>+' + quiz.xpGain + ' XP</b><span>획득 XP</span></div>' +
          '<div class="result-stat"><b>' + pct + '%</b><span>정답률</span></div>' +
          (quiz.perfectBonus ? '<div class="result-stat"><b>+' + quiz.perfectBonus + ' XP</b><span>만점 보너스</span></div>' : '') +
          (quiz.graduatedThisQuiz ? '<div class="result-stat"><b>' + quiz.graduatedThisQuiz + '개</b><span>오답 노트 졸업</span></div>' : '') +
        '</div>' +
        (wrongList ? '<div class="result-wrong"><h3>📕 오답 노트에 담긴 단어</h3><ul>' + wrongList + '</ul></div>' : '') +
        '<div class="result-actions">' +
          '<button type="button" class="btn yellow" data-qact="retry">🔁 한 번 더!</button>' +
          '<button type="button" class="btn ghost" data-qact="setup">⚙️ 조건 바꾸기</button>' +
          '<button type="button" class="btn primary" data-qact="home">🏠 홈으로</button>' +
        '</div>' +
      '</div>';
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
    recordDay(now);
    state.stats.attempts += 1;
    if (q.correct) {
      quiz.score += 1;
      state.stats.correct += 1;
      state.stats.xp += 5;
      quiz.xpGain += 5;
      var wr = state.wrong[w.id];
      if (wr && (!wr.grad || Number(wr.grad) < Number(wr.last || 0))) {
        wr.grad = now;
        state.stats.xp += 5;
        quiz.xpGain += 5;
        quiz.graduatedThisQuiz += 1;
        q.graduatedThisQuestion = true;
      }
      confettiBurst();
    } else {
      var cur = state.wrong[w.id] || { c: 0, last: 0, grad: 0 };
      cur.c = Number(cur.c || 0) + 1;
      cur.last = now;
      state.wrong[w.id] = cur;
      if (quiz.wrongIds.indexOf(w.id) === -1) quiz.wrongIds.push(w.id);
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
    if (quiz.score === quiz.total && quiz.total >= 5) {
      state.stats.perfectCount += 1;
      state.stats.xp += 20;
      quiz.xpGain += 20;
      quiz.perfectBonus = 20;
    }
    quizPhase = 'result';
    commitChange();
  }

  /* ---------------------------------------------------------------- 도감 */
  function dexCardHTML(p) {
    var pr = p.progress();
    var done = pr[0] >= pr[1];
    var pct = Math.min(100, Math.round((pr[0] * 100) / pr[1]));
    if (done) {
      return '' +
        '<button type="button" class="dex-card unlocked" data-dex="' + p.id + '" aria-label="' + esc(p.name) + ' 도감 카드 보기">' +
          '<span class="dex-badge">해금!</span>' +
          '<span class="dex-img-wrap"><img class="dex-img" src="' + p.img + '" alt="' + esc(p.name) + '" loading="lazy"></span>' +
          '<span class="dex-no">No.' + p.no + '</span>' +
          '<span class="dex-name">' + esc(p.name) + '</span>' +
          '<span class="dex-cond">✅ ' + esc(p.cond) + '</span>' +
        '</button>';
    }
    return '' +
      '<div class="dex-card locked" aria-label="잠긴 포켓몬">' +
        '<span class="dex-badge">🔒 잠김</span>' +
        '<span class="dex-img-wrap"><img class="dex-img" src="' + p.img + '" alt="" loading="lazy"></span>' +
        '<span class="dex-no">No.' + p.no + '</span>' +
        '<span class="dex-name">???</span>' +
        '<span class="dex-cond">' + esc(p.cond) + '</span>' +
        '<div class="dex-pbar"><div class="bar mini"><span style="width:' + pct + '%"></span></div></div>' +
        '<span class="dex-pct">' + pr[0] + ' / ' + pr[1] + esc(pr[2]) + ' (' + pct + '%)</span>' +
      '</div>';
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
      '</div>' +
      '<div class="sec-head"><h2 class="sec-title">포켓몬 친구들</h2><span class="sec-sub">🔒 잠긴 친구는 실루엣으로 보여요</span></div>' +
      '<div class="dex-grid">' + POKEMON.map(dexCardHTML).join('') + '</div>' +
      '<p class="dex-tip" style="margin-top:14px">공식 포켓몬 그림 8종 · 조건을 채우면 잠금이 풀리고 색이 나타나요.</p>';
  }

  function openDexModal(id) {
    var p = null;
    POKEMON.forEach(function (x) { if (x.id === id) p = x; });
    if (!p) return;
    var pr = p.progress();
    var html = '' +
      '<div class="dex-hero">' +
        '<img src="' + p.img + '" alt="' + esc(p.name) + '">' +
        '<span class="chip grade">No.' + p.no + '</span>' +
        '<h3>' + esc(p.name) + '</h3>' +
        '<p>' + esc(p.desc) + '</p>' +
      '</div>' +
      '<div class="panel" style="padding:12px 14px;box-shadow:none">' +
        '<p style="color:var(--ink);font-weight:800">✅ 해금 조건: ' + esc(p.cond) + ' (' + pr[0] + '/' + pr[1] + esc(pr[2]) + ')</p>' +
      '</div>' +
      '<div class="modal-actions"><button type="button" class="btn primary" data-modal="close">닫기</button></div>';
    openModal(html);
  }

  /* ---------------------------------------------------------------- 프로필 */
  function openProfileModal() {
    var html = '' +
      '<h2>👤 프로필 코드</h2>' +
      '<p>같은 코드를 쓰는 기기끼리 학습 진도를 클라우드로 함께 이어요. 기본값은 <b>gw2027</b>이에요.</p>' +
      '<input id="profileInput" type="text" value="' + esc(state.profileCode) + '" maxlength="24" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="프로필 코드">' +
      '<p>영어 소문자·숫자·-·_ 만 쓸 수 있어요(2~24자). 실명·전화번호·주소 같은 개인정보는 넣지 마세요.</p>' +
      '<div class="modal-actions">' +
        '<button type="button" class="btn ghost" data-modal="close">취소</button>' +
        '<button type="button" class="btn primary" id="profileSaveBtn">저장하고 동기화</button>' +
      '</div>';
    openModal(html);
    setTimeout(function () {
      var inp = document.getElementById('profileInput');
      if (inp) { inp.focus(); inp.select(); }
    }, 60);
  }
  function saveProfileFromModal() {
    var inp = document.getElementById('profileInput');
    if (!inp) return;
    var code = String(inp.value || '').trim().toLowerCase();
    if (!/^[a-z0-9_-]{2,24}$/.test(code)) {
      toast('코드는 영어 소문자·숫자·-·_ 로 2~24자만 쓸 수 있어요');
      return;
    }
    closeModal();
    if (code === state.profileCode) { fullSync({ manual: true }); return; }
    profile = code;
    try { localStorage.setItem(LS_PROFILE, profile); } catch (e) {}
    state = loadState(profile);
    markAllUnlockedSeenSilently();
    saveLocal();
    renderHeader();
    renderActiveView();
    toast('프로필을 "' + code + '"(으)로 바꿨어요');
    fullSync({ silent: true });
  }

  /* ---------------------------------------------------------------- 외우기 */
  function masterWord(id) {
    var w = WORDS_BY_ID[id];
    if (!w || isMastered(id)) return;
    var now = Date.now();
    state.mastered[id] = now;
    delete state.removed[id];
    state.stats.xp += 10;
    recordDay(now);
    toast('⭐ +10 XP · "' + w.word + '" 외웠어요!');
    commitChange();
  }

  /* ---------------------------------------------------------------- 이벤트 */
  function bindEvents() {
    // 하단 탭
    $all('.nav-btn').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
    });

    // 상단 배지
    var syncBadge = document.getElementById('syncBadge');
    if (syncBadge) syncBadge.addEventListener('click', function () { fullSync({ manual: true }); });
    var profileBadge = document.getElementById('profileBadge');
    if (profileBadge) profileBadge.addEventListener('click', openProfileModal);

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
      if (quizPhase === 'setup') {
        var chip = t.closest ? t.closest('[data-qsetup]') : null;
        if (chip) {
          var key = chip.getAttribute('data-qsetup');
          var val = chip.getAttribute('data-value');
          if (key === 'count') quizSetup.count = Number(val);
          else { quizSetup[key] = val; quizSetup.unit = 'all'; }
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
        if (opt) { answerQuestion(opt.getAttribute('data-opt')); return; }
        if (t.closest && t.closest('#quizNextBtn')) { nextQuestion(); return; }
        return;
      }
      if (quizPhase === 'result') {
        var act = t.closest ? t.closest('[data-qact]') : null;
        if (!act) return;
        var a = act.getAttribute('data-qact');
        if (a === 'retry') {
          var pool = quiz.poolIds.map(function (id) { return WORDS_BY_ID[id]; }).filter(Boolean);
          var label = quiz.label;
          var count = quiz.countSetting;
          if (pool.length) { startQuiz(pool, count, label); }
          else { quizPhase = 'setup'; renderQuiz(); }
        } else if (a === 'setup') {
          quizPhase = 'setup';
          renderQuiz();
        } else if (a === 'home') {
          quizPhase = 'setup';
          switchTab('home');
        }
      }
    });
    quizView.addEventListener('change', function (e) {
      if (quizPhase === 'setup' && e.target && e.target.id === 'quizUnitSelect') {
        quizSetup.unit = e.target.value;
        renderQuizSetup();
      }
    });

    // 도감 화면
    var dexView = document.getElementById('view-dex');
    dexView.addEventListener('click', function (e) {
      var card = e.target.closest ? e.target.closest('[data-dex]') : null;
      if (card) openDexModal(card.getAttribute('data-dex'));
    });

    // 카드 뒤집기 · 외웠어요 (홈 추천 카드의 data-master 는 홈 위임에서 처리)
    document.addEventListener('click', function (e) {
      var front = e.target.closest ? e.target.closest('.flip-front') : null;
      if (front) {
        var card = front.closest('.flip-card');
        if (!card) return;
        var id = card.getAttribute('data-id');
        var willFlip = !card.classList.contains('flipped');
        card.classList.toggle('flipped', willFlip);
        front.setAttribute('aria-pressed', willFlip ? 'true' : 'false');
        if (willFlip) flipped[id] = true; else delete flipped[id];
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
      var modalBtn = e.target.closest ? e.target.closest('[data-modal]') : null;
      if (modalBtn && modalBtn.getAttribute('data-modal') === 'close') { closeModal(); return; }
      if (e.target.closest && e.target.closest('#profileSaveBtn')) { saveProfileFromModal(); return; }
      var mroot = document.getElementById('modalRoot');
      if (mroot && e.target === mroot) closeModal();
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && isModalOpen()) closeModal();
      if (e.key === 'Enter' && isModalOpen() && document.activeElement && document.activeElement.id === 'profileInput') {
        e.preventDefault();
        saveProfileFromModal();
      }
    });
  }

  function labelForSetup(s) {
    var g = s.grade === 'all' ? '전체 학년' : s.grade + '학년';
    var subj = s.subject === 'all' ? '전체 과목' : s.subject;
    var unit = s.unit === 'all' ? '전체 단원' : s.unit;
    return g + ' · ' + subj + ' · ' + unit;
  }

  /* ---------------------------------------------------------------- 시작 */
  function init() {
    try { profile = localStorage.getItem(LS_PROFILE) || DEFAULT_PROFILE; } catch (e) { profile = DEFAULT_PROFILE; }
    loadMeta();
    state = loadState(profile);
    markAllUnlockedSeenSilently();
    bindEvents();
    renderHeader();
    switchTab('home');
    // 앱 시작 시 클라우드에서 불러와 합치고, 다르면 올려요.
    fullSync({ silent: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
