// Локальный запуск приложения для теста «глазами ученика»: статика public/app + курс + страницы учеников
// через тот же конвертер, что на проде. Демо-режим приложения (без Telegram) берет темы из window.__demoMine.
// Запуск: UX_FIXTURES=<папка с .md> node scripts/uxtest/server.mjs  (TYPEINPUT=1 — режим «вписывать ответ», PORT — порт)
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto";
import { normalizeHomework } from "../../netlify/lib/homework-normalizer.mjs";
import { buildTopic, dropTranslation } from "../../netlify/lib/course-builder.mjs";
import { buildTopicDrills } from "../../netlify/lib/drill-builder.mjs";
import { fileURLToPath } from "node:url";
const R = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."); const TYPEINPUT = process.env.TYPEINPUT === "1";
// Страницы учеников — файлы .md (первая строка «# Название», дальше содержимое страницы Notion), как для check-exercises.
// В репозиторий их не кладем (он публичный): папка задается UX_FIXTURES, по умолчанию scratchpad/hw.
const FXDIR = process.env.UX_FIXTURES || path.join(R, "scratchpad/hw");
const FX = fs.existsSync(FXDIR) ? fs.readdirSync(FXDIR).filter((f) => f.endsWith(".md")).map((f) => f.replace(/\.md$/, "")) : [];
export function mine() {
  return { topics: FX.map((f, i) => {
    const raw = fs.readFileSync(path.join(FXDIR, `${f}.md`), "utf8"); const title = raw.split("\n")[0].replace(/^#\s*/, "");
    const norm = normalizeHomework(raw.split("\n").slice(1).join("\n"), title);
    const id = crypto.createHash("md5").update(f).digest("hex");
    let t = buildTopic({ id, level: norm.level || "", n: i + 1, emoji: "📒", title, kind: "topic", description: "", contains: "" }, norm.md);
    t.source = "notion-student"; t.createdAt = new Date(Date.now() - i * 864e5).toISOString(); t.fx = f;
    if (Array.isArray(t.exercises)) t = { ...t, exercises: dropTranslation(t.exercises).exercises };
    const r = buildTopicDrills(t); return { ...t, drills: r.drills, drillLeads: r.leads };
  }) };
}
const MIME = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".png": "image/png", ".js": "text/javascript", ".webmanifest": "application/json" };
if (process.argv[1].endsWith("server.mjs")) http.createServer((req, res) => {
  const u = new URL(req.url, "http://x"); let p = u.pathname;
  try {
    if (p === "/app/__mine.json") { res.writeHead(200, { "content-type": MIME[".json"] }); return res.end(JSON.stringify(mine())); }
    if (p === "/app/__course/index.json") { res.writeHead(200, { "content-type": MIME[".json"] }); return res.end(fs.readFileSync(R + "/data/course/index.json")); }
    const m = p.match(/^\/app\/__course\/topics\/([0-9a-f]{32})\.json$/);
    if (m) { const t = JSON.parse(fs.readFileSync(`${R}/data/course/topics/${m[1]}.json`, "utf8")); const r = buildTopicDrills(t); res.writeHead(200, { "content-type": MIME[".json"] }); return res.end(JSON.stringify({ ...t, drills: r.drills, drillLeads: r.leads })); }
    if (p === "/app/" || p === "/app") p = "/app/index.html";
    const file = path.join(R, "public", p); if (!file.startsWith(R + "/public") || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end("nf"); }
    let body = fs.readFileSync(file);
    if (p === "/app/index.html" && TYPEINPUT) body = Buffer.from(String(body).replace("return { ok: true, track: demoCourse.track", "return { ok: true, typeInput: true, track: demoCourse.track"));
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" }); res.end(body);
  } catch (e) { res.writeHead(500); res.end(String(e && e.stack)); }
}).listen(Number(process.env.PORT || 8787), () => console.log("up"));
