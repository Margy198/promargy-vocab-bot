import { isTranslationItem } from "./course-builder.mjs";
// Превращает упражнения Марго из Notion в интерактивные задания приложения.
//
// Главный принцип: правильный ответ ВСЕГДА берется из ее ключа. Ничего не придумывается.
// Неверные варианты бывают только трех видов:
//   1) ее собственные альтернативы из задания — «(was / were)», «(I work / I works)»;
//   2) заведомо неграмматичные формы того же слова — doesn't works, goed, more bigger, am live;
//      такая форма не может оказаться правильной ни в каком контексте;
//   3) другое время — ТОЛЬКО в упражнениях-сравнениях («Simple или Continuous», «vs»),
//      где выбор времени и есть суть задания, и только если в ключе нет пометки «оба / both».
// Если безопасных неверных вариантов не набирается, пункт становится заданием «собери из слов»
// (слова — из ее ответа) или «вспомни сам» (показать ее ответ). Пункт никогда не теряется.

// ---------- текст ----------
const ENT = { "&lt;": "<", "&gt;": ">", "&amp;": "&", "&nbsp;": " ", "&#39;": "'", "&quot;": '"', "&apos;": "'" };
export function htmlToText(h) {
  return String(h || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(lt|gt|amp|nbsp|#39|quot|apos);/g, (m) => ENT[m] || m)
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}
// Безопасный минимальный HTML для показа: только b, i, br, code->пропуск
const BLANK = "…";
export function cleanHtml(h) {
  return String(h || "")
    .replace(/<code>\s*_{2,}\s*<\/code>/gi, `<span class="gap">${BLANK}</span>`)
    .replace(/_{2,}/g, `<span class="gap">${BLANK}</span>`)
    .replace(/<(?!\/?(b|i|br|span)\b)[^>]*>/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}
function norm(s) {
  return htmlToText(s).toLowerCase().replace(/[.!?;:,]+$/g, "").replace(/\s+/g, " ").trim();
}
const BLANK_RX = /<code>\s*_{2,}\s*<\/code>|_{2,}|\.{3}|…/g;
function countBlanks(html) { return (String(html).match(BLANK_RX) || []).length; }

// ---------- пункты задания и ключа ----------
// Возвращает массив html-пунктов в порядке номеров.
export function splitItems(html) {
  const h = String(html || "");
  // 1) нумерованные списки (все <ol> подряд)
  const ols = h.match(/<ol>[\s\S]*?<\/ol>/g);
  if (ols) {
    const items = [];
    for (const ol of ols) for (const m of ol.matchAll(/<li>([\s\S]*?)<\/li>/g)) items.push(m[1]);
    if (items.length >= 2) return items;
    if (items.length === 1 && /^\[выбери\]/i.test(htmlToText(items[0]))) return items; // один пункт «выбери несколько»
    // «1. can<br>2. can't<br>…» одним абзацем превращается в список из одного пункта
    if (items.length === 1 && /<br\s*\/?>\s*(<b>)?2[.)]\s/i.test(items[0])) {
      const lines = ("1. " + items[0]).split(/<br\s*\/?>/i).map((l) => l.trim()).filter(Boolean);
      const num = lines.filter((l) => /^(<b>)?\d+[.)]\s/.test(l));
      if (num.length >= 2) return num.map((l) => l.replace(/^(<b>)?\d+[.)]\s*(<\/b>)?\s*/, ""));
    }
  }
  // 2) абзацы, начинающиеся с номера
  const ps = [...h.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m) => m[1]);
  const numbered = ps.filter((p) => /^\s*(<b>)?\d+[.)]\s/.test(p) && !/<br>\s*(<b>)?\d+[.)]\s/.test(p));
  if (numbered.length >= 2) return numbered.map((p) => p.replace(/^\s*(<b>)?\d+[.)]\s*(<\/b>)?\s*/, ""));
  // 3) один абзац с номерами через <br> (так в бизнес-плане: «1. reports<br>2. meet<br>…»)
  for (const p of ps) {
    const lines = p.split(/<br\s*\/?>/i).map((l) => l.trim()).filter(Boolean);
    const num = lines.filter((l) => /^(<b>)?\d+[.)]\\?\s/.test(l) || /^(<b>)?\d+\\?\.\s/.test(l));
    if (num.length >= 2 && num.length >= lines.length - 1) return num.map((l) => l.replace(/^(<b>)?\d+\\?[.)]\s*(<\/b>)?\s*/, ""));
  }
  return [];
}

// Разбор пункта ключа
export function parseKey(aHtml) {
  // чтение русскими буквами в ключе «chaud [иль фе шо]» — запоминаем (покажем после ответа) и вырезаем из разбора
  let keyRd = "";
  { const m = String(aHtml || "").match(/\\?\[([а-яё][^\]]{0,120}?)\\?\]/i); if (m) keyRd = m[1].trim(); }
  const raw = String(aHtml || "").replace(/\s*\\?\[(?=[^\]]*[а-яё])[^\]]*\\?\]/gi, "");
  const text = htmlToText(raw);
  const bolds = [...raw.matchAll(/<b>([\s\S]*?)<\/b>/g)].map((m) => htmlToText(m[1])).filter(Boolean);
  const out = { raw, text, bolds, main: null, fix: null, noError: false, both: false, note: "", alts: [], rd: keyRd };
  out.both = /(^|[(\s—–-])оба(?=\s*($|[).,;:—–-]))|оба варианта|оба верн|\bboth\b|тоже верно|также верно|тоже можно|оба варианта/i.test(text);
  // ❌ неверно → ✅ верно
  if (/❌/.test(raw) && /✅/.test(raw)) {
    const wrong = htmlToText(raw.split("❌")[1].split(/→|->/)[0]).replace(/^[\s:—-]+|[\s:—-]+$/g, "");
    const afterOk = raw.split("✅").slice(1).join("✅");
    // верный вариант — весь текст после ✅ без русских пояснений (жирным часто выделена только исправленная часть)
    let right = htmlToText(afterOk).replace(/\s*\((?=[^)]*[а-яё])[^()]*\)/gi, "").replace(/\s+[—–-]\s+(?=[^—–-]*[а-яё]).*$/i, "");
    if (/[а-яё]/i.test(right)) { const okBold = (afterOk.match(/<b>([\s\S]*?)<\/b>/) || [])[1]; right = htmlToText(okBold != null ? okBold : afterOk.split("(")[0]); }
    // «— Russia» в ключе = нулевой артикль: в самом предложении тире нет
    right = right.replace(/(^|\s)[—–]\s+(?=[A-Za-z])/g, "$1").replace(/^[\s:—-]+|[\s:—-]+$/g, "").replace(/\s+/g, " ").trim();
    const noteM = htmlToText(afterOk).match(/\(([^()]{3,})\)\s*$/);
    out.fix = { wrong, right };
    out.note = noteM ? noteM[1] : "";
    return out;
  }
  if (/✅/.test(raw) && !/❌/.test(raw) && /верно|ошибки нет|без ошибок|правильно|correct/i.test(text)) { out.noError = true; out.note = text.replace(/^✅\s*/, ""); return out; }
  let main = bolds.length ? bolds.join(" / ") : text;
  // пояснение в скобках после ответа: «studies (study → studies)», «work (привычка)»
  const afterBold = bolds.length ? htmlToText(raw.slice(raw.lastIndexOf("</b>") + 4)) : "";
  const nm = (afterBold || "").match(/\(([^()]{2,})\)/);
  if (nm) out.note = nm[1].trim();
  if (!bolds.length) { const m = text.match(/^(.*?)\s*\(([^()]{2,})\)\s*$/); if (m) { main = m[1]; out.note = m[2]; } }
  // альтернативы «(или X)», «(also X)»
  for (const m of text.matchAll(/\((?:или|also|тж\.?|тоже|также)[:\s]+([^()]+)\)/gi)) out.alts.push(m[1].trim());
  out.main = main.replace(/\s+/g, " ").trim();
  // Полный текст ключа без пояснений: «<b>Is the film</b> interesting?» → «Is the film interesting?»
  out.full = text.replace(/\s*\((?=[^)]*[а-яё])[^()]*\)/gi, "").replace(/\s*\((?:или|also|тж\.?|тоже|также)[^()]*\)/gi, "")
    .replace(/\s+[—–-]\s+(?=[^—–-]*[а-яё]).*$/i, "").replace(/\s+/g, " ").trim();
  return out;
}

// ---------- глагольные формы ----------
export const IRREG = { be: ["was", "been"], go: ["went", "gone"], have: ["had", "had"], do: ["did", "done"], make: ["made", "made"], take: ["took", "taken"], see: ["saw", "seen"], come: ["came", "come"], get: ["got", "got"], give: ["gave", "given"], write: ["wrote", "written"], read: ["read", "read"], eat: ["ate", "eaten"], drink: ["drank", "drunk"], buy: ["bought", "bought"], think: ["thought", "thought"], know: ["knew", "known"], say: ["said", "said"], tell: ["told", "told"], find: ["found", "found"], leave: ["left", "left"], meet: ["met", "met"], run: ["ran", "run"], sit: ["sat", "sat"], speak: ["spoke", "spoken"], swim: ["swam", "swum"], teach: ["taught", "taught"], win: ["won", "won"], begin: ["began", "begun"], sleep: ["slept", "slept"], feel: ["felt", "felt"], forget: ["forgot", "forgotten"], send: ["sent", "sent"], spend: ["spent", "spent"], pay: ["paid", "paid"], bring: ["brought", "brought"], catch: ["caught", "caught"], fly: ["flew", "flown"], drive: ["drove", "driven"], break: ["broke", "broken"], choose: ["chose", "chosen"], wear: ["wore", "worn"], lose: ["lost", "lost"], hear: ["heard", "heard"], keep: ["kept", "kept"], build: ["built", "built"], cost: ["cost", "cost"], cut: ["cut", "cut"], put: ["put", "put"], hit: ["hit", "hit"], let: ["let", "let"], hurt: ["hurt", "hurt"], understand: ["understood", "understood"], become: ["became", "become"], fall: ["fell", "fallen"], grow: ["grew", "grown"], draw: ["drew", "drawn"], throw: ["threw", "thrown"], ride: ["rode", "ridden"], rise: ["rose", "risen"], sing: ["sang", "sung"], ring: ["rang", "rung"], stand: ["stood", "stood"], sell: ["sold", "sold"], hold: ["held", "held"], lead: ["led", "led"], mean: ["meant", "meant"], wake: ["woke", "woken"], forgive: ["forgave", "forgiven"], shut: ["shut", "shut"], set: ["set", "set"], show: ["showed", "shown"], steal: ["stole", "stolen"], tear: ["tore", "torn"], light: ["lit", "lit"], feed: ["fed", "fed"], fight: ["fought", "fought"], lend: ["lent", "lent"], shine: ["shone", "shone"], dig: ["dug", "dug"], bite: ["bit", "bitten"], hide: ["hid", "hidden"], freeze: ["froze", "frozen"], blow: ["blew", "blown"], shake: ["shook", "shaken"], stick: ["stuck", "stuck"], strike: ["struck", "struck"], hang: ["hung", "hung"], quit: ["quit", "quit"], spread: ["spread", "spread"], bet: ["bet", "bet"], deal: ["dealt", "dealt"], lay: ["laid", "laid"], seek: ["sought", "sought"], bend: ["bent", "bent"], sweep: ["swept", "swept"], withdraw: ["withdrew", "withdrawn"], overcome: ["overcame", "overcome"], undertake: ["undertook", "undertaken"], arise: ["arose", "arisen"], forecast: ["forecast", "forecast"], foresee: ["foresaw", "foreseen"], mislead: ["misled", "misled"], oversee: ["oversaw", "overseen"], rethink: ["rethought", "rethought"], outdo: ["outdid", "outdone"], beat: ["beat", "beaten"], bear: ["bore", "borne"], hang_up: ["hung up", "hung up"], wind: ["wound", "wound"], sink: ["sank", "sunk"], shoot: ["shot", "shot"], slide: ["slid", "slid"], spit: ["spat", "spat"], stink: ["stank", "stunk"], swear: ["swore", "sworn"], tread: ["trod", "trodden"], weep: ["wept", "wept"], wring: ["wrung", "wrung"], grind: ["ground", "ground"], flee: ["fled", "fled"], forbid: ["forbade", "forbidden"], seek_: ["sought", "sought"] };
// глаголы, у которых правильная и неправильная форма обе в ходу — на них «ошибочные» формы не строим
const DUAL = new Set(["learn", "dream", "burn", "spell", "spill", "spoil", "smell", "leap", "lean", "kneel", "dwell", "wake", "light", "fit", "dive", "prove", "sow", "sew", "mow", "show", "hang", "get"]);
const VOWEL = /[aeiou]/;
function cvc(base) { return /^[^aeiou]*[aeiou][^aeiouwxy]$/.test(base) && base.length <= 4; }
const DOUBLE_LONG = new Set(["begin", "prefer", "occur", "refer", "admit", "commit", "permit", "regret", "forget", "control", "transfer", "submit", "omit", "equip", "upset", "compel", "propel", "patrol", "deter", "infer", "incur", "recur", "expel", "acquit"]);
export function third(b) {
  if (b === "be") return "is";
  if (b === "have") return "has";
  if (/[^aeiou]y$/.test(b)) return b.slice(0, -1) + "ies";
  if (/(s|sh|ch|x|z|o)$/.test(b)) return b + "es";
  return b + "s";
}
export function ing(b) {
  if (b === "be") return "being";
  if (/ie$/.test(b)) return b.slice(0, -2) + "ying";
  if (/(ee|ye|oe)$/.test(b)) return b + "ing";
  if (/[^aeiou]e$/.test(b) || /ue$/.test(b)) return b.slice(0, -1) + "ing";
  if (cvc(b) || DOUBLE_LONG.has(b)) return b + b.slice(-1) + "ing";
  return b + "ing";
}
function regPast(b) {
  if (/e$/.test(b)) return b + "d";
  if (/[^aeiou]y$/.test(b)) return b.slice(0, -1) + "ied";
  if (cvc(b) || DOUBLE_LONG.has(b)) return b + b.slice(-1) + "ed";
  return b + "ed";
}
export function past(b) { return IRREG[b] ? IRREG[b][0] : regPast(b); }
export function pp(b) { return IRREG[b] ? IRREG[b][1] : regPast(b); }
// Ошибки, которые реально делают ученики (заведомо неграмматичные формы)
function badThird(b) {
  // только ошибки, которые реально делают: studys, watchs, gos
  const out = [];
  if (/[^aeiou]y$/.test(b)) out.push(b + "s");
  else if (/(s|sh|ch|x|z|o)$/.test(b) && !["be", "do", "go"].includes(b)) out.push(b + "s");
  else if (b === "go") out.push("gos");
  else if (b === "do") out.push("dos");
  return out.filter((x) => x !== third(b));
}
const NO_REG = new Set(["be", "have", "do"]);
function badPast(b) {
  if (DUAL.has(b) || NO_REG.has(b)) return [];
  const out = [];
  if (IRREG[b]) { out.push(regPast(b)); if (IRREG[b][1] !== IRREG[b][0] && !["read"].includes(b)) out.push(IRREG[b][1]); }
  else {
    if (/[^aeiou]y$/.test(b)) out.push(b + "ed");
    if (cvc(b) && !/[^aeiou]e$/.test(b)) out.push(b + "ed");
  }
  return out.filter((x) => x && x !== past(b));
}
function badPP(b) {
  if (DUAL.has(b) || NO_REG.has(b)) return [];
  const out = [];
  if (IRREG[b]) { if (IRREG[b][0] !== IRREG[b][1]) out.push(IRREG[b][0]); out.push(regPast(b)); }
  return out.filter((x) => x && x !== pp(b));
}
function badIng(b) {
  const out = [];
  const g = ing(b);
  if (/[^aeiou]e$/.test(b)) out.push(b + "ing");
  if (cvc(b) || DOUBLE_LONG.has(b)) out.push(b + "ing");
  if (/ie$/.test(b)) out.push(b + "ing", b.slice(0, -1) + "ing");
  return out.filter((x) => x !== g);
}

// По форме найти базовый глагол (нужно, когда подсказки нет)
const BASE_BY_FORM = (() => {
  const m = new Map();
  for (const [b, [p2, p3]] of Object.entries(IRREG)) { m.set(p2, b); m.set(p3, b); }
  return m;
})();
export function guessBase(word, hint) {
  const w = String(word || "").toLowerCase();
  const h = String(hint || "").toLowerCase().trim();
  if (h && /^[a-z]+$/.test(h)) return h;
  if (/^(am|is|are|was|were)$/.test(w)) return "be";
  if (BASE_BY_FORM.has(w)) return BASE_BY_FORM.get(w);
  return null;
}

// Подсказка в скобках после пропуска: «(work)», «(not / handle)», «(not have)», «(you / work)»
export function parseHint(qText) {
  const m = qText.match(/\(([^()]{1,40})\)/);
  if (!m) return null;
  const raw = m[1].trim();
  const parts = raw.split(/\s*\/\s*|\s+/).map((x) => x.toLowerCase()).filter(Boolean);
  const neg = parts.includes("not") || parts.includes("never");
  const words = parts.filter((p) => !["not", "never"].includes(p));
  return { raw, neg, words, verb: words.length ? words[words.length - 1] : null };
}
// Альтернативы в задании: «(was / were)», «(I work / I works)», «(a / an / the)»
// Маргарита (08.12): после предложения не должно оставаться «выбора из двух через слеш» —
// кнопки уже есть, текст вариантов в вопросе только подсказывает. Режем группу опций из q.
export function stripOptionsFromQ(d) {
  if (!d || d.type !== "choice" || !Array.isArray(d.options) || d.options.length < 2) return d;
  const opts = d.options.map((o) => htmlToText(o).trim()).filter(Boolean);
  if (opts.length < 2 || opts.some((o) => o.length > 40)) return d;
  // кнопки «Верно, ошибки нет / Есть ошибка»: в тексте пункта хвост пишется как «верно / ошибка»
  if (opts.length === 2 && opts.some((o) => /ошибк/i.test(o)) && opts.some((o) => /^верно/i.test(o))) {
    const nq = String(d.q).replace(/\s*[—–-]?\s*верно\s*\/\s*ошибка\s*[.!?]?\s*$/i, "").trim();
    if (nq && htmlToText(nq).trim() && nq !== String(d.q)) { d.q = nq + " — …"; return d; }
  }
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const seqs = opts.length === 2 ? [opts, [opts[1], opts[0]]] : [opts];
  const GAP = /\.{3}|…|_{2,}/;
  for (const seq of seqs) {
    const group = seq.map(esc).join("\\s*\\/\\s*");
    const body = "\\(?\\s*" + group + "\\s*\\)?";
    const plain = htmlToText(d.q).trim();
    // Группа вариантов в скобках, а другого пропуска в пункте нет — группа и есть пропуск, где бы она
    // ни стояла: «(Last night / In last night) I could not sleep», «It usually (takes / took) nine hours»,
    // «I walk to the centre (in the morning / at the morning).». На ее место ставим «…»: варианты уже
    // на кнопках, а без метки пропуска хвостовая группа просто исчезала и оставалось готовое предложение.
    const paren = new RegExp("\\(\\s*" + group + "\\s*\\)", "gi");
    const hits = plain.match(paren) || [];
    if (hits.length === 1 && !GAP.test(plain.replace(paren, "")) && (String(d.q).match(paren) || []).length === 1) {
      const nq = String(d.q).replace(paren, " … ").replace(/\s{2,}/g, " ").replace(/…\s+([.,!?;:])/g, "…$1").replace(/…\.\s*$/, "…").trim();
      if (htmlToText(nq).trim()) { d.q = nq; d.optsGap = true; }
      break;
    }
    // только ХВОСТ текста без скобок или при другом пропуске в пункте: «I ___ happy. (am / is)», «— am / is»
    if (!new RegExp(body + "\\s*[.!?]?\\s*$", "i").test(plain)) continue;
    const rx = new RegExp(body + "\\s*([.!?])?\\s*$", "i");
    const qt = String(d.q).replace(/\s+$/, "");
    const nq = qt.replace(rx, "$1").replace(/\s{2,}/g, " ").replace(/\s+([.,!?;:])/g, "$1").trim();
    if (htmlToText(nq).trim()) d.q = nq;
    break;
  }
  return d;
}

export function parseChoices(qHtml) {
  const t = htmlToText(qHtml);
  const groups = [...t.matchAll(/\(([^()]*\/[^()]*)\)/g)].map((m) => m[1].split(/\s*\/\s*/).map((x) => x.trim()).filter(Boolean));
  const tail = t.match(/(?:→|->|:)\s*([A-Za-z' ]{1,25}(?:\s*\/\s*[A-Za-z' ]{1,25}){1,3})\s*\.?$/);
  if (tail) groups.push(tail[1].split(/\s*\/\s*/).map((x) => x.trim()).filter(Boolean));
  // «14 — (а) fourteen / (б) forty»
  const lab = t.split(/\(\s*[абвгabcd]\s*\)/).slice(1).map((x) => x.replace(/\s*\/\s*$/, "").replace(/\s*[.;,]\s*$/, "").trim()).filter(Boolean);
  if (lab.length >= 2) groups.push(lab);
  return groups.filter((g) => g.length >= 2 && g.length <= 5 && g.every((x) => x.length <= 40));
}

