// Запуск приложения в рабочем режиме (как внутри Telegram, не демо): первый вход и вход из сохраненной копии,
// сбои первого запроса к боту (502, обрыв связи, молчание), отказ во входе, испорченная копия.
// Пустого экрана быть не должно ни в одном случае: либо приложение, либо сообщение с кнопкой повтора.
// Ответы бота подменяются демо-данными самого приложения; к настоящему боту тест не обращается.
// UX_FIXTURES=<папка> PORT=<порт> node scripts/uxtest/server.mjs &   затем   UX_FIXTURES=<папка> node scripts/uxtest/start.mjs <порт>   (идет около двух минут)
import { createRequire } from "node:module"; import { mine } from "./server.mjs";
const PORT = Number(process.argv[2] || 8787);
const { chromium } = createRequire(import.meta.url)("/opt/npm-tools/node_modules/playwright");
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const mk = async (w = 390, h = 700) => browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, locale: "ru-RU" });
const TG = `const noop = () => {}; const btn = { show: noop, hide: noop, onClick: noop, offClick: noop, setText: noop, enable: noop, disable: noop, isVisible: false };
  window.Telegram = { WebApp: new Proxy({ initData: "query_id=x&user=%7B%22id%22%3A100000001%7D&hash=abc", initDataUnsafe: { user: { id: 100000001, first_name: "Test" } }, version: "8.0", platform: "ios", colorScheme: "light", themeParams: {}, viewportHeight: 700, viewportStableHeight: 700, isExpanded: true, BackButton: btn, MainButton: btn, SettingsButton: btn, HapticFeedback: { impactOccurred: noop, notificationOccurred: noop, selectionChanged: noop }, CloudStorage: { getItem: (k, cb) => cb && cb(null, ""), setItem: (k, v, cb) => cb && cb(null, true) } }, { get: (t, k) => (k in t ? t[k] : noop) }) };`;
const c1 = await mk(); const p1 = await c1.newPage(); await p1.addInitScript("window.__demoMine = " + JSON.stringify(mine()) + ";"); await p1.goto(`http://localhost:${PORT}/app/`); await p1.waitForTimeout(900);
const grab = async (a, e = {}) => p1.evaluate(async ([a, e]) => { try { return await window.__dbg.demo(a, e); } catch (x) { return { ok: false, error: String(x) }; } }, [a, e]);
const course = await grab("course"); const me = await grab("me"); const vocab = await grab("vocab"); const options = await grab("options");
const FXT = mine().topics.find((t) => Array.isArray(t.exercises) && t.exercises.length) || null; const fxTopic = FXT ? await grab("topic", { id: FXT.id }) : null; await c1.close();
let fails = 0; const check = (name, cond, extra = "") => { if (!cond) fails++; console.log(`   ${cond ? "✅" : "❌"} ${name}${extra ? " — " + extra : ""}`); };
const open = async (o) => {
  const ctx = await mk(o.w, o.h); const page = await ctx.newPage(); const errs = []; const calls = [];
  page.on("pageerror", (e) => errs.push(e.message.slice(0, 160)));
  await page.route("**/telegram-webhook", async (route) => { let b = {}; try { b = JSON.parse(route.request().postData() || "{}"); } catch (e) {} calls.push(b.action); if (o.onBody) o.onBody(b);
    if (b.action === "me") { const n = calls.filter((x) => x === "me").length; const m = o.me ? o.me(n) : null; if (m) { if (m.hang) return; if (m.abort) return route.abort(); if (m.delay) await new Promise((r) => setTimeout(r, m.delay)); if (m.json) return route.fulfill({ status: m.status || 200, contentType: "application/json", body: JSON.stringify(m.json) }); if (m.status) return route.fulfill({ status: m.status, contentType: "text/html", body: "<html><head><title>502</title></head><body><h1>Bad Gateway</h1><script>alert(1)</scr" + "ipt></body></html>" }); } }
    if (o.reply) { const x = await o.reply(b); if (x) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(x) }); }
    const r = b.action === "me" ? me : b.action === "course" ? course : b.action === "vocab" ? vocab : b.action === "options" ? options : { ok: true };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(r) }); });
  await page.addInitScript(`try { if (!sessionStorage.getItem("__once")) { sessionStorage.setItem("__once", "1"); ${o.ls || ""} } } catch (e) {}\n` + (o.noMock ? "" : TG));
  if (o.before) await o.before(page);
  await page.goto(`http://localhost:${PORT}/app/${o.hash || ""}`, { waitUntil: "commit" });
  const st = async () => page.evaluate(() => { const a = document.querySelector(".page.active"); const tab = document.querySelector(".tab.active"); const sp = document.querySelector("#splash"); const h = document.querySelector("#splash-hint"); const b = a && a.querySelector("#start-retry, #blank-reload"); const tb = document.querySelector("#tabbar").getBoundingClientRect(); return { splash: /hide/.test(sp.className) ? "убрана" : "висит", hint: h ? h.textContent : "", tab: tab ? tab.textContent.trim() : "-", page: a ? a.id : "-", text: a ? a.innerText.replace(/\n+/g, " | ").slice(0, 230) : "", btn: b ? b.textContent : "", btnAboveMenu: b ? b.getBoundingClientRect().bottom <= tb.top : null, toast: (document.querySelector(".toast") || {}).textContent || "" }; });
  return { ctx, page, errs, calls, st };
};
const J = (x) => JSON.stringify(x);

