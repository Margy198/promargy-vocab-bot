// Блоки преподавателя в приложении (Маргарита, 02.01.2027: «заходить в нее с моего аккаунта… чтобы было 3 блока»).
// Проверяет серверную часть: подменять карточку может только преподаватель, только на блок из списка
// и только в действиях курса; словарь и все остальное остаются на ее собственном аккаунте.
// Запуск: node scripts/check-teacher-blocks.mjs  (хранилище подменено, сеть не нужна)
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { createHmac } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { teacherBlocks, teacherBlock, TEACHER_OWN_BLOCK, webStudent } from "../netlify/lib/student-notion-seed.mjs";

let fails = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "✅" : "❌"} ${name}${extra ? ` — ${extra}` : ""}`); if (!ok) fails++; };
const fdir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "netlify", "functions");

const BOT = "123456:TEST-TOKEN"; process.env.TELEGRAM_BOT_TOKEN = BOT; delete process.env.URL;
const src = readFileSync(path.join(fdir, "telegram-webhook.js"), "utf8");
const stub = `const __mem = new Map();
const getStore = (name) => { const n = typeof name === "string" ? name : (name && name.name) || "x"; if (!__mem.has(n)) __mem.set(n, new Map()); const s = __mem.get(n);
  const put = (k, v) => { s.set(k, { v: JSON.stringify(v), etag: String(Math.random()) }); };
  return { get: async (k, o) => { const e = s.get(k); return !e ? null : (o && o.type === "json" ? JSON.parse(e.v) : e.v); },
    getWithMetadata: async (k) => { const e = s.get(k); return e ? { data: JSON.parse(e.v), etag: e.etag, metadata: {} } : null; },
    setJSON: async (k, v, o) => { const e = s.get(k); if (o && o.onlyIfNew && e) throw new Error("exists"); if (o && o.onlyIfMatch && (!e || e.etag !== o.onlyIfMatch)) throw new Error("etag"); put(k, v); return { modified: true }; },
    set: async (k, v) => { s.set(k, { v: String(v), etag: String(Math.random()) }); }, delete: async (k) => { s.delete(k); },
    list: async (o) => ({ blobs: [...s.keys()].filter((key) => !o || !o.prefix || key.startsWith(o.prefix)).map((key) => ({ key })) }) }; };