// ---------- неверные варианты для глагольного пропуска ----------
const BE_PRES = ["am", "is", "are"];
// глаголы, совпадающие с прилагательными: «is open», «is live», «is free» — грамматично, как ошибку не предлагаем
const ADJ_VERB = new Set(["open", "close", "clean", "clear", "dry", "empty", "free", "slow", "warm", "cool", "calm", "fit", "light", "dark", "fine", "quiet", "last", "mean", "right", "wrong", "better", "cheap", "complete", "correct", "separate", "direct", "double", "equal", "secure", "perfect", "present", "content", "live", "busy", "ready", "tidy", "smooth", "wet", "full", "near", "level", "even", "free", "lower", "narrow", "thin", "slim", "sound", "still", "steady", "true", "idle", "loose", "tight", "dirty", "fat", "brown", "black", "white", "green", "blue", "red", "yellow", "grey", "gray", "open", "own", "back", "round", "total", "average", "alert", "faint", "lean", "sharp", "short", "long", "rough", "humble", "blind", "deaf", "dull", "weary", "worry"]);
const SUBJ_BE = { i: "am", he: "is", she: "is", it: "is", we: "are", you: "are", they: "are" };
const BOTH_GER_INF = new Set(["like", "love", "hate", "prefer", "start", "begin", "continue", "intend", "bother", "propose", "started", "began", "begun", "starts", "begins", "liked", "loved", "hated", "prefers", "preferred", "continued", "continues",
  // смысл меняется, но обе формы грамматичны: stop to smoke / stop smoking
  "stop", "stops", "stopped", "remember", "remembers", "remembered", "forget", "forgets", "forgot", "forgotten", "try", "tries", "tried", "regret", "regrets", "regretted", "mean", "means", "meant", "need", "needs", "needed"]);
