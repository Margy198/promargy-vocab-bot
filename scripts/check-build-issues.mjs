// Проверка схемы «проблемную страницу сначала чиним, преподавателю — только итог».
// Хранилище, Notion и отправка сообщений подменяются: настоящих запросов тест не делает.
// Запуск: node scripts/check-build-issues.mjs
import { readFileSync, writeFileSync, unlinkSync } from "node:fs"; import { fileURLToPath } from "node:url"; import path from "node:path";
import { trackIssues, issuesListBlocks, ISSUE_GRACE_MS } from "../netlify/lib/build-issues.mjs";
const here = path.dirname(fileURLToPath(import.meta.url)); const fdir = path.join(here, "../netlify/functions");
let fails = 0; const check = (name, cond, extra = "") => { if (!cond) fails++; console.log(`${cond ? "✅" : "❌"} ${name}${extra ? " — " + extra : ""}`); };
const T = (id, title, issues, extra = {}) => ({ id, title, ...(issues ? { issues } : {}), ...extra });
const ISS = ["«Страница А»: 2 пункт(ов) не стали интерактивными и выпали из тренировки — проверь формат пунктов и ключа"];

// ---------- 1. учет между сборками
const t0 = Date.parse("2027-01-02T10:00:00Z");
let r = trackIssues(null, [T("a", "Страница А", ISS), T("b", "Страница Б")], t0, new Set());
check("первая сборка по новой схеме: старые проблемы в починку не идут и сообщений не дают", r.listed.length === 0 && !r.fixed.length && !r.stale.length && r.state.pages.a.legacy === true);
r = trackIssues(null, [T("a", "Страница А", ISS)], t0, new Set(["a"]));
check("первая сборка: проблема, появившаяся прямо сейчас, идет в починку", r.listed.length === 1 && !r.state.pages.a.legacy && !r.stale.length);
let st = trackIssues({ pages: {} }, [T("a", "Страница А", ISS), T("b", "Страница Б")], t0).state;
r = trackIssues({ pages: {} }, [T("a", "Страница А", ISS)], t0);
check("новая проблема: в очереди на починку, преподавателю ничего", r.listed.length === 1 && r.listed[0].id === "a" && !r.fixed.length && !r.stale.length);
r = trackIssues(st, [T("a", "Страница А", ISS), T("b", "Страница Б")], t0 + 3600e3);
check("через час проблема на месте: по-прежнему молчим, время отсчета не сдвигается", !r.stale.length && !r.fixed.length && r.state.pages.a.since === st.pages.a.since);
r = trackIssues(st, [T("a", "Страница А"), T("b", "Страница Б")], t0 + 2 * 3600e3);
check("страница собралась чисто: преподавателю «исправлено», очередь пуста", r.fixed.join() === "Страница А" && r.listed.length === 0 && !r.state.pages.a);
r = trackIssues(st, [T("a", "Страница А", ISS)], t0 + ISSUE_GRACE_MS + 60e3);
check("за сутки не исправилось: одно сообщение о проблеме", r.stale.length === 1 && r.state.pages.a.alerted === true && r.listed.length === 1);
const r2 = trackIssues(r.state, [T("a", "Страница А", ISS)], t0 + ISSUE_GRACE_MS + 2 * 3600e3);
check("дальше о той же проблеме не повторяем", !r2.stale.length && !r2.fixed.length);
const r3 = trackIssues(r.state, [T("a", "Страница А")], t0 + ISSUE_GRACE_MS + 3 * 3600e3);
check("потом исправилась: «исправлено»", r3.fixed.join() === "Страница А");
r = trackIssues(st, [T("b", "Страница Б")], t0 + 3600e3);
check("страницу удалили из Notion: запись снята без сообщений", !r.fixed.length && !r.stale.length && !r.state.pages.a);
r = trackIssues(st, [T("a", "Страница А", null, { skipped: true })], t0 + 3600e3);
check("страница перестала браться в приложение: «исправлено» не шлем", !r.fixed.length);
const leg = trackIssues(null, [T("a", "Страница А", ISS)], t0, new Set()).state;
check("старая проблема со временем исправилась: тоже «исправлено»", trackIssues(leg, [T("a", "Страница А")], t0 + 5 * 24 * 3600e3).fixed.length === 1 && !trackIssues(leg, [T("a", "Страница А", ISS)], t0 + 5 * 24 * 3600e3).stale.length);
const b1 = issuesListBlocks([{ id: "4442f2f8-690d-811d-92fa-e7bcd9043fb4", title: "Страница А", issues: ISS, since: new Date(t0).toISOString() }]);
const okBlock = (b) => b.object === "block" && b[b.type] && b[b.type].rich_text.every((x) => x.text.content.length > 0 && x.text.content.length <= 2000) && (!b[b.type].children || b[b.type].children.every(okBlock));
check("список для Notion: ссылка на страницу и текст проблемы, блоки правильной формы", b1.blocks.every(okBlock) && JSON.stringify(b1.blocks).includes("https://app.notion.com/p/4442f2f8690d811d92fae7bcd9043fb4") && JSON.stringify(b1.blocks).includes("не стали интерактивными"));
check("отпечаток списка не зависит от времени", issuesListBlocks([{ id: "x", title: "Страница А", issues: ISS, since: new Date(t0 + 9e6).toISOString() }]).sig === issuesListBlocks([{ id: "x", title: "Страница А", issues: ISS, since: new Date(t0).toISOString() }]).sig);