console.log("1. Первый вход, бот отвечает 502 все время (то, что было у Маргариты)");
{ const t = await open({ me: () => ({ status: 502 }) }); await t.page.waitForTimeout(1200); let s = await t.st(); console.log("   через 1 с:", J({ splash: s.splash, hint: s.hint }));
  check("во время повторов заставка на месте и пишет, что идет попытка", s.splash === "висит" && /попытка 2 из 3/.test(s.hint));
  await t.page.waitForTimeout(6000); s = await t.st(); console.log("   итог:", J(s));
  check("экран не пустой: сообщение на открытой вкладке «Учеба»", s.page === "page-study" && /Бот не ответил с трех попыток/.test(s.text));
  check("кнопка «Попробовать еще раз» есть и не под меню", s.btn === "Попробовать еще раз" && s.btnAboveMenu === true);
  check("разметка страницы ошибки хостинга не попала на экран как код", !/<h1>|alert\(1\)/.test(s.text) && /http_502/.test(s.text), s.text.slice(60, 170));
  check("запросов me ровно три", t.calls.filter((x) => x === "me").length === 3, t.calls.join(","));
  await t.page.click('.tab[data-page="progress"]'); await t.page.waitForTimeout(300); s = await t.st(); check("на вкладке «Прогресс» то же сообщение, не пустота", s.page === "page-progress" && /Бот не ответил/.test(s.text) && s.btn === "Попробовать еще раз");
  await t.page.click('.tab[data-page="vocab"]'); await t.page.waitForTimeout(300); s = await t.st(); check("на вкладке «Лексика» то же сообщение", /Бот не ответил/.test(s.text));
  check("ошибок скрипта нет", t.errs.length === 0, J(t.errs)); await t.ctx.close(); }

console.log("2. Первый вход, первая попытка 502, вторая проходит (функция проснулась)");
{ const t = await open({ me: (n) => (n === 1 ? { status: 502 } : null) }); await t.page.waitForTimeout(4500); const s = await t.st(); console.log("   итог:", J({ splash: s.splash, tab: s.tab, text: s.text.slice(0, 70) }));
  check("приложение открылось само, без сообщения об ошибке", s.splash === "убрана" && s.page === "page-study" && !/Бот не ответил|пошло не так/.test(s.text) && s.text.length > 40);
  check("ошибок скрипта нет", t.errs.length === 0, J(t.errs)); await t.ctx.close(); }

console.log("3. Первый вход, сбой, потом кнопка «Попробовать еще раз» при ожившем боте");
{ let alive = false; const t = await open({ me: () => (alive ? null : { abort: true }) }); await t.page.waitForTimeout(6500); let s = await t.st(); console.log("   до:", J({ text: s.text.slice(0, 120), btn: s.btn }));
  check("нет связи: сообщение и кнопка", /Бот не ответил/.test(s.text) && /network/.test(s.text) && s.btn === "Попробовать еще раз");
  await t.page.click('.tab[data-page="progress"]'); await t.page.waitForTimeout(200); alive = true; await t.page.click("#page-progress #start-retry"); await t.page.waitForTimeout(2500); s = await t.st(); console.log("   после:", J({ tab: s.tab, page: s.page, text: s.text.slice(0, 60) }));
  check("после кнопки открылась та вкладка, где ее нажали, с данными", s.page === "page-progress" && s.tab === "Прогресс" && /Привет/.test(s.text));
  await t.page.click('.tab[data-page="study"]'); await t.page.waitForTimeout(1500); s = await t.st(); check("«Учеба» после этого рисуется (не осталось сообщения об ошибке)", !/Бот не ответил/.test(s.text) && s.text.length > 40, s.text.slice(0, 50));
  await t.page.click('.tab[data-page="vocab"]'); await t.page.waitForTimeout(1200); s = await t.st(); check("«Лексика» рисуется", !/Бот не ответил/.test(s.text) && /Лексика|Тренировка слов/.test(s.text), s.text.slice(0, 60));
  check("ошибок скрипта нет", t.errs.length === 0, J(t.errs)); await t.ctx.close(); }

