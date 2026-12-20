// Проверка правила «варианты ответа в лексике — одной части речи с правильным».
//   node scripts/check-word-pos.mjs
// 1) таблица «слово → часть речи»; 2) запас слов сам себе соответствует;
// 3) прогон вопросов по словарю: сколько вопросов получили вариант чужой части речи.
import { wordPos, pickDistractors } from "../netlify/lib/word-pos.mjs";
import { VOCAB } from "../data/vocab.mjs";

let bad = 0;
const fail = (msg) => { bad++; console.log("❌ " + msg); };

const TABLE = {
  verb: ["связываться с", "играть", "идти", "мочь", "не любить", "бояться", "нести", "беречься", "принимать во внимание", "есть", "учесть", "печь", "быть готовым", "вовлекать, включать", "(кого-то) ждать"],
  noun: ["билет", "выход", "ветер", "побережье", "фермер, крестьянин", "бортпроводник, стюардесса", "новость", "новости", "часть", "дети", "мать", "ночь", "окно", "вино", "герой", "гений", "здание", "красное вино", "бутылка воды", "оружие", "топливо", "вселенная", "столовая / прием пищи", "яблоко", "кость", "тяжесть", "государство", "решение", "ноготь", "войско"],
  adj: ["взрослый", "синий", "большой", "красивая", "хорошее", "умный, сообразительный", "готов", "следующий", "морской"],
  adv: ["быстро", "медленно", "почти", "опять", "чуть", "прочь", "наизусть", "вчера", "по-русски", "практически", "на самом деле", "в конце концов", "очень быстро", "все еще", "опрометчиво", "резко", "однажды", "блестяще"],
  num: ["пять", "двадцать", "первый", "сто", "шестнадцать"],
  func: ["хотя", "потому что", "между", "после", "мой", "кто-то", "ничего", "пусть"],
  phrase: ["как дела?", "я не знаю", "у меня есть", "давайте", "спасибо"],
};
for (const [pos, list] of Object.entries(TABLE)) {
  for (const ru of list) {
    const got = wordPos({ en: "x", ru });
    if (got !== pos) fail(`«${ru}» — ждали ${pos}, получили ${got}`);
  }
}
if (wordPos({ en: "to run", ru: "бег" }) !== "verb") fail("английский инфинитив to run");
if (wordPos({ en: "Write - wrote - written", ru: "писать" }) !== "verb") fail("три формы глагола");
if (wordPos({ en: "связываться с", ru: "contattare" }) !== "verb") fail("карточка, заведенная наоборот");

// Случай со снимка 20.12: contattare среди существительных.
const ITALIAN = [
  ["contattare", "связываться с"], ["il biglietto", "билет"], ["adulto", "взрослый"], ["l'uscita", "выход"], ["il vento", "ветер"],
  ["l'assistente di volo", "бортпроводник, стюардесса"], ["la costa", "побережье"], ["il contadino", "фермер, крестьянин"],
  ["prenotare", "бронировать"], ["partire", "уезжать"], ["arrivare", "приезжать"], ["il treno", "поезд"], ["la valigia", "чемодан"],
  ["veloce", "быстрый"], ["lento", "медленный"], ["sempre", "всегда"], ["mai", "никогда"], ["la spiaggia", "пляж"], ["il mare", "море"],
  ["tranquillo", "спокойный"], ["spesso", "часто"], ["perché", "потому что"], ["dieci", "десять"], ["come stai?", "как дела?"],
].map(([en, ru]) => ({ en, ru }));

function run(name, vocab, { reversed = false, extra = [] } = {}, rounds = 40) {
  let questions = 0, mixed = 0, few = 0, dup = 0;
  const examples = [];
  for (let r = 0; r < rounds; r++) {
    for (const correct of vocab) {
      const d = pickDistractors(vocab, correct, Math.min(5, vocab.length - 1), { reversed, extra });
      questions++;
      const pos = wordPos(correct);
      const foreign = d.filter((w) => wordPos(w) !== pos);
      if (foreign.length) { mixed++; if (examples.length < 4) examples.push(`${correct.en} (${pos}) ← ${foreign.map((w) => w.ru).join(" | ")}`); }
      if (d.length < 2) few++;
      const shown = [correct, ...d].map((w) => (reversed ? w.en : w.ru).toLowerCase().trim());
      if (new Set(shown).size !== shown.length || shown.some((x) => !x)) dup++;
    }
  }
  console.log(`${name}: вопросов ${questions}, с вариантом чужой части речи ${mixed}, меньше двух неверных ${few}, пустых или одинаковых кнопок ${dup}`);
  examples.forEach((e) => console.log("   " + e));
  return { mixed, few, dup };
}

// Запас слов: каждое слово должно определяться как своя часть речи — проверяется через выдачу.
for (const [pos, ru] of [["verb", "contattare|связываться с"], ["adj", "x|синий"], ["adv", "x|быстро"], ["num", "x|пять"], ["func", "x|хотя"], ["phrase", "x|как дела?"], ["noun", "x|дом"]]) {
  const [en, r] = ru.split("|");
  for (let i = 0; i < 60; i++) {
    const d = pickDistractors([{ en, ru: r }], { en, ru: r }, 5);
    if (d.length !== 5) { fail(`запас ${pos}: выдано ${d.length} из 5`); break; }
    const wrong = d.find((w) => wordPos(w) !== pos);
    if (wrong) { fail(`запас ${pos}: «${wrong.ru}» определяется как ${wordPos(wrong)}`); break; }
  }
}

const a = run("итальянская папка, кнопки по-русски", ITALIAN);
const b = run("итальянская папка, кнопки по-итальянски (/swap)", ITALIAN, { reversed: true });
const c = run("словарь из 379 английских слов, кнопки по-русски", VOCAB, {}, 5);
const d = run("словарь из 379 английских слов, кнопки по-английски", VOCAB, { reversed: true }, 5);
if (a.mixed || c.mixed) fail("при кнопках по-русски варианты чужой части речи быть не должны");
if (a.dup || b.dup || c.dup || d.dup) fail("пустые или одинаковые кнопки");
if (a.few || c.few) fail("меньше двух неверных вариантов при кнопках по-русски");

console.log(bad ? `\nИтог: ошибок ${bad}` : "\nИтог: все проверки пройдены");
process.exit(bad ? 1 : 0);