// ---------- 2. в связке с хранилищем, Notion и отправкой сообщения
const src = readFileSync(path.join(fdir, "course-rebuild-background.js"), "utf8");
const stub = `const __mem = new Map();
const getStore = (name) => { const n = typeof name === "string" ? name : (name && name.name) || "x"; if (!__mem.has(n)) __mem.set(n, new Map()); const s = __mem.get(n);
  return { get: async (k, o) => { const v = s.get(k); return v === undefined ? null : (o && o.type === "json" ? JSON.parse(v) : v); }, setJSON: async (k, v) => { s.set(k, JSON.stringify(v)); }, set: async (k, v) => { s.set(k, String(v)); }, delete: async (k) => { s.delete(k); }, list: async () => ({ blobs: [...s.keys()].map((key) => ({ key })) }) }; };
export const __getStore = getStore;`;
const imp = 'import { getStore } from "@netlify/blobs";'; if (!src.includes(imp)) { console.log("❌ не нашла импорт хранилища в фоновой функции"); process.exit(1); }
const tmp = path.join(fdir, "_tmp_issues.mjs"); writeFileSync(tmp, src.replace(imp, stub) + "\nexport const __handleBuildIssues = handleBuildIssues;\n");
let mod; try { mod = await import(tmp); } finally { try { unlinkSync(tmp); } catch (e) {} }
process.env.NOTION_TOKEN = "test"; process.env.URL = "https://bot.test"; process.env.TELEGRAM_WEBHOOK_SECRET = "s";
const chat = "4242", card = "a".repeat(32); const course = mod.__getStore("vocab-bot-course");
await course.setJSON(`stu:${chat}:link`, { pageId: "b".repeat(32), studentPageId: card });
const N = { pages: new Map(), calls: [], seq: 0, sent: [] };
globalThis.fetch = async (url, opt = {}) => { const res = (status, data) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => data });
  if (String(url).startsWith("https://bot.test/")) { const note = await course.get(`stu:${chat}:teachalert`, { type: "json" }); N.sent.push({ kind: (note && note.kind) || "", lines: (note && note.lines) || [] }); await course.delete(`stu:${chat}:teachalert`); return res(200, {}); }
  const u = String(url).replace("https://api.notion.com/v1", ""); const m = opt.method || "GET"; const body = opt.body ? JSON.parse(opt.body) : null; N.calls.push(`${m} ${u.replace(/[0-9a-f]{32}/g, "<id>").replace(/\?.*/, "")}`); let mm;
  if (m === "POST" && u === "/pages") { const id = String(++N.seq).padStart(32, "c"); N.pages.set(id, { parent: body.parent.page_id, title: body.properties.title.title[0].text.content, blocks: body.children.map((b, i) => ({ id: `${id}-${i}`, ...b })), archived: false }); return res(200, { id }); }
  if (m === "GET" && (mm = u.match(/^\/pages\/(\w+)$/))) { const p = N.pages.get(mm[1]); return p ? res(200, { id: mm[1], archived: p.archived }) : res(404, { message: "нет страницы" }); }
  if (m === "PATCH" && (mm = u.match(/^\/pages\/(\w+)$/))) { const p = N.pages.get(mm[1]); if (p && body.archived) p.archived = true; return res(200, {}); }
  if (m === "GET" && (mm = u.match(/^\/blocks\/(\w+)\/children/))) { const p = N.pages.get(mm[1]); return res(200, { results: p ? p.blocks : [], has_more: false }); }
  if (m === "DELETE" && (mm = u.match(/^\/blocks\/([\w-]+)$/))) { for (const p of N.pages.values()) p.blocks = p.blocks.filter((b) => b.id !== mm[1]); return res(200, {}); }
  if (m === "PATCH" && (mm = u.match(/^\/blocks\/(\w+)\/children$/))) { const p = N.pages.get(mm[1]); p.blocks.push(...body.children.map((b, i) => ({ id: `${mm[1]}-n${N.seq++}-${i}`, ...b }))); return res(200, {}); }
  return res(400, { message: "неожиданный запрос " + m + " " + u }); };
