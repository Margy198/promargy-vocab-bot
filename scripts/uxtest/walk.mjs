// Проход ученика по теме: отвечает верно и неверно, проверяет поток «Найди ошибку», режим ввода,
// видимость вариантов и кнопки «Дальше» над нижним меню, ошибки скрипта.
// node scripts/uxtest/walk.mjs <порт> "Задания из Notion>Начало названия>Тренировка" <шагов> <метка> [ширина] [высота]
import { open } from "./pw.mjs";
const [port, pathArg, maxS, tag, W, H] = [Number(process.argv[2]), process.argv[3], Number(process.argv[4]), process.argv[5], Number(process.argv[6] || 390), Number(process.argv[7] || 700)];
const { browser, page, errs, shot } = await open({ port, w: W, h: H });
const tap = async (t) => { await page.getByText(t, { exact: false }).first().click({ timeout: 4000 }); await page.waitForTimeout(450); };
for (const t of pathArg.split(">")) await tap(t);
const T = (h) => String(h || "").replace(/<[^>]+>/g, "");
const vis = (sel) => page.evaluate((sel) => { const tb = document.querySelector(".tabbar"); const lim = tb.getBoundingClientRect().top; const els = [...document.querySelectorAll(sel)].filter((e) => e.offsetParent); if (!els.length) return null; const r = els[els.length - 1].getBoundingClientRect(); return r.bottom <= lim + 1 && r.top >= 0; }, sel);
const log = []; const seen = {}; let hidBefore = 0, hidAfter = 0, n = 0; let fixN = 0;
for (let step = 0; step < maxS; step++) {
  let d = null; for (let g = 0; g < 4 && !d; g++) { d = await page.evaluate(() => { const v = !!document.querySelector("button.opt, .tl-pool, textarea, input[type=text]"); return v && window.__curDrill ? JSON.parse(JSON.stringify(window.__curDrill)) : null; }); if (!d) { const nx = page.locator("button").filter({ hasText: /^(Далее|Пропустить)/ }).first(); if (await nx.count()) { await nx.click().catch(() => {}); await page.waitForTimeout(350); } else break; } }
  if (!d) break; n++;
  const kind = d.type + (d.mode ? ":" + d.mode : "") + (d.typedFrom ? "(из выбора)" : "");
  const before = await vis("button.opt, .tl-pool button, textarea, input[type=text], #dr-tcheck, #dr-check"); if (before === false) hidBefore++;
  let act = "", expect = null;
  if (d.type === "choice" && d.mode === "fix") {
    const hasErr = !/ошибки нет/i.test(d.options[d.correct]); const mode = fixN++ % 4;
    const optsShown = await page.evaluate(() => [...document.querySelectorAll("button.opt")].filter((e) => e.offsetParent).map((e) => e.innerText.trim()).join(" | "));
    if (!seen.fa) { seen.fa = 1; await shot(`${tag}-fixA`); }
    if (!hasErr) { const say = mode % 2 ? "yes" : "no"; await page.locator(`button.opt[data-fx="${say}"]`).click(); act = `без ошибки, сказал «${say}» [кнопки: ${optsShown}]`; expect = say === "no"; }
    else if (mode === 0) { await page.locator('button.opt[data-fx="no"]').click(); act = `с ошибкой, сказал «нет» [кнопки: ${optsShown}]`; expect = false; }
    else {
      await page.locator('button.opt[data-fx="yes"]').click(); await page.waitForTimeout(300);
      const pre = await page.locator("#dr-finput").inputValue(); const leak = (await page.evaluate(() => document.body.innerText)).includes(d.options[d.correct]);
      if (!seen.fb) { seen.fb = 1; await shot(`${tag}-fixB`); }
      const bVis = await vis("#dr-fcheck"); if (bVis === false) hidBefore++;
      const val = mode === 1 ? d.options[d.correct] : mode === 2 ? pre : pre.replace(/\w+\s*$/, "zzz");
      await page.locator("#dr-finput").fill(val); await page.locator("#dr-fcheck").click();
      act = `с ошибкой, «да» → поле предзаполнено исходным: ${pre === d.options[1 - d.correct]}; исправленное видно до ответа: ${leak}; ввел ${mode === 1 ? "верное" : mode === 2 ? "без изменений" : "другое"}`; expect = mode === 1;
    }
  } else if (d.type === "choice") { const right = step % 2 === 0; await page.locator(`button.opt[data-k="${right ? d.correct : (d.correct + 1) % d.options.length}"]`).click(); act = `выбор [${d.options.join(" / ")}]`; expect = right; }
  else if (d.type === "build") { for (let k = 0; k < d.tiles.length; k++) await page.locator(`.tl-pool button.tl[data-k="${k}"]`).click().catch(() => {}); await page.locator("#dr-check").click(); act = "сборка"; expect = true; }
  else if (d.type === "type") {
    const hasBoth = await page.locator("#dr-both").count();
    if (!seen["ty" + hasBoth]) { seen["ty" + hasBoth] = 1; await shot(`${tag}-type${hasBoth ? "-both" : ""}`); }
    if (d.answer === "оба") { await page.locator("#dr-both").click(); act = "ввод: нажал «Оба варианта верны»"; expect = true; }
    else { await page.locator("#dr-input").fill((d.accept || [d.answer])[0]); await page.locator("#dr-tcheck").click(); act = `ввод «${(d.accept || [])[0]}»${hasBoth ? " (кнопка «оба» есть)" : ""}`; expect = d.mode === "translate" ? null : true; }
  }
  await page.waitForTimeout(650);
  const res = await page.evaluate(() => { const t = document.body.innerText; return /Верно!/.test(t) ? true : /Не совсем|Сверь с ключом/.test(t) ? false : null; });
  const own = await page.locator("#dr-own").count();
  const after = await vis("#dr-next"); if (after === false) hidAfter++;
  if (d.mode === "fix" && !seen["fr" + res]) { seen["fr" + res] = 1; await shot(`${tag}-fix-res-${res}`); }
  log.push(`${String(step).padStart(2)} ${kind.padEnd(22)} ${T(d.q).slice(0, 44).padEnd(44)} | ${act.slice(0, 150)} | итог ${res}${expect !== null && res !== expect ? "  !!! ОЖИДАЛОСЬ " + expect : ""}${own ? " [+«у меня то же самое»]" : ""}${after === false ? "  !!! «Дальше» под меню" : ""}${before === false ? "  !!! варианты не влезли" : ""}`);
  await page.locator("#dr-next").click().catch(() => {}); await page.waitForTimeout(350);
}
console.log(log.join("\n")); console.log(`ИТОГО ${W}x${H}: заданий ${n}; до ответа что-то не влезло: ${hidBefore}; «Дальше» под меню: ${hidAfter}; ошибки скрипта: ${errs.filter((e) => !/TUNNEL|404/.test(e)).length}`, errs.filter((e) => !/TUNNEL|404/.test(e)).slice(0, 3));
await browser.close();