console.log("4. Обычный первый вход и повторный вход из сохраненной копии");
{ const t = await open({}); await t.page.waitForTimeout(2200); let s = await t.st(); check("первый вход: главный экран", s.splash === "убрана" && s.tab === "Учёба" && s.text.length > 40 && !s.hint, s.text.slice(0, 40));
  t.calls.length = 0; await t.page.reload(); await t.page.waitForTimeout(2200); s = await t.st(); check("повторный вход: главный экран", s.splash === "убрана" && s.text.length > 40, t.calls.join(","));
  check("ошибок скрипта нет", t.errs.length === 0, J(t.errs)); await t.ctx.close(); }

console.log("5. Есть сохраненная копия, бот отвечает 502");
{ let bad = false; const t = await open({ me: () => (bad ? { status: 502 } : null) }); await t.page.waitForTimeout(2000); bad = true; await t.page.reload(); await t.page.waitForTimeout(900); let s = await t.st();
  check("приложение сразу открыто из копии", s.splash === "убрана" && s.text.length > 40 && !/Бот не ответил/.test(s.text));
  await t.page.waitForTimeout(6500); s = await t.st(); console.log("   итог:", J({ toast: s.toast, text: s.text.slice(0, 50) })); check("после трех попыток — подсказка «работаем из сохраненной копии», экран на месте", /сохраненной копии/.test(s.toast) && s.text.length > 40);
  check("ошибок скрипта нет", t.errs.length === 0, J(t.errs)); await t.ctx.close(); }

console.log("6. Есть сохраненная копия, бот отвечает «нет доступа» / «не подтвержден вход»");
for (const err of ["no_access", "auth"]) { let bad = false; const t = await open({ me: () => (bad ? { json: { ok: false, error: err }, status: err === "auth" ? 401 : 403 } : null) }); await t.page.waitForTimeout(2000); bad = true; await t.page.reload(); await t.page.waitForTimeout(2000); let s = await t.st(); console.log(`   ${err}:`, J({ tab: s.tab, text: s.text.slice(0, 90) }));
  check(`${err}: сообщение на открытой вкладке`, (err === "auth" ? /Не удалось подтвердить/ : /нет доступа/).test(s.text) && s.btn === "Попробовать еще раз");
  await t.page.click('.tab[data-page="blitz"]'); await t.page.waitForTimeout(300); s = await t.st(); check(`${err}: на другой вкладке тоже сообщение, а не чужие сохраненные данные`, (err === "auth" ? /Не удалось подтвердить/ : /нет доступа/).test(s.text));
  check("ошибок скрипта нет", t.errs.length === 0, J(t.errs)); await t.ctx.close(); }

console.log("7. Сохраненная копия испорчена (раньше — вечная заставка)");
{ const t = await open({ ls: `localStorage.setItem("cache:100000001:me", JSON.stringify({ at: Date.now(), v: { ok: true } }));` }); await t.page.waitForTimeout(2500); const s = await t.st(); console.log("   итог:", J({ splash: s.splash, text: s.text.slice(0, 50), errs: t.errs }));
  check("приложение выбросило копию и открылось обычным путем", s.splash === "убрана" && s.text.length > 40 && !/не запустилось/.test(s.hint)); await t.ctx.close(); }

console.log("8. Бот молчит (запрос висит) — маленький экран 375x600");
{ const t = await open({ me: () => ({ hang: true }), w: 375, h: 600 }); await t.page.waitForTimeout(16500); let s = await t.st(); check("через 16 с: заставка с подписью о второй попытке", s.splash === "висит" && /попытка 2 из 3/.test(s.hint), s.hint);
  await t.page.waitForTimeout(36000); s = await t.st(); console.log("   итог:", J({ splash: s.splash, text: s.text.slice(0, 150), btnAboveMenu: s.btnAboveMenu }));
  check("после трех попыток: сообщение и кнопка над меню", s.splash === "убрана" && /Бот не ответил/.test(s.text) && /timeout/.test(s.text) && s.btnAboveMenu === true); await t.ctx.close(); }


