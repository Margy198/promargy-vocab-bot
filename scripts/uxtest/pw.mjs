// Открывает приложение в мобильном Chrome (Playwright) с подставленными страницами учеников. Нужны playwright и Chrome.
import { createRequire } from "node:module"; import { mine } from "./server.mjs";
// playwright ставится глобально (в зависимости проекта не входит): ищем в проекте, потом в глобальных модулях
function loadPlaywright() {
  const req = createRequire(import.meta.url);
  for (const p of ["playwright", process.env.PLAYWRIGHT_PATH, "/opt/npm-tools/node_modules/playwright", "/usr/lib/node_modules/playwright", "/usr/local/lib/node_modules/playwright"].filter(Boolean)) { try { return req(p); } catch (e) {} }
  throw new Error("Нужен playwright: npm i -g playwright (или PLAYWRIGHT_PATH=<папка модуля>)");
}
const { chromium } = loadPlaywright();
export async function open({ port = 8787, w = 390, h = 844, withMine = true } = {}) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: "ru-RU", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" });
  const page = await ctx.newPage(); const errs = [];
  page.on("pageerror", (e) => errs.push("PAGEERROR " + e.message.slice(0, 200)));
  page.on("console", (m) => { if (m.type() === "error") errs.push("console " + m.text().slice(0, 200)); });
  if (withMine) await page.addInitScript("window.__demoMine = " + JSON.stringify(mine()) + ";");
  await page.goto(`http://localhost:${port}/app/`); await page.waitForTimeout(900);
  const shot = async (name, full = false) => { await page.screenshot({ path: `${process.env.UX_SHOTS || "/tmp/ux-shots"}/${name}.jpg`, type: "jpeg", quality: 60, fullPage: full }); };
  const text = async (max = 900) => (await page.evaluate(() => document.body.innerText)).replace(/\n{2,}/g, "\n").slice(0, max);
  const clickables = async (max = 60) => page.evaluate((max) => [...document.querySelectorAll("button, [role=button], a, .card[data-id], [data-go], [data-id], [data-act], .tab, nav *")].filter((e) => e.offsetParent !== null).slice(0, max).map((e) => (e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (e.className && typeof e.className === "string" ? "." + e.className.split(" ").slice(0, 2).join(".") : "") + Object.entries(e.dataset).map(([k, v]) => `[${k}=${String(v).slice(0, 14)}]`).join("") + " «" + (e.innerText || "").replace(/\s+/g, " ").slice(0, 34) + "»")), max);
  return { browser, page, errs, shot, text, clickables };
}
