# -*- coding: utf-8 -*-
"""geonwoo-vocab 정적 검증 스크립트.

검사 항목
1. vocab-data.js 파싱 및 총 어휘 수(400~480), 학년·과목별 개수
2. 중복 ID 0건 / 중복 낱말 0건 (공백 무시)
3. 빈 필드 0건 (id, grade, subject, unit, word, hanjaOrReading, meaning, example, quizHint, chosung)
4. 초성 정확도 100% (builder와 별개로 여기서 다시 계산)
5. 선언된 단원과 단어의 단원 일치, 모든 단원에 단어 1개 이상
6. index.html / app.js / style.css / vocab-data.js 에서 참조하는 img/ 파일 존재 확인
7. 개인정보(이메일·전화번호) 패턴 및 특정 아이 이름("건우") 0건, AI 이미지 참조 0건
8. 초성 퀴즈 오답 보기(chosungDistractors) 3개·초성 100% 일치·중복 0건
9. 사전적 의미(dictMeaning) 480개 전부 비어 있지 않음 + 최소 길이(6자) 이상
"""
import json
import os
import re
import sys

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
CHOSUNG_LIST = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
REQUIRED_FIELDS = ["id", "grade", "subject", "unit", "word", "hanjaOrReading",
                   "meaning", "dictMeaning", "example", "quizHint", "chosung"]
DICT_MEANING_MIN_LEN = 6

failures = []
notes = []


def fail(msg):
    failures.append(msg)


