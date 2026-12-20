# Насколько угадываемы ответы: число вариантов, шанс угадать вслепую, ловушки-несуществующие слова (нужен pip wordfreq),
# утечки ответа в тексте, пояснения. Сначала: node scripts/uxtest/dump.mjs
import json, re, collections, random
from wordfreq import zipf_frequency
D = json.load(open(__import__("os").environ.get("UX_OUT", "/tmp/ux-drills.json")))
strip = lambda s: re.sub(r"<[^>]+>", "", str(s or ""))
nz = lambda s: re.sub(r"\s+", " ", re.sub(r"[.!?,;:…]+$", "", strip(s).lower().replace("’", "'"))).strip()
lat = lambda s: bool(re.fullmatch(r"[A-Za-z][A-Za-z' .,!?/-]*", strip(s).strip()))
def nonword(opt):
    ws = re.findall(r"[A-Za-z']+", strip(opt).lower())
    return [w for w in ws if len(w) > 2 and zipf_frequency(w.strip("'"), "en") < 1.6 and zipf_frequency(w.replace("'", ""), "en") < 1.6]
BADGRAM = [(r"\b(would|will|can|could|should|must|may|might) to \w+", "модальный + to"), (r"\b(would|will|can|could|should|must|did|does|do|to) \w+(ed|es)\b(?<!\bneed)(?<!\bproceed)(?<!\bsucceed)(?<!\bexceed)(?<!\bfeed)(?<!\bspeed)(?<!\bbleed)(?<!\bspecies)(?<!\bseries)(?<!\byes)", "вспомог. + форма с -ed/-es"),
  (r"\b(is|are|was|were|am) (take|tell|go|make|do|have|give|get|come|see|know|work|write|read|want|need|like|live|play|say|think|use|find|look|call|try|ask|feel|become|leave|put|mean|keep|let|begin|help|show|hear|run|move|buy|send|build|stay|fall|cut|reach|open|close|book|arrive|start|finish)\b", "be + голый инфинитив"),
  (r"\b(does|do|did) (its|your|their|his|her|my|our)\b", "вспомог. + притяжательное"), (r"\bdid (told|went|took|made|gave|got|came|saw|knew|wrote|bought|sent|said|thought|found|left|kept|began|heard|ran|built|fell)\b", "did + V2"),
  (r"\b(has|have|had) (go|take|tell|make|do|give|get|come|see|know|write|buy|send|say|think|find|leave|keep|begin|hear|run|build|fall)\b", "have + голый инфинитив"), (r"\b(he|she|it) (don't|have|do|are|were)\b", "he/she/it + не та форма"), (r"\b(more|most) \w+(er|est)\b", "more + -er"), (r"\b\w+(ed|ing)(ed|ing|s)\b", "двойное окончание")]
def badgram(opt):
    o = strip(opt).lower(); return [n for rx, n in BADGRAM if re.search(rx, o)]
