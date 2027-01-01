// Проверка выгрузки ошибок ученика из приложения в Notion (страница «Ошибки из приложения»).
// Хранилище и Notion подменяются: к настоящему Notion и боту тест не обращается.
// Запуск: node scripts/check-mistakes-export.mjs
import { readFileSync, writeFileSync, unlinkSync } from "node:fs"; import { fileURLToPath } from "node:url"; import path from "node:path";
import { mistakesDigest, MIST_EXPORT_DAYS } from "../netlify/lib/mistakes-digest.mjs";
const here = path.dirname(fileURLToPath(import.meta.url)); const fdir = path.join(here, "../netlify/functions");
let fails = 0; const check = (name, cond, extra = "") => { if (!cond) fails++; console.log(`${cond ? "✅" : "❌"} ${name}${extra ? " — " + extra : ""}`); };
const DAY = 24 * 3600 * 1000, now = Date.parse("2027-01-01T15:00:00Z"); const iso = (d) => new Date(now - d * DAY).toISOString();

// ---------- 1. сборка содержимого
const mist = { topics: {
  aaa: { title: "It takes: подлежащее обязательно (B1+)", at: iso(1), items: {
    d1: { ex: 1, q: "It usually … nine hours", key: "takes", a: "is taking", n: 3, at: iso(1) },
    d2: { ex: 3, q: "Takes me an hour to get there", key: "It takes me an hour to get there", a: "Ошибки нет", n: 1, at: iso(2) },
    d3: { ex: 2, q: "старое задание", key: "old", a: "x", n: 5, at: iso(40) } },
    results: { 1: { ok: 14, total: 20, at: iso(1) }, 2: { ok: 9, total: 20, at: iso(40) } } },
  bbb: { title: "Старая тема", at: iso(60), items: { d9: { ex: 1, q: "q", key: "k", a: "a", n: 2, at: iso(60) } }, results: {} },
  ccc: { title: "Чтение: сервёз", at: iso(0), items: { d5: { ex: 1, q: "faux — …", key: "фо", a: "фокс", n: 2, at: iso(0) }, d6: { ex: 1, q: "", key: "", a: "", n: 1, at: iso(0) } }, results: {} } } };
const wrong = { "to postpone": 4, "tentative": 2, "once": 1 }; const vocab = [{ en: "to postpone", ru: "откладывать" }, { en: "Tentative", ru: "предварительный" }];
const d = mistakesDigest({ mist, wrong, vocab, now });
const flat = JSON.stringify(d.blocks);
check("в сборку попали только ошибки за последние " + MIST_EXPORT_DAYS + " день", d.lines.some((l) => /is taking/.test(l)) && !/старое задание|Старая тема/.test(flat));
check("свежая тема идет первой", /Чтение: сервёз/.test(d.lines[0]), d.lines[0]);
check("строка ошибки: вопрос, ответ ученика, верный ответ, сколько раз", d.lines.includes("упр. 1: «It usually … nine hours» — ответил: «is taking», верно: «takes» (ошибся 3 раза)"));
check("счет упражнения есть, устаревший счет не показан", d.lines.includes("Счет: упр. 1 — 14 из 20") && !/9 из 20/.test(flat));
check("пустая запись без вопроса и ключа пропущена", d.count === 5, "count " + d.count);
check("слова: только с двумя и более ошибками, с переводом", d.lines.includes("to postpone — откладывать (ошибся 4 раза)") && d.lines.includes("tentative — предварительный (ошибся 2 раза)") && !/once/.test(flat));
check("отпечаток не зависит от времени выгрузки", mistakesDigest({ mist, wrong, vocab, now: now + 3600e3 }).sig === d.sig);
check("отпечаток меняется вместе с содержимым", mistakesDigest({ mist, wrong: { ...wrong, once: 2 }, vocab, now }).sig !== d.sig);
const okBlock = (b) => b.object === "block" && b[b.type] && Array.isArray(b[b.type].rich_text) && b[b.type].rich_text.every((r) => r.type === "text" && r.text.content.length > 0 && r.text.content.length <= 2000) && (!b[b.type].children || (b[b.type].children.length <= 100 && b[b.type].children.every(okBlock)));
check("блоки Notion правильной формы, не больше 100 на уровень", d.blocks.length <= 100 && d.blocks.every(okBlock));
const empty = mistakesDigest({ mist: null, wrong: {}, vocab: [], now });
check("без ошибок: count 0 и строка «ошибок нет»", empty.count === 0 && /ошибок в приложении нет/.test(JSON.stringify(empty.blocks)));
const big = { topics: {} }; for (let t = 0; t < 30; t++) { big.topics["t" + t] = { title: "Тема " + t, at: iso(1), items: {}, results: {} }; for (let i = 0; i < 40; i++) big.topics["t" + t].items["d" + i] = { ex: 1, q: "вопрос " + "x".repeat(300), key: "ключ", a: "ответ", n: 1, at: iso(1) }; }
const bd = mistakesDigest({ mist: big, wrong: Object.fromEntries(Array.from({ length: 80 }, (_, i) => ["w" + i, 3])), vocab: [], now });
check("большой объем обрезается: до 10 тем по 12 заданий и 25 слов", bd.blocks.length === 12 && bd.blocks.every(okBlock) && bd.count === 10 * 12 + 25, `блоков ${bd.blocks.length}, count ${bd.count}`);