export const __getStore = getStore;`;
const imp = 'import { getStore } from "@netlify/blobs";';
if (!src.includes(imp)) { console.log("❌ не нашла импорт хранилища в функции бота"); process.exit(1); }
const tmp = path.join(fdir, "_tmp_blocks.mjs");
writeFileSync(tmp, src.replace(imp, stub) + "\nexport const __handleAppApi = handleAppApi;\n");
let mod; try { mod = await import(tmp); } finally { try { unlinkSync(tmp); } catch (e) {} }

const initData = (id) => {
  const p = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id, first_name: "Т" }) });
  const dc = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("\n");
  p.set("hash", createHmac("sha256", createHmac("sha256", "WebAppData").update(BOT).digest()).update(dc).digest("hex")); return p.toString();
};
const call = async (id, body) => { const r = await mod.__handleAppApi({ initData: initData(id), ...body }); let j = null; try { j = await r.json(); } catch (e) {} return { status: r.status, j }; };
const S = (n) => mod.__getStore(n);
const ADMIN = 7001, STUDENT = 7002;
await S("vocab-bot-admins").setJSON(String(ADMIN), { at: "x" });

// --- список блоков
const blocks = teacherBlocks(); const B = blocks[0];
check("в списке есть блок «Итальянский», он устроен как веб-ученик", !!B && B.label === "Итальянский" && !!webStudent(B.id) && !!teacherBlock(B.id), JSON.stringify(blocks));
check("у обычного веб-ученика блока нет", !teacherBlock((webStudent("990000000001") || {}).chatId || "990000000001"));
if (!B) { console.log("\nНЕ ПРОШЛО"); process.exit(1); }

// --- ученик без записи в боте
let r = await call(STUDENT, { action: "me" });
check("человек без учетной записи в приложение не попадает", r.status === 403 && r.j && r.j.error === "no_access", JSON.stringify(r).slice(0, 90));
r = await call(STUDENT, { action: "course", as: B.id });
check("посторонний с as = блок: отказ, учетная запись блока не создается", r.status === 403 && r.j.error === "forbidden" && !(await S("vocab-bot-course").get(`stu:${B.id}:link`, { type: "json" })), JSON.stringify(r).slice(0, 90));

// --- преподаватель
r = await call(ADMIN, { action: "me" });
check("преподаватель: в профиле список блоков и название своего блока", r.status === 200 && r.j.ok && Array.isArray(r.j.blocks) && r.j.blocks.length === blocks.length && r.j.blocks[0].id === B.id && r.j.ownBlock === TEACHER_OWN_BLOCK, JSON.stringify({ blocks: r.j && r.j.blocks, own: r.j && r.j.ownBlock }));
const link = await S("vocab-bot-course").get(`stu:${B.id}:link`, { type: "json" });
check("при входе преподавателя блоку заведена привязка к его странице Notion", !!link && link.pageId === teacherBlock(B.id).pageId && link.by === "block", JSON.stringify(link));
r = await call(ADMIN, { action: "course", as: "990000000001" });
check("преподаватель с as = чужой веб-ученик (не блок): отказ", r.status === 403 && r.j.error === "forbidden", JSON.stringify(r).slice(0, 90));
r = await call(ADMIN, { action: "course", as: "12345" });
check("преподаватель с as = неизвестный номер: отказ", r.status === 403 && r.j.error === "forbidden");

// --- место в упражнении пишется блоку, а не преподавателю
const TID = "a".repeat(32);
r = await call(ADMIN, { action: "posSet", as: B.id, id: TID, i: 0, ex: 1, item: 4, score: 3 });
const pB = await S("vocab-bot-course").get(`progress:${B.id}`, { type: "json" }); const pA = await S("vocab-bot-course").get(`progress:${ADMIN}`, { type: "json" });
check("место в упражнении записано блоку", r.status === 200 && r.j.ok && !!pB && !!pB.topics && !!pB.topics[TID] && pB.topics[TID].pos && pB.topics[TID].pos.item === 4, JSON.stringify(pB).slice(0, 140));
check("в записи самого преподавателя этого места нет", !pA || !pA.topics || !pA.topics[TID], JSON.stringify(pA).slice(0, 100));
r = await call(ADMIN, { action: "posSet", id: TID, i: 0, ex: 0, item: 2, score: 1 });
const pA2 = await S("vocab-bot-course").get(`progress:${ADMIN}`, { type: "json" }); const pB2 = await S("vocab-bot-course").get(`progress:${B.id}`, { type: "json" });
check("без as место пишется преподавателю, запись блока не меняется", !!pA2 && pA2.topics[TID].pos.item === 2 && pB2.topics[TID].pos.item === 4);

// --- словарь остается ее собственным
r = await call(ADMIN, { action: "addWords", as: B.id, text: "casa - дом" });
const wA = await S("vocab-bot-words").get(`words:${ADMIN}`, { type: "json" }); const wB = await S("vocab-bot-words").get(`words:${B.id}`, { type: "json" });
check("слово, добавленное при открытом блоке, попало в словарь преподавателя, а не блока", r.status === 200 && Array.isArray(wA) && wA.some((w) => w.en === "casa") && !(Array.isArray(wB) && wB.some((w) => w.en === "casa")), JSON.stringify({ a: (wA || []).length, b: (wB || []).length, r: r.j && (r.j.error || r.j.ok) }));
r = await call(ADMIN, { action: "me", as: B.id });
check("профиль при открытом блоке — по-прежнему профиль преподавателя", r.status === 200 && r.j.isAdmin === true);

console.log(fails ? `\nНЕ ПРОШЛО: ${fails}` : "\nИтог: все проверки пройдены");
process.exit(fails ? 1 : 0);
