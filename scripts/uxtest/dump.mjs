// Выгрузка всех заданий (страницы учеников + курс) в JSON для metrics.py
import fs from "node:fs"; import { mine } from "./server.mjs";
import { buildTopicDrills } from "../../netlify/lib/drill-builder.mjs";
const out = [];
for (const t of mine().topics) for (const d of t.drills) out.push({ set: "stu", topic: t.fx, ...d });
import path from "node:path"; import { fileURLToPath } from "node:url";
const R = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data/course"); const idx = JSON.parse(fs.readFileSync(R + "/index.json", "utf8"));
for (const lv of idx.levels) for (const m of lv.topics) { const f = `${R}/topics/${m.id}.json`; if (!fs.existsSync(f)) continue; const t = JSON.parse(fs.readFileSync(f, "utf8")); let r; try { r = buildTopicDrills(t); } catch (e) { continue; } for (const d of r.drills) out.push({ set: "course", level: lv.code, topic: t.title, ...d }); }
fs.writeFileSync(process.env.UX_OUT || "/tmp/ux-drills.json", JSON.stringify(out)); console.log(out.length);