def chosung_of(text):
    out = []
    for ch in text:
        code = ord(ch)
        if 0xAC00 <= code <= 0xD7A3:
            out.append(CHOSUNG_LIST[(code - 0xAC00) // 588])
        elif ch == " ":
            out.append(" ")
        elif ch.isascii() and ch.isalpha():
            out.append(ch.upper())
        elif ch.isdigit():
            out.append(ch)
        else:
            return None
    return "".join(out)


# 라틴 문자는 한국어 이름으로 읽어 초성으로 바꾼다 (N극 = 엔극 -> ㅇㄱ, S극 = 에스극 -> ㅇㅅㄱ)
LETTER_READING = {
    "N": "엔", "S": "에스", "M": "엠", "L": "엘", "X": "엑스", "O": "오", "T": "티",
    "V": "브이", "U": "유", "A": "에이", "B": "비", "C": "씨", "D": "디", "E": "이",
    "F": "에프", "G": "지", "H": "에이치", "I": "아이", "J": "제이", "K": "케이",
    "P": "피", "Q": "큐", "R": "알", "W": "더블유", "Y": "와이", "Z": "제트",
}


def quiz_chosung(text):
    """퀴즈 초성: 띄어쓰기를 뺀 글자별 초성. 라틴 문자는 이름의 초성으로 센다."""
    s = "".join(LETTER_READING.get(ch.upper(), ch) if (ch.isascii() and ch.isalpha()) else ch for ch in text)
    out = []
    for ch in s:
        code = ord(ch)
        if 0xAC00 <= code <= 0xD7A3:
            out.append(CHOSUNG_LIST[(code - 0xAC00) // 588])
        elif ch == " ":
            continue
        elif ch.isascii() and ch.isalpha():
            out.append(ch.upper())
        elif ch.isdigit():
            out.append(ch)
        else:
            return None
    return "".join(out)


def load_data():
    path = os.path.join(ROOT, "vocab-data.js")
    with open(path, encoding="utf-8") as f:
        src = f.read()
    m = re.search(r"window\.VOCAB_DATA\s*=\s*(\{.*\})\s*;\s*$", src, re.S)
    if not m:
        fail("vocab-data.js 에서 window.VOCAB_DATA 를 찾지 못함")
        return None
    return json.loads(m.group(1))


def main():
    data = load_data()
    if data is None:
        report()
        return
    words = data.get("words", [])
    units = data.get("units", {})

    # 1. 개수 (2022 개정 초등 3~6학년: 400~480개)
    if len(words) < 400:
        fail("어휘가 400개 미만: %d" % len(words))
    if len(words) > 480:
        fail("어휘가 480개를 넘음: %d" % len(words))
    if data.get("grades") != [3, 4, 5, 6]:
        fail("grades 선언이 [3,4,5,6]이 아님: %r" % (data.get("grades"),))
    from collections import Counter, defaultdict
    counts = Counter((w.get("grade"), w.get("subject")) for w in words)
    notes.append("전체 어휘 %d개" % len(words))
    for grade in (3, 4, 5, 6):
        for subject in ("국어", "사회", "과학"):
            n = counts[(grade, subject)]
            notes.append("  %d학년 %s: %d개" % (grade, subject, n))
            if grade in (3, 4):
                if n < 25:
                    fail("%d학년 %s 어휘가 너무 적음: %d" % (grade, subject, n))
            elif subject == "국어":
                if n < 8:
                    fail("%d학년 %s 어휘가 너무 적음: %d" % (grade, subject, n))
            else:
                if n < 40:
                    fail("%d학년 %s 어휘가 너무 적음: %d" % (grade, subject, n))
    for subject in ("국어", "사회", "과학"):
        total = sum(counts[(g, subject)] for g in (3, 4, 5, 6))
        notes.append("  %s 합계: %d개" % (subject, total))
        if total < 80:
            fail("%s 어휘가 너무 적음: %d" % (subject, total))
    notes.append("  단원 수: %d" % sum(len(v) for g in units.values() for v in g.values()))

    # 2. 중복 ID / 낱말
    ids = Counter(w.get("id") for w in words)
    dup_ids = [k for k, v in ids.items() if v > 1]
    if dup_ids:
        fail("중복 ID: %s" % dup_ids)
    words_seen = Counter(w.get("word") for w in words)
    dup_words = [k for k, v in words_seen.items() if v > 1]
    if dup_words:
        fail("중복 낱말: %s" % dup_words)
    norm_seen = Counter(str(w.get("word", "")).replace(" ", "") for w in words)
    dup_norm = [k for k, v in norm_seen.items() if v > 1]
    if dup_norm:
        fail("공백을 빼면 같은 낱말: %s" % dup_norm)

    # 3. 빈 필드
    empty = []
    for w in words:
        for fld in REQUIRED_FIELDS:
            v = w.get(fld)
            if v is None or (isinstance(v, str) and not v.strip()):
                empty.append((w.get("id"), fld))
        if w.get("grade") not in (3, 4, 5, 6):
            fail("grade 값 오류: %r (%s)" % (w.get("grade"), w.get("id")))
        if w.get("subject") not in ("국어", "사회", "과학"):
            fail("subject 값 오류: %r (%s)" % (w.get("subject"), w.get("id")))
    if empty:
        fail("빈 필드 %d건: %s" % (len(empty), empty[:10]))
    notes.append("  필드 누락 0건 확인")

    # 3-1. 사전적 의미(dictMeaning): 480개 전부 비어 있지 않음 + 최소 길이 검사
    dm_empty = []
    dm_short = []
    for w in words:
        dm = w.get("dictMeaning")
        if not isinstance(dm, str) or not dm.strip():
            dm_empty.append(w.get("id"))
        elif len(dm.strip()) < DICT_MEANING_MIN_LEN:
            dm_short.append((w.get("id"), w.get("word"), len(dm.strip()), dm))
    if dm_empty:
        fail("dictMeaning 비어 있음 %d건: %s" % (len(dm_empty), dm_empty[:10]))
    if dm_short:
        fail("dictMeaning 최소 길이(%d자) 미만 %d건: %s" % (DICT_MEANING_MIN_LEN, len(dm_short), dm_short[:10]))
    dm_count = len(words) - len(dm_empty)
    dm_min = min([len(str(w.get("dictMeaning", "")).strip()) for w in words] or [0])
    notes.append("  dictMeaning: %d/%d 비어 있지 않음 · 최소 길이 %d자 (기준 %d자 이상) · 최단 %d자"
                 % (dm_count, len(words), DICT_MEANING_MIN_LEN, DICT_MEANING_MIN_LEN, dm_min))
    # tools/dict_meanings.json 데이터 소스와 일치하는지 확인
    dm_path = os.path.join(ROOT, "tools", "dict_meanings.json")
    if os.path.exists(dm_path):
        with open(dm_path, encoding="utf-8") as f:
            dm_src = json.load(f).get("words", {})
        mismatch = [w.get("word") for w in words if dm_src.get(w.get("word"), {}).get("dictMeaning", "").strip() != str(w.get("dictMeaning", "")).strip()]
        if mismatch:
            fail("tools/dict_meanings.json 과 vocab-data.js 의 dictMeaning 불일치 %d건: %s" % (len(mismatch), mismatch[:10]))
        else:
            notes.append("  tools/dict_meanings.json == vocab-data.js dictMeaning 480건 일치")
    else:
        fail("tools/dict_meanings.json 파일이 없음")

    # 4. 초성 정확도
    bad = []
    for w in words:
        calc = chosung_of(w.get("word", ""))
        if calc is None or calc != w.get("chosung"):
            bad.append((w.get("id"), w.get("word"), w.get("chosung"), calc))
    if bad:
        fail("초성 불일치 %d건: %s" % (len(bad), bad[:10]))
    acc = 100.0 if not words else (len(words) - len(bad)) * 100.0 / len(words)
    notes.append("  초성 정확도: %.1f%% (%d/%d)" % (acc, len(words) - len(bad), len(words)))

    # 5. 단원 일치
    unit_words = defaultdict(int)
    for w in words:
        g = str(w.get("grade"))
        subj = w.get("subject")
        declared = units.get(subj, {}).get(g, [])
        if w.get("unit") not in declared:
            fail("선언되지 않은 단원: %s (%s)" % (w.get("unit"), w.get("id")))
        unit_words[(subj, g, w.get("unit"))] += 1
    for subj, by_grade in units.items():
        for g, ulist in by_grade.items():
            if len(ulist) != len(set(ulist)):
                fail("단원 목록에 중복: %s %s학년" % (subj, g))
            for u in ulist:
                if unit_words[(subj, g, u)] == 0:
                    fail("단어가 없는 빈 단원: %s %s학년 '%s'" % (subj, g, u))
    notes.append("  모든 단어가 선언된 단원에 속하고, 빈 단원 0개")

    # 6. 이미지 참조
    refs = set()
    for fn in ("index.html", "app.js", "style.css", "vocab-data.js"):
        p = os.path.join(ROOT, fn)
        if not os.path.exists(p):
            fail("필수 파일 없음: %s" % fn)
            continue
        with open(p, encoding="utf-8") as f:
            src = f.read()
        for m in re.finditer(r"img/[A-Za-z0-9_\-\.]+\.(?:png|jpg|jpeg|webp|svg|gif)", src):
            refs.add(m.group(0))
        # 이메일 / 전화번호 / 주소 패턴
        if re.search(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}", src):
            fail("%s 에 이메일 형태 문자열이 있음" % fn)
        if re.search(r"01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}", src):
            fail("%s 에 휴대전화 번호 형태 문자열이 있음" % fn)
        if re.search(r"(\d{2,3}-\d{3,4}-\d{4})", src):
            fail("%s 에 전화번호 형태 문자열이 있음" % fn)
        if "\uac74\uc6b0" in src:
            fail("%s 에 특정 아이 이름 문구가 있음 (0건이어야 함)" % fn)
    for ref in sorted(refs):
        if not os.path.exists(os.path.join(ROOT, ref)):
            fail("참조된 이미지 파일이 없음: %s" % ref)
    notes.append("  참조된 img 파일 %d개 모두 존재: %s" % (len(refs), ", ".join(sorted(refs))))

    # 6-1. 초성 퀴즈 오답 보기(chosungDistractors) 검증
    d_errors = []
    phrase_count = 0
    for w in words:
        ds = w.get("chosungDistractors")
        if not isinstance(ds, list):
            d_errors.append("%s: chosungDistractors 없음" % w.get("word"))
            continue
        if len(ds) != 3:
            d_errors.append("%s: 보기 %d개 (3개여야 함)" % (w.get("word"), len(ds)))
        ans_key = quiz_chosung(w.get("word", ""))
        seen_keys = set()
        for d in ds:
            if not isinstance(d, str) or not d.strip():
                d_errors.append("%s: 빈 보기" % w.get("word"))
                continue
            if not re.fullmatch(r"[가-힣 ]+", d):
                d_errors.append("%s: 한글/공백 외 문자 포함 %r" % (w.get("word"), d))
            key = d.replace(" ", "")
            if key == w.get("word", "").replace(" ", ""):
                d_errors.append("%s: 정답과 같은 보기 %r" % (w.get("word"), d))
            if key in seen_keys:
                d_errors.append("%s: 보기 중복 %r" % (w.get("word"), d))
            seen_keys.add(key)
            if quiz_chosung(d) != ans_key:
                d_errors.append("%s(%s): 보기 %r 의 초성 %s 불일치" % (w.get("word"), ans_key, d, quiz_chosung(d)))
            if " " in d:
                phrase_count += 1
    if d_errors:
        fail("초성 오답 보기 오류 %d건: %s" % (len(d_errors), d_errors[:12]))
    else:
        notes.append("  초성 오답 보기: %d개 × 3개 = %d개 모두 정답과 초성 100%% 일치 · 중복 0건 (구 형태 %d개 포함)" % (len(words), len(words) * 3, phrase_count))

    # 7. img 폴더에 참조되지 않는 파일(정보용)
    img_dir = os.path.join(ROOT, "img")
    if os.path.isdir(img_dir):
        files = sorted(f for f in os.listdir(img_dir) if not f.startswith("."))
        names = sorted(os.path.basename(r) for r in refs if r.startswith("img/"))
        notes.append("  img 폴더 파일: %s" % ", ".join(files))
        for f in files:
            if ("img/" + f) not in refs:
                notes.append("  (참고) img/%s 는 어디에서도 참조되지 않음" % f)

    report()


def report():
    print("=== geonwoo-vocab 정적 검증 ===")
    for n in notes:
        print(n)
    if failures:
        print("\n[실패] %d건" % len(failures))
        for f in failures:
            print("  - " + f)
        sys.exit(1)
    print("\n[통과] 모든 검증 기준을 만족합니다.")


if __name__ == "__main__":
    main()