// ---------- медленные чужие серверы: страница не должна оставаться белой (01.01.2027)
const INIT = "query_id=x&user=%7B%22id%22%3A100000001%2C%22first_name%22%3A%22Test%22%7D&hash=abc";
const HASH = `#tgWebAppData=${encodeURIComponent(INIT)}&tgWebAppVersion=8.0&tgWebAppPlatform=ios`;
const drawn = async (page) => page.evaluate(() => ({ body: !!document.body, splash: !!document.querySelector("#splash"), tabs: document.querySelectorAll(".tab").length }));
console.log("9. Скрипт Telegram не отвечает (telegram.org висит)");
{ let sent = ""; const t = await open({ noMock: true, hash: HASH, onBody: (b) => { if (b.action === "me") sent = b.initData || ""; }, before: (page) => page.route("**/telegram-web-app.js", () => {}) });
  await t.page.waitForTimeout(1200); const d = await drawn(t.page); check("через 1,2 с страница нарисована: заставка и меню на месте, экран не белый", d.body && d.splash && d.tabs === 6, J(d));
  await t.page.waitForTimeout(3300); const s = await t.st(); const br = await t.page.evaluate(() => ({ used: !!(window.__tgBridge && window.__tgBridge.used), fallback: !!(window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.__fallback) }));
  check("через 4,5 с приложение открыто через запасной мост", s.splash === "убрана" && s.text.length > 40 && br.used && br.fallback, J({ ...br, text: s.text.slice(0, 40) }));
  check("вход отправлен с данными Telegram из адреса", sent === INIT, sent.slice(0, 40));
  check("ошибок скрипта нет", t.errs.length === 0, J(t.errs)); await t.ctx.close(); }
console.log("10. Шрифты Google не отвечают");
{ const t = await open({ before: (page) => page.route("**/fonts.googleapis.com/**", () => {}) });
  await t.page.waitForTimeout(1200); const d = await drawn(t.page); check("через 1,2 с страница нарисована", d.body && d.splash && d.tabs === 6, J(d));
  await t.page.waitForTimeout(2500); const s = await t.st(); check("приложение открыто", s.splash === "убрана" && s.text.length > 40, s.text.slice(0, 40)); await t.ctx.close(); }
console.log("11. Скрипт Telegram пришел с опозданием, уже после запуска");
{ const t = await open({ noMock: true, hash: HASH, before: (page) => page.route("**/telegram-web-app.js", async (route) => { await new Promise((r) => setTimeout(r, 4200)); try { await route.fulfill({ status: 200, contentType: "application/javascript", body: "window.Telegram = { WebApp: { late: true } };" }); } catch (e) {} }) });
  await t.page.waitForTimeout(6000); const br = await t.page.evaluate(() => ({ fallback: !!(window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.__fallback), late: !!(window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.late) }));
  check("мост остался на месте, опоздавший скрипт его не подменил", br.fallback && !br.late, J(br));
  await t.page.click('.tab[data-page="progress"]'); await t.page.waitForTimeout(400); const s = await t.st(); check("приложение работает дальше", s.page === "page-progress" && /Привет/.test(s.text), s.text.slice(0, 30));
  check("ошибок скрипта нет", t.errs.length === 0, J(t.errs)); await t.ctx.close(); }
console.log("12. Скрипт Telegram загрузился вовремя");
{ const sdk = `window.Telegram = { WebApp: { initData: ${JSON.stringify(INIT)}, initDataUnsafe: { user: { id: 100000001, first_name: "Test" } }, version: "8.0", platform: "ios", colorScheme: "light", themeParams: {}, ready() {}, expand() {}, close() {}, setHeaderColor() {}, setBackgroundColor() {}, setBottomBarColor() {}, onEvent() {}, offEvent() {}, openLink() {}, openTelegramLink() {}, BackButton: { show() {}, hide() {}, onClick() {}, offClick() {} }, HapticFeedback: { impactOccurred() {}, notificationOccurred() {}, selectionChanged() {} } } };`;
  const t = await open({ noMock: true, hash: HASH, before: (page) => page.route("**/telegram-web-app.js", (route) => route.fulfill({ status: 200, contentType: "application/javascript", body: sdk })) });
  await t.page.waitForTimeout(1500); const s = await t.st(); const br = await t.page.evaluate(() => ({ used: !!(window.__tgBridge && window.__tgBridge.used), sdk: !!(window.__tgBridge && window.__tgBridge.sdk) }));
  check("приложение открыто за 1,5 с, работает официальный скрипт, мост не нужен", s.splash === "убрана" && s.text.length > 40 && br.sdk && !br.used, J(br));
  check("ошибок скрипта нет", t.errs.length === 0, J(t.errs)); await t.ctx.close(); }