// ---------- 2. запись в Notion (подмена хранилища и Notion)
const src = readFileSync(path.join(fdir, "course-rebuild-background.js"), "utf8");
const stub = `const __mem = new Map();
const getStore = (name) => { const n = typeof name === "string" ? name : (name && name.name) || "x"; if (!__mem.has(n)) __mem.set(n, new Map()); const s = __mem.get(n);
  return { get: async (k, o) => { const v = s.get(k); return v === undefined ? null : (o && o.type === "json" ? JSON.parse(v) : v); }, setJSON: async (k, v) => { s.set(k, JSON.stringify(v)); }, set: async (k, v) => { s.set(k, String(v)); }, delete: async (k) => { s.delete(k); }, list: async () => ({ blobs: [...s.keys()].map((key) => ({ key })) }) }; };
export const __getStore = getStore;`;
const imp = 'import { getStore } from "@netlify/blobs";'; if (!src.includes(imp)) { console.log("❌ не нашла импорт хранилища в фоновой функции"); process.exit(1); }
const tmp = path.join(fdir, "_tmp_mistexport.mjs"); writeFileSync(tmp, src.replace(imp, stub) + "\nexport const __exportMistakes = exportMistakes;\n");
let mod; try { mod = await import(tmp); } finally { try { unlinkSync(tmp); } catch (e) {} }
process.env.NOTION_TOKEN = "test"; const chat = "4242", studentPage = "a".repeat(32);
const course = mod.__getStore("vocab-bot-course"), stats = mod.__getStore("vocab-bot-stats"), wordsS = mod.__getStore("vocab-bot-words");
await course.setJSON(`stu:${chat}:link`, { pageId: "b".repeat(32), studentPageId: studentPage });
// Notion: страницы и их блоки в памяти
const N = { pages: new Map(), calls: [], failPost: false, seq: 0 };
const realNow = Date.now; const fresh = (days) => new Date(realNow() - days * DAY).toISOString();
globalThis.fetch = async (url, opt = {}) => { const u = String(url).replace("https://api.notion.com/v1", ""); const m = opt.method || "GET"; const body = opt.body ? JSON.parse(opt.body) : null; N.calls.push(`${m} ${u.replace(/[0-9a-f]{32}/g, "<id>").replace(/\?.*/, "")}`);
  const res = (status, data) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => data });
  if (m === "POST" && u === "/pages") { if (N.failPost) return res(403, { message: "Insufficient permissions for this endpoint." }); const id = String(++N.seq).padStart(32, "c"); N.pages.set(id, { parent: body.parent.page_id, title: body.properties.title.title[0].text.content, blocks: body.children.map((b, i) => ({ id: `${id}-${i}`, ...b })), archived: false }); return res(200, { id }); }
  let mm;
  if (m === "GET" && (mm = u.match(/^\/pages\/(\w+)$/))) { const p = N.pages.get(mm[1]); return p ? res(200, { id: mm[1], archived: p.archived }) : res(404, { message: "Could not find page" }); }
  if (m === "GET" && (mm = u.match(/^\/blocks\/(\w+)\/children/))) { const p = N.pages.get(mm[1]); return res(200, { results: p ? p.blocks : [], has_more: false }); }
  if (m === "DELETE" && (mm = u.match(/^\/blocks\/([\w-]+)$/))) { for (const p of N.pages.values()) p.blocks = p.blocks.filter((b) => b.id !== mm[1]); return res(200, {}); }
  if (m === "PATCH" && (mm = u.match(/^\/blocks\/(\w+)\/children$/))) { const p = N.pages.get(mm[1]); p.blocks.push(...body.children.map((b, i) => ({ id: `${mm[1]}-n${N.seq++}-${i}`, ...b }))); return res(200, {}); }
  return res(400, { message: "неожиданный запрос " + m + " " + u }); };
