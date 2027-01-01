// Ошибки ученика из приложения → страница Notion «Ошибки из приложения» (Маргарита, 01.01.2027:
// «сделай так, чтобы ошибки учеников из приложения забирались для создания новых упражнений»).
// Здесь только сборка содержимого страницы из того, что бот уже хранит; запись в Notion —
// в course-rebuild-background.js (exportMistakes). Верные ответы — те, что пришли из ключа страницы.
import crypto from "node:crypto";

export const MIST_EXPORT_DAYS = 21; // сколько дней ошибка держится на странице
export const MIST_PAGE_TITLE = "Ошибки из приложения";
const MAX_TOPICS = 10, MAX_ITEMS = 12, MAX_WORDS = 25;
const MSK_MS = 3 * 3600 * 1000, DAY_MS = 24 * 3600 * 1000;
const cut = (v, n) => String(v === undefined || v === null ? "" : v).replace(/\s+/g, " ").trim().slice(0, n);
const ruDay = (ms) => { const d = new Date(ms + MSK_MS).toISOString(); return `${d.slice(8, 10)}.${d.slice(5, 7)}`; };
const times = (n) => { const a = n % 100, b = n % 10; return a > 10 && a < 20 ? "раз" : b >= 2 && b <= 4 ? "раза" : "раз"; };
const text = (content) => [{ type: "text", text: { content: cut(content, 1900) } }];
const para = (s) => ({ object: "block", type: "paragraph", paragraph: { rich_text: text(s) } });
const bullet = (s) => ({ object: "block", type: "bulleted_list_item", bulleted_list_item: { rich_text: text(s) } });
const toggle = (s, children) => ({ object: "block", type: "toggle", toggle: { rich_text: text(s), children } });

// mist  — запись mist:<chatId> (темы → задания с ошибками и счет по упражнениям);
// wrong — stats.wrong ученика: слово → сколько раз ошибся в лексике и еще не «победил» его;
// vocab — словарь ученика [{ en, ru }], нужен только ради перевода слова.
// Возвращает { count, sig, lines, blocks }: sig меняется только вместе с содержимым (время обновления в него не входит).
export function mistakesDigest({ mist, wrong, vocab, now = Date.now() } = {}) {
  const since = now - MIST_EXPORT_DAYS * DAY_MS;
  const fresh = (iso) => { const t = Date.parse(iso || ""); return Number.isFinite(t) && t >= since; };
  const topics = [];
  for (const t of Object.values((mist && mist.topics) || {})) {
    const items = Object.values((t && t.items) || {}).filter((m) => m && fresh(m.at) && cut(m.q, 10) && cut(m.key, 10))
      .sort((a, b) => (b.n || 1) - (a.n || 1) || String(b.at).localeCompare(String(a.at)));
    if (!items.length) continue;
    const results = Object.entries((t && t.results) || {}).filter(([, r]) => r && fresh(r.at) && r.total > 0)
      .map(([ex, r]) => ({ ex: Number(ex), ok: r.ok, total: r.total })).sort((a, b) => a.ex - b.ex);
    const last = Math.max(...items.map((m) => Date.parse(m.at)));
    topics.push({ title: cut(t.title, 120) || "без названия", last, total: items.length, items: items.slice(0, MAX_ITEMS), results });
  }
  topics.sort((a, b) => b.last - a.last);
  const shown = topics.slice(0, MAX_TOPICS);

  const ruOf = new Map((Array.isArray(vocab) ? vocab : []).filter((w) => w && w.en).map((w) => [String(w.en).toLowerCase(), cut(w.ru, 80)]));
  const words = Object.entries(wrong || {}).map(([en, n]) => ({ en: cut(en, 80), n: Number(n) || 0 })).filter((w) => w.en && w.n >= 2)
    .sort((a, b) => b.n - a.n || a.en.localeCompare(b.en)).slice(0, MAX_WORDS)
    .map((w) => ({ ...w, ru: ruOf.get(w.en.toLowerCase()) || "" }));

  const lines = []; const blocks = [];
  for (const t of shown) {
    const head = `«${t.title}» — заданий с ошибкой: ${t.total}, последняя ${ruDay(t.last)}`;
    const kids = [];
    if (t.results.length) kids.push(`Счет: ${t.results.map((r) => `упр. ${r.ex} — ${r.ok} из ${r.total}`).join("; ")}`);
    for (const m of t.items) {
      const a = cut(m.a, 160), n = m.n || 1;
      kids.push(`${m.ex ? `упр. ${m.ex}: ` : ""}«${cut(m.q, 220)}» — ${a ? `ответил: «${a}», ` : ""}верно: «${cut(m.key, 220)}»${n > 1 ? ` (ошибся ${n} ${times(n)})` : ""}`);
    }
    lines.push(head, ...kids);
    blocks.push(toggle(head, kids.map((k, i) => (i === 0 && t.results.length ? para(k) : bullet(k)))));
  }
  if (words.length) {
    const head = `Слова, которые не вспоминает в лексике: ${words.length}`;
    const kids = words.map((w) => `${w.en}${w.ru ? ` — ${w.ru}` : ""} (ошибся ${w.n} ${times(w.n)})`);
    lines.push(head, ...kids);
    blocks.push(toggle(head, kids.map(bullet)));
  }
  const count = shown.reduce((s, t) => s + t.items.length, 0) + words.length;
  const sig = crypto.createHash("sha1").update(JSON.stringify(lines)).digest("hex").slice(0, 16);
  const intro = `Страницу ведет бот @lexis_exercise_bot: здесь то, в чем ученик ошибся в приложении за последние ${MIST_EXPORT_DAYS} день (вопрос, его ответ, верный ответ из ключа). Обновлено ${ruDay(now)}. Руками не править — бот переписывает страницу целиком. Для новых упражнений: эти места включить обязательно, на том же правиле, но с другими предложениями.`;
  const body = blocks.length ? blocks : [para(`За последние ${MIST_EXPORT_DAYS} день ошибок в приложении нет.`)];
  return { count, sig, lines, blocks: [para(intro), ...body] };
}

