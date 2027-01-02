// Проверка выгрузки ошибок ученика из приложения в Notion (страница «Ошибки из приложения»).
// Хранилище и Notion подменяются: к настоящему Notion и боту тест не обращается.
// Запуск: node scripts/check-mistakes-export.mjs
import { readFileSync, writeFileSync, unlinkSync } from "node:fs"; import { fileURLToPath } from "node:url"; import path from "node:path";
import { mistakesDigest, cardScope, langOfName, folderFitsCard, MIST_EXPORT_DAYS } from "../netlify/lib/mistakes-digest.mjs";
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
const N = { pages: new Map(), calls: [], failPost: false, seq: 0, cards: { [studentPage]: "Вера" }, failCard: false };
const realNow = Date.now; const fresh = (days) => new Date(realNow() - days * DAY).toISOString();
globalThis.fetch = async (url, opt = {}) => { const u = String(url).replace("https://api.notion.com/v1", ""); const m = opt.method || "GET"; const body = opt.body ? JSON.parse(opt.body) : null; N.calls.push(`${m} ${u.replace(/[0-9a-f]{32}/g, "<id>").replace(/\?.*/, "")}`);
  const res = (status, data) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => data });
  if (m === "POST" && u === "/pages") { if (N.failPost) return res(403, { message: "Insufficient permissions for this endpoint." }); const id = String(++N.seq).padStart(32, "c"); N.pages.set(id, { parent: body.parent.page_id, title: body.properties.title.title[0].text.content, blocks: body.children.map((b, i) => ({ id: `${id}-${i}`, ...b })), archived: false }); return res(200, { id }); }
  let mm;
  if (m === "GET" && (mm = u.match(/^\/pages\/(\w+)$/)) && N.cards[mm[1]] !== undefined) return N.failCard ? res(502, { message: "bad gateway" }) : res(200, { id: mm[1], properties: { "Имя": { type: "title", title: [{ plain_text: N.cards[mm[1]] }] } } });
  if (m === "PATCH" && (mm = u.match(/^\/pages\/(\w+)$/))) { const p = N.pages.get(mm[1]); if (p && body.archived) p.archived = true; return res(200, {}); }
  if (m === "GET" && (mm = u.match(/^\/pages\/(\w+)$/))) { const p = N.pages.get(mm[1]); return p ? res(200, { id: mm[1], archived: p.archived }) : res(404, { message: "Could not find page" }); }
  if (m === "GET" && (mm = u.match(/^\/blocks\/(\w+)\/children/))) { const p = N.pages.get(mm[1]); return res(200, { results: p ? p.blocks : [], has_more: false }); }
  if (m === "DELETE" && (mm = u.match(/^\/blocks\/([\w-]+)$/))) { for (const p of N.pages.values()) p.blocks = p.blocks.filter((b) => b.id !== mm[1]); return res(200, {}); }
  if (m === "PATCH" && (mm = u.match(/^\/blocks\/(\w+)\/children$/))) { const p = N.pages.get(mm[1]); p.blocks.push(...body.children.map((b, i) => ({ id: `${mm[1]}-n${N.seq++}-${i}`, ...b }))); return res(200, {}); }
  return res(400, { message: "неожиданный запрос " + m + " " + u }); };
const run = async (id = chat) => { N.calls.length = 0; const log = []; await mod.__exportMistakes(id, log); return log; };
const state = (card = studentPage) => course.get(`card:${card}:mistexport`, { type: "json" });

let log = await run();
check("ошибок нет и страницы нет — к Notion не обращаемся", N.calls.length === 0 && log.length === 0, N.calls.join(", "));
await course.setJSON(`mist:${chat}`, { topics: { aaa: { title: "It takes (B1+)", at: fresh(1), items: { d1: { ex: 1, q: "It usually … nine hours", key: "takes", a: "is taking", n: 2, at: fresh(1) } }, results: { 1: { ok: 14, total: 20, at: fresh(1) } } } } });
await stats.setJSON(chat, { wrong: { "to postpone": 3 } }); await wordsS.setJSON(`words:${chat}`, [{ en: "to postpone", ru: "откладывать" }]);
log = await run(); let st = await state(); let pg = st && N.pages.get(st.pageId);
check("первая ошибка: создана страница на карточке ученика", N.calls.join(", ") === "GET /pages/<id>, POST /pages" && pg && pg.parent === studentPage && pg.title === "Ошибки из приложения", N.calls.join(", "));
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