const run = async (topics, prevIndex) => { N.calls.length = 0; N.sent.length = 0; const log = []; await mod.__handleBuildIssues(chat, topics, prevIndex || { topics: [] }, log); return log; };
const live = () => [...N.pages.values()].filter((p) => !p.archived);
const old = [T("old", "Старая страница", ["«Старая страница», упражнение 2: 5 пунктов без ключа — будет только для чтения"])];
let log = await run(old, { topics: old });
check("первая сборка: о старых проблемах не пишем и страницу в Notion не заводим", !N.sent.length && !N.calls.length && !live().length, N.calls.join(", "));
log = await run([...old, T("a", "Страница А", ISS)], { topics: old });
check("новая проблема: сообщения нет, на карточке ученика появился список «Сборка с проблемами»", !N.sent.length && live().length === 1 && live()[0].title === "Сборка с проблемами" && live()[0].parent === card && JSON.stringify(live()[0].blocks).includes("Страница А") && !JSON.stringify(live()[0].blocks).includes("Старая страница"), N.calls.join(", "));
live()[0].blocks.push({ id: "note", type: "paragraph", paragraph: { rich_text: [{ text: { content: "пометка задачи починки" } }] } });
log = await run([...old, T("a", "Страница А", ISS)]);
check("проблема та же: список не переписывается, пометка задачи починки цела", !N.sent.length && !N.calls.length && JSON.stringify(live()[0].blocks).includes("пометка задачи починки"), N.calls.join(", "));
log = await run([...old, T("a", "Страница А")]);
check("страницу починили: преподавателю «исправлено» с названием, список убран", N.sent.length === 1 && N.sent[0].kind === "fixed" && N.sent[0].lines.join() === "«Страница А»" && !live().length, JSON.stringify(N.sent));
log = await run([...old, T("a", "Страница А", ISS)]);
const s2 = await course.get(`stu:${chat}:issues`, { type: "json" }); s2.pages.a.since = new Date(Date.now() - ISSUE_GRACE_MS - 60e3).toISOString(); await course.setJSON(`stu:${chat}:issues`, s2);
log = await run([...old, T("a", "Страница А", ISS)]);
check("не исправилось за сутки: одно сообщение о проблеме, список остается", N.sent.length === 1 && N.sent[0].kind === "stale" && /не стали интерактивными/.test(N.sent[0].lines.join()) && live().length === 1, JSON.stringify(N.sent).slice(0, 120));
log = await run([...old, T("a", "Страница А", ISS)]);
check("на следующей сборке не повторяем", !N.sent.length);
log = await run([...old]);
check("страницу удалили: сообщений нет, список убран", !N.sent.length && !live().length);
// пометка «Не чинится автоматически»: задача починки о странице уже сообщила сама
const ISSB = ["«Страница Б», упражнение 1: 4 пунктов без ключа — будет только для чтения"];
log = await run([...old, T("b", "Страница Б", ISSB)]);
live()[0].blocks.push({ id: "unfix", type: "paragraph", paragraph: { rich_text: [{ text: { content: "Не чинится автоматически (01.01): «Страница Б» — ключа на странице нет" } }] } });
log = await run([...old, T("b", "Страница Б", ISSB), T("c", "Страница В", ISS)]);
const lb = JSON.stringify(live()[0].blocks);
check("в список добавилась новая страница: он переписан, пометка «Не чинится автоматически» цела", !N.sent.length && lb.includes("Страница В") && lb.includes("Не чинится автоматически") && live()[0].blocks.filter((b) => JSON.stringify(b).includes("Страницу ведет бот")).length === 1, N.calls.join(", "));
const s3 = await course.get(`stu:${chat}:issues`, { type: "json" }); s3.pages.b.since = new Date(Date.now() - ISSUE_GRACE_MS - 60e3).toISOString(); await course.setJSON(`stu:${chat}:issues`, s3);
log = await run([...old, T("b", "Страница Б", ISSB), T("c", "Страница В", ISS)]);
check("страница с пометкой висит дольше суток: второго сообщения о ней нет", !N.sent.length, JSON.stringify(N.sent).slice(0, 120));
log = await run([...old, T("b", "Страница Б"), T("c", "Страница В", ISS)]);
check("страницу с пометкой починили: «исправлено», пометка из списка ушла, вторая страница осталась", N.sent.length === 1 && N.sent[0].kind === "fixed" && N.sent[0].lines.join() === "«Страница Б»" && live().length === 1 && !JSON.stringify(live()[0].blocks).includes("Не чинится автоматически") && JSON.stringify(live()[0].blocks).includes("Страница В"), JSON.stringify(N.sent));
log = await run([...old, T("b", "Страница Б"), T("c", "Страница В")]);
check("починили последнюю: «исправлено», список убран", N.sent.length === 1 && N.sent[0].kind === "fixed" && !live().length, JSON.stringify(N.sent));
console.log(fails ? `\nНЕ ПРОШЛО: ${fails}` : "\nИтог: все проверки пройдены"); process.exit(fails ? 1 : 0);