// ---------- Одна страница на карточку ученика (Маргарита, 01.01.2027) ----------
// К одной карточке Notion могут быть привязаны несколько аккаунтов бота, а в одном аккаунте могут лежать слова
// разных языков (папки «итальянский», «французский»). На страницу карточки идут ошибки всех ее аккаунтов
// и слова только из папок ее языка.

// Язык по названию карточки или папки: «Маргарита Французский» → fr, папка «итальянский» → it. Не назван — null.
// Ловим название языка, а не страны: папка «Италия» с английскими словами для поездки остается английской.
// После кириллицы \b не работает, поэтому границы короткого кода заданы явно.
const LANGS = [
  ["fr", /французск|french|fran[cç]ais|(?:^|[^a-zа-яё])(?:fr|фр|франц)(?![a-zа-яё])/i],
  ["it", /итальянск|italian|(?:^|[^a-zа-яё])(?:it|ит|итал)(?![a-zа-яё])/i],
  ["de", /немецк|german|deutsch/i],
  ["es", /испанск|spanish|espa[nñ]ol/i],
  ["en", /английск|english|(?:^|[^a-zа-яё])(?:en|eng|англ)(?![a-zа-яё])/i],
];
export function langOfName(name) {
  const v = String(name || "");
  for (const [code, re] of LANGS) if (re.test(v)) return code;
  return null;
}
// Подходит ли папка карточке. Язык карточки по умолчанию — английский (так у всех учеников, кроме карточек,
// где язык назван в заголовке). Папка без названного языка (тематическая, «общие слова», слово из общей
// библиотеки) относится к английскому; папка с названным языком — только к карточке этого языка.
export function folderFitsCard(folder, cardTitle) {
  const card = langOfName(cardTitle) || "en";
  return (langOfName(folder) || "en") === card;
}
// accounts — [{ mist, wrong, vocab }] по каждому аккаунту карточки. Возвращает общие { mist, wrong, vocab } для mistakesDigest.
export function cardScope(accounts, cardTitle) {
  const topics = {}; const wrong = {}; const vocab = []; const seen = new Set();
  for (const a of accounts || []) {
    for (const [id, t] of Object.entries((a && a.mist && a.mist.topics) || {})) {
      if (!t) continue;
      const o = topics[id];
      if (!o) { topics[id] = { ...t, items: { ...(t.items || {}) }, results: { ...(t.results || {}) } }; continue; }
      if (String(t.at || "") > String(o.at || "")) { o.at = t.at; if (t.title) o.title = t.title; }
      for (const [k, m] of Object.entries(t.items || {})) {
        const e = o.items[k];
        if (!e) o.items[k] = m;
        else if (m) { const later = String(m.at || "") > String(e.at || "") ? m : e; o.items[k] = { ...later, n: (e.n || 1) + (m.n || 1) }; }
      }
      for (const [ex, r] of Object.entries(t.results || {})) { const e = o.results[ex]; if (!e || String((r && r.at) || "") > String(e.at || "")) o.results[ex] = r; }
    }
    const byEn = new Map((Array.isArray(a && a.vocab) ? a.vocab : []).filter((w) => w && w.en).map((w) => [String(w.en).toLowerCase(), w]));
    for (const [en, n] of Object.entries((a && a.wrong) || {})) {
      const w = byEn.get(String(en).toLowerCase());
      if (!folderFitsCard(w ? w.topic : null, cardTitle)) continue; // слова нет в словаре ученика — считаем его словом без папки
      wrong[en] = (wrong[en] || 0) + (Number(n) || 0);
      if (w && !seen.has(String(en).toLowerCase())) { seen.add(String(en).toLowerCase()); vocab.push(w); }
    }
  }
  return { mist: { topics }, wrong, vocab };
}