const run = async () => { N.calls.length = 0; const log = []; await mod.__exportMistakes(chat, log); return log; };
const state = () => course.get(`stu:${chat}:mistexport`, { type: "json" });

let log = await run();
check("ошибок нет и страницы нет — к Notion не обращаемся", N.calls.length === 0 && log.length === 0, N.calls.join(", "));
await course.setJSON(`mist:${chat}`, { topics: { aaa: { title: "It takes (B1+)", at: fresh(1), items: { d1: { ex: 1, q: "It usually … nine hours", key: "takes", a: "is taking", n: 2, at: fresh(1) } }, results: { 1: { ok: 14, total: 20, at: fresh(1) } } } } });
await stats.setJSON(chat, { wrong: { "to postpone": 3 } }); await wordsS.setJSON(`words:${chat}`, [{ en: "to postpone", ru: "откладывать" }]);
log = await run(); let st = await state(); let pg = st && N.pages.get(st.pageId);
check("первая ошибка: создана страница на карточке ученика", N.calls.join(", ") === "POST /pages" && pg && pg.parent === studentPage && pg.title === "Ошибки из приложения", N.calls.join(", "));
check("на странице есть ошибка и слово", pg && /is taking/.test(JSON.stringify(pg.blocks)) && /to postpone — откладывать/.test(JSON.stringify(pg.blocks)));
check("в журнале синхронизации строка о записи", /в Notion записано 2/.test(log.join("|")), log.join("|"));
log = await run(); check("ничего не изменилось — к Notion не обращаемся", N.calls.length === 0, N.calls.join(", "));
const m2 = await course.get(`mist:${chat}`, { type: "json" }); m2.topics.aaa.items.d2 = { ex: 2, q: "He … me yesterday", key: "told", a: "has told", n: 1, at: fresh(0) }; await course.setJSON(`mist:${chat}`, m2);
const before = pg.blocks.length; log = await run(); pg = N.pages.get((await state()).pageId);
check("новая ошибка: та же страница переписана целиком, без дублей", N.pages.size === 1 && N.calls[0] === "GET /pages/<id>" && N.calls.filter((c) => c.startsWith("DELETE")).length === before && N.calls[N.calls.length - 1] === "PATCH /blocks/<id>/children" && pg.blocks.length === before && /has told/.test(JSON.stringify(pg.blocks)), N.calls.join(", "));
pg.archived = true; m2.topics.aaa.items.d3 = { ex: 2, q: "She … already", key: "has left", a: "left", n: 1, at: fresh(0) }; await course.setJSON(`mist:${chat}`, m2);
log = await run(); st = await state();
check("страницу удалили руками — заведена новая", N.pages.size === 2 && N.calls.includes("POST /pages") && !N.pages.get(st.pageId).archived, N.calls.join(", "));
N.failPost = true; N.pages.get(st.pageId).archived = true; m2.topics.aaa.items.d4 = { ex: 2, q: "q4 …", key: "k4", a: "a4", n: 1, at: fresh(0) }; await course.setJSON(`mist:${chat}`, m2); const sigBefore = st.sig;
log = await run(); st = await state();
check("Notion отказал — синхронизация не падает, в журнале причина, состояние не тронуто", /не записались \(Notion 403/.test(log.join("|")) && st.sig === sigBefore, log.join("|"));
N.failPost = false; await course.setJSON(`mist:${chat}`, { topics: {} }); await stats.setJSON(chat, { wrong: {} }); N.pages.get(st.pageId).archived = false;
log = await run(); pg = N.pages.get((await state()).pageId);
check("ошибки ушли (все исправлено или устарело) — на странице «ошибок нет»", /ошибок в приложении нет/.test(JSON.stringify(pg.blocks)) && !/is taking/.test(JSON.stringify(pg.blocks)));
console.log(fails ? `\nНЕ ПРОШЛО: ${fails}` : "\nИтог: все проверки пройдены"); process.exit(fails ? 1 : 0);