// ---------- 3. одна страница на карточку: несколько аккаунтов, слова только из папок языка карточки
check("язык по названию: карточка и папки", langOfName("Маргарита Французский") === "fr" && langOfName("итальянский") === "it" && langOfName("French A1") === "fr" && langOfName("фр") === "fr" && langOfName("Вера") === null && langOfName("travel") === null && langOfName("Италия") === null && langOfName("Франция, поездка") === null && langOfName("friends") === null && langOfName("english") === "en");
check("папка без названного языка относится к английской карточке, но не к французской", folderFitsCard(null, "Вера") && folderFitsCard("travel", "Вера") && !folderFitsCard("французский", "Вера") && !folderFitsCard(null, "Маргарита Французский") && !folderFitsCard("итальянский", "Маргарита Французский") && folderFitsCard("Французский", "Маргарита Французский"));
const sc = cardScope([
  { mist: { topics: { t1: { title: "Тема", at: iso(2), items: { d1: { ex: 1, q: "vrai — …", key: "вре", a: "врэ", n: 1, at: iso(2) } }, results: { 1: { ok: 14, total: 20, at: iso(2) } } } } }, wrong: { affittare: 2, "le chat": 2, Enthusiasm: 3 }, vocab: [{ en: "affittare", ru: "арендовать", topic: "итальянский" }, { en: "le chat", ru: "кошка", topic: "французский" }] },
  { mist: { topics: { t1: { title: "Тема", at: iso(1), items: { d1: { ex: 1, q: "vrai — …", key: "вре", a: "врай", n: 2, at: iso(1) }, d2: { ex: 1, q: "coréen — …", key: "кореэ~", a: "кореэн", n: 1, at: iso(1) } }, results: { 1: { ok: 18, total: 20, at: iso(1) } } } } }, wrong: { "le chat": 1 }, vocab: [{ en: "Le chat", ru: "кошка", topic: "французский" }] },
], "Маргарита Французский");
const sd = mistakesDigest({ ...sc, now });
check("два аккаунта: ошибки сложены, ответ и счет — самые свежие", sd.lines.includes("упр. 1: «vrai — …» — ответил: «врай», верно: «вре» (ошибся 3 раза)") && sd.lines.some((l) => /coréen/.test(l)) && sd.lines.includes("Счет: упр. 1 — 18 из 20"), sd.lines.join(" | ").slice(0, 200));
check("французская карточка: слово из французской папки есть, итальянского и слова без папки нет", sd.lines.includes("le chat — кошка (ошибся 3 раза)") && !/affittare|Enthusiasm/.test(sd.lines.join()));
const se = mistakesDigest({ ...cardScope([{ mist: null, wrong: { affittare: 2, hello: 2, Enthusiasm: 3 }, vocab: [{ en: "affittare", ru: "арендовать", topic: "итальянский" }, { en: "hello", ru: "привет", topic: "travel" }] }], "Вера"), now });
check("английская карточка: тематическая папка и общая библиотека есть, итальянской папки нет", /hello — привет/.test(se.lines.join()) && /Enthusiasm/.test(se.lines.join()) && !/affittare/.test(se.lines.join()));
// связка: карточка с двумя аккаунтами, у каждого по прежней схеме своя страница
const card2 = "d".repeat(32), accA = "5001", accB = "70002"; N.cards[card2] = "Маргарита Французский";
await course.setJSON(`stu:${accA}:link`, { pageId: "e".repeat(32), studentPageId: card2 }); await course.setJSON(`stu:${accB}:link`, { pageId: "e".repeat(32), studentPageId: card2 });
const oldA = "1".repeat(32), oldB = "2".repeat(32);
for (const [id, acc] of [[oldA, accA], [oldB, accB]]) { N.pages.set(id, { parent: card2, title: "Ошибки из приложения", blocks: [{ id: id + "-0", type: "paragraph", paragraph: { rich_text: [{ text: { content: "старое" } }] } }], archived: false }); await course.setJSON(`stu:${acc}:mistexport`, { pageId: id, sig: "old", count: 1 }); }
await course.setJSON(`mist:${accA}`, { topics: { t1: { title: "Чтение", at: fresh(1), items: { d1: { ex: 1, q: "vrai — …", key: "вре", a: "врэ", n: 1, at: fresh(1) } }, results: {} } } });
await course.setJSON(`mist:${accB}`, { topics: { t1: { title: "Чтение", at: fresh(0), items: { d2: { ex: 1, q: "coréen — …", key: "кореэ~", a: "кореэн", n: 1, at: fresh(0) } }, results: {} } } });
await stats.setJSON(accA, { wrong: { affittare: 2, "le chat": 2 } }); await wordsS.setJSON(`words:${accA}`, [{ en: "affittare", ru: "арендовать", topic: "итальянский" }, { en: "le chat", ru: "кошка", topic: "французский" }]);
log = await run(accB); const liveCard = () => [...N.pages.entries()].filter(([, p]) => p.parent === card2 && !p.archived);
const lp = liveCard(); const lpText = lp.length ? JSON.stringify(lp[0][1].blocks) : "";
check("две страницы одной карточки: осталась одна, вторая убрана", lp.length === 1 && lp[0][0] === oldA && N.pages.get(oldB).archived, N.calls.join(", "));
check("на ней ошибки обоих аккаунтов и слово только из французской папки", /vrai/.test(lpText) && /coréen/.test(lpText) && /le chat — кошка/.test(lpText) && !/affittare|старое/.test(lpText));
check("в журнале: сколько аккаунтов и что лишняя страница убрана", /аккаунтов на карточке: 2/.test(log.join("|")) && /лишних страниц убрано: 1/.test(log.join("|")), log.join("|"));
log = await run(accA); check("синхронизация второго аккаунта той же карточки: к Notion не обращаемся", N.calls.length === 0, N.calls.join(", "));
const card3 = "f".repeat(32); N.cards[card3] = "Павел"; N.failCard = true; await course.setJSON(`stu:6001:link`, { pageId: "e".repeat(32), studentPageId: card3 }); await stats.setJSON("6001", { wrong: { hello: 2 } });
log = await run("6001"); check("название карточки не прочиталось: страницу не пишем, пробуем в следующий раз", !N.calls.includes("POST /pages") && /не прочитала название карточки/.test(log.join("|")) && !(await state(card3)), log.join("|")); N.failCard = false;
log = await run("6001"); check("со второй попытки страница создана", N.calls.includes("POST /pages") && [...N.pages.values()].some((p) => p.parent === card3 && /hello/.test(JSON.stringify(p.blocks))), N.calls.join(", "));