def report(name, L):
    ch = [d for d in L if d["type"] == "choice" and d.get("options")]
    print(f"\n===== {name}: всего заданий {len(L)}, выбор {len(ch)} ({100*len(ch)//max(1,len(L))}%)")
    tc = collections.Counter(d["type"] + (":" + d["mode"] if d.get("mode") else "") for d in L); print("типы:", dict(tc.most_common(9)))
    n = collections.Counter(len(d["options"]) for d in ch); tot = len(ch)
    print("число вариантов:", {k: f"{v} ({100*v//tot}%)" for k, v in sorted(n.items())}, "| средний шанс угадать вслепую: %.0f%%" % (100 * sum(1 / len(d["options"]) for d in ch) / tot))
    src = collections.Counter(d.get("src", "?") for d in ch); print("источник вариантов (src):", dict(src.most_common(12)))
    # 1. правильный — самый длинный / самый короткий
    multi = [d for d in ch if len(d["options"]) >= 3]
    lon = sum(1 for d in multi if len(nz(d["options"][d["correct"]])) == max(len(nz(o)) for o in d["options"]) and sum(1 for o in d["options"] if len(nz(o)) == len(nz(d["options"][d["correct"]]))) == 1)
    exp = sum(1 / len(d["options"]) for d in multi)
    print(f"правильный ответ единственный самый длинный (3+ вариантов): {lon} из {len(multi)} = {100*lon//max(1,len(multi))}% (случайно было бы {100*exp/max(1,len(multi)):.0f}%)")
    # 2. fix: формат выдает ответ
    fx = [d for d in ch if d.get("mode") == "fix"]
    if fx:
        yn = [d for d in fx if any("ошибки нет" in nz(o) for o in d["options"])]; sent = [d for d in fx if d not in yn]
        yn_ok = sum(1 for d in yn if "ошибки нет" in nz(d["options"][d["correct"]]))
        same = sum(1 for d in sent if any(nz(o) == nz(d["q"]) for o in d["options"])); diff_ok = sum(1 for d in sent if nz(d["options"][d["correct"]]) != nz(d["q"]))
        print(f"найди ошибку: {len(fx)}; формат «да/нет» {len(yn)}, из них ответ «ошибки нет» {yn_ok}; формат «два предложения» {len(sent)}: один вариант дословно равен вопросу в {same}, верный всегда «тот, что отличается» в {diff_ok}")
        print("   вариантов в «найди ошибку»:", dict(collections.Counter(len(d["options"]) for d in fx)))
    # 3. ловушки-несуществующие слова / явно неграмматичные
    nw = []; bg = []; allbad = 0
    for d in ch:
        if d.get("mode") == "fix" or not lat(d["options"][d["correct"]]): continue
        wrong = [o for k, o in enumerate(d["options"]) if k != d["correct"]]
        fl = [(o, nonword(o), badgram(o)) for o in wrong]
        if any(x[1] for x in fl): nw.append((d, [x for x in fl if x[1]]))
        if any(x[2] for x in fl): bg.append((d, [x for x in fl if x[2]]))
        if wrong and all(x[1] or x[2] for x in fl): allbad += 1
    engl = [d for d in ch if d.get("mode") != "fix" and lat(d["options"][d["correct"]])]
    print(f"английские задания-выбор (не fix): {len(engl)}; с ловушкой-несуществующим словом: {len(nw)} ({100*len(nw)//max(1,len(engl))}%); с ловушкой явной грамматической бессмыслицы: {len(bg)} ({100*len(bg)//max(1,len(engl))}%); ВСЕ ловушки такие (ответ методом исключения): {allbad} ({100*allbad//max(1,len(engl))}%)")
    random.seed(3)
    for d, f in random.sample(nw, min(5, len(nw))): print("   несущ.:", strip(d["q"])[:60], "|", " / ".join(strip(o) for o in d["options"]), "| ✅", strip(d["options"][d["correct"]]), "|", [x[1] for x in f])
    for d, f in random.sample(bg, min(5, len(bg))): print("   бессм.:", strip(d["q"])[:60], "|", " / ".join(strip(o) for o in d["options"]), "| ✅", strip(d["options"][d["correct"]]), "|", [x[2] for x in f])
    # 4. утечки: ответ виден в вопросе; ответ в соседнем пункте темы
    leak = [d for d in ch if d.get("mode") != "fix" and len(nz(d["options"][d["correct"]])) >= 4 and nz(d["options"][d["correct"]]) in nz(d["q"]) and not re.search(r"оба|верно|ошибки", nz(d["options"][d["correct"]]))]
    print(f"правильный ответ дословно стоит в тексте вопроса: {len(leak)}")
    for d in leak[:4]: print("   ", strip(d["q"])[:80], "| ✅", strip(d["options"][d["correct"]]))
    bytopic = collections.defaultdict(list)
    for d in L: bytopic[d["topic"]].append(d)
    cross = 0; ex = []
    for t, ds in bytopic.items():
        for d in ds:
            if d["type"] != "choice" or d.get("mode") == "fix": continue
            a = nz(d["options"][d["correct"]])
            if len(a.split()) < 2 or len(a) < 8 or re.search(r"[а-яё]", a): continue
            for e in ds:
                if e is d: continue
                if a in nz(e["q"]) and nz(e["q"]) != nz(d["q"]): cross += 1; ex.append((strip(d["q"])[:55], a, strip(e["q"])[:70])); break
    print(f"ответ (2+ слова) виден в тексте другого задания той же темы: {cross}")
    for x in ex[:4]: print("   ", x)
    # 5. разбитые пункты с двумя пропусками
    two = [d for d in ch if len(re.findall(r"\.\.\.|…", strip(d["q"]))) >= 2]
    print(f"в вопросе 2+ пропуска, а спрашивают один (какой — не показано): {len(two)}")
    for d in two[:3]: print("   ", strip(d["q"])[:90], "|", " / ".join(strip(o) for o in d["options"]))
    # 6. пояснение (note): есть ли, длина, обрывки
    wn = [d for d in ch if strip(d.get("note"))]; short = [d for d in wn if len(strip(d["note"]).split()) <= 2]
    print(f"задания с пояснением после ответа: {len(wn)} из {len(ch)} ({100*len(wn)//tot}%); пояснение из 1-2 слов: {len(short)}")
    return ch
stu = [d for d in D if d["set"] == "stu"]; crs = [d for d in D if d["set"] == "course"]
report("СТРАНИЦЫ УЧЕНИКОВ (10 страниц из Notion)", stu); report("КУРС A0-C1", crs)
for lv in ["A0", "A1", "A2", "B1", "B2", "C1"]:
    L = [d for d in crs if d.get("level") == lv and d["type"] == "choice" and d.get("options")]
    if L: print(lv, "выбор:", len(L), "| 2 варианта: %d%%" % (100 * sum(1 for d in L if len(d["options"]) == 2) // len(L)), "| шанс угадать: %.0f%%" % (100 * sum(1 / len(d["options"]) for d in L) / len(L)))