// Возвращает список заведомо неверных вариантов (без правильного)
// ---------- варианты для короткого ответа из подсказки: «(I + OWN)» → my own / I own / own / me own ----------
// Маргарита (24.11): пропуск с подсказкой в скобках должен стать выбором из вариантов, а не полем ввода.
const PRON = [["i", "me", "my", "mine", "myself"], ["you", "you", "your", "yours", "yourself"], ["he", "him", "his", "his", "himself"], ["she", "her", "her", "hers", "herself"], ["it", "it", "its", "its", "itself"], ["we", "us", "our", "ours", "ourselves"], ["they", "them", "their", "theirs", "themselves"]];
const SWAP_SETS = [["something", "anything", "nothing", "everything"], ["somebody", "anybody", "nobody", "everybody"], ["someone", "anyone", "no one", "everyone"], ["somewhere", "anywhere", "nowhere", "everywhere"], ["in", "on", "at"], ["for", "since", "during"], ["some", "any", "no"], ["few", "little", "a few", "a little"], ["much", "many", "a lot of"], ["who", "which", "that", "whose"], ["a", "an", "the"], ["to", "for", "of"], ["by", "with"], ["if", "whether", "unless"], ["so", "such"], ["too", "enough", "very"], ["other", "another", "others", "the other"], ["still", "yet", "already"], ["as", "like"], ["because", "because of", "due to"], ["despite", "although", "in spite of"], ["can", "could", "be able to"], ["must", "have to", "should"], ["used to", "would", "get used to"]];
export function hintDistractors(ans, hint, ctx) {
  const c = ans.toLowerCase().replace(/\s+/g, " ").trim();
  const words = c.split(" ");
  const out = [];
  // трансформации («→») и длинные ответы — это сборка из слов, не выбор
  if (words.length > 3 || (ctx && ctx.arrow)) return out;
  const push = (v) => { v = String(v).replace(/\s+/g, " ").trim(); if (v && v !== c) out.push(v); };
  // 1) подсказка как есть: (I + OWN) → «I own», «own»; слова подсказки в другом порядке
  const hw = hint && hint.words ? hint.words.map((x) => x.replace(/[+,]/g, "").trim()).filter((x) => /^[a-z'’-]+$/i.test(x)) : [];
  if (hint && hint.words && hw.length !== hint.words.filter((x) => x.replace(/[+,]/g, "").trim()).length) hw.length = 0; // подсказка с русским текстом — не вариант
  if (hw.length >= 2) { push(hw.join(" ")); push(hw[hw.length - 1]); }
  if (hw.length === 1 && words.length >= 2 && !words.includes(hw[0])) push(hw[0]);
  // 2) формы местоимений: my own → me own / mine own
  // внутри глагольной группы подмена местоимения дает мусор: «does its take», «Did your book»
  const verbal = words.some((w) => /^(do|does|did|don't|doesn't|didn't|will|won't|would|wouldn't|have|has|had|haven't|hasn't|hadn't|is|are|am|was|were|isn't|aren't|wasn't|weren't|can|can't|could|couldn't|should|shouldn't|must|mustn't|may|might|been|be|not)$/.test(w));
  if (!(HARD && verbal)) words.forEach((w, i) => { for (const row of PRON) if (row.includes(w)) for (const f of [...new Set(row)]) if (f !== w) push([...words.slice(0, i), f, ...words.slice(i + 1)].join(" ")); });
  if (hw.length >= 2) push(hw.slice().reverse().join(" "));
  // 3) служебные слова: in/on/at, some/any, a/an/the…
  const badSwap = (w, x) => (w === "a" && x === "an") || (w === "an" && x === "a"); // «an piece» — не ошибка, а мусор
  // частица инфинитива («not to send») — не предлог: «not for send» не ошибка ученика, а мусор
  const infTo = (w, i) => HARD && w === "to" && i < words.length - 1 && (verbal || (hint && hint.verb && words[i + 1] === hint.verb));
  words.forEach((w, i) => { if (infTo(w, i)) return; for (const g of SWAP_SETS) if (g.includes(w)) for (const x of g) if (x !== w && !badSwap(w, x)) push([...words.slice(0, i), x, ...words.slice(i + 1)].join(" ")); });
  for (const g of SWAP_SETS) if (g.includes(c)) for (const x of g) if (!badSwap(c, x)) push(x);
  // 4) без одного слова — только когда есть подсказка (иначе получается мусор)
  if (hw.length >= 2 && words.length >= 2) { push(words.slice(1).join(" ")); push(words.slice(0, -1).join(" ")); }
  const okSet = new Set((ctx && ctx.ok) || []);
  const capI = (v) => v.replace(/(^|\s)i(?=\s|$)/g, "$1I");
  return [...new Set(out)].filter((w) => !okSet.has(w) && /^[A-Za-z'’ -]+$/.test(w)).map(capI);
}
const MODALS = new Set(["will", "would", "can", "could", "must", "should", "may", "might", "shall", "ought", "need", "dare"]);
// ---------- «трудный» режим ловушек (Маргарита, 20.12) ----------
// С уровня B1 несуществующие формы (gos, geting, speaked) и бессмысленные сочетания (is take, would to close,
// did told) ученик отбрасывает не думая. Там ловушки — только настоящие слова: другое время (при маркере
// времени), ошибка согласования, потерянный вспомогательный глагол, не та неличная форма. Если честных
// ловушек меньше двух, пункт становится полем ввода. A0-A2 остаются как были: там studys / runing — предмет тренировки.
let HARD = false;
export function setHardTraps(v) { HARD = !!v; }
export function levelIsHard(topic) {
  const lv = String((topic && topic.level) || "");
  let m = lv.match(/^(A0|A1|A2|B1|B2|C1|C2)/i);
  if (!m && topic) {
    const head = `${topic.title || ""} ${htmlToText((((topic.sections || [])[0] || {}).html) || "").slice(0, 200)}`;
    m = head.match(/(?:^|[^A-Za-z])(A0|A1|A2|B1|B2|C1|C2)(?![A-Za-z0-9])/);
  }
  return m ? !/^A/i.test(m[1]) : true;
}
const SUBJ_SKIP = new Set(["always", "usually", "often", "sometimes", "never", "rarely", "seldom", "just", "already", "also", "still", "even", "really", "finally", "probably", "certainly", "only", "ever", "not", "both", "all", "then", "soon", "now", "yesterday", "today", "tomorrow", "tonight", "later", "once", "twice", "again", "sometime", "afterwards"]);
const SUBJ_PLURAL = new Set(["people", "children", "men", "women", "police", "parents", "teeth", "feet", "mice", "staff", "media", "data"]);
const SUBJ_SING = new Set(["everyone", "everybody", "someone", "somebody", "nobody", "anyone", "anybody", "everything", "something", "nothing", "anything", "this", "news"]);
const NOT_SUBJ = new Set(["the", "a", "an", "to", "very", "so", "too", "and", "but", "or", "of", "for", "with", "at", "in", "on", "that", "who", "which", "whose", "what", "when", "where", "why", "how", "if", "because", "as", "than", "by", "from", "about", "my", "your", "his", "her", "its", "our", "their", "there", "here", "some", "any", "no", "more", "most", "much", "many"]);
// Подлежащее перед пропуском: известно ли оно и третье ли это лицо единственного числа.
// Не уверены — known:false, тогда ловушку на согласование не строим (иначе «They tell» окажется вторым верным ответом).
function subjInfo(beforeRaw) {
  const ws = String(beforeRaw || "").replace(/[(),;:"“”«»]/g, " ").trim().split(/\s+/).filter(Boolean);
  let i = ws.length - 1;
  while (i >= 0 && (SUBJ_SKIP.has(ws[i].toLowerCase()) || /ly$/i.test(ws[i]))) i--;
  if (i < 0) return { known: false, s3: false };
  const w = ws[i]; const lw = w.toLowerCase().replace(/[^a-z']/g, "");
  if (/[.!?]$/.test(w) || !lw || NOT_SUBJ.has(lw) || /['’]/.test(w)) return { known: false, s3: false };
  if (/^(he|she|it)$/.test(lw)) return { known: true, s3: true };
  if (/^(i|you|we|they)$/.test(lw)) return { known: true, s3: false };
  if (SUBJ_SING.has(lw)) return { known: true, s3: true };
  if (SUBJ_PLURAL.has(lw)) return { known: true, s3: false };
  if (ws.slice(Math.max(0, i - 3), i).some((x) => /^(and|both)$/i.test(x))) return { known: false, s3: false };
  if (/^[A-Z]/.test(w) && i > 0) return /s$/.test(lw) ? { known: false, s3: false } : { known: true, s3: true };
  if (/(ss|us|is)$/.test(lw)) return { known: true, s3: true };
  if (/s$/.test(lw)) return { known: true, s3: false };
  if (/(ed|ing)$/.test(lw)) return { known: false, s3: false };
  return { known: true, s3: true };
}
// Несуществующая форма или бессмысленное сочетание настоящих слов
function junkForm(x, base) {
  const t = String(x).toLowerCase().replace(/\s+/g, " ").trim();
  if (!base) return false;
  const B = base, S = third(B), D = past(B), N = pp(B);
  const non = new Set([...badThird(B), ...badIng(B)]);
  if (IRREG[B]) { const r = regPast(B); if (r !== D && r !== N) non.add(r); }
  else { if (/[^aeiou]y$/.test(B)) non.add(B + "ed"); if ((cvc(B) || DOUBLE_LONG.has(B)) && !/e$/.test(B)) non.add(B + "ed"); }
  if (t.split(" ").some((w) => non.has(w))) return true;
  const e = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rx = (p) => new RegExp(p).test(t);
  if (B !== N && rx(`^(am|is|are|was|were|be|been|being|has been|have been|had been|will be|would be)( not|n't)? ${e(B)}$`)) return true;
  if (rx("^(will|won't|would|wouldn't)( not)? to ")) return true;
  if (S !== B && rx(`^(will|won't|would|wouldn't)( not)? ${e(S)}$`)) return true;
  if (D !== B && rx(`^(will|won't|would|wouldn't)( not)? ${e(D)}$`)) return true;
  if (rx("^would had ")) return true;
  if ((S !== B && t === `to ${S}`) || (D !== B && t === `to ${D}`)) return true;
  if (D !== B && t === `did ${D}`) return true;
  if (rx(`^(doesn't|don't|didn't|does not|do not|did not) (${[S !== B ? e(S) : null, D !== B ? e(D) : null].filter(Boolean).join("|") || "\u0000"})$`)) return true;
  if (B !== N && rx(`^(has|have|had)( not|n't)? ${e(B)}$`)) return true;
  return false;
}
const BARE_GOV = /(?:^|\s)(can|could|will|would|should|must|might|may|shall|'ll|let|lets|do|does|did|don't|doesn't|didn't|won't|wouldn't|can't|couldn't|shouldn't|mustn't|better|rather)\s*$/;
const CAUS_GOV = /(?:^|\s)(make|makes|made|making|let|lets|letting|help|helps|helped|helping|have|had|see|saw|hear|heard|watch|watched)\s+(?:me|us|him|her|them|you|it|[a-z]+(?:\s+[a-z]+)?)\s*$/;
// Ловушки из настоящих слов для трудного режима
function realTraps(c, base, before) {
  const out = []; if (!base) return out;
  const B = base, S = third(B), D = past(B), N = pp(B), G = ing(B);
  const add = (...xs) => { for (const x of xs) if (x && x !== c && !out.includes(x)) out.push(x); };
  const bl = String(before || "").toLowerCase().replace(/\s+/g, " ").trimEnd();
  const gov = (bl.match(/([a-z']+)$/) || [])[1] || "";
  const afterBe = /^(am|is|are|was|were|be|been|being|'m|'s|'re)$/.test(gov);
  const subj = subjInfo(before);
  let m;
  if ((m = c.match(/^(am|is|are|was|were)( not|n't)? ([a-z]+ing)$/))) add(m[2] ? `not ${m[3]}` : m[3]);
  else if ((m = c.match(/^(has|have)( not|n't)? (been [a-z]+ing)$/))) add(m[2] ? `not ${m[3]}` : m[3]);
  else if ((m = c.match(/^(has|have|had)( not|n't)? ([a-z]+)$/)) && m[3] === N) {
    if (IRREG[B] && D !== N && B !== "be") add(`${m[1]}${m[2] || ""} ${D}`);
    if (!m[2]) add(N !== D ? N : G);
  } else if ((m = c.match(/^to ([a-z]+)$/)) && m[1] === B) {
    if (!BOTH_GER_INF.has(gov)) add(G);
    add(`to ${G}`);
    if (!/^(help|helps|helped|helping|dare|need)$/.test(gov) && !CAUS_GOV.test(bl)) add(B);
  } else if (/^[a-z]+$/.test(c) && B !== "be") {
    const afterHave = /(?:^|\s)(have|has|had|having|'ve|'d|haven't|hasn't|hadn't)(\s+(not|never|already|just|ever|always|only|also))*\s*$/.test(bl);
    if (c === N && c !== B && (afterHave || afterBe)) {
      // «had not spoke», «having translate» — третья форма после have / be: вторая форма и голый инфинитив
      if (D !== N) add(D); add(B); if (afterHave) add(G);
    } else if (c === G) {
      if (afterBe) add(B, S);
      else {
        // после see / hear / watch + дополнение и «cross», и «crossing» верны — голую форму не предлагаем
        const percep = /(?:^|\s)(see|sees|saw|seen|hear|hears|heard|watch|watches|watched|notice|noticed|feel|felt|find|found|catch|caught|keep|kept|leave|left)\s+\S+(\s+\S+)?\s*$/.test(bl);
        if (!percep) add(B); if (!BOTH_GER_INF.has(gov) && !/^(to)$/.test(gov)) add(`to ${B}`); if (D !== B && !percep) add(D);
      }
    } else if (c === B && (BARE_GOV.test(bl) || CAUS_GOV.test(bl))) {
      const percep = /(?:^|\s)(see|sees|saw|seen|hear|hears|heard|watch|watches|watched|notice|noticed|feel|felt)\s+\S+(\s+\S+)?\s*$/.test(bl);
      if (!/(help|helps|helped|helping)\s+\S+(\s+\S+)?\s*$/.test(bl) && !/(help|helps|helped|helping)$/.test(gov)) add(`to ${B}`);
      if (!percep) add(G); if (S !== B) add(S);
    } else if (c === S && S !== B) {
      add(G); if (N !== D && N !== B) add(N);
    } else if (c === B && subj.known && !subj.s3) {
      add(G); if (N !== D && N !== B) add(N);
    } else if (c === D && D !== B) {
      // «The conductor tell us» — ошибка согласования; при сложном подлежащем («The news about the strikes…»)
      // не рискуем: настоящее время могло бы оказаться вторым верным ответом
      const clause = bl.split(/[,;]|\b(?:and|but|because|that|when|if|while|although|so)\b/).pop().trim();
      const simple = clause.split(" ").filter(Boolean).length <= 4 && !/\b(of|in|on|at|about|with|for|from|by|to|near|behind|under|over|between|among|who|which)\b/.test(clause);
      if (subj.known && simple) add(subj.s3 ? B : S);
      add(G);
    }
  }
  return out;
}
export function verbDistractors(correct, ctx) {
  const c = correct.toLowerCase().replace(/\s+/g, " ").trim();
  const hint = ctx.hint || {};
  if (hint.verb && MODALS.has(hint.verb)) return [];
  // «(Russian)», «(English)» — подсказка с заглавной: это не глагол, форм от нее не строим
  if (hint.raw && /^[A-Z][a-z]/.test(String(hint.raw).trim()) && !/^I\b/.test(String(hint.raw).trim())) return [];
  const before = (ctx.before || "").toLowerCase();
  const subjWord = (before.match(/([a-z']+)\s*$/) || [])[1] || "";
  const lastWord = (c.match(/([a-z]+)$/) || [])[1];
  const base = guessBase(null, hint.verb) || (lastWord ? guessBase(lastWord) : null) || null;
  const out = [];
  const add = (...xs) => { for (const x of xs) if (x && x.toLowerCase() !== c && !out.includes(x) && !(HARD && junkForm(x, base))) out.push(x); };
  // Ловушка из другого времени честна, только если в пункте есть маркер времени, который
  // делает ответ единственным (since, yesterday, every day, right now...). Иначе такая
  // грамматичная форма может оказаться вторым верным ответом — тогда ее не предлагаем.
  const sent = `${ctx.sentence || ""} ${ctx.before || ""}`.toLowerCase();
  const hasTimeMarker = /\b(since|for (the last|a while|an hour|two|three|four|five|six|seven|eight|nine|ten|\d)|yesterday|last (week|month|year|night|time|summer|winter|spring|autumn|friday|monday|tuesday|wednesday|thursday|saturday|sunday|october|november|december|january|february|march|april|may|june|july|august|september)|ago|every (day|week|month|year|morning|evening|night|winter|summer)|usually|always|often|sometimes|rarely|never|right now|at the moment|at that moment|already|yet|just|recently|lately|tomorrow|tonight|next (week|month|year|monday|time)|by the time|by (then|\d{4})|in (\d{4}|january|february|march|april|may|june|july|august|september|october|november|december)|on (monday|tuesday|wednesday|thursday|friday|saturday|sunday)|while|when (i|he|she|we|they|you)\b|as soon as|this (week|month|year|morning)|these days|so far|up to now|still)\b/i.test(sent);
  const addT = (...xs) => { if (hasTimeMarker) add(...xs); };
  let m;
  // Ловушки из ДРУГИХ времен идут первыми: выбор формы одного времени слишком легкий —
  // думать надо о выборе времени (Маргарита, 18.12)
  if ((m = c.match(/^(doesn't|does not) ([a-z]+)$/))) { addT(`didn't ${m[2]}`, `hasn't ${pp(m[2]) || m[2]}`); add(`don't ${m[2]}`, `doesn't ${third(m[2])}`); }
  else if ((m = c.match(/^(don't|do not) ([a-z]+)$/))) { addT(`didn't ${m[2]}`, `haven't ${pp(m[2]) || m[2]}`); add(`doesn't ${m[2]}`, `don't ${third(m[2])}`); }
  else if ((m = c.match(/^(didn't|did not) ([a-z]+)$/))) { addT(`don't ${m[2]}`, `haven't ${pp(m[2]) || m[2]}`, `hadn't ${pp(m[2]) || m[2]}`); add(`didn't ${past(m[2])}`); }
  else if ((m = c.match(/^(am|is|are)( not|n't)? ([a-z]+ing)$/))) {
    const v = m[3]; const bb = base || v.replace(/ing$/, "");
    const pres = m[1] === "are" ? bb : third(bb);
    if (!m[2]) addT(pres, `${m[1] === "are" ? "were" : "was"} ${v}`); // Present/Past Simple против Continuous
    for (const b of BE_PRES) if (b !== m[1]) add(`${b}${m[2] || ""} ${v}`);
    add(`${m[1]}${m[2] || ""} ${bb}`);
  } else if ((m = c.match(/^(was|were)( not|n't)? ([a-z]+ing)$/))) {
    const bb = base || m[3].replace(/ing$/, "");
    if (!m[2] && bb) addT(past(bb), `${m[1] === "was" ? "has" : "have"} been ${m[3]}`); // Past Simple и перфект против процесса
    add(`${m[1] === "was" ? "were" : "was"}${m[2] || ""} ${m[3]}`);
    if (bb) add(`${m[1]}${m[2] || ""} ${bb}`);
  } else if ((m = c.match(/^(has|have)( not|n't)? (been [a-z]+ing)$/))) {
    const bb = base || m[3].replace(/^been /, "").replace(/ing$/, "");
    if (bb) addT(`${m[1] === "has" ? "was" : "were"}${m[2] || ""} ${m[3].replace(/^been /, "")}`, m[2] ? `didn't ${bb}` : past(bb)); // Past Continuous / Past Simple
    add(`${m[1] === "has" ? "have" : "has"}${m[2] || ""} ${m[3]}`);
  } else if ((m = c.match(/^(has|have)( not|n't)? ([a-z]+)$/))) {
    const b = base || guessBase(m[3]);
    // Past Simple и Past Perfect против Present Perfect — главная развилка, а не форма причастия
    if (b) addT(m[2] ? `didn't ${b}` : past(b), `had${m[2] || ""} ${m[3]}`);
    add(`${m[1] === "has" ? "have" : "has"}${m[2] || ""} ${m[3]}`);
    if (b) { const w = badPP(b)[0]; if (w) add(`${m[1]}${m[2] || ""} ${w}`); }
  } else if ((m = c.match(/^had( not|n't)? ([a-z]+)$/))) {
    const b = base || guessBase(m[2]);
    // Past Simple (knew) и Present Perfect (have known) против Past Perfect — думаем о времени
    if (b) addT(m[1] ? `didn't ${b}` : past(b), `have${m[1] || ""} ${m[2]}`);
    if (b) { const w = badPP(b)[0]; if (w) add(`had${m[1] || ""} ${w}`); add(`had${m[1] || ""} ${b}`); }
  } else if ((m = c.match(/^(will|won't|will not) ([a-z]+)$/))) {
    addT(third(m[2]), m[1] === "will" ? `would ${m[2]}` : `wouldn't ${m[2]}`); // Present Simple (после if/when) и would
    add(`${m[1]} ${third(m[2])}`, `${m[1]} to ${m[2]}`);
  } else if ((m = c.match(/^would have ([a-z]+)$/))) {
    const b = base || guessBase(m[1]);
    if (b) addT(`would ${b}`, `had ${m[1]}`); // вторая/третья условные путаются
    add(`would had ${m[1]}`); if (b) { const w = badPP(b)[0]; if (w) add(`would have ${w}`); }
  } else if ((m = c.match(/^would( not|n't)? ([a-z]+)$/))) {
    addT(`will${m[1] || ""} ${m[2]}`.replace("will not", "won't"), m[1] ? `wouldn't have ${pp(m[2]) || m[2]}` : `would have ${pp(m[2]) || m[2]}`); // согласование will/would и условные
    add(`would${m[1] || ""} ${third(m[2])}`, `would${m[1] || ""} to ${m[2]}`);
  } else if ((m = c.match(/^(is|are|was|were|has been|have been|had been|will be) ([a-z]+(ed|en|n|t))$/)) && base && pp(base) === m[2]) {
    // пассив: сначала то же в другом времени (was kept / is kept / has been kept), потом is make / is maked
    const alt = { "is": ["was", "has been"], "are": ["were", "have been"], "was": ["is", "has been"], "were": ["are", "have been"], "has been": ["was", "is"], "have been": ["were", "are"], "had been": ["was", "has been"], "will be": ["is", "was"] }[m[1]] || [];
    for (const a of alt) addT(`${a} ${m[2]}`);
    if (!ADJ_VERB.has(base)) add(`${m[1]} ${base}`); const w = badPP(base)[0]; if (w) add(`${m[1]} ${w}`);
  } else if (base === "be" && c === "be") {
    // «that every form be signed»: «is signed» в британском тоже допустимо — не предлагаем
    add("being", "to be");
  } else if (base === "be" && /^(am|is|are|was|were)( not|n't)?$/.test(c)) {
    // to be: только согласование (am / is / are, was / were)
    const neg = (c.match(/( not|n't)$/) || [""])[0]; const b0 = c.replace(/( not|n't)$/, "");
    // «I wish it wasn't», «as though he was», «if I was» — разговорно допустимо; «What worries me are…» — тоже
    if (/^(was|were)$/.test(b0) && /\b(wish|if only|as if|as though|if|suppose|supposing|imagine|rather)\b/.test(before)) return [];
    if (/^\s*what\b/.test(before)) return [];
    const set = /^(am|is|are)$/.test(b0) ? BE_PRES : ["was", "were"];
    for (const x of set) if (x !== b0) add(x + (neg === "n't" && x === "am" ? " not" : neg));
  } else if (base === "have" && /^(has|have|had)$/.test(c)) {
    // только неверное согласование: «she has» верно в косвенной речи, «she have» — нет
    const s3 = /^(he|she|it)$/.test(subjWord) || (/^[a-z]+$/.test(subjWord) && !/^(i|you|we|they)$/.test(subjWord));
    if (c === "has") add("have"); else if (c === "have") add("has"); else if (subjWord) add(s3 ? "have" : "has");
  } else if (/^[a-z]+$/.test(c) && base) {
    // одно слово. Формы строим, только если место действительно глагольное:
    // перед пропуском есть подлежащее (местоимение / слово), а не начало предложения.
    const finite = !!subjWord && !/^(the|a|an|to|very|so|too|and|but|or|of|for|with|at|in|on)$/.test(subjWord);
    const clause = /\b(if|when|after|before|as soon as|until|unless|once|as long as|in case)\b[^,.;]*$/.test(before);
    if (c === third(base) && c !== base) {
      add(base, ...badThird(base));
      if (clause) add(`will ${base}`);
      else if (finite && !ADJ_VERB.has(base)) add(`is ${base}`);
    } else if (c === base && finite) {
      add(third(base));
      if (clause) add(`will ${base}`);
      else { const be = SUBJ_BE[subjWord]; if (be && !ADJ_VERB.has(base) && !/(can|could|will|would|should|must|might|may|to|do|does|did|don't|doesn't|didn't|let|make|help)$/.test(before.trim())) add(`${be} ${base}`); else if (!/(can|could|will|would|should|must|might|may|to|do|does|did|don't|doesn't|didn't|let|make|help)$/.test(before.trim())) add(ing(base)); }
    } else if (c === past(base) && c !== base) {
      // Present Perfect и Present Simple против Past Simple — выбор времени, а не формы
      if (finite && pp(base)) { const s3 = /^(he|she|it)$/.test(subjWord) || (/^[a-z]+$/.test(subjWord) && !/^(i|you|we|they)$/.test(subjWord) && !/s$/.test(subjWord)); addT(`${s3 ? "has" : "have"} ${pp(base)}`, s3 ? third(base) : base); }
      add(...badPast(base));
      if (finite && !NO_REG.has(base) && c !== "did") add(`did ${c}`); // did went / did moved — заведомо неграмматично
      if (finite && !ADJ_VERB.has(base) && !NO_REG.has(base)) add(`${SUBJ_BE[subjWord] ? (/^(i|he|she|it)$/.test(subjWord) ? "was" : "were") : /[^s]s$/.test(subjWord) ? "were" : "was"} ${base}`);
      // «I stolen», «he done», «we eaten»: третья форма вместо второй — частая ошибка
      if (finite && pp(base) !== c && pp(base) !== base) add(pp(base));
    } else if (c === ing(base) && finite) { add(...badIng(base)); const gov = (before.match(/([a-z]+)\s*$/) || [])[1] || ""; if (!BOTH_GER_INF.has(gov)) add(`to ${base}`); }
    else if (c === pp(base) && c !== past(base)) add(...badPP(base));
  } else if ((m = c.match(/^to ([a-z]+)$/)) && base === m[1]) {
    const gov = (before.match(/([a-z]+)\s*$/) || [])[1] || "";
    if (!BOTH_GER_INF.has(gov)) add(ing(m[1]));
    add(`to ${third(m[1])}`, `to ${past(m[1])}`);
  }
  if (HARD) for (const x of realTraps(c, base, ctx.before || "")) add(x);
  // «The whole team has become / have become»: с собирательным подлежащим оба согласования допустимы (британский вариант)
  if (HARD && /\b(team|staff|family|government|company|committee|audience|crew|management|board|council|jury)\s*$/.test(before.trim().replace(/\s+(always|usually|often|never|already|just|still|also|really|finally)$/, ""))) {
    const agr = (x) => ` ${x.toLowerCase()} `.replace(/ has /g, " have ").replace(/ hasn't /g, " haven't ").replace(/ is /g, " are ").replace(/ isn't /g, " aren't ").replace(/ was /g, " were ").replace(/ wasn't /g, " weren't ").replace(/ does /g, " do ").replace(/ doesn't /g, " don't ").trim();
    const b3 = base ? third(base) : "";
    for (let i = out.length - 1; i >= 0; i--) if (agr(out[i]) === agr(c) || (base && ((out[i].toLowerCase() === base && c === b3) || (out[i].toLowerCase() === b3 && c === base)))) out.splice(i, 1);
  }
  // «was made», «is built» — грамматичный пассив, не может быть ошибкой при АКТИВНОМ ответе.
  // Когда ответ сам пассив, пассив другого времени — честная ловушка: выбор решает контекст
  // (since → has been kept, а не was kept), и ответ в ключе один (Маргарита, 18.12)
  const PART = (w) => BASE_BY_FORM.has(w) || /ed$/.test(w);
  const corrPassive = (() => { const mm = c.match(/^(am|is|are|was|were|has been|have been|had been|will be)( not|n't)? ([a-z]+)$/); return !!(mm && PART(mm[3])); })();
  if (corrPassive && hasTimeMarker) return out;
  return out.filter((x) => {
    const mm = x.toLowerCase().match(/^(am|is|are|was|were|be|been|being|has been|have been|had been|will be)( not|n't)? ([a-z]+)$/);
    return !(mm && PART(mm[3]));
  });
}

// ---------- прилагательные: степени сравнения ----------
const ADJ_IRREG = { good: ["better", "the best"], bad: ["worse", "the worst"], far: ["further", "the furthest"], little: ["less", "the least"], much: ["more", "the most"], many: ["more", "the most"] };
export function adjDistractors(correct, hintWord) {
  const c = correct.toLowerCase().trim();
  const a = (hintWord || "").toLowerCase();
  const out = [];
  const add = (...xs) => { for (const x of xs) if (x && x !== c && !out.includes(x)) out.push(x); };
  if (!a || !/^[a-z]+$/.test(a)) return out;
  if (ADJ_IRREG[a]) { const [cmp, sup] = ADJ_IRREG[a]; if (c === cmp) add(`more ${a}`, `${a}er`, `more ${cmp}`); else if (c === sup) add(`the most ${a}`, `the ${a}est`, `the most ${sup.replace("the ", "")}`); return out; }
  const er = /e$/.test(a) ? a + "r" : a + "er"; const est = /e$/.test(a) ? a + "st" : a + "est";
  const own = (w) => w === er || w === est || /^[a-z]+(ier|iest|er|est)$/.test(w) && w.startsWith(a.replace(/y$/, "").slice(0, Math.max(2, a.length - 2)));
  if (c === `more ${a}`) add(er, `more ${er}`);
  else if (c === `the most ${a}`) add(`the ${est}`, `the most ${est}`);
  else if (/^[a-z]+$/.test(c) && /er$/.test(c) && own(c)) add(`more ${a}`, `more ${c}`);
  else if (/^the [a-z]+est$/.test(c) && own(c.replace("the ", ""))) add(`the most ${a}`, `the most ${c.replace("the ", "")}`);
  return out;
}

// ---------- плитки для «собери из слов» ----------
const TRAP_PAIRS = [["doesn't", "don't"], ["does", "do"], ["is", "are"], ["am", "is"], ["was", "were"], ["has", "have"], ["this", "these"], ["that", "those"], ["much", "many"], ["isn't", "aren't"], ["wasn't", "weren't"], ["hasn't", "haven't"]];
export function tokenize(sentence) {
  const s = String(sentence || "").replace(/\s+/g, " ").trim();
  const m = s.match(/^(.*?)([.!?…]+)?$/);
  const body = m[1]; const end = m[2] || "";
  // отдельное тире (реплики диалога «— So do I.») плиткой не делаем
  return { tokens: body.split(" ").filter((t) => t && !/^[—–]$/.test(t)), end };
}
// ловушки для пропуска — только по словам самого пропуска (in → on/at, for → since …)
const GAP_SETS = [["in", "on", "at"], ["for", "since"], ["some", "any"], ["few", "little"], ["much", "many"], ["who", "which"], ["since", "for"]];
export function gapTraps(tiles) {
  const low = tiles.map((t) => t.toLowerCase().replace(/[,;:]$/, ""));
  const out = trapsFor(tiles);
  if (low.length <= 2) for (const g of GAP_SETS) for (const w of low) if (g.includes(w)) for (const x of g) if (x !== w && !low.includes(x)) out.push(tiles[0] === tiles[0].toLowerCase() ? x : x[0].toUpperCase() + x.slice(1));
  return [...new Set(out)];
}
export function trapsFor(tokens) {
  const low = tokens.map((t) => t.toLowerCase().replace(/[,;:]$/, ""));
  const set = new Set(low);
  const traps = [];
  for (const [a, b] of TRAP_PAIRS) {
    if (set.has(a) && !set.has(b)) traps.push(b);
    else if (set.has(b) && !set.has(a)) traps.push(a);
  }
  // глагол в 3 лице ↔ базовая форма: works → work (только если base тоже не встречается)
  for (const w of low) {
    for (const [b, [p2]] of Object.entries(IRREG)) {
      if (w === p2 && !DUAL.has(b) && !NO_REG.has(b) && !set.has(regPast(b)) && regPast(b) !== p2) { traps.push(regPast(b)); break; }
    }
  }
  return [...new Set(traps)].filter((t) => !set.has(t)).slice(0, 2);
}

// ---------- классификация пункта ----------
const TRANSLATE_RX = /перев/i;
// открытые задания: ответ у каждого свой, в ключе — пример
const OPEN_RX = /творческ|о себе|о своей|о своем|своими словами|о желаниях|ответь на вопрос|о детстве|о путешеств|расскажи|опиши свою|напиши \d|свой пример|придумай/i;
const ERROR_RX = /ошибк|исправ/i;
const CONTRAST_RX = /\bvs\b|\bили\b|\bor\b|сравни|разниц/i;
function isSentence(s) {
  const t = String(s || "").trim();
  if (!t || /[а-яё]/i.test(t) || /\s\/\s/.test(t) || /…|\.\.\./.test(t)) return false;
  const w = t.split(/\s+/); return w.length >= 3 && w.length <= 18;
}

function fillBlanks(qHtml, parts) {
  let i = 0;
  const words = (h) => htmlToText(h).toLowerCase().replace(/[.,!?;:]/g, " ").split(/\s+/).filter(Boolean);
  let html = String(qHtml).replace(BLANK_RX, (all, off, str) => {
    if (parts[i++] == null) return "…";
    // ключ повторяет слова вокруг пропуска («There is no juice left» для «There is … juice left») — убираем повтор
    let pw = String(parts[i - 1]).split(/\s+/).filter(Boolean);
    const before = words(str.slice(0, off)); const after = words(str.slice(off + all.length).split(BLANK_RX)[0]);
    const lw = (w) => w.toLowerCase().replace(/[.,!?;:]/g, "");
    for (let k = Math.min(before.length, pw.length - 1); k >= 1; k--) if (pw.slice(0, k).map(lw).join(" ") === before.slice(-k).join(" ")) { pw = pw.slice(k); break; }
    for (let k = Math.min(after.length, pw.length - 1); k >= 1; k--) if (pw.slice(-k).map(lw).join(" ") === after.slice(0, k).join(" ")) { pw = pw.slice(0, -k); break; }
    parts[i - 1] = pw.join(" ");
    return `\u0001${parts[i - 1]}\u0002`;
  });
  let t = htmlToText(html);
  // убираем подсказку в скобках сразу после заполненного места и пометки в скобках по-русски
  t = t.replace(/\u0002\s*\([^()]*\)/g, "\u0002").replace(/\s*\((?=[^)]*[а-яё])[^()]*\)\s*/gi, " ");
  t = t.replace(/[\u0001\u0002]/g, "").replace(/\s+/g, " ").replace(/\s+([.,!?])/g, "$1").trim();
  t = t.replace(/(\w)\s+'(ve|s|m|re|ll|d|t)\b/gi, "$1'$2");
  t = t.replace(/\s+[—–-]\s+(?=[^—–-]*[а-яё]).*$/i, "").trim();
  if (/[а-яё]/i.test(t)) return null;
  if (parts.some((p) => /^[—–-]/.test(String(p).trim()))) return null;
  if (/\b(\w+)\s+\1\b/i.test(t) && !/\b(\w+)\s+\1\b/i.test(htmlToText(qHtml))) return null;
  return i === parts.length ? t : null;
}

// Один пункт → задание
// ---------- артикли: пропуски a / an / the / без артикля ----------
const ART_SHOW = (x) => (x === "—" ? "без артикля" : x);
const indefFor = (w) => (/^[aeiou]/i.test(w || "") ? "an" : "a");
function articleFlips(x, next) { const ind = indefFor(next); return x === "a" || x === "an" ? ["the", "—"] : x === "the" ? [ind, "—"] : ["the", ind]; }
function articleSetOf(ctx) {
  const t = String(ctx || "").toLowerCase().replace(/ё/g, "е");
  const hasA = /\ba\s*(?:\/|или|,)\s*an\b/.test(t); const hasThe = /\bthe\b/.test(t); const hasZero = /—|без артикля|прочерк|оставь пустым|или нет/.test(t);
  if (hasA && !hasThe && !hasZero) return ["a", "an"];
  if (hasA && hasThe && !hasZero) return ["a", "an", "the"];
  if (hasA && hasZero && !hasThe) return ["a", "an", "—"];
  if (hasThe && !hasA && (hasZero || /нужен ли/.test(t))) return ["the", "—"];
  return null;
}
export function articleChoice(qText, key, blanks, ctx) {
  const segs = qText.split(/…|\.{3}|_{2,}/);
  if (segs.length !== blanks + 1) return null;
  // «... (be) in Turkish» — после пропуска подсказка-слово: это форма слова, не артикль (ответ врал: «без артикля» вместо to be)
  if (segs.slice(1).some((x) => /^\s*\(\s*[A-Za-z]/.test(x))) return null;
  const keyText = (key.full || key.text || "").replace(/\s*\([^()]*\)/g, " ").replace(/[“”"]/g, "").replace(/\s+/g, " ").trim();
  const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const word = (s, last) => { const ws = (s.match(/[A-Za-z'’]+/g) || []); return last ? ws[ws.length - 1] || "" : ws[0] || ""; };
  const fills = []; const nexts = []; let pos = 0;
  for (let g = 0; g < blanks; g++) {
    const prev = word(segs[g], true); const next = word(segs[g + 1], false);
    if (!next) return null;
    let m = null; let strong = false;
    // между предыдущим словом и артиклем может стоять точка: «a new car. The car…»
    const rxs = [prev ? new RegExp(`\\b${esc(prev)}[\\s.,;:!?]+(?:(a|an|the)\\s+|([—–-])\\s*)?${esc(next)}\\b`, "i") : null, new RegExp(`(?:^|[\\s—–-])(?:(a|an|the)\\s+|([—–-])\\s*)?${esc(next)}\\b`, "i")];
    for (let r = 0; r < rxs.length; r++) {
      const rx = rxs[r]; if (!rx) continue; const sub = keyText.slice(pos); const mm = sub.match(rx);
      if (mm) { m = mm; strong = r === 0 || !!mm[1] || !!mm[2] || (pos === 0 && mm.index === 0 && !segs[0].trim()); pos += mm.index + mm[0].length; break; }
    }
    // артикля не нашли и опереться не на что (нет соседнего слова в ключе, нет прочерка) — не гадаем:
    // иначе «… car is very fast» при ключе «The car…» превращалось в «без артикля»
    if (m && !m[1] && !strong && !/без артикля|нулев|не нужен|no article|zero/i.test(key.text || "") && !/^[—–-]/.test(String(key.main || "").trim())) return null;
    if (!m) { if (blanks === 1 && /^(a|an|the)$/i.test((key.main || "").trim())) { fills.push(key.main.trim()); nexts.push(next); break; } return null; }
    fills.push(m[1] ? (g === 0 && !segs[0].trim() ? m[1] : m[1].toLowerCase()) : "—"); nexts.push(next);
  }
  if (!fills.some((f) => f !== "—") && blanks === 1 && !/[—–-]/.test(keyText) && !/без артикля|нулев|не нужен/i.test(key.text || "")) return null;
  const sentence = /[.!?]\s*$/.test(qText.replace(/\s*\([^()]*\)\s*$/, ""));
  const cap = (x, g) => (g === 0 && !segs[0].trim() && sentence && x !== "—" ? x[0].toUpperCase() + x.slice(1) : x);
  const show = (arr) => arr.map((x, g) => ART_SHOW(cap(x.toLowerCase() === x ? x : x.toLowerCase(), g))).join(" … ");
  const correct = fills.map((f) => f.toLowerCase());
  // какие артикли тренирует упражнение: «A или AN?», «the или —», «a / an / —» — варианты только из этого набора
  const set = articleSetOf(ctx);
  if (set && correct.some((c) => !set.includes(c))) return null;
  const flips = (x, next) => {
    if (!set) return articleFlips(x, next);
    const alt = set.filter((y) => y !== x);
    // a ↔ an — главный контраст, потом the, потом без артикля
    return alt.sort((p, q) => rank(x, p) - rank(x, q)).slice(0, 2);
  };
  const rank = (x, y) => ((x === "a" && y === "an") || (x === "an" && y === "a") ? 0 : y === "the" ? 1 : y === "—" ? 2 : 3);
  const opts = [correct];
  if (blanks === 1) for (const f of flips(correct[0], nexts[0])) opts.push([f]);
  else { const a = correct.slice(); a[0] = flips(a[0], nexts[0])[0]; opts.push(a); const b = correct.slice(); const L = blanks - 1; b[L] = flips(b[L], nexts[L])[0]; opts.push(b); }
  const out = []; for (const o of opts) { const t = show(o); if (!out.includes(t)) out.push(t); }
  return out.length >= 2 ? { options: out } : null;
}

// Вырезать ответы пропусков из целого ключа: «Je ... (aimer) lire.» + «J'aime lire.» → ["J'aime"].
// Сегменты задания между пропусками ищутся в ключе по порядку; элизия (je → j', ne → n', le → l') учитывается:
// тогда стянутое слово уходит в ответ пропуска.
export function alignGaps(qText, whole) {
  const q = String(qText || "").replace(/\s*\([^()]*\)/g, " ").replace(/\s+/g, " ").trim();
  const segs = q.split(/<code>\s*_{2,}\s*<\/code>|_{2,}|\.{3}|…/).map((x) => x.replace(/\s+/g, " "));
  if (segs.length < 2) return null;
  const k = String(whole).replace(/\s+/g, " ");
  const lower = (x) => x.toLowerCase();
  const out = []; let pos = 0; let start = null;
  for (let g = 0; g < segs.length - 1; g++) {
    // левая граница: конец предыдущего сегмента в ключе
    let left = segs[g].trim();
    if (start !== null) { /* соседние пропуски слились в один ответ */ }
    else if (g === 0) {
      if (!left) start = 0;
      else {
        const idx = lower(k).indexOf(lower(left), pos);
        if (idx === pos || (idx >= 0 && !k.slice(pos, idx).trim())) start = idx + left.length;
        else {
          // элизия: «Je» → «J'», «ne» → «n'»
          const m = left.match(/^(.*?)([A-Za-zÀ-ÿ]+)[eaEA]$/);
          const el = m ? m[1] + m[2] + "'" : null;
          const j = el ? lower(k).indexOf(lower(el), pos) : -1;
          if (j < 0 || k.slice(pos, j).trim()) return null;
          start = j; // стянутое слово входит в ответ
        }
      }
    } else start = pos;
    const right = segs[g + 1].trim().replace(/^[.!?,;:]+$/, "");
    let end;
    if (!right && g < segs.length - 2) continue; // между пропусками только подсказка — считаем их одним ответом
    if (!right) end = k.length;
    else {
      const rw = right.split(" ")[0].replace(/[.,!?;:]+$/, "");
      // ищем начало правого сегмента после start; слово должно стоять целиком
      const rx = new RegExp("(^|[\\s'’])" + rw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?=$|[\\s.,!?;:'’])", "i");
      const sub = k.slice(start); const mm = sub.match(rx);
      if (!mm) return null;
      end = start + mm.index + (mm[1] ? mm[1].length : 0);
      // правый сегмент с элизией в ключе («... (le / la) lecture» — ок; «ne ... pas» — pas ищется как есть)
    }
    const ans = k.slice(start, end).trim().replace(/[.!?]+$/, "");
    if (!ans || /…|\.{3}/.test(ans) || ans.split(" ").length > 6) return null;
    out.push(ans); start = null;
    // следующий поиск — после правого сегмента
    if (right) {
      const rl = right.replace(/[.!?]+$/, "");
      const idx = lower(k).indexOf(lower(rl), end);
      pos = idx >= 0 ? idx + rl.length : end;
      if (idx < 0 && g < segs.length - 2) {
        const m = rl.match(/^(.*?)([A-Za-zÀ-ÿ]+)[eaEA]$/); const el = m ? m[1] + m[2] + "'" : null;
        const j = el ? lower(k).indexOf(lower(el), end) : -1;
        if (j < 0) return null; pos = j + m[1].length; // стянутое слово (je → j') уходит в следующий пропуск
      }
    }
  }
  return out;
}
// Французский глагол из подсказки «(aimer)», «(aimer, отрицание)»: неверные формы — другие окончания,
// снятая элизия (j'aime → je aime), pas перед глаголом.
const FR_IRREG = { "être": ["suis", "es", "est", "sommes", "êtes", "sont"], avoir: ["ai", "as", "a", "avons", "avez", "ont"], aller: ["vais", "vas", "va", "allons", "allez", "vont"], faire: ["fais", "fais", "fait", "faisons", "faites", "font"] };
const FR_END = { er: ["e", "es", "e", "ons", "ez", "ent"], ir: ["is", "is", "it", "issons", "issez", "issent"], re: ["s", "s", "", "ons", "ez", "ent"] };
export function frVerbDistractors(ans, hint, qText) {
  const hw = hint && hint.words ? hint.words.map((w) => w.replace(/[,;:]+$/, "")).find((w) => /^[a-zà-ÿ]+(er|ir|re)$/.test(w)) : null;
  if (!hw || !/[A-Za-zÀ-ÿ]/.test(ans) || /[а-яё]/i.test(ans)) return [];
  if (FR_IRREG[hw]) {
    // être / avoir: другие формы того же глагола, элизия ne → n' по первой букве формы
    const forms = [...new Set(FR_IRREG[hw])];
    const cur = forms.find((f) => new RegExp("(^|[\\s'’])" + f + "(?=$|[\\s.,!?;:])", "i").test(ans));
    if (!cur) return [];
    const out = [];
    for (const f of forms) {
      if (f === cur || out.length >= 3) continue;
      let w = ans.replace(new RegExp("(^|[\\s'’])" + cur + "(?=$|[\\s.,!?;:])", "i"), (x, a) => a + f);
      w = w.replace(/(^|\s)ne\s+(?=[aeiouéèêh])/i, "$1n'").replace(/(^|\s)n['’](?=[^aeiouéèêh])/i, "$1ne ");
      if (w.toLowerCase() !== ans.toLowerCase()) out.push(w);
    }
    if (/(^|\s)n['’]/i.test(ans) && out.length < 3) out.push(ans.replace(/(^|\s)n['’]/i, "$1ne "));
    return [...new Set(out)];
  }
  const type = hw.slice(-2); const stem = hw.slice(0, -2);
  const ends = FR_END[type]; if (!ends) return [];
  // найти в ответе форму глагола с этой основой (акценты не сравниваем: préférer → préfère)
  const deacc = (x) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  let m = null;
  for (const w of ans.matchAll(/(^|[\s'’])([A-Za-zÀ-ÿ]+)/g)) {
    const word = w[2];
    if (deacc(word).startsWith(deacc(stem)) && word.length >= stem.length) { m = { index: w.index, 1: w[1], 2: word.slice(0, stem.length), 3: word.slice(stem.length), 0: w[0] }; break; }
  }
  if (!m) return [];
  const cur = m[3].toLowerCase();
  if (!ends.includes(cur) && !(type === "er" && /^(é|è)/.test(cur))) return [];
  const out = [];
  const swap = (e) => ans.slice(0, m.index + m[1].length) + m[2] + e + ans.slice(m.index + m[0].length);
  for (const e of ["es", "ent", "e", "ons", "ez", "is", "it", "s", ""]) if (ends.includes(e) && e !== cur && out.length < 2) out.push(swap(e));
  // элизия: j'aime → je aime, n'aime → ne aime
  if (/(^|\s)(j|n|l|qu|d|m|t|s|c)['’]/i.test(ans)) out.push(ans.replace(/(^|\s)(j|n|l|qu|d|m|t|s|c)['’]/i, (x, a, b) => a + b + "e "));
  // отрицание: pas перед глаголом
  if (/\bpas\b/.test(ans)) { const w = ans.replace(/\s*\bpas\b/, "").replace(/(^|\s)(ne|n['’])\s*/i, "$1$2 pas "); if (w !== ans) out.push(w.replace(/\s+/g, " ").trim()); }
  return [...new Set(out)].filter((w) => w.toLowerCase() !== ans.toLowerCase());
}

// Чтение слова русскими буквами из ключа «не читается конечная p; тро» → варианты «тро / троп / трю»
const LAT_RU = { p: "п", t: "т", s: "с", d: "д", x: "кс", z: "з", e: "э", h: "х", g: "г", r: "р", l: "л", n: "н", m: "м", c: "к", b: "б", k: "к", f: "ф", v: "в" };
const RU_SWAP = [["ё", "ю"], ["ю", "у"], ["у", "ю"], ["о", "а"], ["э", "е"], ["а", "о"], ["и", "ы"], ["е", "э"]];
export function readingChoice(word, keyText) {
  const segs = keyText.split(/;/).map((x) => x.trim());
  // чтение — сегмент из 1–3 русских слов (пояснение после запятой отбрасываем)
  let reading = null, note = [];
  // чтение — короткий сегмент (1–2 слова без «не», «ничего» и т.п.), обычно последний
  const isReading = (x) => /^[а-яё' -]{2,20}$/i.test(x) && x.split(/\s+/).length <= 2 && !/^(не|ничего|нет|да)\b|\b(не|это|и|но)\b/i.test(x);
  let ri = -1;
  segs.forEach((sg, i) => { if (isReading(sg.split(/,/)[0].trim())) ri = i; });
  segs.forEach((sg, i) => {
    const first = sg.split(/,/)[0].trim();
    if (i === ri) { reading = first; const rest = sg.slice(first.length).replace(/^\s*,\s*/, "").trim(); if (rest) note.push(rest); }
    else note.push(sg);
  });
  if (!reading) return null;
  const expl = note.join("; ");
  const wrongs = [];
  // Маргарита (08.12): пара «ю/у» — обязательная ловушка: u читается «ю» (plus — плю), ou — «у» (nous — ну)
  if (/ю/.test(reading)) wrongs.push(reading.replace("ю", "у"));
  else if (/ou/i.test(word) && /у/.test(reading)) wrongs.push(reading.replace("у", "ю"));
  // немые буквы из пояснения: «не читается конечная p», «не читается h в начале и конечная e»
  const silent = [...expl.matchAll(/(?:не читается|не читаются|молчит|молчат|не произносится)\s+([^;.,]*)/gi)].flatMap((m) => [...m[1].matchAll(/(?:^|[\s,])([a-z])(?=$|[\s,.])/g)].map((x) => x[1]));
  for (const l of silent) {
    const ru = LAT_RU[l]; if (!ru) continue;
    const w = l === "h" || /в начале/.test(expl) && word.toLowerCase().startsWith(l) ? ru + reading : reading + ru;
    if (w !== reading && !wrongs.includes(w)) wrongs.push(w);
  }
  if (!silent.length) for (const w of readingWrongs(word, reading)) if (!wrongs.includes(w)) wrongs.push(w);
  for (const [a, b] of RU_SWAP) { if (wrongs.length >= 3) break; if (reading.includes(a)) { const w = reading.replace(a, b); if (w !== reading && !wrongs.includes(w)) wrongs.push(w); } }
  if (!wrongs.length) return null;
  return { options: [reading, ...wrongs.slice(0, 3)], note: expl };
}

// Неверные чтения ТОГО ЖЕ слова (не чужих слов): немая буква «прочитана» (pris → прис), конечная e (porte → портэ),
// h (harpe → харп), буквосочетания прочитаны по-английски/по буквам (chat → чат, oiseau → оисо, qui → кви)
export function readingWrongs(word, reading) {
  const w = String(word || "").toLowerCase().replace(/[^a-zà-ÿ'’-]/g, "");
  const r = String(reading || "").trim();
  if (!w || !/^[а-яё~' -]+$/i.test(r)) return [];
  const out = []; const add = (x) => { if (x && x !== r && !out.includes(x)) out.push(x); };
  // обязательная пара «ю/у» (Маргарита, 08.12)
  if (/u/.test(w) && r.includes("ю")) add(r.replace("ю", "у"));
  else if (/ou/.test(w) && r.includes("у")) add(r.replace("у", "ю"));
  const last = w.slice(-1);
  if (/[tdsxzpgrnmlcbfk]/.test(last) && LAT_RU[last] && !r.endsWith(LAT_RU[last])) add(r.replace(/~$/, "") + LAT_RU[last]);
  if (/[^é]e$/.test(w)) add(r + "э");
  if (/^h/.test(w) && !/^х/.test(r)) add("х" + r);
  const SUB = [[/ch/, "ш", "ч"], [/qu/, "к", "кв"], [/gn/, "нь", "гн"], [/ill|il\b/, "й", "ль"], [/oi/, "уа", "ои"], [/ou/, "у", "оу"], [/eau|au/, "о", "ау"], [/eu|oeu/, "ё", "эу"], [/ai|ei/, "э", "аи"], [/ui/, "уи", "ю"], [/ph/, "ф", "пх"], [/u/, "ю", "у"], [/~/, "~", "н"]];
  for (const [rx, ok, bad] of SUB) { if (out.length >= 3) break; if (rx.test(w) && r.includes(ok)) add(r.replace(ok, bad)); }
  for (const [a, b] of RU_SWAP) { if (out.length >= 3) break; if (r.includes(a)) add(r.replace(a, b)); }
  return out.slice(0, 3);
}

function gapSteps(base, qText, gaps, whole, okAlt) {
  const isGap = (p) => /^(…|\.{3}|_{2,})$/.test(p);
  const parts = String(qText).split(/(…|\.{3}|_{2,})/);
  const gi = []; parts.forEach((p, i) => { if (isGap(p)) gi.push(i); });
  const hintAfter = (i) => { const m = String(parts[i + 1] || "").match(/^\s*\(([^()]*)\)/); return m ? m[1] : ""; };
  // alignGaps склеивает пропуски, между которыми только подсказка («... (avoir) ... (de / d')») — разбиваем обратно
  // по вариантам в скобках у следующих пропусков: «n'ai pas de» → «n'ai pas» + «de»
  if (gi.length !== gaps.length) {
    const runs = []; let cur = [gi[0]];
    for (let j = 1; j < gi.length; j++) { const between = parts.slice(gi[j - 1] + 1, gi[j]).join("").replace(/\([^()]*\)/g, "").trim(); if (between) { runs.push(cur); cur = [gi[j]]; } else cur.push(gi[j]); }
    runs.push(cur);
    if (runs.length !== gaps.length) return null;
    const split = [];
    for (let r = 0; r < runs.length; r++) {
      let rest = gaps[r].trim(); const tail = [];
      for (let j = runs[r].length - 1; j >= 1; j--) {
        const opts = hintAfter(runs[r][j]).split(/\s*\/\s*/).map((x) => x.trim()).filter((x) => x && !/[а-яё]/i.test(x));
        const o = opts.find((x) => (/['’]$/.test(x) ? rest.toLowerCase().endsWith(" " + x.toLowerCase()) || rest.toLowerCase().endsWith(x.toLowerCase()) : new RegExp("(^|\\s)" + x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$", "i").test(rest)));
        if (!o) return null;
        tail.unshift(rest.slice(rest.length - o.length)); rest = rest.slice(0, rest.length - o.length).trim();
        if (!rest) return null;
      }
      split.push(rest, ...tail);
    }
    gaps = split;
  }
  if (gi.length !== gaps.length) return null;
  const out = [];
  for (let k = 0; k < gaps.length; k++) {
    const ans = gaps[k];
    const h = hintAfter(gi[k]);
    let options = null, correct = 0, typedStep = false;
    const grp = h.includes("/") ? h.split(/\s*\/\s*/).map((x) => x.trim()).filter(Boolean) : [];
    const ci = grp.findIndex((o) => norm(o) === norm(ans));
    if (grp.length >= 2 && grp.length <= 5 && ci >= 0) { options = grp; correct = ci; }
    else {
      const hint = parseHint(`x … (${h})`);
      let wrongs = frVerbDistractors(ans, hint, qText);
      if (wrongs.length < 2 && /^[A-Za-z' ]+$/.test(ans) && hint && hint.verb) {
        const before = parts.slice(0, gi[k]).filter((p) => !isGap(p)).join(" ").replace(/\([^()]*\)/g, " ");
        wrongs = wrongs.concat(verbDistractors(ans, { hint, before, sentence: qText }));
      }
      const hardVerb = HARD && hint && hint.verb && /^[a-z]+$/.test(hint.verb) && /^[A-Za-z' ]+$/.test(ans);
      if (wrongs.length < 2 && !hardVerb) wrongs = wrongs.concat(hintDistractors(ans, hint && hint.raw ? hint : null, { ok: [ans], arrow: false }));
      // «He ... (can) make»: у модального нет -s и нет связки — «cans», «is can»
      if (/^[A-Z]/.test(ans)) wrongs = wrongs.map((w) => w.charAt(0).toUpperCase() + w.slice(1));
      // must go → have to go тоже верно: замену модального на близкий по смыслу неверной не считаем
      const modEq = (w) => [["must", "have to", "should", "need to"], ["can", "could", "be able to"]].some((g) => g.some((x) => new RegExp("(^|\\s)" + x + "(\\s|$)", "i").test(ans) && g.some((y) => y !== x && norm(ans.replace(new RegExp("(^|\\s)" + x + "(?=\\s|$)", "i"), "$1" + y)) === norm(w))));
      wrongs = [...new Set(wrongs)].filter((w) => norm(w) !== norm(ans) && !(okAlt || []).includes(norm(w)) && !modEq(w)).slice(0, 3);
      // «She … (read) while he … (watch)»: голая форма (read / watched) без вспомогательного перед пропуском может оказаться
      // тоже верной (другое время) — такие неверными не даем
      if (hint && hint.verb && /^[a-z]+$/.test(hint.verb)) {
        const v = hint.verb.toLowerCase();
        const prevText = parts.slice(0, gi[k]).filter((p) => !isGap(p)).join(" ").replace(/\([^()]*\)/g, " ").trim().toLowerCase();
        const auxBefore = /(\b(am|is|are|was|were|be|been|have|has|had|will|would|can|could|must|should|may|might|do|does|did|to)|'(ve|s|re|m|d|ll))$/.test(prevText) || /n't$/.test(prevText);
        if (!auxBefore && /\s/.test(ans)) { const risky = (w) => [past(v), third(v), v].includes(w.toLowerCase()); wrongs = wrongs.filter((w) => !risky(w));
          if (!wrongs.length && !HARD) wrongs = [`been ${ing(v)}`, ing(v), pp(v) !== past(v) ? pp(v) : null].filter((w) => w && norm(w) !== norm(ans) && !risky(w) && !gaps.some((g) => norm(g) === norm(w))).slice(0, 2); }
      }
      // «I've … (paint) the door (готово)»: других неверных форм нет — формы того же глагола (контраст результат / процесс)
      if (!HARD && !wrongs.length && hint && hint.verb && /^[a-z]+$/.test(hint.verb) && /^[A-Za-z' ]+$/.test(ans)) {
        const v = hint.verb.toLowerCase();
        wrongs = [pp(v), `been ${ing(v)}`, ing(v), past(v), v].filter((w, i, arr) => arr.indexOf(w) === i && norm(w) !== norm(ans) && !(okAlt || []).includes(norm(w)) && !gaps.some((g) => norm(g) === norm(w))).slice(0, 3);
      }
      // трудный режим: у глагольного пропуска меньше двух честных ловушек — этот шаг ученик вписывает сам
      typedStep = !!(hardVerb && wrongs.length < 2 && ans.split(" ").length <= 4);
      if (!HARD && !wrongs.length && /^(can|must|should|may|might|could|will|would)$/i.test(ans) && hint && hint.verb && hint.verb.toLowerCase() === ans.toLowerCase()) wrongs.push(ans + "s", "is " + ans);
      if (!typedStep) { if (!wrongs.length) return null; options = [ans, ...wrongs]; }
    }
    // предложение: прошлые пропуски заполнены (их подсказка убрана), текущий открыт, следующие — «…»
    let q = "";
    for (let i = 0; i < parts.length; i++) {
      const j = gi.indexOf(i);
      if (j < 0) {
        let seg = parts[i];
        const prevGap = gi.indexOf(i - 1);
        if (prevGap >= 0 && prevGap < k) seg = seg.replace(/^\s*\([^()]*\)/, "");
        q += escHtml(seg);
      } else if (j < k) {
        // «Je» + «J'aime»: стянутое слово уже в ответе
        const a = gaps[j]; const m = q.match(/([A-Za-zÀ-ÿ]+)\s*$/);
        if (m && new RegExp("^" + m[1].slice(0, -1) + "['’]", "i").test(a)) q = q.slice(0, q.length - m[0].length);
        q += `<b>${escHtml(a)}</b>`;
      } else if (j === k) q += `<span class="gap">…</span>`;
      else q += "…";
    }
    if (typedStep) out.push({ ...base, id: `${base.id}:g${k}`, type: "type", answer: ans, accept: [ans], src: "typed", q: q.replace(/\s+/g, " ").trim(), full: whole, step: `${k + 1}/${gaps.length}` });
    else out.push({ ...base, id: `${base.id}:g${k}`, type: "choice", options, correct, src: "step", q: q.replace(/\s+/g, " ").trim(), full: whole, step: `${k + 1}/${gaps.length}` });
  }
  return out;
}

// Ключ — исправленный кусок без указания, что заменить («She grumbles», «and I will leave the car at the airport»):
// ищем в исходном предложении отрезок, больше всего похожий на ключ, и заменяем его
const lwFirst = (t) => String(t).trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z']/g, "");
function windowSplice(orig, right) {
  const lw = (w) => w.toLowerCase().replace(/^[^a-z0-9'’]+|[^a-z0-9'’]+$/g, "");
  // grumble ~ grumbles, fly ~ flying: одно слово в другой форме
  const sim = (x, y) => x === y || (x.length >= 4 && y.length >= 4 && x.slice(0, 4) === y.slice(0, 4) && Math.abs(x.length - y.length) <= 3);
  const ow = orig.split(/\s+/).filter(Boolean); const rw = right.replace(/[.!?]+$/, "").split(/\s+/).filter(Boolean);
  if (rw.length < 1 || !ow.length) return null;
  const rset = rw.map(lw);
  const cands = [];
  for (let n = Math.max(1, rw.length - 2); n <= Math.min(ow.length, rw.length + 2); n++) for (let a = 0; a + n <= ow.length; a++) {
    // совпадение считаем по порядку слов (наибольшая общая подпоследовательность), а не мешком слов
    const win = ow.slice(a, a + n).map(lw);
    const L = Array.from({ length: win.length + 1 }, () => new Array(rset.length + 1).fill(0));
    for (let x = 1; x <= win.length; x++) for (let y = 1; y <= rset.length; y++) L[x][y] = sim(win[x - 1], rset[y - 1]) ? L[x - 1][y - 1] + 1 : Math.max(L[x - 1][y], L[x][y - 1]);
    const common = L[win.length][rset.length];
    const edge = (sim(win[0], rset[0]) ? 0.5 : 0) + (sim(win[win.length - 1], rset[rset.length - 1]) ? 0.5 : 0);
    // замена слова на слово («good» → «well») почти бесплатна; лишние или недостающие слова — штраф;
    // отрезок, который кончается на запятой или в конце предложения, — естественная граница
    const extra = n - common, miss = rw.length - common;
    // лишнее слово на краю отрезка, когда этот край ключа совпал («…Barcelona, so» при «…Barcelona tomorrow»), — штраф
    const inR = (w) => rset.some((x) => sim(x, w));
    const inW = (w) => win.some((x) => sim(x, w));
    const edgePen = (!inR(win[win.length - 1]) && inW(rset[rset.length - 1]) ? 0.5 : 0) + (!inR(win[0]) && inW(rset[0]) ? 0.5 : 0);
    cands.push({ a, n, common, score: common + edge - edgePen - Math.abs(extra - miss) * 0.4 - Math.min(extra, miss) * 0.1 });
  }
  const minCommon = Math.max(1, Math.ceil(rw.length * 0.6));
  // ключ с заглавной буквы — задуман как начало предложения («One of my classmates offered» → «A classmate offered»):
  // сначала ищем отрезок от границы предложения; не нашелся — отпускаем (имя собственное в середине)
  let pool = cands;
  if (/^[A-Z]/.test(rw[0])) {
    const ss = cands.filter((c) => c.a === 0 || /[.!?]$/.test(ow[c.a - 1] || ""));
    if (ss.some((c) => c.common >= minCommon)) pool = ss;
  }
  pool.sort((x, y) => y.score - x.score);
  const best = pool[0];
  if (!best || best.common < minCommon) return null;
  // слово ключа стоит в исходном предложении вне отрезка («Don't put off it» → «put it off»): это перестановка,
  // а не замена куска — не угадываем, пусть ученик соберет ключ из слов
  const STOP = new Set(["a", "an", "the", "to", "of", "and", "but", "so", "in", "on", "at", "for", "i", "you", "he", "she", "it", "we", "they", "me", "him", "her", "us", "them", "my", "his", "our", "their", "your", "is", "are", "was", "were", "be", "have", "has", "had", "do", "does", "did", "will", "not"]);
  const outW = [...ow.slice(0, best.a), ...ow.slice(best.a + best.n)].map(lw);
  if (rset.some((r) => !STOP.has(r) && outW.some((w) => sim(w, r)))) return null;
  // неоднозначно: начало ключа («it was …») встречается и вне выбранного отрезка — не угадываем
  const outside = outW.join(" ");
  if (rset.length >= 2 && (" " + outside + " ").includes(" " + rset.slice(0, 2).join(" ") + " ")) return null;
  const last = ow[best.a + best.n - 1]; const punct = (last.match(/[,.;:!?]+$/) || [""])[0];
  let mid = rw.join(" "); if (best.a === 0 || /[.!?]$/.test(ow[best.a - 1])) mid = mid.charAt(0).toUpperCase() + mid.slice(1); else if (/^[A-Z][a-z]/.test(mid) && !/^I\b/.test(mid)) mid = mid.charAt(0).toLowerCase() + mid.slice(1);
  if (punct && !/[,.;:!?]$/.test(mid)) mid += punct;
  const out = [...ow.slice(0, best.a), mid, ...ow.slice(best.a + best.n)].join(" ");
  return /[.!?]$/.test(out) ? out : out + ".";
}
// «No, I haven't.» → чужие вспомогательные того же знака: «No, I don't.», «No, I didn't.», «No, I'm not.»
const SA_SWAP = { have: ["do", "am", "did"], has: ["does", "is", "did"], did: ["do", "have", "was"], do: ["am", "have", "did"], does: ["is", "has", "did"], am: ["do", "have", "was"], is: ["does", "has", "was"], are: ["do", "have", "were"], was: ["did", "am", "were"], were: ["did", "are", "was"], will: ["do", "am", "would"], must: ["do", "have", "should"], can: ["do", "am", "could"], could: ["did", "can", "was"], would: ["will", "do", "did"], should: ["do", "must", "will"] };
const SA_NEG = { do: "don't", does: "doesn't", did: "didn't", is: "isn't", are: "aren't", was: "wasn't", were: "weren't", have: "haven't", has: "hasn't", will: "won't", can: "can't", must: "mustn't", could: "couldn't", would: "wouldn't", should: "shouldn't" };
function shortAnswerChoice(yn, pr, aux) {
  let a = aux.toLowerCase(); let neg = false;
  if (/ not$/.test(a)) { neg = true; a = a.replace(/ not$/, ""); }
  else if (/n't$/.test(a)) { neg = true; a = Object.keys(SA_NEG).find((k) => SA_NEG[k] === a) || (a === "aren't" ? "are" : null); }
  if (!a || !SA_SWAP[a]) return null;
  const say = (x) => (!neg ? `${yn}, ${pr} ${x}.` : x === "am" ? `${yn}, I'm not.` : `${yn}, ${pr} ${SA_NEG[x]}.`);
  const right = `${yn}, ${pr} ${aux}.`;
  const opts = [right, ...SA_SWAP[a].filter((x) => x !== "am" || pr === "I").map(say)].filter((x, i, arr) => arr.indexOf(x) === i);
  return opts.length >= 3 ? opts.slice(0, 4) : null;
}
const escHtml = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export function buildDrill(ex, i, qHtml, aHtml, meta) {
  const id = `${meta.topicId}:${ex.n}:${i}`;
  const task = htmlToText(ex.title).replace(/\s*\{[^}]*\}\s*$/, "");
  // у страниц с сюжетными названиями («Телефоны в коробке…») инструкция — первой строкой вводной:
  // тип задания распознаем по названию ПЛЮС началу вводной, но ученику показываем только название
  const taskHints = task + " " + String((meta && meta.leadText) || "").slice(0, 200);
  const key = parseKey(aHtml);
  // чтение русскими буквами в квадратных скобках «[жё нэм па лир]» — показываем под заданием (кроме заданий на произношение, где чтение — ответ)
  let rd = "";
  { const m = String(qHtml || "").match(/\s*\\?\[([а-яё][^\]]{0,120})\\?\]\s*(?:<\/[^>]+>\s*)*$/i);
    if (m) { rd = m[1].trim(); qHtml = qHtml.replace(m[0], (x) => x.replace(/\s*\\?\[[^\]]*\\?\]/, "")); } }
  // перевод слова в пункте «robe (платье) — …»: показываем под словом, в разбор не пускаем
  let tr = "";
  { const m = String(qHtml || "").match(/^(\s*(?:<[^>]+>\s*)*[A-Za-zÀ-ÿ'’-]{1,30}(?:\s[A-Za-zÀ-ÿ'’-]{1,30}){0,2})\s*\(([а-яё][^()]{0,60})\)/i);
    if (m) { tr = m[2].trim(); qHtml = qHtml.replace(/\s*\([а-яё][^()]{0,60}\)/i, ""); }
    // перевод предложения в конце пункта: «Je ... (aimer) lire. (Я люблю читать.)» — только кириллица, два слова и больше
    else { const t = String(qHtml || "").match(/\s*\(([А-Яа-яЁё][^()]*[а-яё.!?])\)\s*(?:<\/[^>]+>\s*)*$/); if (t && !/[A-Za-z]/.test(t[1]) && (t[1].trim().split(/\s+/).length >= 2 || /[.!?]$/.test(t[1].trim()))) { tr = t[1].trim(); qHtml = qHtml.replace(t[0], (x) => x.replace(/\s*\([^()]*\)/, "")); } } }
  const qText = htmlToText(qHtml);
  // ключ «Moi, je préfère les livres. - пояснение по-русски»: ответ — часть без пояснения, пояснение — в подсказку после ошибки
  if (key.main && key.full && /[а-яё]/i.test(key.main) && !/[а-яё]/i.test(key.full) && key.main.toLowerCase().startsWith(key.full.toLowerCase())) {
    const rest = key.main.slice(key.full.length).replace(/^\s*[—–-]\s*/, "").trim();
    if (rest && !key.note) key.note = rest;
    key.main = key.full;
  }
  // «Найди и исправь ошибку» без ❌/✅: ключ «Верно.» или «исправленное предложение - пояснение по-русски»
  // из лида признак «исправь» берем только для ключей без стрелки: формат «X → Y» уже умеют другие ветки
  if ((ERROR_RX.test(task) || (ERROR_RX.test(taskHints) && !/→|->/.test(String(key.text || "")))) && !key.fix && !key.noError) {
    let kt = String(key.text || "").trim();
    const okM = kt.match(/^(верно|правильно|ошибки нет|без ошибок|correct|ok)(?:[.!]?$|[.!]?\s*[—–-]\s+|[.!]\s+)(.*)$/i);
    if (okM) { key.noError = true; key.note = okM[2] ? okM[2].replace(/^[—–-]\s*/, "").trim() : ""; }
    else {
      // «I rest every evening (также: I do rest every evening) - пояснение»: допустимый вариант — в alts
      for (const am of kt.matchAll(/\((?:также|или|тоже|и)[:\s]+([^()а-яё]+)\)/gi)) key.alts.push(am[1].trim());
      kt = kt.replace(/\s*\((?:также|или|тоже|и)[:\s]+[^()а-яё]+\)/gi, "");
      // «❌ → He climbed Kilimanjaro», «… (state verb)», «(V3)»: метки и короткие латинские пометки — не часть ответа
      kt = kt.replace(/^\s*❌?\s*(→|->)\s*/, "");
      { const lm = kt.match(/^(.*[A-Za-z].*?[.!?]?)\s*\(([A-Za-z0-9 -]{1,20})\)\s*\.?$/); if (lm && !/[а-яё]/i.test(lm[1])) { kt = lm[1].trim(); if (!key.note) key.note = lm[2].trim(); } }
      // «The results were … Nevertheless, we were pleased.»: пропущенное начало — берем кусок после «…»
      { const em = kt.match(/^[^а-яё]+?\s(?:…|\.{3})\s+([A-Z][^а-яё]*)$/); if (em) kt = em[1].trim(); }
      { const pm = kt.match(/^([^а-яё]*[A-Za-z][^а-яё()]*?)\s*\(([^()]*[а-яё][^()]*)\)\s*\.?$/i); if (pm) kt = `${pm[1].trim()} - ${pm[2].trim()}`; }
      const m = kt.match(/^(.*?[.!?])\s+[—–-]\s+(.*[а-яё].*)$/i) || kt.match(/^([^а-яё]*?[A-Za-z][^а-яё]*?)\s+[—–-]\s+(.*[а-яё].*)$/i) || (/^[A-ZÀ-Ý].*[.!?]$/.test(kt) && !/[а-яё]/i.test(kt) ? [null, kt, ""] : null);
      if (m && !/[а-яё]/i.test(m[1])) {
        const right = m[1].split(/\s+\/\s+(?=[A-ZÀ-Ý])/)[0].replace(/^\s*(?:\.{3}|…)\s*|\s*(?:\.{3}|…)\s*$/g, "").trim();
        key.fix = { wrong: null, right }; key.full = right; key.main = right; key.alts = m[1].split(/\s+\/\s+(?=[A-ZÀ-Ý])/).slice(1).map((x) => x.trim());
        if (m[2] && !key.note) key.note = m[2].trim();
      }
    }
  }
  const base = { id, ex: ex.n, i, task, q: cleanHtml(qHtml), key: cleanHtml(aHtml), note: key.note || "", ...(tr ? { tr } : {}), ...(rd ? { rd } : {}), ...(key.rd && key.rd !== rd ? { rdA: key.rd } : {}) };
  const blanks = countBlanks(qHtml);
  // «Ответь на вопрос» с ключом «No, I haven't. …»: главное — короткий ответ тем же вспомогательным, что в вопросе
  {
    const sm = String(key.full || key.text || "").match(/^(Yes|No),\s+(I|you|he|she|it|we|they)\s+([a-z]+(?:n't)?(?: not)?)\.\s*(.*)$/);
    if (sm && /\?\s*(\([^()]*\))?\s*$/.test(qText.trim())) {
      const sa = shortAnswerChoice(sm[1], sm[2], sm[3]);
      if (sa) return { ...base, q: escHtml(qText.replace(/\s*\([^()]*[а-яё][^()]*\)\s*$/i, "").trim()), type: "choice", options: sa, correct: 0, src: "short", full: String(key.full || "").trim() };
    }
  }
  if (OPEN_RX.test(task) && !/❌/.test(aHtml)) return { ...base, type: "recall", open: true };
  // «Впиши сама / по памяти / без подсказок»: Маргарита хочет, чтобы ученик печатал ответ, а не выбирал
  if (/впиши сам|напиши сам|по памяти|без подсказ|без вариантов/i.test(task)) {
    const ans = String(key.main || "").split(/\s*\/\s*/)[0].replace(/\s*\([^()]*\)\s*$/, "").replace(/[.!?]$/, "").trim();
    if (ans && ans.split(/\s+/).length <= 4 && !/[…]|\.{3}/.test(ans)) return { ...base, type: "type", answer: ans, accept: [...new Set([ans, ...key.alts])], src: "typed" };
  }
  // «[выбери] (о) au, eau: auto / beau / …» — выбери несколько: все слова кнопками, верные — из ключа
  {
    const pm = qText.match(/^\[выбери\]\s*(?:(.{1,60}?):\s*)?(.+)$/i);
    if (pm) {
      const words = pm[2].split(/\s+\/\s+/).map((x) => x.trim()).filter(Boolean);
      const kt = String(key.text || "").replace(/\s*\([^()]*\)\s*$/, "");
      const bare = (x) => x.replace(/\s*\([^()]*\)/g, "").trim().toLowerCase();
      const right = kt.split(/\s*\/\s*|\s*,\s*/).map((x) => bare(x)).filter(Boolean);
      const correct = words.map((w, i) => (right.includes(bare(w)) ? i : -1)).filter((i) => i >= 0);
      if (words.length >= 3 && correct.length >= 1 && correct.length < words.length) {
        const nm = String(key.text || "").match(/\(([^()]*)\)\s*$/);
        return { ...base, type: "pick", options: words, correct, src: "pick", q: pm[1] ? `Выбери: <b>${escHtml(pm[1].trim())}</b>` : "Выбери все подходящие слова", note: base.note || (nm ? nm[1].trim() : "") };
      }
    }
  }
  // «Утверждение. — Верно / неверно»: вопрос — утверждение целиком, кнопки «Верно / Неверно».
  // Раньше длинное утверждение с тире внутри («В me — меня и feu — огонь …») резалось по первому тире,
  // и половина утверждения уезжала в текст кнопки.
  {
    const tm = qText.match(/^(.+?)\s*[—–-]\s*верно\s*\/\s*неверно\s*[.!?]?\s*$/i);
    const kt = String(key.text || key.main || "").trim();
    if (tm && !blanks && /^(верно|неверно)(?![а-яёa-z])/i.test(kt)) {
      const rest = kt.replace(/^(верно|неверно)\s*[—–:,.-]?\s*/i, "").trim();
      return { ...base, type: "choice", options: ["Верно", "Неверно"], correct: /^верно/i.test(kt) ? 0 : 1, src: "tf", q: escHtml(tm[1].trim()), note: base.note || rest };
    }
  }
  // «robe — роб / робэ», «harpe — харп / арп»: варианты прямо в пункте, ключ — один из них → кнопки.
  // «nerveux — нэрвэу → нэрвё / нэрвю»: неверное чтение остается в вопросе, варианты — после стрелки.
  {
    const dm = qText.match(/^(.{1,60}?)\s[—–-]\s(.+)$/);
    if (dm && !blanks) {
      let qHead = `${cleanHtml(dm[1])} — …`;
      let body = dm[2];
      const am = body.match(/^(.*?)\s*(?:→|->)\s*(.+)$/);
      if (am && am[2].includes("/")) { qHead = `${cleanHtml(dm[1])} — ${cleanHtml(am[1].trim())} → …`; body = am[2]; }
      // Несколько тире до вариантов («Vous ne pouvez pas? - Si! Здесь si значит — да / такой / если»):
      // вопрос — все до ПОСЛЕДНЕГО тире перед вариантами. Иначе кусок вопроса уезжал в первую кнопку
      // («Si! Здесь si значит — да»), и ответ было видно по виду кнопки (Маргарита, 28.12).
      if (!(am && am[2].includes("/"))) {
        const fs = qText.indexOf(" / ");
        const pre = fs > 0 ? qText.slice(0, fs) : "";
        const ms = [...pre.matchAll(/\s[—–-]\s/g)];
        const gloss = /^[а-яё]/i.test(dm[2]) && !/[а-яё]/i.test(dm[1]); // «bureau — офис — бюро / …» разбирается ниже
        // варианты вида «cycle — цикл / cabane — хижина»: тире внутри КАЖДОГО варианта, это не вопрос
        const rest = dm[2].split(/\s+\/\s+/).slice(1);
        const dashedOptions = rest.length > 0 && rest.every((x) => /\s[—–-]\s/.test(x));
        if (ms.length >= 2 && !gloss && !dashedOptions) {
          const last = ms[ms.length - 1];
          const headFull = pre.slice(0, last.index).trim();
          if (headFull.length <= 140) { qHead = `${cleanHtml(headFull)} — …`; body = qText.slice(last.index + last[0].length); }
        }
      }
      // «bureau — офис — бюро / бюреау / бюрё»: русский перевод между словом и вариантами — в вопрос,
      // а не в первую опцию (Маргарита, 10.12)
      {
        const pm2 = body.match(/^([а-яё][^/]*?)\s[—–-]\s(.+)$/i);
        if (pm2 && pm2[2].includes(" / ") && !/[а-яё]/i.test(dm[1])) { qHead = `${cleanHtml(dm[1])} (${cleanHtml(pm2[1].trim())}) — …`; body = pm2[2]; }
      }
      const raw = body.split(/\s+\/\s+/).map((x) => x.trim()).filter(Boolean);
      // буквенные метки «а) … б) …» убираем только если они есть у всех вариантов
      const lab = /^\(?[a-cа-в]\)\s*/i;
      const strip = raw.length >= 2 && raw.every((x) => lab.test(x)) ? (x) => x.replace(lab, "") : (x) => x;
      const opts = raw.map(strip);
      // ключ «кю - по-английски кью не читаем» → ответ «кю»
      const ans = strip(String(key.main || "").split(/\s*\/\s*/)[0].split(/\s[—–-]\s|;/)[0].replace(/[.!?]$/, "").trim());
      const bare = (x) => norm(String(x).replace(/\s*\([^()]*\)/g, ""));
      let k = opts.findIndex((o) => norm(o) === norm(ans) || bare(o) === bare(ans));
      // ключ «читается (длинное пояснение)» против опций «буква l читается / не читается»:
      // ответ — хвост опции; опцию-отрицание того же хвоста не путаем с ним (Маргарита, 09.12)
      if (k < 0) {
        const a = bare(ans);
        const cand = opts.map((o, i) => [bare(o), i]).filter(([b]) => b.endsWith(" " + a) && b !== "не " + a && !b.endsWith(" не " + a));
        if (a && cand.length === 1) k = cand[0][1];
      }
      // опции «слово — перевод», ключ «слово — чтение» («cabane — хижина» против «cabane — кабан»):
      // совпадение по слову до тире (Маргарита, 10.12)
      if (k < 0) {
        const head = (x) => norm(String(x).split(/\s[—–-]\s/)[0]);
        const cand = opts.map((o, i) => [head(o), i]).filter(([h]) => h && h === norm(ans));
        if (norm(ans) && cand.length === 1) k = cand[0][1];
      }
      if (opts.length >= 2 && opts.length <= 5 && k >= 0) {
        const nm = String(key.text || "").match(/\s[—–-]\s+(.*)$/);
        const pm = String(key.main || "").match(/\(([^()]{4,})\)/);
        return { ...base, type: "choice", options: opts, correct: k, src: "inline", q: qHead, note: base.note || (nm ? nm[1].trim() : pm ? pm[1].trim() : "") };
      }
    }
  }
  // «trop - …» + ключ «не читается конечная p; тро»: варианты чтения русскими буквами —
  // верное из ключа, неверные — как если бы немая буква читалась («троп»), и подмена гласного («трю»)
  {
    const rm = qText.match(/^([A-Za-zÀ-ÿ'’ -]{1,30}?)\s*[—–-]\s*(…|\.{3})\s*$/);
    const kt = String(key.text || "").replace(/^[A-Za-zÀ-ÿ'’ -]{1,30}?\s[—–-]\s/, "");
    if (rm && kt && /[а-яё]/i.test(kt)) {
      const rd = readingChoice(rm[1].trim(), kt);
      if (rd) return { ...base, type: "choice", options: rd.options, correct: 0, src: "read", q: escHtml(rm[1].trim()) + " — …", note: rd.note };
    }
  }

  // 1) Исправь ошибку
  if (key.fix && key.fix.right) {
    let right = key.fix.right; let wrong = key.fix.wrong;
    // «… (state verb).», «(V3)»: короткая латинская пометка в скобках — в пояснение, не в ответ
    { const lm = right.match(/^(.*?)\s*\(([A-Za-z0-9 -]{1,20})\)\s*\.?$/); if (lm && /[A-Za-z]/.test(lm[1])) { right = lm[1].trim(); if (!/[.!?]$/.test(right) && /[.!?]$/.test(qText.trim()) && right.split(/\s+/).length >= qText.trim().split(/\s+/).length - 1) right += "."; if (!base.note) base.note = lm[2].trim(); } }
    // «The results were … Nevertheless, we were pleased.»: в ключе пропущена часть — исправленным считаем кусок после «…»
    let partial = false;
    { const em = right.match(/^(.*?)\s*(?:…|\.{3})\s*(.*)$/); if (em && /[A-Za-z]/.test(em[2])) { right = em[2].replace(/^[,\s]+/, "").trim(); partial = true; wrong = null; } else if (em && !em[2]) { right = em[1].trim(); partial = true; } }
    const orig = qText.replace(/\s*\([^()]*[а-яё][^()]*\)\s*$/i, "").trim();
    // исправленное предложение = исходное, где неверный кусок заменен на верный
    let fixed = null;
    const splice = (k, len) => {
      // верный кусок в ключе бывает шире ошибки («until you will come» → «I'll wait until you come»): убираем повтор соседних слов
      const before = orig.slice(0, k), after = orig.slice(k + len);
      let rw = right.split(/\s+/);
      const isWord = (w) => /[A-Za-z0-9]/.test(w);
      const bw = before.trim().split(/\s+/).filter(isWord), aw = after.trim().split(/\s+/).filter(isWord);
      const lw = (w) => w.toLowerCase().replace(/[.,!?;:]+$/, "");
      for (let n = Math.min(bw.length, rw.length - 1); n >= 1; n--) if (rw.slice(0, n).map(lw).join(" ") === bw.slice(-n).map(lw).join(" ")) { rw = rw.slice(n); break; }
      for (let n = Math.min(aw.length, rw.length - 1); n >= 1; n--) if (rw.slice(-n).map(lw).join(" ") === aw.slice(0, n).map(lw).join(" ")) { rw = rw.slice(0, -n); break; }
      return (before + rw.join(" ") + after).replace(/\s+/g, " ").replace(/\s+([.,!?])/g, "$1").replace(/([,;])(\s*[,;])+/g, "$1").replace(/([.!?])\1+$/, "$1").trim();
    };
    // ключ — уже целое исправленное предложение (с перестановкой слов): берем его как есть
    const wcount = (x) => x.split(/\s+/).filter((w) => /[A-Za-zÀ-ÿ]/.test(w)).length;
    if (!partial && /^[A-ZÀ-Ý]/.test(right) && /[.!?]$/.test(right) && wcount(right) >= wcount(orig) - 1 && wcount(right) >= 2) fixed = right;
    else if (wrong && orig.includes(wrong)) fixed = splice(orig.indexOf(wrong), wrong.length);
    else if (wrong && orig.toLowerCase().includes(wrong.toLowerCase())) fixed = splice(orig.toLowerCase().indexOf(wrong.toLowerCase()), wrong.length);
    // несколько ошибок в пункте: «is engineer / the Germany» → «is an engineer from Germany» заменяет весь отрезок
    else if (wrong && /\s\/\s/.test(wrong)) {
      const parts = wrong.split(/\s*\/\s*/).filter(Boolean); const lo = orig.toLowerCase();
      const a = lo.indexOf(parts[0].toLowerCase()); const lastP = parts[parts.length - 1].toLowerCase(); const b = lo.indexOf(lastP, a);
      if (a >= 0 && b >= a) fixed = orig.slice(0, a) + right + orig.slice(b + lastP.length);
    }
    // ключ — самостоятельное предложение с другим началом («The problem is evidently considerable.»): не вклеиваем
    const standalone = /^[A-Z]/.test(right) && !/^I\b/.test(right) && ((/[.!?]$/.test(right) && lwFirst(right) !== lwFirst(orig)) || wcount(right) >= 0.7 * wcount(orig));
    if (!fixed && !wrong && !standalone) fixed = windowSplice(orig, right);
    if (fixed && fixed.trim().toLowerCase() !== orig.trim().toLowerCase() && !/[а-яё]/i.test(fixed + orig)) {
      return { ...base, type: "choice", mode: "fix", options: [fixed, orig], correct: 0, src: "fix" };
    }
    // ключ — целое предложение: собрать его из слов
    if (/^[A-Z]/.test(right) && /[.!?]$/.test(right) && isSentence(right)) {
      const { tokens, end } = tokenize(right);
      return { ...base, type: "build", mode: "fix", answer: right, accept: [right], tiles: tokens, end, traps: trapsFor(tokens) };
    }
    if (wrong && right && norm(wrong) !== norm(right) && !/[а-яё]/i.test(right + wrong)) {
      return { ...base, type: "choice", mode: "fix", options: [right, wrong], correct: 0, src: "fix" };
    }
    // исправленный кусок без места замены («Tonight I'm going to the ballet»): собрать его из слов
    if (right.split(/\s+/).length >= 2 && !/[а-яё]/i.test(right)) {
      const { tokens, end } = tokenize(right.replace(/^[a-z]/, (c) => c));
      return { ...base, type: "build", mode: "fix", answer: right, accept: [right, ...(key.alts || [])], tiles: tokens, end, traps: trapsFor(tokens) };
    }
    return { ...base, type: "recall", mode: "fix" };
  }
  if (key.noError) return { ...base, type: "choice", mode: "fix", options: ["Верно, ошибки нет", "Есть ошибка"], correct: 0, src: "fix" };
  if (!key.main) return { ...base, type: "recall" };
  // ключ вида «1990 → nineteen ninety», «14 — fourteen»: левая часть повторяет задание, ответ — правая
  {
    const qShort = norm(qText.replace(/\s*\([^()]*[а-яё][^()]*\)\s*$/i, ""));
    for (const src of [key.full, key.main]) {
      const m = String(src || "").match(/^(.+?)\s+(?:→|->|—|–)\s+(.+)$/);
      const qt = qText.trim(); const rest = qt.toLowerCase().startsWith(m ? m[1].toLowerCase() : "\u0000") ? qt.slice(m[1].length).trim() : null;
      if (m && norm(m[1]) && rest !== null && (rest === "" || /^[—–→-]|^\(/.test(rest)) && !/[а-яё]/i.test(m[2])) { key.main = m[2].trim(); key.full = m[2].trim(); key.bolds = [m[2].trim()]; break; }
    }
  }
  // транскрипция (/bʊk/) из плиток не собирается — только выбор из ее вариантов или «вспомни»
  const ipa = /\/[^\/\s]*[ɪʊæɑɒɔəʌɜʃʒθðŋː][^\/\s]*\//.test(key.main + " " + (key.full || ""));
  if (meta.articles && blanks >= 1 && blanks <= 3 && !key.both && !parseChoices(qHtml).length) {
    const art = articleChoice(qText, key, blanks, htmlToText(ex.title) + " " + htmlToText(ex.html).slice(0, 160) + (meta.geo ? " the или — " : ""));
    if (art) return { ...base, type: "choice", options: art.options, correct: 0, src: "art" };
  }
  const dashKey = /^(—|-|–|∅|0)$/.test(key.main.trim());
  if (dashKey && !meta.geo) return { ...base, type: "recall" };

  // 2) Ее альтернативы в задании
  // «a) Can you check this? b) Could you possibly check this?» + ключ «a — пояснение»
  {
    const lm = qText.match(/^(.*?)\s*\ba\)\s*(.+?)\s+b\)\s*(.+?)(?:\s+c\)\s*(.+?))?\s*$/);
    const kl = String(key.text || "").match(/^\s*([abc])\b\s*(?:[—–-]\s*(.*))?$/i);
    if (lm && kl) {
      const opts = [lm[2], lm[3], lm[4]].filter(Boolean).map((x) => x.trim());
      const k = "abc".indexOf(kl[1].toLowerCase());
      if (k < opts.length) return { ...base, q: escHtml(lm[1] || ""), note: kl[2] ? kl[2].trim() : base.note, type: "choice", options: opts, correct: k, src: "alt" };
    }
  }
  // условные обозначения из задания: «У — умение, В — возможность, П — просьба» + ключ «П»
  if (meta.leadText) {
    const legend = [...meta.leadText.matchAll(/(?:^|[\s,:;(])([А-ЯЁA-Z]{1,3})\s*[—–-]\s*([а-яёa-z][а-яёa-z -]{1,30}?)(?=\s*[,.;)]|\s*$)/g)].map((m) => [m[1], m[2].trim()]);
    const code = String(key.main || "").replace(/\s*\([^()]*\)\s*/g, "").trim();
    const k = legend.findIndex(([c]) => c === code);
    if (legend.length >= 2 && legend.length <= 5 && k >= 0) return { ...base, type: "choice", options: legend.map(([, w]) => w[0].toUpperCase() + w.slice(1)), correct: k, src: "legend" };
  }
  const groups = parseChoices(qHtml);
  // варианты из названия упражнения: «HIS или HER?», «ever или never», «who / which / where / whose»
  {
    let tt = task.replace(/[?!.]+$/, "").replace(/^[^A-Za-z]*?(?=[A-Za-z])/, "").trim();
    // «впиши «с» или «к»», «выбери: ё или ю» — варианты в кавычках или после двоеточия, в том числе русские буквы
    const quoted = [...task.matchAll(/«([^»]{1,12})»/g)].map((m) => m[1].trim());
    let fromQuotes = false;
    if (quoted.length >= 2 && quoted.length <= 5 && /или|\//.test(task) && quoted.every((x) => /^[A-Za-zА-Яа-яЁё'~-]{1,8}$/.test(x))) { tt = quoted.join(" или "); fromQuotes = true; }
    // «may/might/could или must или can't»: слитная группа через «/» — один вариант (равноценные или одна идея)
    const okTitle = (fromQuotes || /^[A-Za-z'/ ]+(?:\s*(?:\s\/\s|или|,)\s*[A-Za-z'/ ]+){1,4}$/.test(tt)) && /\/|или/.test(tt);
    const pieces = okTitle ? tt.split(/\s+или\s+|\s+\/\s+|\s*,\s*/).map((x) => x.trim()).filter(Boolean) : [];
    const tg = pieces.length === 1 ? pieces[0].split("/").map((x) => [x.trim()]) : pieces.map((x) => x.split("/").map((y) => y.trim()));
    if (!groups.length && tg.length >= 2 && tg.length <= 5 && blanks === 1 && !key.both) {
      const ans = String(key.main || "").replace(/\s*\([^()]*\)\s*/g, "").replace(/[.!?]+$/, "").trim();
      const k = tg.findIndex((g) => g.some((x) => x.toLowerCase() === ans.toLowerCase()));
      if (k >= 0) {
        const capF = /^[A-Z]/.test(ans) && ans !== ans.toUpperCase();
        const fmt = (x) => { const l = x.toLowerCase(); return capF ? l[0].toUpperCase() + l.slice(1) : ans === ans.toLowerCase() ? l : x; };
        return { ...base, type: "choice", options: tg.map((g) => g.map(fmt).join(" / ")), correct: k, src: "alt" };
      }
    }
  }
  // «оба» из вводной — только как инструкция-кнопка («напиши «оба»»), а не любое упоминание слова
  const wantBoth = /оба|both/i.test(task) || /[«"']оба[»"']/i.test(taskHints);
  for (const g of groups) {
    const head = String(key.main || "").split(/\s[—–-]\s/)[0].trim();
    // «told (told us, said to us)»: пояснение в скобках по-английски — сам ответ до скобки
    const noPar = head.replace(/\s*\([^()]*\)\s*$/, "").trim();
    let idx = g.findIndex((x) => norm(x) === norm(key.main) || norm(x) === norm(key.bolds[0] || "") || norm(x) === norm(head) || (noPar && norm(x) === norm(noPar)));
    if (wantBoth && g.length <= 4 && (idx >= 0 || /^\s*(оба|both)(?![а-яёa-z])/i.test(String(key.text || "")))) {
      const both = /^\s*(оба|both)(?![а-яёa-z])/i.test(String(key.text || ""));
      return { ...base, type: "choice", options: [...g, "оба"], correct: both ? g.length : idx, src: "alt", q: cleanHtml(qHtml) };
    }
    if (idx >= 0 && !key.both) return { ...base, type: "choice", options: g.map((x) => (/^[—–-]$/.test(x.trim()) ? "без артикля" : x)), correct: idx, src: "alt", q: cleanHtml(qHtml) };
  }

  if (ipa) return { ...base, type: "recall" };
  // артикли с географическими названиями: the или без артикля — выбор однозначный
  if (blanks === 1 && meta.geo && /^(the|—|-|–|∅|no article|без артикля)$/i.test(key.main.trim())) {
    const isThe = /^the$/i.test(key.main.trim());
    return { ...base, type: "choice", options: ["the", "без артикля"], correct: isThe ? 0 : 1, src: "geo" };
  }
  // Пункт со стрелкой: «задание → Вариант А / Вариант Б» (Маргарита, 09.12). Варианты — ТОЛЬКО из пункта,
  // своих не придумываем. Полные французские фразы с русским заданием — сборка из слов; короткие
  // варианты (чтения, формы) — кнопки. Текст вариантов из вопроса убирается.
  {
    const am = qText.match(/^(.{2,100}?)\s*(?:→|->)\s*(.+)$/s);
    if (am && !key.fix) {
      const vars = am[2].split(/\s+\/\s+/).map((x) => x.trim().replace(/[.!?]$/, "")).filter(Boolean);
      if (vars.length >= 2 && vars.length <= 5 && vars.every((v) => v.split(/\s+/).length <= 12)) {
        const ans = String(key.main || key.full || "").split(/\s*\(/)[0].replace(/\s*\[[^\]]*\]\s*$/, "").replace(/[.!?]\s*$/, "").trim();
        const k = vars.findIndex((v) => norm(v) === norm(ans));
        if (k >= 0 && ans) {
          const head = am[1].trim();
          const fullFr = vars.every((v) => !/[а-яё]/i.test(v) && v.split(/\s+/).length >= 3);
          if (fullFr && /[а-яё]/i.test(head)) {
            // «зимой нет дождя → En hiver, ...»: русское задание, сборка верной фразы, слова второй — ловушки
            const tiles = vars[k].split(/\s+/);
            const low = tiles.map((x) => x.toLowerCase().replace(/[.,!?]/g, ""));
            const traps = [...new Set(vars.filter((_, ix) => ix !== k).flatMap((w) => w.split(/\s+/)))].map((w) => w.replace(/[.,!?]$/, "")).filter((w) => w && !low.includes(w.toLowerCase())).slice(0, 4);
            return { ...base, tr: "", type: "build", mode: "ab", q: escHtml(head.replace(/^[а-яё]/, (c) => c.toUpperCase())), answer: vars[k], accept: [vars[k]], tiles, end: "", traps, wrongFull: vars.filter((_, ix) => ix !== k).join(" / ") };
          }
          return { ...base, type: "choice", options: vars, correct: k, src: "arrow", q: escHtml(head) + " → …" };
        }
      }
    }
  }
  // Пропуск «...» с вариантами хвостом: «Il fait ... (жарко) chaud / froid» — кнопки из этих вариантов,
  // хвост со слешем из вопроса убирается, подсказка в скобках остается (Маргарита, 09.12)
  if (blanks === 1 && !key.fix) {
    const tm = qText.match(/^(.*?[….]\s*.*?)\s((?:[A-Za-zÀ-ÿ'’-]+\s?){1,4}(?:\s*\/\s*(?:[A-Za-zÀ-ÿ'’-]+\s?){1,4}){1,4})\s*$/s);
    if (tm && /\.{3}|…/.test(tm[1])) {
      const vars = tm[2].split(/\s*\/\s*/).map((x) => x.trim()).filter(Boolean);
      const ans = String(key.main || "").split(/\s*\(/)[0].replace(/\s*\[[^\]]*\]\s*$/, "").replace(/[.!?]\s*$/, "").trim();
      const k = vars.findIndex((v) => norm(v) === norm(ans));
      if (vars.length >= 2 && vars.length <= 5 && k >= 0) {
        return { ...base, type: "choice", options: vars, correct: k, src: "tail", q: escHtml(tm[1].trim()) };
      }
    }
  }
  // Альтернатива внутри предложения без скобок: «My passport expires / ends in March, …» — ключ
  // называет одну из частей (или «оба»). Границы альтернатив находим по парным словам
  // (expires/ends, has/have, close/closed), слеш заменяем на выбор кнопками (Маргарита, 11.12)
  if (!blanks) {
    const sl = [...qText.matchAll(/\s\/\s/g)].map((m) => m.index).filter((ix) => { let d = 0; for (let k2 = 0; k2 < ix; k2++) { if (qText[k2] === "(") d++; else if (qText[k2] === ")") d--; } return d <= 0; });
    if (sl.length === 1) {
      const leftAll = qText.slice(0, sl[0]), rightAll = qText.slice(sl[0] + 3);
      const W = (s) => String(s).trim().split(/\s+/).filter(Boolean);
      const Lw = W(leftAll), Rw = W(rightAll);
      const base0 = (w) => String(w).toLowerCase().replace(/[^a-zа-яё'-]/gi, "");
      const pair = (a, b) => { a = base0(a); b = base0(b); if (!a || !b) return false; if (a === b) return true; let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++; return p >= 3 || (p >= 2 && Math.min(a.length, b.length) <= 4); };
      // пары с потреблением: повторное «the» не считается дважды
      const pairs = (A, B) => { const used = B.map(() => false); let n = 0; for (const w of A) { const j = B.findIndex((v, ix) => !used[ix] && pair(w, v)); if (j >= 0) { used[j] = true; n++; } } return n; };
      const ans = String(key.main || "").split(/\s*\(/)[0].replace(/\s*\[[^\]]*\]\s*$/, "").split(/\s[—–]\s/)[0].replace(/[.!?]\s*$/, "").trim();
      const nrm = (s) => norm(String(s));
      const isBoth = /^оба(?![а-яёa-z])/i.test(ans) || /^\s*оба(?![а-яёa-z])/i.test(String(key.text || ""));
      let L = null, R = null;
      if (!key.fix || isBoth) {
        if (!isBoth && ans && nrm(leftAll).endsWith(nrm(ans)) && Lw.length) {
          L = Lw.slice(Math.max(0, Lw.length - W(ans).length)).join(" ");
          if (Rw.length && nrm(Rw[0]) === nrm(Lw[0]) && Lw.length <= 7) L = leftAll.trim(); // параллель от начала фразы
          const lw = W(L); let bn = Math.min(lw.length, Rw.length), bs = -1;
          for (let n = 1; n <= Math.min(Rw.length, lw.length + 3); n++) { const s = pairs(Rw.slice(0, n), lw); if (s > bs || (s === bs && Math.abs(n - lw.length) < Math.abs(bn - lw.length))) { bs = s; bn = n; } }
          R = Rw.slice(0, bn).join(" ");
        } else if (!isBoth && ans && nrm(rightAll).startsWith(nrm(ans)) && Rw.length) {
          R = Rw.slice(0, Math.min(W(ans).length, Rw.length)).join(" ");
          const rw = W(R); let bn = Math.min(rw.length, Lw.length), bs = -1;
          for (let n = 1; n <= Math.min(Lw.length, rw.length + 3); n++) { const s = pairs(Lw.slice(Lw.length - n), rw); if (s > bs || (s === bs && Math.abs(n - rw.length) < Math.abs(bn - rw.length))) { bs = s; bn = n; } }
          L = Lw.slice(Lw.length - bn).join(" ");
        } else if (isBoth && Lw.length && Rw.length) {
          let bn = 1, bs = -1;
          for (let n = 1; n <= Math.min(6, Lw.length, Rw.length); n++) { const s = pairs(Lw.slice(Lw.length - n), Rw.slice(0, n)); if (s > bs) { bs = s; bn = n; } }
          const rw0 = Rw.slice(0, bn); let start = Lw.length - bn;
          while (start < Lw.length - 1 && !rw0.some((v) => pair(Lw[start], v))) start++; // «ministry close» → «close»
          while (start > 0 && rw0.some((v) => pair(Lw[start - 1], v))) start--; // «of reading…» → «tired of reading…»
          L = Lw.slice(start).join(" "); R = rw0.join(" ");
        }
      }
      if (L && R && W(L).length <= 8 && W(R).length <= 8) {
        const qNew = (leftAll.slice(0, leftAll.length - L.length).trimEnd() + " … " + rightAll.slice(R.length).trimStart()).trim().replace(/\s+/g, " ");
        // от предложения должно остаться хотя бы два слова, иначе вопрос теряет смысл
        if (W(qNew.replace("…", " ")).length < 2) L = null;
      }
      if (L && R && W(L).length <= 8 && W(R).length <= 8) {
        const qNew = (leftAll.slice(0, leftAll.length - L.length).trimEnd() + " … " + rightAll.slice(R.length).trimStart()).trim().replace(/\s+/g, " ");
        const opts = [L.replace(/[.,!?]+$/, ""), R.replace(/[.,!?]+$/, "")];
        if (wantBoth) opts.push("оба");
        const k = isBoth ? opts.length - 1 : nrm(leftAll).endsWith(nrm(ans)) ? 0 : 1;
        const nm = String(key.text || "").match(/\s[—–]\s+(.*)$/);
        return { ...base, type: "choice", options: opts, correct: k, src: "midalt", q: escHtml(qNew), note: base.note || (nm ? nm[1].trim() : "") };
      }
    }
  }
  // Пункт «(подсказка) Вариант А / Вариант Б» из полных фраз, ключ — одна из них (Маргарита, 08.12):
  // вопрос — русский перевод или подсказка, сборка верной фразы из слов; слова второй фразы — ловушки.
  // Без русской подсказки — выбор из целых фраз кнопками. Полный текст с « / » в вопросе не показываем.
  if (!blanks && !key.fix && !key.both) {
    const hm = qText.match(/^\s*(?:\(([^()]*)\)\s*)?(.+)$/s);
    const hintRu = hm && hm[1] && /[а-яё]/i.test(hm[1]) ? hm[1].trim() : "";
    const bodyTxt = hm ? hm[2].trim() : qText.trim();
    const parts = bodyTxt.split(/\s+\/\s+/).map((x) => x.trim()).filter(Boolean);
    const okParts = parts.length >= 2 && parts.length <= 4 && parts.every((p) => !/[а-яё]/i.test(p) && p.split(/\s+/).length >= 3 && /[A-Za-zÀ-ÿ]/.test(p));
    if (okParts) {
      const ans = String(key.main || key.full || "").split(/\s*\(/)[0].replace(/[.!?]\s*$/, "").trim();
      const k = parts.findIndex((p) => norm(p.replace(/[.!?]$/, "")) === norm(ans));
      if (k >= 0 && ans) {
        const right = parts[k].replace(/[.!?]$/, "");
        const wrongs = parts.filter((_, ix) => ix !== k).map((p) => p.replace(/[.!?]$/, ""));
        const ruQ = tr || hintRu;
        if (ruQ) {
          const tiles = right.split(/\s+/);
          const low = tiles.map((x) => x.toLowerCase().replace(/[.,!?]/g, ""));
          const traps = [...new Set(wrongs.flatMap((w) => w.split(/\s+/)))].map((w) => w.replace(/[.,!?]$/, "")).filter((w) => w && !low.includes(w.toLowerCase())).slice(0, 4);
          return { ...base, tr: "", type: "build", mode: "ab", q: escHtml(ruQ.replace(/^[а-яё]/, (c) => c.toUpperCase())), answer: right, accept: [right], tiles, end: "", traps, wrongFull: wrongs.join(" / ") };
        }
        return { ...base, type: "choice", options: parts, correct: k, src: "ab" };
      }
    }
  }
  // 2б) Ключ — целое предложение («J'aime lire.»), а в задании пропуски: ответ пропуска вырезаем из ключа по окружению
  if (blanks >= 1 && !key.both && !key.fix) {
    const whole = String(key.full || key.main || "").replace(/\s*\([^()]*\)\s*$/, "").split(/\s+\/\s+(?=[A-ZÀ-Ý])/)[0].trim();
    const okWhole = whole && !/[а-яё]/i.test(whole) && !/\s\/\s|…|\.\.\./.test(whole) && whole.split(/\s+/).length >= 2 && whole.split(/\s+/).length <= 18;
    const gaps = okWhole ? alignGaps(qText, whole) : null;
    if (gaps && gaps.length >= 1 && gaps.length <= blanks) {
      const hint = parseHint(qText);
      if (gaps.length === 1 && blanks === 1) {
        const ans = gaps[0];
        const okSet = new Set([ans, ...key.alts].map(norm));
        // варианты прямо в скобках «(le / la / без артикля)» — кнопки из них
        const grp = parseChoices(qHtml).find((g) => g.some((o) => norm(o) === norm(ans)));
        if (grp && grp.length >= 2 && grp.length <= 5) return { ...base, type: "choice", options: grp, correct: grp.findIndex((o) => norm(o) === norm(ans)), src: "inline", full: whole, hint: hint ? hint.raw : "" };
        let wrongs = frVerbDistractors(ans, hint, qText);
        if (wrongs.length < 2) wrongs = wrongs.concat(hintDistractors(ans, hint, { ok: [...okSet], arrow: false }));
        wrongs = [...new Set(wrongs)].filter((w) => !okSet.has(norm(w)) && norm(w) !== norm(ans)).slice(0, 3);
        if (wrongs.length >= 1) return { ...base, type: "choice", options: [ans, ...wrongs], correct: 0, src: "align", full: whole, hint: hint ? hint.raw : "" };
      }
      // несколько пропусков: по шагу на каждый пропуск — сначала глагол, потом de / d' / артикль,
      // уже заполненные пропуски видны в предложении
      if (blanks >= 2) {
        const steps = gapSteps(base, qText, gaps, whole);
        if (steps) return steps;
      }
      const gapText = gaps.join(" ").replace(/\s+/g, " ").trim();
      const tiles = gapText.split(" ").filter(Boolean);
      const low = tiles.map((x) => x.toLowerCase());
      const fromChoices = parseChoices(qHtml).flat().filter((x) => /^[A-Za-zÀ-ÿ'’]+$/.test(x));
      const traps = [...new Set([...tiles.flatMap((t) => frVerbDistractors(t, hint, qText)), ...fromChoices])].filter((w) => !/\s/.test(w) && !low.includes(w.toLowerCase())).slice(0, 3);
      if (tiles.length >= 2 || traps.length >= 1) return { ...base, type: "build", mode: "fill", answer: gapText, accept: [gapText], full: whole, tiles, end: "", traps };
    }
  }
  // 3) Пропуск с подсказкой → варианты-формы
  const bothOne = key.both && blanks === 1 && !wantBoth && /^[A-Za-z]+(?=\s|$|\()/.test(String(key.main || "")) && !/\//.test(String(key.main || ""));
  if (bothOne) key.alts = [...(key.alts || []), ...(String(key.text).match(/[A-Za-z][A-Za-z']*/g) || [])];
  if (blanks === 1 && (!key.both || bothOne)) {
    let ans = bothOne ? String(key.main).match(/^[A-Za-z]+/)[0] : key.main.split(/\s*\/\s*/)[0].replace(/[.!?]$/, "").trim();
    const hint = parseHint(qText);
    {
      const hd = String(key.main).split(/\s+[—–-]\s+/)[0].replace(/[.!?]$/, "").trim();
      if (!bothOne && hd && hd !== String(key.main).trim() && hint && hint.verb && /^[a-z]+$/.test(hint.verb) && /^[A-Za-z' ]{1,30}$/.test(hd)) {
        const v = hint.verb; const forms = [v, third(v), past(v), pp(v), ing(v)];
        if (hd.toLowerCase().split(/\s+/).some((w) => forms.includes(w))) { ans = hd.split(/\s*\/\s*/)[0].trim(); key.main = hd; key.both = false; }
      }
    }
    const before = qText.split(/…|\.{3}|_{2,}/)[0] || "";
    let wrongs = []; let skipGen = false;
    // наречие от прилагательного в скобках: (slow) → slowly, (good) → well, (fast) → fast
    const hw = hint && hint.words && hint.words.length === 1 ? hint.words[0].toLowerCase() : "";
    const ADV_EXC = { good: "well", fast: "fast", hard: "hard", late: "late", early: "early" };
    const lyOf = (a) => (/[^aeiou]y$/.test(a) ? a.slice(0, -1) + "ily" : /le$/.test(a) ? a.slice(0, -1) + "y" : /ic$/.test(a) ? a + "ally" : a + "ly");
    if (hw && /^[a-z]+$/.test(hw) && (ADV_EXC[hw] === ans.toLowerCase() || lyOf(hw) === ans.toLowerCase())) {
      const opts = [ans, hw];
      if (ADV_EXC[hw] && hw !== "good" && hw !== "early") opts.push(hw + "ly"); // fastly, hardly, lately — частые ошибки
      if (hw === "good") opts.push("goodly");
      const cap = /^[A-Z]/.test(ans) ? (x) => x[0].toUpperCase() + x.slice(1) : (x) => x;
      const uniq = [...new Set(opts.map((x) => x.toLowerCase()))].map(cap);
      if (uniq.length >= 2) return { ...base, type: "choice", options: uniq, correct: 0, src: "gen", hint: hint.raw };
      skipGen = true; // early → early: честных неверных форм нет
    } else if (hw && meta.adverbs && /^[a-z]+$/.test(hw) && ans.toLowerCase() === hw && !ADV_EXC[hw] && /\b(am|is|are|was|were|be|been|being|seem|seems|seemed|look|looks|looked|feel|feels|felt|sound|sounds|sounded|stay|stays|stayed|remain|remains|remained|become|becomes|became|get|gets|got|taste|tastes|smell|smells)(\s+(very|so|quite|really|too|rather|pretty|a bit))?\s*$/i.test(before.trim())) {
      // прилагательное остается после связки: (calm) → calm, неверный вариант — наречие calmly
      return { ...base, type: "choice", options: [ans, lyOf(hw)], correct: 0, src: "gen", hint: hint.raw };
    }
    // разделительный вопрос: хвостик «aux(n't) + местоимение» → смена знака и чужой вспомогательный
    const TAG = ans.match(/^(won't|can't|shan't|do|does|did|is|are|am|was|were|have|has|had|will|would|can|could|shall|should|must)(n't)? (I|you|he|she|it|we|they|there)$/i);
    if (!skipGen && TAG && /,\s*(…|\.{3}|_{2,})\s*\?/.test(qText)) {
      let [, aux, neg, pr] = TAG; let a = aux.toLowerCase();
      if (/n't$/.test(a)) { neg = "n't"; a = { "won't": "will", "can't": "can", "shan't": "shall" }[a]; }
      const okSet = new Set([ans, ...key.alts, ...key.main.split(/\s*\/\s*/)].map(norm));
      const third = /^(he|she|it|there)$/i.test(pr); const isI = pr === "I";
      const NEGF = { will: "won't", shall: "shan't", am: "aren't", can: "can't" };
      const mk = (x, n) => (n ? (NEGF[x] || x + "n't") : x);
      const flip = neg ? (a === "are" && isI ? "am" : a) : mk(a, true);
      // чужой вспомогательный при верном согласовании: be ↔ do, have/will/can/should → do
      const beNow = isI ? "am" : third ? "is" : "are"; const doNow = third ? "does" : "do";
      const bePast = third || isI ? "was" : "were";
      const SW = { is: doNow, are: doNow, am: "do", was: "did", were: "did", do: beNow, does: beNow, did: bePast, have: "did", has: "did", had: "did", will: doNow, would: doNow, can: doNow, could: "did", should: doNow, must: doNow, shall: doNow };
      let sw = SW[a];
      let cands;
      if (/^let's\b/i.test(qText)) cands = ["do we", "don't we"];
      else cands = [`${flip} ${pr}`, `${sw === "am" && neg ? "aren't" : mk(sw, !!neg)} ${pr}`];
      // повелительное «Open the door, will you?»: won't you тоже возможен (приглашение) — не даем его как неверный
      const firstW = qText.replace(/^[^A-Za-z]+/, "").split(/\s/)[0].toLowerCase();
      if (/^will you$/i.test(ans) && !/^(don't|you|nobody|no|none|neither|never)$/.test(firstW)) cands = cands.map((w) => (/^won't you$/i.test(w) ? "don't you" : w));
      cands = [...new Set(cands)].filter((w) => !okSet.has(norm(w)) && norm(w) !== norm(ans));
      if (cands.length) return { ...base, type: "choice", options: [ans, ...cands], correct: 0, src: "tag" };
    }
    if (!skipGen && ans.split(" ").length <= 4 && /^[A-Za-z' ]+$/.test(ans)) {
      wrongs = verbDistractors(ans, { hint: hint || {}, before, sentence: qText });
      if (wrongs.length < 2 && hint && hint.words.length === 1) wrongs = wrongs.concat(adjDistractors(ans, hint.words[0]));
      // не предлагать как ошибку то, что в ключе указано допустимым
      const okSet = new Set([ans, ...key.alts, ...key.main.split(/\s*\/\s*/)].map(norm));
      wrongs = wrongs.filter((w) => !okSet.has(norm(w)));
      // контраст времен — только в упражнениях-сравнениях
      if (meta.contrast && wrongs.length < 2 && hint && hint.verb) {
        const b = hint.verb; const c = ans.toLowerCase();
        const swap = { [third(b)]: `is ${ing(b)}`, [`is ${ing(b)}`]: third(b), [`are ${ing(b)}`]: b, [`am ${ing(b)}`]: b, [b]: `are ${ing(b)}`, [past(b)]: `was ${ing(b)}`, [`was ${ing(b)}`]: past(b), [`were ${ing(b)}`]: past(b) };
        if (swap[c] && !okSet.has(norm(swap[c]))) wrongs.unshift(swap[c]);
      }
    }
    // трудный режим: у глагольного пропуска меньше двух честных ловушек — ученик вписывает форму сам
    // (src «typed»: соседние ответы упражнения как варианты сюда не подмешиваются)
    const hintLat = !!(hint && hint.words && hint.words.length && hint.words.every((w) => /^[a-z']+$/i.test(w)));
    const hintModal = !!(hint && hint.words && hint.words.length === 1 && (MODALS.has(hint.words[0]) || hint.words[0] === "can"));
    if (HARD && !skipGen && wrongs.length < 2 && hintLat && !hintModal && /(…|\.{3}|_{2,})\s*\(\s*[A-Za-z]/.test(qText) && !/→|->/.test(qText) && ans.split(" ").length <= 4 && /^[A-Za-z' ]+$/.test(ans) && !key.both) {
      const acc = [...new Set([ans, ...key.main.split(/\s*\/\s*/).map((x) => x.replace(/[.!?]$/, "").trim()).filter((x) => /^[A-Za-z' ]+$/.test(x) && x.split(" ").length <= 4), ...(key.alts || [])])];
      return { ...base, type: "type", answer: ans, accept: acc, src: "typed", hint: hint.raw };
    }
    // мало вариантов → добираем из подсказки и форм слов (my own / I own / own / me own)
    let cap = 2;
    if (!skipGen && wrongs.length < 2 && ans.split(" ").length <= 4 && /^[A-Za-z' ]+$/.test(ans)) {
      cap = 3;
      const okSet = new Set([ans, ...key.alts, ...key.main.split(/\s*\/\s*/)].map(norm));
      wrongs = wrongs.concat(hintDistractors(ans, hint, { ok: [...okSet], arrow: /→|->/.test(qText) }).filter((w) => !okSet.has(norm(w))));
    }
    // регистр как у правильного ответа (в начале предложения — с заглавной)
    if (/^[A-Z]/.test(ans)) wrongs = wrongs.map((w) => w.charAt(0).toUpperCase() + w.slice(1));
    wrongs = [...new Set(wrongs)].filter((w) => norm(w) !== norm(ans)).slice(0, HARD ? 3 : cap);
    if (wrongs.length >= 1) {
      const opts = [ans, ...wrongs];
      return { ...base, type: "choice", options: opts, correct: 0, src: "gen", hint: hint ? hint.raw : "" };
    }
  }

  // 4) Пропуски, которые можно заполнить → «собери предложение»
  if (blanks >= 1) {
    const parts = blanks === 1 ? [key.main.split(/\s*\/\s*/)[0]] : key.main.split(/\s*\/\s*/);
    // «She cooks well. → She's good …» — заполняем только вторую половину
    const arrowSplit = String(qHtml).split(/→|-&gt;|->/);
    const target = arrowSplit.length === 2 && countBlanks(arrowSplit[1]) === blanks ? arrowSplit[1] : qHtml;
    const wholeTarget = blanks === 1 && /^\s*(<[^>]+>\s*)*(<code>\s*_{2,}\s*<\/code>|_{2,}|…|\.{3})(\s*<[^>]+>)*\s*[.!?]?\s*$/.test(target);
    if (wholeTarget && key.full && /^[A-Z]/.test(key.full) && /[.!?]$/.test(key.full) && isSentence(key.full)) {
      const { tokens, end } = tokenize(key.full);
      return { ...base, type: "build", mode: TRANSLATE_RX.test(task) ? "translate" : "transform", answer: key.full, accept: [key.full], tiles: tokens, end, traps: trapsFor(tokens) };
    }
    if (wholeTarget) { const ty = typeDrill(base, key, blanks); return ty || { ...base, type: "recall" }; }
    let parts2 = parts;
    // «happens / is not - Sometimes it happens; …»: пояснение после « - » по-английски — отрезаем
    { const head = String(key.main).split(/\s+[—–-]\s+/)[0]; const hs = head.split(/\s*\/\s*/); if (head !== key.main && hs.length === blanks) parts2 = hs; }
    if (parts2.length !== blanks && blanks >= 2) { const cs = key.main.split(/\s*,\s*/); if (cs.length === blanks && cs.every((x) => /^[A-Za-z'’ ]{1,30}$/.test(x.trim()))) parts2 = cs; }
    if (parts2.length === blanks && blanks >= 2 && parts2.every((x) => /^[A-Za-z'’ ]{1,40}$/.test(x.trim()))) {
      const gp = parts2.map((p) => p.trim());
      const steps = gapSteps(base, qText, gp, fillBlanks(target, gp) || "", (key.alts || []).map(norm));
      if (steps) return steps;
    }
    if (parts.length === blanks) {
      const gp = parts.map((p) => p.replace(/[.!?]$/, ""));
      const full = fillBlanks(target, gp);
      if (full && isSentence(full) && !/→/.test(full)) {
        // собираем только то, что стоит в пропусках; предложение целиком показывается после проверки
        const gapText = gp.join(" ").replace(/\s+/g, " ").trim();
        const tiles = gapText.split(" ").filter(Boolean);
        const okAlt = new Set([...(key.alts || []), ...String(key.main || "").split(/\s*\/\s*/)].map(norm));
        const traps = gapTraps(tiles).filter((w) => !tiles.map((x) => x.toLowerCase()).includes(w.toLowerCase()) && !okAlt.has(norm(w)) && !key.both);
        if (HARD && blanks === 1 && !traps.length && tiles.length >= 2 && tiles.length <= 3) { const ty = typeDrill(base, key, blanks); if (ty && ty.type === "type") return { ...ty, src: "typed", full }; }
        if (tiles.length >= 2 || traps.length >= 1) return { ...base, type: "build", mode: "fill", answer: gapText, accept: [gapText], full, tiles, end: "", traps: traps.slice(0, 3) };
        const ty = typeDrill(base, key, blanks); if (ty) return { ...ty, full };
        return { ...base, type: "recall", full };
      }
    }
  }

  // 5) Ответ — целое предложение (перевод, трансформация, вопрос): берем ключ целиком
  const fullKey = (key.full && (key.full.length >= key.main.length || (/[а-яё]/i.test(key.main) && !/[а-яё]/i.test(key.full))) ? key.full : key.main).replace(/\s*\([^()]*\)\s*$/, "").trim();
  const ansSentence = fullKey.split(/\s+\/\s+(?=[A-Z])/);
  const first = ansSentence[0].trim();
  const allComplete = ansSentence.length === 1 || ansSentence.every((x) => /[.!?]$/.test(x.trim()));
  if (allComplete && /[A-Za-z]/.test(first) && isSentence(first) && !/[а-яё]/i.test(first)) {
    const { tokens, end } = tokenize(first);
    const accept = ansSentence.map((s) => s.trim()).concat(key.alts);
    return { ...base, type: "build", mode: TRANSLATE_RX.test(task) ? "translate" : "transform", answer: first, accept, tiles: tokens, end, traps: trapsFor(tokens) };
  }
  if (blanks >= 1) { const ty = typeDrill(base, key, blanks); if (ty) return ty; }
  return { ...base, type: "recall" };
}
// Короткий ответ в пропуск — ученик печатает сам. Совпадение с любым вариантом из ключа = верно;
// иначе приложение показывает ключ и спрашивает, совпадает ли по смыслу (ответ никогда не врет).
function typeDrill(base, key, blanks) {
  if (blanks !== 1 || key.both && !/\//.test(key.main)) return null;
  const main = String(key.main || "").replace(/\b([A-Za-z]+)\((n't|s|es|ed|d)\)/g, "$1/$1$2").replace(/\s*\([^()]*\)\s*/g, " ").replace(/^[—–-]\s*|\s*[—–-]\s*$/g, "").trim();
  // «widely / generally» — варианты; «if/whether she has finished» — вариант внутри фразы
  const expand = (v) => { const m = v.match(/(\S+)\/(\S+)/); if (!m) return [v]; return [...expand(v.replace(m[0], m[1])), ...expand(v.replace(m[0], m[2]))]; };
  const variants = main.split(/\s+\/\s+|\s+или\s+/).flatMap((x) => (x.split(/\s+/).length > 1 ? expand(x) : x.split("/"))).map((x) => x.replace(/[.!?]$/, "").replace(/^-/, "").trim()).filter(Boolean).concat(key.alts || []);
  const eng = variants.filter((v) => /^['’]?[A-Za-zА-Яа-яЁё][A-Za-zА-Яа-яЁё'’ -]*$/.test(v) && v.split(/\s+/).length <= 4);
  if (!eng.length || eng.length !== variants.length) return null;
  // сначала пробуем сделать выбор: варианты из подсказки и форм слов
  const okSet = new Set(eng.map((x) => x.toLowerCase()));
  const ans = eng[0]; const hint = parseHint(htmlToText(base.q || ""));
  let wrongs = hintDistractors(ans, hint, { ok: [...okSet], arrow: /→|->/.test(htmlToText(base.q || "")) }).filter((w) => !okSet.has(w.toLowerCase()));
  if (/^[A-Z]/.test(ans)) wrongs = wrongs.map((w) => w.charAt(0).toUpperCase() + w.slice(1));
  wrongs = [...new Set(wrongs)].slice(0, 3);
  if (wrongs.length >= 2) return { ...base, type: "choice", options: [ans, ...wrongs], correct: 0, src: "hint", accept: [...new Set(eng)] };
  return { ...base, type: "type", answer: eng[0], accept: [...new Set(eng)] };
}

// Пункт перевода: русское предложение → поле для ввода. Ключ: «I have known him since 2018. - пояснение»,
// варианты «(также: …)», «(или: …)», «A / B» — все засчитываются.
export function translationDrill(d, aHtml) {
  let t = htmlToText(aHtml).replace(/\s+/g, " ").trim();
  const alts = [];
  t = t.replace(/\s*\((?:также|или|тоже|допустимо и|допустимо|и)[:\s]+([^()]*)\)/gi, (m, x) => { if (!/[а-яё]/i.test(x)) alts.push(x.trim()); return ""; });
  let note = "";
  const nm = t.match(/^(.*?[A-Za-z0-9'’".!?)])\s+[—–-]\s+(.*[а-яё].*)$/i);
  if (nm) { t = nm[1].trim(); note = nm[2].trim(); }
  t = t.replace(/\s*\([^()]*[а-яё][^()]*\)\s*/gi, " ").trim();
  // «by (The samples were analysed by the team)»: короткий ответ + пример в скобках — пример в пояснение
  { const em = t.match(/^([^()]{1,30}?)\s*\(([^()]+)\)\s*$/); if (em && em[1].trim().split(/\s+/).length <= 3) { t = em[1].trim(); note = note || em[2].trim(); } }
  const mains = t.split(/\s+\/\s+(?=[A-Z])/).map((x) => x.trim()).filter(Boolean);
  if (!mains.length || /[а-яё]/i.test(mains[0]) || !/[A-Za-z]/.test(mains[0])) return null;
  // «допустимо и by now» — кусок, а не предложение: в пояснение, не в ответы
  const full = alts.filter((x) => x.split(/\s+/).length >= 3);
  const { options, tiles, traps, end, correct, answer, accept, full: _f, src, ...rest } = d;
  return { ...rest, type: "type", mode: "translate", src: "translate", answer: mains[0], accept: [...new Set([...mains, ...full])], note: note || d.note || "" };
}

// Диалог / связный текст с пропусками «____ (1)» и ключом-списком:
// каждый пропуск → отдельный пункт: строка диалога, где этот пропуск открыт,
// а остальные пропуски строки уже заполнены ответами из ключа.
const NUM_BLANK_RX = /(<code>\s*_{2,}\s*<\/code>|_{2,})\s*(?:<\/?i>\s*)*\(\s*(\d{1,2})\s*\)(?:\s*<\/i>)*/g;
export function splitNumberedBlanks(html, answers) {
  const lines = [...String(html || "").matchAll(/<(li|p)>([\s\S]*?)<\/\1>/g)].map((m) => m[2]);
  const keyMain = answers.map((a) => { const k = parseKey(a); return (k.main || "").split(/\s*\/\s*/)[0].replace(/^\s*(?:[A-Z][a-z]+day|the|on|in|at)\s+(?=\b)/, (x) => x); });
  const byNum = new Map();
  lines.forEach((line, li) => { for (const m of line.matchAll(NUM_BLANK_RX)) byNum.set(Number(m[2]), li); });
  if (byNum.size < 2 || byNum.size !== answers.length) return null;
  const out = [];
  for (let n = 1; n <= answers.length; n++) {
    if (!byNum.has(n)) return null;
    const line = lines[byNum.get(n)];
    const q = line.replace(NUM_BLANK_RX, (all, blank, k, off, str) => {
      const kk = Number(k);
      if (kk === n) return "<code>____</code>";
      const pk = parseKey(answers[kk - 1]);
      let fill = (pk.bolds[0] || pk.main || "").replace(/\s*\([^()]*\)\s*$/, "").trim();
      // ключ «— London» / «a small flat», а слово уже стоит после пропуска: оставляем только недостающее
      const after = htmlToText(str.slice(off + all.length)).toLowerCase().split(/\s+/).filter(Boolean);
      let fw = fill.split(/\s+/);
      for (let cut = fw.length - 1; cut >= 0; cut--) { const tail = fw.slice(cut).map((w) => w.toLowerCase().replace(/[.,!?]$/, "")); if (tail.every((w, j) => (after[j] || "").replace(/[.,!?]$/, "") === w)) { fw = fw.slice(0, cut); break; } }
      fill = fw.join(" ").trim();
      if (/^[—–-]?$/.test(fill)) return "";
      return `<b>${fill}</b>`;
    }).replace(/\s+((?:<\/?(?:i|em|span)[^>]*>)*<b>['’])/g, "$1");
    // длинная строка (связный текст) → только предложение, где открыт пропуск
    let shown = q;
    if (htmlToText(q).split(" ").length > 22) {
      const parts = q.split(/(?<=[.!?])\s+(?=[A-Z<])/);
      const hit = parts.find((x) => /<code>____<\/code>/.test(x));
      if (hit) shown = hit;
    }
    out.push(shown);
  }
  return out;
}

// Все задания темы
// Слова для сверки «правило упражнения относится к этому пункту».
const RULE_STOP = new Set("это этот эта эти как что или для при без под над его она они оно мы вы ты так уже еще там тут где когда чтобы тоже также есть быть был была было были нет вот все всё всех один одна одно the and for".split(" "));
function ruleWords(text) {
  const out = new Set();
  for (const w of String(text || "").toLowerCase().replace(/\u0451/g, "е").split(/[^a-zа-яàâäçéèêëîïôöùûüœæ]+/i)) {
    if (!w || RULE_STOP.has(w)) continue;
    if (/[а-я]/.test(w) ? w.length >= 3 : w.length >= 2) out.add(w);
  }
  return out;
}
function ruleTokens(rule) { return ruleWords(rule); }
function drillTokens(d) {
  const ans = [d.answer, ...(d.accept || []), ...(Array.isArray(d.options) ? d.options : []), ...(d.tiles || [])].map((x) => htmlToText(x)).join(" ");
  // Варианты по-русски — вопрос про перевод или значение: правило относится к пункту, только если
  // называет сам ответ. Варианты на изучаемом языке — правило может опираться на слова вопроса (ne … pas).
  const latinAnswer = /[a-zàâäçéèêëîïôöùûüœæ]/i.test(ans) || !ans.trim();
  return ruleWords(ans + (latinAnswer ? " " + htmlToText(d.q) : ""));
}

// Словарик страницы (Маргарита, 29.12: «почему нет перевода»). Перевод слова, данный на странице один раз
// («faux (неверно) — фо / фокс»), показывается у каждого пункта страницы, где это слово встречается:
// «Конечная x в faux — …» получает строку «faux — неверно». Не подставляется туда, где перевод и есть ответ
// (задание на перевод, либо слово перевода стоит среди вариантов или в ответе) — иначе ответ был бы виден.
const GL_LAT = "a-zà-ÿœ'’-";
// Страница французская (не английская): по надстрочным знакам и служебным словам в заданиях.
export function isFrenchDrills(drills) {
  const fr = /[àâçéèêëîïôùûœ]|(^|[^a-z])(je|j'|tu|nous|vous|ils|elles|c'est|n'est|est-ce|être|avoir|très|les|une|des|du|aux)(?![a-z])/i;
  const txt = (d) => htmlToText([d.q, ...(d.options || []), d.answer || ""].map((x) => String(x || "")).join(" "));
  const n = (drills || []).filter((d) => fr.test(txt(d))).length;
  return n >= 3 && n >= (drills || []).length * 0.1;
}
function applyPageGlossary(drills) {
  if (!isFrenchDrills(drills)) return; // английским страницам перевод слов не подставляем: правило Маргариты про французский
  // «(два.)» в конце пункта — перевод слова, точка там служебная (без нее однословный перевод не распознается)
  for (const d of drills) if (d.tr && /^[а-яё]/.test(d.tr) && /\.$/.test(d.tr) && d.tr.split(/\s+/).length <= 4) d.tr = d.tr.replace(/\.$/, "");
  const norm = (h) => htmlToText(String(h || "")).replace(/…/g, " ").replace(/’/g, "'").replace(/\s+/g, " ").trim();
  const gl = new Map();
  for (const d of drills) {
    const t = String(d.tr || "").trim(); if (!t) continue;
    const head = norm(d.q).replace(/\s*[—–-]\s*$/, "").replace(/\s+(читается|произносится|пишется)$/i, "").trim().toLowerCase();
    if (!head || /[а-яё]/i.test(head) || !/[a-zà-ÿœ]{2}/i.test(head) || head.split(" ").length > 4 || head.length > 40) continue; // только слово или короткое сочетание
    if (/[!?]$/.test(t) || t.split(/\s+/).length > 6) continue; // это перевод целого предложения, не слова
    if (!gl.has(head)) gl.set(head, t.replace(/\.\s*$/, ""));
  }
  if (!gl.size) return;
  const keys = [...gl.keys()].sort((x, y) => y.length - x.length);
  for (const d of drills) {
    if (d.tr || d.type === "pick") continue;
    const q = norm(d.q); if (!/[a-zà-ÿœ]{2}/i.test(q)) continue;
    if (/перев[оеё]д|перевед|значит|означает/i.test(q + " " + htmlToText(String(d.task || "")))) continue;
    const pool = norm([...(d.options || []), d.answer || "", ...(d.accept || [])].join(" | ")).toLowerCase().replace(/ё/g, "е");
    let rest = " " + q.toLowerCase() + " "; const found = [];
    for (const k of keys) {
      const re = new RegExp(`(^|[^${GL_LAT}])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![${GL_LAT}])`, "i");
      if (!re.test(rest)) continue;
      rest = rest.replace(re, "$1 ");
      const t = gl.get(k);
      const leak = t.toLowerCase().replace(/ё/g, "е").split(/[^а-я]+/).filter((w) => w.length >= 3).some((w) => pool.includes(w.slice(0, 5)));
      if (!leak) found.push(`${k} — ${t}`);
    }
    if (found.length) { d.tr = found.slice(0, 3).join("; "); d.trAuto = true; }
  }
}

export function buildTopicDrills(topic) {
  setHardTraps(levelIsHard(topic));
  const drills = []; const leads = {};
  const stats = { items: 0, choice: 0, build: 0, type: 0, recall: 0, pick: 0, whole: 0, mismatch: 0 };
  for (const ex of topic.exercises || []) {
    let qs = splitItems(ex.html);
    let as = splitItems(ex.answers);
    if (qs.length === 1 && !as.length && /^\[выбери\]/i.test(htmlToText(qs[0]))) { const m = String(ex.answers || "").match(/<li>([\s\S]*?)<\/li>/); if (m) as = [m[1]]; }
    if ((!qs.length || qs.length !== as.length) && as.length >= 2) {
      const nb = splitNumberedBlanks(ex.html, as);
      if (nb) qs = nb;
    }
    const meta = { topicId: topic.id, contrast: CONTRAST_RX.test(htmlToText(ex.title)), geo: /географ/i.test(topic.title || ""),
      adverbs: /наречи/i.test(topic.title || "") || /наречи/i.test(htmlToText(ex.title) + " " + htmlToText(ex.html).slice(0, 300)),
      articles: /артикл/i.test(topic.title || "") || /артикл|\ba\s*\/\s*an\b/i.test(htmlToText(ex.title) + " " + htmlToText(ex.html).slice(0, 300)) };
    if (!qs.length || !as.length) { stats.whole++; continue; }
    if (qs.length !== as.length) { stats.mismatch++; stats.whole++; continue; }
    // вводная часть упражнения (инструкция, текст про героя, банк слов) — показывается над каждым заданием,
    // иначе пункт вида «(Where) → …» нерешаем
    const cut = ex.html.search(/<ol[\s>]|<p>\s*(?:<[^>]+>)*\s*1\s*[.)]/);
    let lead = cleanHtml((cut > 0 ? ex.html.slice(0, cut) : "").replace(/<\/p>\s*<p>/g, "<br>"));
    // «Правило: …» — объяснение по теме упражнения: не показываем над заданием, а даем после неверного ответа
    let exRule = "";
    { const rm = htmlToText(lead).match(/Правило[:.]\s*([\s\S]{5,400})/i);
      if (rm) { exRule = rm[1].trim(); lead = lead.replace(/<p>\s*(?:<[^>]+>\s*)*Правило[:.][\s\S]*?<\/p>/i, "").replace(/(?:<br\s*\/?\s*>)?\s*Правило[:.][\s\S]*$/i, ""); } }
    if (htmlToText(lead).length > 3 && !qs.some((q) => lead.includes(q))) leads[ex.n] = lead;
    meta.leadText = htmlToText(lead);
    meta.exRule = exRule;
    const start = drills.length;
    for (let i = 0; i < qs.length; i++) {
      // творческие пункты («Имя, возраст, где живет») без ответа — пропускаем
      if (!htmlToText(as[i])) continue;
      const dd = buildDrill(ex, i, qs[i], as[i], meta);
      const d = Array.isArray(dd) ? dd[0] : dd;
      // перевод RU → EN: ученик печатает предложение сам, ответ сверяется с ключом (решение Маргариты 28.11)
      if (d.mode === "translate" || (!d.open && isTranslationItem(htmlToText(qs[i]), htmlToText(as[i])))) {
        const t = translationDrill(d, as[i]);
        if (t) { drills.push(t); stats.items++; stats.type++; stats.translation = (stats.translation || 0) + 1; continue; }
      }
      for (const x of Array.isArray(dd) ? dd : [dd]) { drills.push(x); stats.items++; stats[x.type]++; }
    }
    // «Правило: …» над упражнением — не пояснение к каждому пункту (Маргарита, 28.12: после ответа нужно
    // описание ответа ЭТОГО пункта, а не одна фраза на все). Свое пояснение пункта (note) берется из ключа.
    // Правило упражнения кладем отдельно (rule) и только тем пунктам, к которым оно относится; приложение
    // показывает его после неверного ответа, если у пункта нет своего пояснения.
    if (exRule) {
      const mine = drills.slice(start);
      const rt = ruleTokens(exRule);
      const hit = (x) => { for (const w of drillTokens(x)) if (rt.has(w)) return true; return false; };
      const sig = (x) => (x.type === "choice" && Array.isArray(x.options) ? x.options.map((o) => htmlToText(o).toLowerCase().trim()).sort().join("|") : "");
      const related = new Set(mine.filter(hit).map(sig).filter(Boolean));
      for (const x of mine) if (hit(x) || (sig(x) && related.has(sig(x)))) x.rule = exRule;
    }
    // Короткий ответ, который иначе пришлось бы печатать (транскрипция «при», буква «к», слово): варианты — ответы
    // соседних пунктов того же упражнения. Маргарита: в каждом задании должен быть выбор кнопками.
    {
      const own = drills.slice(start);
      const ansOf = (d) => String(parseKey(d.key).main || "").split(/\s*\/\s*/)[0].replace(/\s*\([^()]*\)\s*$/, "").replace(/[.!?]$/, "").trim();
      const short = (x) => x && x.split(/\s+/).length <= 6 && x.length <= 40 && /^[A-Za-zА-Яа-яЁё][A-Za-zА-Яа-яЁё'’~= -]*$/.test(x);
      const script = (x) => (/[А-Яа-яЁё]/.test(x) ? "cyr" : "lat");
      const poolAll = [...new Set(own.map(ansOf).filter(short).map((x) => x.replace(/^\(?[а-яa-z]\)\s*/i, "").toLowerCase()))];
      if (poolAll.length >= 3) own.forEach((d, idx) => {
        if (d.src === "typed" || d.mode === "translate" || d.mode === "fix" || (countBlanks(d.q) >= 2 && /\//.test(String(parseKey(d.key).main || ""))) || !((d.type === "type") || (d.type === "recall" && !d.open))) return;
        const ans = ansOf(d); if (!short(ans)) return;
        const pool = poolAll.filter((x) => script(x) === script(ans)); if (pool.length < 3) return;
        const okSet = new Set([ans, ...(parseKey(d.key).alts || [])].map((x) => x.toLowerCase()));
        // «robe — платье — «робэ» → …»: неверное чтение уже названо в пункте — оно и есть ловушка,
        // чужие чтения других слов не берем (Маргарита, 10.12)
        const qt0 = htmlToText(d.q);
        const em = qt0.match(/«([а-яё̀-ͯ\s-]{2,25})»\s*(?:→|->)\s*(?:…|\.{3})\s*$/i);
        if (script(ans) === "cyr" && em && em[1].trim().toLowerCase() !== ans.toLowerCase()) {
          const w0 = (qt0.match(/^([A-Za-zÀ-ÿœŒ'’-]{2,30})\b/) || [])[1];
          const extra = w0 ? readingWrongs(w0, ans).filter((x) => !okSet.has(x.toLowerCase()) && x.toLowerCase() !== em[1].trim().toLowerCase()).slice(0, 1) : [];
          stats[d.type]--; Object.assign(d, { type: "choice", options: [ans, em[1].trim(), ...extra], correct: 0, src: "fixread", accept: [...okSet] }); delete d.answer; stats.choice++; return;
        }
        // чтение русскими буквами: неверные варианты — от того же слова, а не чужие чтения
        const qw = (qt0.match(/^([A-Za-zÀ-ÿ'’-]{2,30})(?:\s*[—–-]\s*(…|\.{3}|_{2,}))?\s*$/) || [])[1];
        if (script(ans) === "cyr" && qw) {
          const rw = readingWrongs(qw, ans).filter((x) => !okSet.has(x.toLowerCase()));
          if (rw.length >= 1) { stats[d.type]--; Object.assign(d, { type: "choice", options: [ans, ...rw], correct: 0, src: "read", accept: [...okSet] }); delete d.answer; stats.choice++; return; }
        }
        const others = pool.filter((x) => !okSet.has(x));
        if (others.length < 2) return;
        // берем соседей по кругу — детерминированно, без повторов
        let wrongs = []; for (let step = 1; step <= pool.length && wrongs.length < 3; step++) { const c = pool[(pool.indexOf(ans.toLowerCase()) + step + pool.length) % pool.length]; if (c && !okSet.has(c) && !wrongs.includes(c)) wrongs.push(c); }
        if (wrongs.length < 2) return;
        // ключ «АБГ» прописными — ловушки в том же регистре, иначе ответ виден по регистру
        if (ans === ans.toUpperCase() && /[А-ЯA-Z]/.test(ans)) wrongs = wrongs.map((w) => w.toUpperCase());
        stats[d.type]--; Object.assign(d, { type: "choice", options: [ans, ...wrongs], correct: 0, src: "sib", accept: [...okSet] }); delete d.answer; stats.choice++;
      });
    }
    // «Вставь to или оставь пустым (—)»: все ответы упражнения — одно слово или прочерк → выбор из двух
    {
      const own = drills.slice(start);
      const mains = own.map((d) => String(parseKey(d.key).main || "").replace(/\s*\([^()]*\)\s*/g, "").trim());
      const words = [...new Set(mains.filter((m) => !/^[—–-]$/.test(m)))];
      if (own.length >= 4 && words.length === 1 && /^[A-Za-z']+$/.test(words[0]) && mains.some((m) => /^[—–-]$/.test(m)) && own.every((d) => countBlanks(d.q) === 1)) {
        own.forEach((d, k) => { stats[d.type]--; Object.assign(d, { type: "choice", src: "dash", options: [words[0], "ничего не нужно"], correct: /^[—–-]$/.test(mains[k]) ? 1 : 0 }); delete d.answer; delete d.accept; stats.choice++; });
      }
    }
  }
  for (const d of drills) stripOptionsFromQ(d);
  // Пара «А / Б» — это 50% угадывания. Третьим вариантом идет «оба»: чтобы его отбросить, надо знать,
  // что второй вариант неверен (Маргарита, 20.12). Делается после stripOptionsFromQ — иначе «А / Б» останется в вопросе.
  // Только пары из текста пункта и только латиница: к чтениям русскими буквами, артиклям и «верно / неверно» «оба» не подходит.
  {
    const PAIR_SRC = new Set(["alt", "midalt", "tail", "arrow", "inline", "ab"]);
    const lat = (x) => /^[A-Za-zÀ-ÿœŒ][A-Za-zÀ-ÿœŒ'’ .,!?-]*$/.test(x);
    const special = (x) => /^(a|an|the|без артикля|ничего не нужно|верно|неверно|да|нет|yes|no|true|false|оба|both)$/i.test(x) || /ошибк/i.test(x);
    for (const d of drills) {
      if (d.type !== "choice" || d.mode === "fix" || !PAIR_SRC.has(d.src) || !Array.isArray(d.options) || d.options.length !== 2) continue;
      const o = d.options.map((x) => htmlToText(x).trim());
      // пара чтений русскими буквами: третий вариант — еще одно неверное чтение того же слова
      if (o.every((x) => /^[а-яё~' -]+$/i.test(x))) {
        // варианты-описания («слитно / каждое слово отдельно», «читается / не читается») — не чтения слова:
        // из «слитно» третий вариант получался «слитнос» (страница Маргариты 18.12)
        if (o.some((x) => /^(слитно|раздельно|отдельно|вместе|каждое|каждый|читается|не читается|звучит|не звучит|слышно|не слышно|произносится|не произносится|носовой|обычное|обычный)(\s|$)/i.test(x) || /^(да|нет|верно|неверно)$/i.test(x) || /(^|\s)(слово|слова|буква|буквы|звук|слог|ударени[ея])(\s|$)/i.test(x))) continue;
        const qt = htmlToText(d.q); const ctxT = `${htmlToText(d.task || "")} ${qt}`;
        const wm = qt.replace(/^\s*(чтение|читается|как читается|произношение)\s*/i, "").match(/^([A-Za-zÀ-ÿœŒ'’][A-Za-zÀ-ÿœŒ'’ -]{0,40}?)\s*(?:→|->|—|–|-|:|\?|$)/);
        if (wm && /чтени|читае|произн|звуч/i.test(ctxT)) {
          const ex3 = readingWrongs(wm[1].trim(), o[d.correct]).filter((x) => !o.some((y) => y.toLowerCase() === x.toLowerCase()))[0];
          if (ex3) { d.options = [...d.options, ex3]; d.third = "read"; }
        }
        continue;
      }
      if (!o.every(lat) || o.some(special)) continue;
      d.options = [...d.options, "оба"]; d.third = "both";
    }
  }
  // «Знала / Не знала» убраны вообще (Маргарита, 09.12): пункт, который не стал интерактивным,
  // в тренировку ученика не попадает. stats.dropped — для чекера и алерта преподавателю.
  stats.dropped = 0;
  if (topic.source === "notion-student") {
    for (let i = drills.length - 1; i >= 0; i--) {
      if (drills[i].type === "recall") { drills.splice(i, 1); stats.dropped++; }
    }
    // Одинаковые правила подряд выдают ответ (фонетика: читается/не читается парами) — миксуем
    // пункты внутри упражнения, если все они одиночные самодостаточные вопросы (Маргарита, 09.12).
    // Перемешивание стабильное (по id), чтобы порядок не прыгал между пересборками.
    const seed = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
    const groups = new Map();
    drills.forEach((d, i) => { const g = groups.get(d.ex) || []; g.push(i); groups.set(d.ex, g); });
    for (const idx of groups.values()) {
      const items = idx.map((i) => drills[i]);
      const ok = items.length >= 5 && items.every((d) => !d.step && !d.full && ["choice", "type", "build"].includes(d.type));
      if (!ok) continue;
      const order = items.map((d, j) => [seed(d.id) ^ (j * 2654435761 >>> 0), j]).sort((a, b) => a[0] - b[0]).map((p) => p[1]);
      idx.forEach((pos, j) => { drills[pos] = items[order[j]]; });
    }
  }
  if (topic.source === "notion-student") applyPageGlossary(drills);
  return { drills, leads, stats };
}
