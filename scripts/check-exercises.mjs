// Проверка страницы упражнений перед выдачей ученику: node scripts/check-exercises.mjs <файл.md> [...]
// Файл: первая строка — «# Название страницы», дальше содержимое страницы Notion
// (как отдает blocksToMarkdown / notion-fetch; ответы в <toggle>Ответы…</toggle> или разделом «## Ответы…»).
// Ловит: ответы, оставшиеся открытым текстом; пункты без кнопок («Показать ответ»); выпавшие упражнения
// и пункты; перепутанные ключи (ответ одного пункта у другого); счетчики.
import { readFileSync } from "node:fs";
import { normalizeHomework } from "../netlify/lib/homework-normalizer.mjs";
import { buildTopic } from "../netlify/lib/course-builder.mjs";
import { buildTopicDrills, htmlToText } from "../netlify/lib/drill-builder.mjs";
import { answerNotFromKey, optionLeak, rawItems, missingTranslation, isFrenchPage, answerInQuestion } from "./answer-check.mjs";

let bad = 0;
const strip = (h) => htmlToText(String(h || ""));
const norm = (s) => strip(s).toLowerCase().replace(/[^a-zа-яё0-9']+/gi, " ").trim();

for (const f of process.argv.slice(2)) {
  const raw = readFileSync(f, "utf8");
  const title = raw.split("\n")[0].replace(/^#\s*/, "").trim();
  const body = raw.split("\n").slice(1).join("\n");
  const problems = [];
  const warn = [];

  const nh = normalizeHomework(body, title);
  const topic = buildTopic({ id: f, level: nh.level || "", n: 1, emoji: "📒", title, kind: "topic", description: "", contains: "" }, nh.md);
  topic.source = "notion-student";
  const { drills, stats } = buildTopicDrills(topic);

  // 1. Ответы открытым текстом: в теории (вне упражнений) есть метка «Ответы» / «Ключи»
  const theory = (topic.sections || []).map((s) => [strip(s.html), ...(s.pages || []).map((p) => strip(p.title) + "\n" + strip(p.html))].join("\n")).join("\n");
  if (/(^|\n)\s*(ответы|ключи|answer)/i.test(theory)) problems.push("в ТЕОРИИ осталась секция ответов — ученик видит ответы открытым текстом");

  // 2. Упражнения без ключа — только для чтения (страшно, когда в них есть пункты)
  for (const ex of topic.exercises || []) {
    const li = (String(ex.html).match(/<li>/g) || []).length;
    if (!ex.answers && li >= 2) problems.push(`упражнение ${ex.n} «${strip(ex.title).slice(0, 40)}» (${li} пунктов) без ключа — в приложении только для чтения`);
    else if (!ex.answers) warn.push(`упражнение ${ex.n} «${strip(ex.title).slice(0, 40)}» без ключа и без пунктов — попадет в приложение простым текстом`);
  }

  // 3. Пункты, не ставшие интерактивными: для страниц учеников recall выбрасывается из тренировки
  // (правило Маргариты 09.12: никаких «Знала / Не знала»), поэтому каждый такой пункт — потеря
  if (stats.dropped > 0) problems.push(`пунктов не стали интерактивными и выпали из тренировки: ${stats.dropped} — проверь формат пункта и ключа`);

  // 4. Выпавшие пункты: сравниваем число пунктов <li> с числом drills по каждому упражнению
  for (const ex of topic.exercises || []) {
    const li = (String(ex.html).match(/<li>/g) || []).length;
    const got = drills.filter((d) => d.ex === ex.n).length;
    if (li >= 3 && got === 0) problems.push(`упражнение ${ex.n} «${strip(ex.title).slice(0, 40)}»: ${li} пунктов, в приложение не попало ни одного`);
    else if (li > 0 && got < li) warn.push(`упражнение ${ex.n}: пунктов ${li}, заданий ${got} (часть пунктов пропущена)`);
  }

  // 5. Перепутанные / дублирующиеся ключи: один и тот же ответ у разных пунктов
  const OWN_OPTIONS = new Set(["alt", "tail", "midalt", "inline", "ab", "arrow"]);
  const seen = new Map();
  for (const d of drills) {
    const a = norm((d.accept && d.accept[0]) || d.answer || (d.options && d.options[d.correct]) || "");
    if (!a || a.length < 12 || /^верно/.test(a)) continue; // «верно, ошибки нет» законно повторяется
    // Варианты записаны в самом пункте и ключ совпал с одним из них — сдвига быть не может:
    // два пункта с ответом «in the evening» в упражнении на предлоги законны.
    if (d.type === "choice" && OWN_OPTIONS.has(d.src)) continue;
    const k = `${d.ex}|${a}`;
    if (seen.has(k)) problems.push(`у пунктов ${seen.get(k) + 1} и ${d.i + 1} (упр. ${d.ex}) ОДИНАКОВЫЙ ответ «${a.slice(0, 40)}…» — ключи могли сдвинуться`);
    else seen.set(k, d.i);
  }

  // 6. Ответ виден в тексте соседнего вопроса (утечка следующих ответов)
  const qs = drills.map((d) => ({ i: d.i, ex: d.ex, q: norm(d.q) }));
  for (const d of drills) {
    const a = norm((d.accept && d.accept[0]) || d.answer || "");
    if (!a || a.length < 15) continue;
    for (const o of qs) {
      if (o.ex === d.ex && o.i === d.i) continue;
      if (o.q.includes(a)) problems.push(`ответ пункта ${d.i + 1} (упр. ${d.ex}) виден в тексте пункта ${o.i + 1} (упр. ${o.ex})`);
    }
  }

  // 7. Варианты через слеш остались в тексте вопроса (должны быть кнопками, а не частью задания)
  for (const d of drills) {
    const qt = strip(d.q).replace(/\([^()]*\)/g, ""); // слеш в скобках — подсказка «(not / send)», не варианты
    if (/\S\s+\/\s+\S/.test(qt) && d.type !== "recall") problems.push(`в вопросе пункта ${d.i + 1} (упр. ${d.ex}) остались варианты через слеш: «${qt.slice(0, 60)}»`);
  }

  // 8. Французская страница: у каждого пункта должен быть перевод, у ответа — чтение
  // (правило Маргариты 09.12: «перевод и чтение везде»). Страница французская, если в ключах
  // есть чтения русскими буквами [в квадратных скобках].
  const isFr = (topic.exercises || []).some((ex) => /\[[а-яё]/i.test(strip(ex.answers)));
  if (isFr) {
    let noTr = 0, noRd = 0, first = "";
    for (const d of drills) {
      const qt = strip(d.q);
      const hasRu = /[а-яё]/i.test(qt) || /[а-яё]/i.test(strip(d.tr || "")) || /[а-яё]/i.test(strip(d.note || ""));
      const optsRu = (d.options || []).some((o) => /[а-яё]/i.test(strip(o)));
      if (!hasRu && !optsRu) { noTr++; if (!first) first = qt.slice(0, 50); }
      const ansLat = /[a-z]/i.test(strip((d.accept && d.accept[0]) || d.answer || (d.options && d.options[d.correct]) || ""));
      if (ansLat && !d.rdA && !/[а-яё]/.test(strip(d.note || ""))) noRd++;
    }
    if (noTr) warn.push(`пунктов без перевода на русский: ${noTr} (первый: «${first}») — перевод должен быть у каждого`);
    if (noRd) warn.push(`французских ответов без чтения русскими буквами: ${noRd} — чтение должно быть в ключе [в скобках]`);
  }

  // 9. «Ответ никогда не врет»: правильный ответ должен состоять из слов ключа или самого пункта
  {
    const rawBy = new Map((topic.exercises || []).map((ex) => [ex.n, rawItems(ex)]));
    for (const d of drills) {
      const raws = rawBy.get(d.ex) || [];
      const why = answerNotFromKey(d, raws.length > d.i ? raws[d.i] : "");
      if (why) problems.push(`пункт ${d.i + 1} (упр. ${d.ex}): ответ не из ключа — ${why}`);
      const leak = optionLeak(d);
      if (leak) problems.push(`пункт ${d.i + 1} (упр. ${d.ex}): вопрос уехал в кнопку — ${leak}`);
    }
  }

  // 9а. Перевод у каждого слова и предложения на изучаемом языке (Маргарита, 29.12: «почему нет перевода»)
  {
    const french = isFrenchPage(drills);
    const hard = [], soft = [];
    for (const d of drills) { const m = missingTranslation(d, french); if (m) (m === "hard" ? hard : soft).push(`${d.i + 1} (упр. ${d.ex}) «${strip(d.q).slice(0, 40)}»`); }
    if (hard.length) problems.push(`нет перевода: ${hard.length} пункт(ов) — ${hard.slice(0, 4).join("; ")}${hard.length > 4 ? "; …" : ""}. Допиши перевод в пункт: «faux (неверно) — фо / фокс» или в конец пункта «… (Он живет в Париже.)»; достаточно дать перевод слова один раз на странице`);
    if (soft.length) warn.push(`возможно, нет перевода: ${soft.length} пункт(ов) — ${soft.slice(0, 4).join("; ")}${soft.length > 4 ? "; …" : ""}. Если ответ пункта не перевод, допиши перевод слова; если перевод выдал бы ответ — поставь его в пояснение ключа`);
    for (const d of drills) { const a = answerInQuestion(d); if (a) warn.push(`пункт ${d.i + 1} (упр. ${d.ex}): возможно, ответ виден в вопросе — ${a}`); }
  }

  // 10. Качество страницы (правила 20.12): это не поломки, а то, что делает задания слишком легкими
  {
    const ch = drills.filter((d) => d.type === "choice" && d.mode !== "fix");
    const two = ch.filter((d) => (d.options || []).length === 2 && d.src !== "tf");
    if (two.length) warn.push(`заданий с выбором всего из двух вариантов: ${two.length} (первое: «${strip(two[0].q).slice(0, 45)}») — пиши в пункте три варианта`);
    const typed = drills.filter((d) => d.type === "type" || d.mode === "fix" || (d.type === "build" && (d.tiles || []).length >= 4)).length;
    const hard = !/^A/i.test(nh.level || "B");
    if (hard && drills.length >= 10 && typed * 3 < drills.length) warn.push(`заданий, где ответ надо вписать или собрать самому: ${typed} из ${drills.length} (${Math.round((100 * typed) / drills.length)}%) — ориентир не меньше трети: добавь перевод или «раскрой скобки» без вариантов`);
    if (title.length > 40) warn.push(`название страницы ${title.length} символов — ученик видит его в списке и в шапке; ориентир до 40, уровень и дату держи в первой строке страницы`);
  }

  const types = {};
  for (const d of drills) types[d.type + (d.mode ? ":" + d.mode : "")] = (types[d.type + (d.mode ? ":" + d.mode : "")] || 0) + 1;
  console.log(`\n=== ${title.slice(0, 70)}`);
  console.log(`  упражнений: ${(topic.exercises || []).length}, заданий: ${drills.length} ${JSON.stringify(types)}`);
  for (const p of problems) console.log(`  ❌ ${p}`);
  for (const w of warn) console.log(`  ⚠️ ${w}`);
  if (!problems.length && !warn.length) console.log("  ✅ чисто");
  if (problems.length) bad += 1;
}
process.exit(bad ? 1 : 0);