// ---------- возврат в незаконченное упражнение (01.01.2027)
if (!fxTopic || !fxTopic.ok) { check("для проверки возврата нужна страница с упражнениями в UX_FIXTURES", false); } else {
  const nowIso = () => new Date().toISOString(); const POS = { i: 0, ex: 0, item: 3, score: 2 };
  const withLast = (at) => ({ ...course, last: { id: FXT.id, at } });
  const topicReply = (extra = {}) => ({ ...fxTopic, progress: { status: "started", pos: { ...POS, at: nowIso() } }, notes: [], ...extra });
  const view = async (page) => page.evaluate(() => { const a = document.querySelector(".page.active"); return { page: a ? a.id : "-", text: a ? a.innerText.replace(/\n+/g, " | ").slice(0, 200) : "", toast: (document.querySelector(".toast") || {}).textContent || "", input: !!(a && a.querySelector("#ex-next, .opt, .ex-opt, input, textarea, button.option")) }; });
  console.log("13. Вышла посреди упражнения — при следующем входе приложение возвращает на то же задание");
  { const t = await open({ reply: (b) => (b.action === "course" ? withLast(nowIso()) : b.action === "topic" ? topicReply() : null) }); await t.page.waitForTimeout(3000); const v = await view(t.page); console.log("   итог:", J(v));
    check("открыто упражнение, а не главный экран", v.page === "page-study" && /4\s*(из|\/)\s*\d+/.test(v.text), v.text.slice(0, 120));
    check("подсказка «Продолжаем с того места…»", /Продолжаем с того места/.test(v.toast), v.toast);
    check("ошибок скрипта нет", t.errs.length === 0, J(t.errs)); await t.ctx.close(); }
  console.log("14. Пока тема читается, ученик ушел на другую вкладку — его никуда не перебрасывает");
  { const t = await open({ reply: async (b) => { if (b.action === "course") return withLast(nowIso()); if (b.action === "topic") { await new Promise((r) => setTimeout(r, 2500)); return topicReply(); } return null; } });
    await t.page.waitForTimeout(1500); await t.page.click('.tab[data-page="progress"]'); await t.page.waitForTimeout(2500); let s = await t.st();
    check("остался на вкладке «Прогресс»", s.page === "page-progress", s.page);
    await t.page.click('.tab[data-page="study"]'); await t.page.waitForTimeout(800); const v = await view(t.page);
    check("на «Учебе» главный экран, в упражнение не перебросило", !/4\s*(из|\/)\s*\d+/.test(v.text) && !/Продолжаем/.test(v.toast) && v.text.length > 40, v.text.slice(0, 80));
    check("ошибок скрипта нет", t.errs.length === 0, J(t.errs)); await t.ctx.close(); }
  console.log("15. Место старше трех дней, либо упражнение уже закончено — главный экран");
  { const t = await open({ reply: (b) => (b.action === "course" ? withLast(new Date(Date.now() - 4 * 864e5).toISOString()) : b.action === "topic" ? topicReply() : null) }); await t.page.waitForTimeout(2500); const v = await view(t.page);
    check("старое место: главный экран, тему не запрашиваем", !/4\s*(из|\/)\s*\d+/.test(v.text) && !t.calls.includes("topic"), v.text.slice(0, 60)); await t.ctx.close(); }
  { const t = await open({ reply: (b) => (b.action === "course" ? withLast(nowIso()) : b.action === "topic" ? topicReply({ progress: { status: "started" } }) : null) }); await t.page.waitForTimeout(2500); const v = await view(t.page);
    check("места нет (упражнение закончено): главный экран", !/4\s*(из|\/)\s*\d+/.test(v.text) && !/Продолжаем/.test(v.toast) && v.text.length > 40, v.text.slice(0, 60));
    check("ошибок скрипта нет", t.errs.length === 0, J(t.errs)); await t.ctx.close(); }
  console.log("16. Приложение открыли сразу на другой вкладке — при переходе на «Учебу» не перебрасывает");
  { const t = await open({ hash: "?page=progress", reply: (b) => (b.action === "course" ? withLast(nowIso()) : b.action === "topic" ? topicReply() : null) }); await t.page.waitForTimeout(2000); await t.page.click('.tab[data-page="study"]'); await t.page.waitForTimeout(1500); const v = await view(t.page);
    check("главный экран «Учебы», тему не запрашиваем", !/4\s*(из|\/)\s*\d+/.test(v.text) && !t.calls.includes("topic") && v.text.length > 40, v.text.slice(0, 60)); await t.ctx.close(); }
}

