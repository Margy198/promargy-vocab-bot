// «Ответ никогда не врет»: правильный ответ задания обязан состоять из слов ключа Маргариты
// (или самого пункта). Общая проверка для check-exercises.mjs (страницы учеников) и lint-drills.mjs (курс).
// Появилась после check-up 20.12: пункт на форму глагола «... (be) in Turkish» с ключом «to be» стал
// заданием на артикль с ответом «без артикля», а «… car is very fast» при ключе «The car…» — «без артикля».
import { htmlToText, splitItems, isFrenchDrills } from "../netlify/lib/drill-builder.mjs";

const T = (h) => htmlToText(String(h || ""));
const low = (s) => T(s).toLowerCase().replace(/[’`]/g, "'").replace(/ё/g, "е");
const words = (s) => low(s).match(/[a-zà-ÿœа-я0-9]+(?:'[a-zà-ÿ]+)?/g) || [];
const SKIP_SRC = new Set(["legend", "dash", "geo"]);
const LABEL_RX = /^(верно, ошибки нет|есть ошибка|ничего не нужно)$/;

// raw — исходный текст пункта (до превращения в задание); если его нет, берется текст вопроса
export function answerNotFromKey(d, raw) {
  if (!d || SKIP_SRC.has(d.src)) return null;
  let ans = "";
  if (d.type === "choice" && Array.isArray(d.options)) ans = T(d.options[d.correct]);
  else if (d.type === "type" || d.type === "build") ans = String((d.accept && d.accept[0]) || d.answer || "");
  else return null;
  if (!ans || LABEL_RX.test(low(ans).trim())) return null;
  const src = `${T(d.key)} ${T(raw || "")} ${T(d.q)} ${T(d.full || "")} ${T(d.hint || "")}`;
  const pool = new Set(words(src)); const flat = low(src);
  for (const w of [...pool]) if (w.endsWith("n't")) { pool.add(w.slice(0, -3)); pool.add("not"); }
  if (/\bcan't\b/.test(flat)) pool.add("can"); if (/\bwon't\b/.test(flat)) pool.add("will");
  const bare = new Set([...pool].map((w) => w.replace(/'/g, "")));
  const miss = [];
  for (const w of words(ans.replace(/без артикля/gi, " ").replace(/…/g, " "))) {
    if (pool.has(w) || bare.has(w.replace(/'/g, ""))) continue;
    // приставка, ударный слог, стянутая форма — часть слова из ключа: «ir» в irresponsible, «TEA» в TEAcher, «'ll»
    if ((d.src === "sib" || d.src === "align" || /'/.test(w) || w.length <= 3) && flat.includes(w)) continue;
    miss.push(w);
  }
  if (miss.length) return `слов ответа «${ans.slice(0, 50)}» нет ни в ключе, ни в пункте: ${[...new Set(miss)].slice(0, 5).join(", ")}`;
  // «без артикля» — только когда ключ это прямо показывает: прочерк в начале ключа или перед следующим словом,
  // слова «без артикля / нулевой», либо в ключе соседние слова пункта стоят подряд без артикля
  if (d.type === "choice" && /без артикля/i.test(ans)) {
    const key = T(d.key); const q = T(d.q);
    const segs = q.split(/…|\.{3}|_{2,}/);
    const parts = ans.split(/\s*…\s*/);
    for (let g = 0; g < parts.length && g + 1 < segs.length; g++) {
      if (!/без артикля/i.test(parts[g])) continue;
      const prev = (segs[g].match(/[A-Za-z']+/g) || []).pop() || ""; const next = (segs[g + 1].replace(/^\s*\([^()]*\)/, "").match(/[A-Za-z']+/) || [""])[0];
      const e = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const ok = /без артикля|нулев|не нужен|no article|zero|∅/i.test(key) || /^\s*[—–-]/.test(key)
        || (next && new RegExp(`[—–-]\\s*${e(next)}\\b`, "i").test(key))
        || (prev && next && new RegExp(`\\b${e(prev)}\\s+${e(next)}\\b`, "i").test(key))
        || (!prev && next && new RegExp(`^\\W*${e(next)}\\b`, "i").test(key));
      if (!ok) return `ответ «без артикля» не подтвержден ключом «${key.slice(0, 50)}»`;
    }
  }
  return null;
}
// исходные тексты пунктов упражнения по номеру пункта
export function rawItems(ex) { try { return splitItems(ex.html); } catch { return []; } }

// «Вопрос уехал в кнопку» (Маргарита, 28.12): пункт «Vous ne pouvez pas? - Si! Здесь si значит — да / такой / если»
// давал кнопку «Si! Здесь si значит — да» рядом с «такой» и «если» — ответ виден по виду кнопки.
// Признак: в одном варианте есть тире-разделитель или конец предложения посреди текста, а в остальных нет.
export function optionLeak(d) {
  if (!d || d.type !== "choice" || !Array.isArray(d.options) || d.options.length < 2 || d.mode === "fix") return null;
  const txt = d.options.map((o) => String(o == null ? "" : o).replace(/<[^>]+>/g, "").trim());
  const dash = txt.map((t) => /\s[—–-]\s/.test(t));
  const mid = txt.map((t) => /[.!?]\s+\S/.test(t));
  for (const marks of [dash, mid]) {
    const n = marks.filter(Boolean).length;
    if (n >= 1 && n < txt.length && n <= 1) return `вариант «${txt[marks.indexOf(true)].slice(0, 50)}» содержит кусок вопроса`;
  }
  return null;
}

// Перевод виден у каждого слова и предложения на изучаемом языке (Маргарита: 25.11, 01.12, 08.12, 29.12 —
// «почему нет перевода, я много раз говорила»). Возвращает "hard" (страницу выдавать нельзя), "soft" (посмотри) или "".
//   hard — задание на чтение («faux — фо / фокс») без перевода слова; на французской странице — любой пункт,
//          где вопрос целиком на изучаемом языке и перевода нет;
//   soft — русская формулировка с иностранным словом внутри, либо ответ по-русски, который может быть и не переводом.
// Перевод не требуется там, где он и есть задание (в названии или вопросе «перевод», «значит»).
const LAT = "a-zà-ÿœ";
export const isFrenchPage = isFrenchDrills;
export function missingTranslation(d, french) {
  if (!d || d.tr || d.type === "pick") return "";
  const q = T(d.q).replace(/…/g, " ").replace(/\s+/g, " ").replace(/\s*[—–-]\s*$/, "").trim();
  if (!new RegExp(`[${LAT}]{2}`, "i").test(q)) return "";
  const title = T(d.task || "");
  if (/перев[оеё]д|перевед|значит|означает/i.test(q + " " + title)) return "";
  // перевод или подсказка смысла стоит в самом вопросе: «... femme (женщина)», «Il habite ... Canada. (в Канаде)»,
  // «Tu travailles ? (да, работаю)» — между словом и скобкой допускается знак конца предложения
  if (new RegExp(`[${LAT}0-9]\\s*[.!?…]*\\s*\\([а-яё][^()]*\\)`, "i").test(q)) return "";
  const core = q.replace(/\s+(читается|произносится|пишется)$/i, "").replace(/\([^()]*\)/g, " ").trim();
  const right = T((d.options && d.options[d.correct]) || (d.accept && d.accept[0]) || d.answer || "");
  const ansRu = /[а-яё]/i.test(right);
  if (!/[а-яё]/i.test(core)) {
    if (!new RegExp(`[${LAT}]{2}`, "i").test(core)) return "";
    const reading = d.mode !== "fix" && core.split(/\s+/).length <= 6 && /чтени|чита[ею]тся|читается|произнош|произнос/i.test(q + " " + title);
    // вариант-звук («а~ / о~ / э~», «носовой / обычное н») — тоже задание на чтение, а не на перевод
    const sound = d.mode !== "fix" && core.split(/\s+/).length <= 3 && (d.options || []).length >= 2 && (d.options || []).every((o) => /~/.test(T(o)) || /^(носов|обычн|читается|не читается|произносится|не произносится)/i.test(T(o).trim()));
    if (ansRu) return reading || (french && sound) ? "hard" : (french ? "soft" : "");
    return french ? "hard" : "";
  }
  if (!french) return "";
  // русская формулировка: ищем настоящее слово (от четырех букв, не «-er» и не «буква e»)
  const w = core.replace(new RegExp(`(^|\\s)-[${LAT}]+`, "gi"), " ").match(new RegExp(`(^|[^${LAT}'’-])[${LAT}'’]{4,}(?![${LAT}'’-])`, "i"));
  return w ? "soft" : "";
}
// Ответ написан в самом вопросе («habiter пишется — habiter / habitér»): верный вариант стоит в вопросе целым словом,
// а неверных там нет (если в вопросе названы все варианты, это формулировка «un или une», не подсказка).
export function answerInQuestion(d) {
  if (!d || d.type !== "choice" || d.mode === "fix" || !Array.isArray(d.options) || d.options.length < 2) return null;
  const q = " " + low(T(d.q).replace(/\([^()]*\)/g, " ")) + " ";
  const has = (o) => { const t = low(o).trim(); return t.length >= 3 && /[a-z]/.test(t) && q.includes(t) && new RegExp(`(^|[^${LAT}а-я0-9'-])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![${LAT}а-я0-9'-])`, "i").test(q); };
  if (!has(d.options[d.correct])) return null;
  if (d.options.some((o, i) => i !== d.correct && has(o))) return null;
  return `верный вариант «${T(d.options[d.correct]).slice(0, 40)}» уже написан в вопросе`;
}
