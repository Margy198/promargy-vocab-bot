// Страницы, которые собрались с проблемами: сначала чиним сами, преподавателю — только итог
// (Маргарита, 01.01.2027: «сразу править, когда собираются страницы с проблемами, и присылать мне
// только уведомление о том, что ошибок нет, а не сообщение о проблемах»).
// Здесь учет проблем между сборками и содержимое страницы-списка для Notion; запись в Notion и отправка
// сообщений — в course-rebuild-background.js (handleBuildIssues). Список читает задача
// «Проверка и починка страниц учеников» и правит перечисленные страницы.
import crypto from "node:crypto";

export const ISSUE_GRACE_MS = 26 * 3600 * 1000; // сколько ждем автоматической починки, прежде чем сказать преподавателю
export const ISSUES_PAGE_TITLE = "Сборка с проблемами";
const MSK_MS = 3 * 3600 * 1000;
const stamp = (iso) => { const d = new Date(Date.parse(iso) + MSK_MS).toISOString(); return `${d.slice(8, 10)}.${d.slice(5, 7)} ${d.slice(11, 16)}`; };
const nid = (id) => String(id || "").replace(/-/g, "");
const cut = (v, n) => String(v === undefined || v === null ? "" : v).replace(/\s+/g, " ").trim().slice(0, n);

// prev   — прошлое состояние { pages: { [id]: { title, issues, since, alerted?, legacy? } } } либо null (первая сборка по новой схеме);
// topics — страницы текущей сборки [{ id, title, issues?, skipped? }];
// freshIds — id страниц, чьи проблемы появились именно в этой сборке (нужно только в первую сборку:
//            все остальное к этому моменту преподавателю уже сообщалось по старой схеме и в починку не идет).
// Возвращает: state — что сохранить; fixed — названия страниц, где проблем больше нет; stale — строки о проблемах,
// которые не исправились за ISSUE_GRACE_MS; listed — что показать задаче починки.
export function trackIssues(prev, topics, now = Date.now(), freshIds = null) {
  const first = !prev || !prev.pages;
  const old = (prev && prev.pages) || {};
  const pages = {}; const fixed = []; const stale = []; const stalePages = [];
  const byId = new Map((topics || []).map((t) => [t.id, t]));
  for (const t of topics || []) {
    if (!t || !Array.isArray(t.issues) || !t.issues.length) continue;
    const o = old[t.id];
    const e = o ? { ...o, title: t.title, issues: t.issues }
      : { title: t.title, issues: t.issues, since: new Date(now).toISOString(), ...(first && !(freshIds && freshIds.has(t.id)) ? { legacy: true, alerted: true } : {}) };
    if (!e.legacy && !e.alerted && now - Date.parse(e.since) > ISSUE_GRACE_MS) { e.alerted = true; stale.push(...t.issues); stalePages.push({ id: t.id, title: t.title, issues: t.issues }); }
    pages[t.id] = e;
  }
  for (const id of Object.keys(old)) {
    if (pages[id]) continue;
    const t = byId.get(id);
    if (t && !t.skipped) fixed.push(t.title); // страница на месте и собралась без проблем
  }
  const listed = Object.entries(pages).filter(([, e]) => !e.legacy).map(([id, e]) => ({ id, title: e.title, issues: e.issues, since: e.since }));
  return { state: { pages }, fixed, stale, stalePages, listed };
}

const text = (content, url) => [{ type: "text", text: { content: cut(content, 1900), ...(url ? { link: { url } } : {}) } }];
const para = (s, url) => ({ object: "block", type: "paragraph", paragraph: { rich_text: text(s, url) } });
const bullet = (s) => ({ object: "block", type: "bulleted_list_item", bulleted_list_item: { rich_text: text(s) } });
const toggle = (s, children) => ({ object: "block", type: "toggle", toggle: { rich_text: text(s), children } });

// Содержимое страницы-списка. sig меняется только вместе со списком проблем: пока он прежний, бот страницу
// не трогает, и пометки задачи починки («не чинится автоматически») на ней сохраняются.
export function issuesListBlocks(listed) {
  const items = (listed || []).slice(0, 30);
  const sig = crypto.createHash("sha1").update(JSON.stringify(items.map((p) => [nid(p.id), p.issues]))).digest("hex").slice(0, 16);
  const intro = "Страницу ведет бот @lexis_exercise_bot: здесь страницы упражнений этого ученика, которые собрались в приложении с проблемами. Их правит задача «Проверка и починка страниц учеников». Когда все исправлено, бот убирает эту страницу сам.";
  const blocks = [para(intro), ...items.map((p) => {
    const url = `https://app.notion.com/p/${nid(p.id)}`;
    return toggle(`«${cut(p.title, 120)}» — с ${stamp(p.since)}`, [para(url, url), ...p.issues.slice(0, 12).map((i) => bullet(cut(i, 400)))]);
  })];
  return { sig, blocks, count: items.length };
}

// Пометка задачи починки на странице-списке: «Не чинится автоматически (ДД.ММ): «название» — причина».
// О такой странице задача уже сообщила преподавателю сама, поэтому бот пометку сохраняет при переписывании списка
// (пока страница еще в списке) и второй раз о той же проблеме не пишет.
export const UNFIXABLE_MARK = "Не чинится автоматически";
export function blockText(b) {
  const v = b && b.type && b[b.type];
  return v && Array.isArray(v.rich_text) ? v.rich_text.map((r) => (r && (r.plain_text || (r.text && r.text.content))) || "").join("") : "";
}
const titleKey = (t) => cut(t, 40).toLowerCase();
export function isUnfixableNote(b) { return blockText(b).trim().toLowerCase().startsWith(UNFIXABLE_MARK.toLowerCase()); }
export function noteCovers(b, title) { const k = titleKey(title); return !!k && isUnfixableNote(b) && blockText(b).toLowerCase().includes(k); }