// ---------- три блока преподавателя: Учитель / Французский / Итальянский (02.01.2027)
{
  const BLK = { id: "990000000002", label: "Итальянский" }; const bodies = [];
  const meT = { ...me, isAdmin: true, blocks: [BLK], ownBlock: "Французский" };
  const itCourse = { ...course, last: null, __it: true };
  const reply = (b) => (b.action === "me" ? meT : b.action === "course" ? (b.as === BLK.id ? itCourse : course) : null);
  const bar = async (page) => page.evaluate(() => { const g = document.querySelector("#page-study #role-seg"); if (!g) return null; const bs = [...g.querySelectorAll("button")]; return { labels: bs.map((x) => x.textContent), on: bs.findIndex((x) => x.classList.contains("on")), fits: g.scrollWidth <= g.clientWidth + 1, oneLine: bs.every((x) => x.offsetHeight < 44), w: g.clientWidth, cut: bs.some((x) => x.scrollWidth > x.clientWidth + 1) }; });
  for (const [w, h] of [[390, 700], [375, 600]]) {
    console.log(`17. Три блока у преподавателя, экран ${w}x${h}`);
    const t = await open({ w, h, ls: 'localStorage.setItem("role", "student");', onBody: (b) => bodies.push({ action: b.action, as: b.as || "" }), reply }); await t.page.waitForTimeout(2200);
    let b = await bar(t.page); console.log("   переключатель:", J(b));
    check("три кнопки: Учитель, Французский, Итальянский; выбран свой блок", !!b && b.labels.length === 3 && /Учитель/.test(b.labels[0]) && /Французский/.test(b.labels[1]) && /Итальянский/.test(b.labels[2]) && b.on === 1, J(b));
    check("кнопки помещаются в одну строку и не обрезаны", !!b && b.fits && b.oneLine && !b.cut, J(b));
    bodies.length = 0; await t.page.click('#page-study #role-seg button[data-role="as:990000000002"]'); await t.page.waitForTimeout(1500); b = await bar(t.page);
    check("нажала «Итальянский»: курс запрошен от имени блока, кнопка выбрана", bodies.some((x) => x.action === "course" && x.as === BLK.id) && !!b && b.on === 2, J(bodies.slice(0, 4)));
    const ck = await t.page.evaluate(() => Object.keys(localStorage).filter((k) => /:course/.test(k)));
    check("сохраненный курс у блока свой, отдельно от французского", ck.some((k) => /course@990000000002$/.test(k)) && ck.some((k) => /:course$/.test(k)), J(ck));
    bodies.length = 0; await t.page.click('#page-study #role-seg button[data-role="student"]'); await t.page.waitForTimeout(1500);
    check("обратно во «Французский»: курс запрошен уже без блока", bodies.some((x) => x.action === "course" && !x.as) && !bodies.some((x) => x.action === "course" && x.as), J(bodies.slice(0, 4)));
    await t.page.click('#page-study #role-seg button[data-role="teacher"]'); await t.page.waitForTimeout(1200); const s = await t.st();
    check("«Учитель» открывает кабинет, ошибок скрипта нет", /Кабинет|ученик/i.test(s.text) && t.errs.length === 0, s.text.slice(0, 80) + " " + J(t.errs)); await t.ctx.close();
  }
  console.log("18. У обычного ученика переключателя нет, as в запросах не уходит");
  { const seen = []; const t = await open({ onBody: (b) => seen.push(b.as || "") }); await t.page.waitForTimeout(2000); const b = await bar(t.page);
    check("переключателя нет, запросы без as", b === null && seen.every((x) => !x), J(b)); await t.ctx.close(); }
}
await browser.close(); console.log(fails ? `\nНЕ ПРОШЛО: ${fails}` : "\nВсе проверки пройдены"); process.exit(fails ? 1 : 0);