// ---------- 4. блок преподавателя: задания — от имени блока, слова — из словаря преподавателя, только своего языка
{
  const { teacherBlocks } = await import("../netlify/lib/student-notion-seed.mjs");
  const blk = teacherBlocks()[0]; const card4 = "9".repeat(32), adminId = "4242"; N.cards[card4] = "Маргарита итальянский";
  check("в списке есть блок преподавателя «Итальянский»", !!blk && /Итальянский/.test(blk.label), JSON.stringify(blk));
  if (blk) {
    await mod.__getStore("vocab-bot-admins").setJSON(adminId, { at: "x" });
    await course.setJSON(`stu:${blk.id}:link`, { pageId: "e".repeat(32), studentPageId: card4 });
    await course.setJSON(`mist:${blk.id}`, { topics: { it1: { title: "Passato prossimo", at: fresh(0), items: { d1: { ex: 1, q: "Ieri io … al mercato.", key: "sono andata", a: "ho andata", n: 1, at: fresh(0) } }, results: {} } } });
    await course.setJSON(`mist:${adminId}`, { topics: { fr1: { title: "Французская тема", at: fresh(0), items: { d9: { ex: 1, q: "vrai — …", key: "вре", a: "врэ", n: 1, at: fresh(0) } }, results: {} } } });
    await stats.setJSON(adminId, { wrong: { affittare: 2, "le chat": 2, hello: 2 } });
    await wordsS.setJSON(`words:${adminId}`, [{ en: "affittare", ru: "арендовать", topic: "итальянский" }, { en: "le chat", ru: "кошка", topic: "французский" }, { en: "hello", ru: "привет", topic: "travel" }]);
    log = await run(blk.id); const pg4 = [...N.pages.values()].find((p) => p.parent === card4 && !p.archived); const t4 = pg4 ? JSON.stringify(pg4.blocks) : "";
    check("страница блока: его ошибка в задании и итальянское слово из словаря преподавателя", /sono andata/.test(t4) && /affittare — арендовать/.test(t4), t4.slice(0, 160));
    check("французских и английских слов, французских заданий преподавателя на ней нет", !/le chat|hello|vrai/.test(t4));
  }
}
console.log(fails ? `\nНЕ ПРОШЛО: ${fails}` : "\nИтог: все проверки пройдены"); process.exit(fails ? 1 : 0);
