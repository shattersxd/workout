// ==== ФАКТИЧЕСКИЕ ПОВТОРЫ (обе версии) ====
// Раньше в подходе хранился только вес, повторы были диапазоном из программы ("8-10"). Теперь к подходу можно
// записать, сколько повторов сделано на самом деле:
//   - после отметки подхода карточка отдыха спрашивает, сколько было: в основной версии число вписывают в поле, в бете -
//     нажимают в ряду (лишнего шага в самой тренировке нет: отдыхать всё равно надо);
//   - в строке подхода то же число можно исправить: в основной - поле у отмеченного подхода, на месте кнопок "-" и "+",
//     в бете - кнопка и окно с числами;
//   - ничего не выдумывается: если число не записано, повторы остаются неизвестными, как раньше;
//   - запись уходит в журнал (95x8), на свёрнутую выполненную карточку и в подсказку перед следующей тренировкой:
//     "прошлый раз 8, 8, 7 - сначала 10 во всех подходах, потом прибавка веса" (двойная прогрессия).
// У упражнений на время ("30 сек") повторов нет, там всё по-прежнему.
// Данные: sessions[ключ][id упражнения][номер подхода].reps (число) и поле r у подхода в записи журнала.
// Тексты без "ты" и "вы". Всё, что тесты исполняют, лежит выше разделителя "Интерфейс" (его строка ниже).

const RX_MAX = 200;        // больше в подходе не бывает: защита от опечатки
const RX_ASK_H = 84;       // на столько вырастает карточка отдыха беты, когда в ней ряд чисел
const RP_ASK_H = 61;       // то же в основной версии: там одна строка с полем

// Диапазон из программы: "8-10" -> { lo: 8, hi: 10 }, "12" -> { lo: 12, hi: 12 }, "10-12 на сторону" -> 10..12.
// Упражнение на время или без чисел - null (повторы не записываются).
function rxPlan(str) {
  const s = String(str === undefined || str === null ? "" : str).toLowerCase();
  if (/сек|мин/.test(s)) return null;
  const m = s.match(/\d+/g);
  if (!m) return null;
  const a = parseInt(m[0], 10), b = m.length > 1 ? parseInt(m[1], 10) : a;
  if (!(a > 0) || !(b > 0)) return null;
  return { lo: Math.min(a, b), hi: Math.max(a, b) };
}

function rxValid(n) {
  return typeof n === "number" && isFinite(n) && n === Math.floor(n) && n >= 1 && n <= RX_MAX;
}

// Шесть чисел для быстрого выбора во время отдыха: диапазон программы и соседи
function rxChips(plan) {
  if (!plan) return [];
  let lo = plan.lo - 1, hi = plan.hi + 1;
  if (hi - lo + 1 > 6) { lo = plan.hi - 5; hi = plan.hi; }      // широкий диапазон: верхние шесть
  while (hi - lo + 1 < 6) { if (lo > 1) lo--; else hi++; }      // узкий: добираем снизу, потом сверху
  if (lo < 1) { hi += 1 - lo; lo = 1; }
  const out = [];
  for (let i = lo; i <= hi; i++) out.push(i);
  return out;
}

// Сколько чисел показать в окне выбора
function rxGridMax(plan) {
  return Math.max(20, plan ? plan.hi + 5 : 20);
}

// Новая копия data с числом повторов у подхода (null - убрать запись); без изменений - тот же объект
function rxSetReps(data, key, exId, setIdx, reps) {
  const cur = data.sessions && data.sessions[key] && data.sessions[key][exId] && data.sessions[key][exId][setIdx];
  const had = cur && cur.reps !== undefined ? cur.reps : null;
  const next = reps === null || reps === undefined ? null : reps;
  if (next !== null && !rxValid(next)) return data;
  if (had === next) return data;
  const sessions = Object.assign({}, data.sessions || {});
  const sess = Object.assign({}, sessions[key] || {});
  const ex = Object.assign({}, sess[exId] || {});
  const set = Object.assign({ weight: "", done: false }, ex[setIdx] || {});
  if (next === null) delete set.reps; else set.reps = next;
  ex[setIdx] = set; sess[exId] = ex; sessions[key] = sess;
  return Object.assign({}, data, { sessions: sessions });
}

// Подход для записи журнала и обратно (при "Дополнить")
function rxDetail(sd) {
  const out = { w: (sd && sd.weight) || "", done: !!(sd && sd.done) };
  if (sd && rxValid(sd.reps)) out.r = sd.reps;
  return out;
}
function rxRestore(s) {
  const out = { weight: (s && s.w) || "", done: !!(s && s.done) };
  if (s && rxValid(s.r)) out.reps = s.r;
  return out;
}

// Подпись подхода в журнале: "95x8", без повторов - как раньше ("OK" - сделан без веса, упражнение на время)
function rxLabel(s) {
  if (!s) return "-";
  if (!s.w) return !s.done ? "-" : rxValid(s.r) ? "x" + s.r : "OK";
  return rxValid(s.r) ? s.w + "x" + s.r : String(s.w);
}

// Повторы выполненных подходов строкой "8, 8, 7"; неизвестное - "?"; ничего не записано - ""
function rxList(sets, n) {
  const out = [];
  let any = false;
  for (let i = 0; i < n; i++) {
    const s = sets && sets[i];
    if (!s || !s.done) continue;
    if (rxValid(s.reps)) { out.push(String(s.reps)); any = true; } else out.push("?");
  }
  return any ? out.join(", ") : "";
}

// Повторы подходов записи одной строкой: "8, 8, ?"; ничего не записано - ""
function rxJoin(list) {
  return list.some(rxValid) ? list.map(function (r) { return rxValid(r) ? String(r) : "?"; }).join(", ") : "";
}

// Прошлое выполнение упражнения по записям и по журналу всех дней: поиск общий (src/features/past.jsx), здесь
// повторы проверяются (мусор из файла копии - "неизвестно")
function rxClean(p) {
  return p ? Object.assign({}, p, { sets: p.sets.map(function (s) { return { w: s.w, r: rxValid(s.r) ? s.r : null }; }) }) : null;
}
function rxPast(entries, exId, skipDate, skipTs) { return rxClean(pwLast(entries, exId, skipDate, skipTs)); }
function rxPastOther(history, exId, skipDate, skipTs) { return rxClean(pwOther(history, exId, skipDate, skipTs)); }

// Совет по двойной прогрессии. Нужны повторы ВСЕХ подходов прошлого раза, иначе совета нет.
// { up: true } - верх диапазона взят во всех подходах, можно прибавлять вес; { up: false } - сначала добрать повторы.
function rxAdvice(past, planStr) {
  const plan = rxPlan(planStr);
  if (!past || !plan || !past.sets.length) return null;
  if (!past.sets.every(function (s) { return s.r !== null; })) return null;
  const reps = past.sets.map(function (s) { return s.r; });
  const up = reps.every(function (r) { return r >= plan.hi; });
  return { up: up, reps: reps.join(", "), goal: plan.hi };
}
// То же для карточки основной версии: прошлый раз этой тренировки (day), иначе любой другой. res - запись, которую
// сейчас дополняют: "прошлый раз" тогда то, что было ДО неё
// Вес гантелей записан не так, как сейчас в настройках (за одну или общий): сравнивать и подсказывать по нему нельзя - null
function rxPastOf(data, day, exId, today, res) {
  const p = rxPastRaw(data, day, exId, today, res);
  return p && p.mode && p.mode !== (data.dbMode || "single") ? null : p;
}
function rxPastRaw(data, day, exId, today, res) {
  const own = ((data.history || {})[day] || []).filter(function (e) { return e && (!res || e.date < res.date); });
  return rxPast(own, exId, today, res ? res.ts : null) || (res ? null : rxPastOther(data.history, exId, today, null));
}
function rxTip(data, day, exId, planStr, today, res) { return rxAdvice(rxPastOf(data, day, exId, today, res), planStr); }

// ---- Правка повторов в записи журнала ----
// Забытые повторы вписываются в сохранённую запись; вес, отметки и состав не меняются, для них есть "Дополнить".
// fix - место подхода: { workout, ts, di - номер упражнения в записи, si - номер подхода }.

// Можно ли записать повторы упражнению с таким планом: нельзя только упражнению на время
function rxCanReps(planStr) { return !planStr || !!rxPlan(planStr); }
// Можно ли править запись здесь. Нельзя, пока она открыта через "Дополнить" или это автосохранение тренировки,
// которая ещё идёт: сохранение тренировки записало бы своё поверх
function rxCanFix(data, entry, today) {
  if (data.resuming && data.resuming.ts === entry.ts) return false;
  return !(entry.src === "auto" && entry.date === today && kpHasDone((data.sessions || {})[entry.date + "_" + entry.workout]));
}
function rxEntryAt(data, fix) {
  return (((data.history || {})[fix.workout]) || []).filter(function (e) { return e && e.ts === fix.ts; })[0] || null;
}
// Сделанные подходы записи без повторов, по порядку: [{ di, si }]
function rxBlanks(entry) {
  const out = [];
  ((entry && entry.detail) || []).forEach(function (d, di) {
    if (!d || !rxCanReps(d.reps)) return;
    (d.sets || []).forEach(function (s, si) { if (s && s.done && !rxValid(s.r)) out.push({ di: di, si: si }); });
  });
  return out;
}
function rxBlanksAfter(entry, fix) {
  return rxBlanks(entry).filter(function (b) { return b.di > fix.di || (b.di === fix.di && b.si > fix.si); });
}
// Подход для окна выбора или null, если записи или подхода уже нет
function rxFixPick(data, fix, unit) {
  const e = fix && rxEntryAt(data, fix), d = e && (e.detail || [])[fix.di], s = d && (d.sets || [])[fix.si];
  if (!s || !s.done) return null;
  return { setIdx: fix.si, name: d.name, plan: d.reps || "", w: s.w ? s.w + " " + unit(d.name, e.dbMode) : "", at: fix.at || 0,
    left: rxValid(s.r) ? 0 : rxBlanksAfter(e, fix).length, reps: rxValid(s.r) ? s.r : null };
}
// Новая копия data с повторами в записи журнала (null - убрать); без изменений - тот же объект
function rxFixReps(data, fix, reps) {
  const e = rxEntryAt(data, fix), d = e && (e.detail || [])[fix.di], s = d && (d.sets || [])[fix.si];
  if (!s || !s.done || (reps !== null && !rxValid(reps)) || (rxValid(s.r) ? s.r : null) === reps) return data;
  const set = Object.assign({}, s);
  if (reps === null) delete set.r; else set.r = reps;
  const put = function (list, i, v) { const a = list.slice(); a[i] = v; return a; };
  const entry = Object.assign({}, e, { detail: put(e.detail, fix.di, Object.assign({}, d, { sets: put(d.sets, fix.si, set) })) });
  const hist = Object.assign({}, data.history);
  hist[fix.workout] = hist[fix.workout].map(function (x) { return x === e ? entry : x; });
  return Object.assign({}, data, { history: hist });
}
// Куда перейти после выбора: вписали пустой подход - к следующему пустому; исправили или убрали - окно закрывается
function rxFixNext(data, fix, reps, now) {
  const p = rxFixPick(data, fix, function () { return ""; });
  if (!p || p.reps !== null || reps === null) return null;
  const b = rxBlanksAfter(rxEntryAt(data, fix), fix)[0];
  return b ? { workout: fix.workout, ts: fix.ts, di: b.di, si: b.si, at: now } : null;
}
const RX_FIX_GAP = 300;    // мс, для кнопок с числами (бета): окно только что перешло к другому подходу, второе касание - случайное

// ---- Поднятый вес: вес x повторы ----
// Считается, только когда повторы известны у ВСЕХ подходов с весом: иначе число было бы меньше настоящего, а выглядело
// бы как факт. Упражнения на время в счёт не идут. Сумма весов без повторов - другое число, вместе их не складывают
// и не сравнивают (rxWeekView, rxWeekBars).

// "кг/шт" - вес одной гантели, работают две. Одна гантель на обе руки (гоблет, пуловер) не удваивается
function rxHands(name, mode) {
  const s = String(name || "");
  return wtDumbbell(s) && !/с гантел(ей|ью)/i.test(s) && (mode || "single") === "single" ? 2 : 1;
}
// Подходы одного упражнения [{ w, r }], только сделанные: { kg, n - с повторами, of - всего с весом }
function rxExTons(name, planStr, sets, mode) {
  const out = { kg: 0, n: 0, of: 0 };
  if (planStr && !rxPlan(planStr)) return out;
  sets.forEach(function (s) {
    const w = parseFloat(String(s.w).replace(",", ".")) || 0;
    if (!(w > 0)) return;
    out.of++;
    if (rxValid(s.r)) { out.n++; out.kg += w * s.r * rxHands(name, mode); }
  });
  return out;
}
// Запись журнала целиком
function rxTonsOf(entry) {
  const out = { kg: 0, n: 0, of: 0 };
  ((entry && entry.detail) || []).forEach(function (d) {
    if (!d) return;
    const x = rxExTons(d.name, d.reps, (d.sets || []).filter(function (s) { return s && s.done; }), entry.dbMode);
    out.kg += x.kg; out.n += x.n; out.of += x.of;
  });
  return out;
}
// Поднято за тренировку, кг; null - повторы известны не у всех подходов
function rxTonnage(entry) {
  const x = rxTonsOf(entry);
  return x.of > 0 && x.n === x.of ? Math.round(x.kg) : null;
}
// Поднято за всё время: сколько и за сколько тренировок (только те, где число известно)
function rxTonsAll(entries) {
  const out = { kg: 0, n: 0 };
  entries.forEach(function (e) { const t = rxTonnage(e); if (t !== null) { out.kg += t; out.n++; } });
  return out;
}
// "950 кг", "8,4 т"
function rxTonText(kg) {
  const v = Math.round(kg);
  return Math.abs(v) < 1000 ? v + " кг" : String(Math.round(v / 100) / 10).replace(".", ",") + " т";
}
// Две недели (weekToDate): по поднятому весу, если он известен у обеих, иначе по сумме весов
function rxWeekView(cur, prev) {
  const known = function (w) { return typeof w.tons === "number"; };
  const byTons = known(cur) && known(prev) && cur.tons + prev.tons > 0;
  const a = byTons ? cur.tons : cur.volume, b = byTons ? prev.tons : prev.volume;
  return { byTons: byTons, cur: a, prev: b, delta: a - b, pct: cur.workouts > 0 && b > 0 ? Math.round((a - b) / b * 100) : null };
}
// Подпись под числом недели. Пустая неделя (утро понедельника) - не "0 кг": числа и сравнивать нечего
function rxWeekNote(v, cur, prev, text) {
  const what = v.byTons ? "поднято" : "сумма весов без повторов", at = " этому дню прошлой недели ";
  if (cur.workouts > 0) return what + ", к" + at + (prev.workouts > 0 ? "было " + text(v.prev) : "тренировок не было");
  return prev.workouts > 0 ? "К" + at + "было " + text(v.prev) + " (" + what + ")" : "";
}
// Столбики по неделям: поднятый вес, как только он известен хотя бы у двух недель; у остальных тогда null ("?")
function rxWeekBars(weeks) {
  const byTons = weeks.filter(function (w) { return w.tons > 0; }).length >= 2;
  return { byTons: byTons, list: weeks.map(function (w) { return { week: w.week, v: !byTons ? w.volume : typeof w.tons === "number" ? w.tons : null }; }) };
}

// ---- Расчётный максимум ----
// Оценка веса на один повтор по формуле Эпли: вес x (1 + повторы / 30). Больше RX_E1_MAX повторов - формула сильно
// врёт, поэтому null; неизвестные повторы - тоже null.
const RX_E1_MAX = 12;
function rxE1(w, r) {
  if (!(w > 0) || !rxValid(r) || r > RX_E1_MAX) return null;
  return r === 1 ? w : Math.round(w * (1 + r / 30) * 10) / 10;
}
// Работает собственный вес, а записан только добавочный (или противовес тренажёра): оценка по нему бессмысленна.
// "Отжимания в тренажёре" - обычный тренажёр, там вес на стеке и есть нагрузка
function rxOwnWeight(name) {
  const s = String(name || "");
  return /подтягиван|отжиман|гиперэкстенз|скандинавск|в висе|ролик/i.test(s) && !/отжимания в тренаж/i.test(s);
}
// Вес можно не вписывать: отягощения обычно нет вовсе (скручивания, отжимания, резинка). "С весом" - значит с весом
function rxNoWeight(name) {
  const s = String(name || "");
  if (/с весом|штанг|гриф|тренаж|блок/i.test(s) || wtDumbbell(s)) return false;
  return rxOwnWeight(s) || /скручивани|м[её]ртвый жук|подъ[её]мы y-t|ангелы|мостик|резинк|сведение лопаток|планка/i.test(s);
}
// Лучший подход тренировки по оценке: { e1, w, r }; sets - только сделанные [{ w, r }]. null - оценить не по чему
function rxBest(name, planStr, sets) {
  if (rxOwnWeight(name) || (planStr && !rxPlan(planStr))) return null;
  let best = null;
  sets.forEach(function (s) {
    const w = parseFloat(String(s.w).replace(",", ".")) || 0, v = rxE1(w, s.r);
    if (v !== null && (!best || v > best.e1)) best = { e1: v, w: w, r: s.r };
  });
  return best;
}
// Точки графика оценки из collectExerciseData(): тот же вид, что у точек веса
function rxE1Line(prog) {
  return prog.filter(function (p) { return p.best; }).map(function (p) {
    return { date: p.date, maxW: p.best.e1, from: p.best.w + " кг x " + p.best.r };
  });
}

// Прежние оценки упражнения по записям entries: { prior - лучшая, from - дата первой, top - наибольший вес, blind - тренировки
// с весом, но без оценки: [{ t, w }] }. Гантели в другом режиме (одна или пара) не сравниваются
const RX_E1_MIN = 0.5;     // кг: меньший рост оценки - шум формулы
function rxE1Past(entries, exId, name, mode) {
  const out = { prior: 0, from: "", top: 0, blind: [] }, pair = wtDumbbell(name);
  entries.forEach(function (e) {
    if (pair && (e.dbMode || "single") !== (mode || "single")) return;
    (e.detail || []).forEach(function (x) {
      if (!x || x.id !== exId) return;
      const sets = (x.sets || []).filter(function (s) { return s && s.done; }), b = rxBest(x.name, x.reps, sets);
      let w = 0;
      sets.forEach(function (s) { w = Math.max(w, parseFloat(String(s.w).replace(",", ".")) || 0); });
      if (w > out.top) out.top = w;
      if (b) {
        if (b.e1 > out.prior) out.prior = b.e1;
        if (!out.from || e.date < out.from) out.from = e.date;
      } else if (w > 0) out.blind.push({ t: e.date, w: w });
    });
  });
  return out;
}
// Тренировка с этим или большим весом, но без повторов, уже после начала их записи: там мог быть результат лучше
function rxE1Blind(p, w) { return p.blind.some(function (x) { return x.t >= p.from && x.w >= w; }); }
// На сколько подход now ({ e1, w }) лучше прежней оценки; 0 - не лучше или сравнение было бы нечестным
function rxE1Gain(p, now) {
  if (!now || !(p.prior > 0) || p.top >= now.e1 || rxE1Blind(p, now.w)) return 0;
  const gain = Math.round((now.e1 - p.prior) * 10) / 10;
  return gain >= RX_E1_MIN ? gain : 0;
}

// ---- Цель на подход ----
// Сколько повторов нужно сейчас: на один больше прошлого раза, но не выше верха диапазона (дальше прибавляют вес);
// вес стал больше - низ диапазона; сравнить не с чем - весь диапазон. was - тот же подход прошлого раза { w, r },
// up - верх взят во всех подходах, а вес прежний: тогда ещё один повтор сверх диапазона
function rxGoal(was, plan, w, up, name) {
  const range = plan.lo === plan.hi ? String(plan.lo) : plan.lo + "-" + plan.hi;
  if (!was || was.r === null) return range;
  const old = parseFloat(String(was.w).replace(",", ".")) || 0, now = parseFloat(String(w).replace(",", ".")) || old;
  if (now !== old && /с помощью|гравитрон/i.test(String(name || ""))) return range;   // там больше вес - легче
  if (now > old) return String(plan.lo);
  return String(was.r < plan.hi || (up && now === old) ? was.r + 1 : was.r);
}
// Прежние оценки для идущей тренировки; ответ помнится, пока журнал тот же объект (карточки спрашивают при каждом нажатии)
let rxMemo = { history: null, found: {} };
function rxE1Base(data, day, ex, today, res) {
  const mode = data.dbMode || "single", key = [ex.id, ex.name, day, today, mode, res ? res.ts : ""].join("|");
  if (rxMemo.history !== data.history) rxMemo = { history: data.history, found: {} };
  if (!rxMemo.found[key]) {
    const list = [];
    Object.keys(data.history || {}).forEach(function (k) {
      (data.history[k] || []).forEach(function (e) { if (e && (res ? e.date < res.date : e.date < today || (e.date === today && k !== day))) list.push(e); });
    });
    rxMemo.found[key] = rxE1Past(list, ex.id, ex.name, mode);
  }
  return rxMemo.found[key];
}
// Строка о расчётном максимуме для веса w: те же правила, что в итоге тренировки (uxE1Grown). null - оценок раньше не было
function rxGrowText(base, name, planStr, sets, w) {
  if (!(base.prior > 0) || rxOwnWeight(name)) return null;
  const did = rxBest(name, planStr, sets.filter(function (s) { return s.done; }).map(function (s) { return { w: s.weight, r: s.reps }; }));
  if (rxE1Gain(base, did) > 0) return "Расчётный максимум уже вырос";
  const kg = parseFloat(String(w).replace(",", ".")) || 0;
  if (!(kg > 0) || rxE1Blind(base, kg)) return "";
  for (let r = 1; r <= RX_E1_MAX; r++) {
    if (rxE1Gain(base, { e1: rxE1(kg, r), w: kg }) > 0) return "С " + r + (r === 1 ? " повтора" : " повторов") + " вырастет расчётный максимум";
  }
  return "Для роста максимума нужен вес больше";
}
// ---- После перерыва ----
// Между прошлым разом упражнения (from) и сегодня был перерыв в тренировках от RX_BREAK_DAYS дней: { days, share } - сколько
// дней и какую долю прежнего веса советовать; null - перерыва не было. Считаются любые тренировки: пропустить одно упражнение -
// не перерыв. Вторая тренировка после отпуска тоже осторожная: её упражнения после перерыва ещё не делали
const RX_BREAK_DAYS = 14, RX_BREAK_LONG = 28;
function rxEase(history, from, today) {
  const dn = function (s) { const p = String(s).split("-"); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000); };
  if (!from || !(from < today)) return null;
  const days = [dn(from), dn(today)];
  Object.keys(history || {}).forEach(function (k) {
    (history[k] || []).forEach(function (e) { if (e && e.date > from && e.date < today) days.push(dn(e.date)); });
  });
  days.sort(function (a, b) { return a - b; });
  let gap = 0;
  for (let i = 1; i < days.length; i++) gap = Math.max(gap, days[i] - days[i - 1]);
  return gap < RX_BREAK_DAYS ? null : { days: gap, share: gap >= RX_BREAK_LONG ? 0.8 : 0.9 };
}
// ---- Застой ----
// Рост - больше вес, больше повторов с тем же весом или выше расчётный максимум. RX_STUCK тренировок подряд без роста после
// лучшей - застой. Судим только по тренировкам, где повторы записаны у всех подходов: вес один и тот же, а повторы 4, 5, 6 -
// это рост, и без повторов его не видно. Счёт начинается заново, если вес сбросили (на 5% и больше) или был долгий перерыв
const RX_STUCK = 3;
function rxRuns(entries, exId, mode) {
  const byDate = {};
  (entries || []).forEach(function (e) {
    (e && e.detail || []).forEach(function (x) {
      if (!x || x.id !== exId || (wtDumbbell(x.name) && (e.dbMode || "single") !== (mode || "single"))) return;
      const sets = (x.sets || []).filter(function (s) { return s && s.done; }).map(function (s) { return { w: parseFloat(String(s.w).replace(",", ".")) || 0, r: s.r }; }).filter(function (s) { return s.w > 0; });
      if (!sets.length) return;
      byDate[e.date] = { t: Date.UTC(+e.date.slice(0, 4), +e.date.slice(5, 7) - 1, +e.date.slice(8, 10)) / 86400000, w: Math.max.apply(null, sets.map(function (s) { return s.w; })),
        known: sets.every(function (s) { return rxValid(s.r); }), reps: sets.map(function (s) { return s.r; }), e1: Math.max.apply(null, sets.map(function (s) { return rxE1(s.w, s.r) || 0; })) };
    });
  });
  return Object.keys(byDate).sort().map(function (k) { return byDate[k]; });
}
function rxBetter(a, b) {
  if (a.w !== b.w) return a.w > b.w || (b.e1 > 0 && a.e1 >= b.e1 + RX_E1_MIN);
  const n = Math.min(a.reps.length, b.reps.length), sum = function (x) { return x.reps.slice(0, n).reduce(function (q, r) { return q + r; }, 0); };
  return sum(a) > sum(b) || (b.e1 > 0 && a.e1 >= b.e1 + RX_E1_MIN);
}
// { n - тренировок подряд без роста, w - вес лучшей, grew - среди последних RX_STUCK тренировок был рост }
function rxStreak(runs) {
  let best = null, prev = null, n = 0, up = -1;
  runs.forEach(function (s, i) {
    if (!s.known) { best = null; n = 0; }
    else if (!best || s.w <= prev.w * 0.95 || s.t - prev.t >= RX_BREAK_LONG) { best = s; n = 0; }
    else if (rxBetter(s, best)) { best = s; n = 0; up = i; }
    else n++;
    prev = s;
  });
  return { n: n, w: best ? best.w : 0, grew: up >= 0 && up >= runs.length - RX_STUCK };
}
// Для карточки: { n, w } или null. Верх диапазона взят во всех подходах - не застой: пора прибавлять (rxAdvice)
function rxStall(data, day, exId, name, planStr, today, res) {
  if (rxOwnWeight(name) || !rxPlan(planStr)) return null;
  const list = ((data.history || {})[day] || []).filter(function (e) { return e && e.date < (res ? res.date : today); }), st = rxStreak(rxRuns(list, exId, data.dbMode));
  const adv = rxTip(data, day, exId, planStr, today, res);
  return st.n >= RX_STUCK && !(adv && adv.up) ? { n: st.n, w: st.w } : null;
}
// Всё для показа: { no, goal, was, grow } или null, если повторы прошлого раза неизвестны. i - подход, w - его вес
function rxAim(past, name, planStr, sets, i, w, base, ease) {
  const plan = rxPlan(planStr);
  if (!plan || i < 0 || !past || !past.sets.some(function (s) { return s.r !== null; })) return null;
  const was = past.sets[i], adv = rxAdvice(past, planStr);
  // после перерыва - просто диапазон программы: на повтор больше прежнего рекорда никто не ждёт
  return { no: i + 1, goal: rxGoal(ease ? null : was, plan, w, !!(adv && adv.up), name), was: !was ? "" : was.w ? was.w + (was.r !== null ? " x " + was.r : "") : was.r + " повт.", grow: ease ? "После перерыва без рекордов" : rxGrowText(base, name, planStr, sets, w) };
}

// Конец строки "Подход 1: ..." на панели отдыха: { text, ok } - взята ли цель goal (rxAim). Не вопрос и не упрёк: недобор
// показан просто числом. Диапазон вместо цели (сравнить было не с чем) не отмечается - null
function rxHit(goal, reps) {
  if (!/^\d+$/.test(String(goal || ""))) return null;
  if (!rxValid(reps)) return { text: " Цель " + goal, ok: false };
  return reps >= Number(goal) ? { text: ", цель " + goal + " взята", ok: true } : { text: ", цель " + goal, ok: false };
}

// Поле повторов: число вписывают с клавиатуры. Записывается сразу, по мере набора: телефон могут убрать в карман, не
// закрыв клавиатуру. Лишнее (ноль первым, больше RX_MAX, буквы) просто не набирается, пустое поле убирает запись
function rxTyped(text) {
  const s = String(text || "").replace(/\D/g, "");
  if (!s) return { text: "", reps: null };
  const n = parseInt(s, 10);
  return rxValid(n) ? { text: String(n), reps: n } : null;
}

// ---- Интерфейс ----
// Основная версия; в бете вид свой - RxAsk и RxSheet в src/beta/reps.jsx.
function RpField(props) {
  const [typed, setTyped] = useState(null);   // пока пишут - то, что набрано; иначе - записанное
  return (
    <input className="rp" type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" enterKeyHint="done" aria-label={props.label} placeholder={props.hint || "повт."}
      value={typed !== null ? typed : rxValid(props.reps) ? String(props.reps) : ""}
      onFocus={e => { setTyped(e.target.value); e.target.select(); }}
      onChange={e => { const v = rxTyped(e.target.value); if (v) { setTyped(v.text); props.onSet(v.reps); } }}
      onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}
      onBlur={() => { setTyped(null); if (props.onDone) props.onDone(); }}
      style={Object.assign({ minWidth: 0, padding: 0, outline: "none", color: "var(--tx-fff)", fontSize: 18, fontWeight: 700, fontFamily: "inherit" }, props.style)} />
  );
}

// Вопрос в панели отдыха: сколько повторов было в только что отмеченном подходе. Слева слова, справа поле
function RpAsk(props) {
  if (!rxPlan(props.plan)) return null;
  const known = rxValid(props.reps), hit = rxHit(props.goal, props.reps);
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 12, paddingBottom: 8, marginBottom: 8, borderBottom: "1px solid var(--bd-2a2a35)" }}>
      <span style={{ flex: 1, minWidth: 0, paddingLeft: 4, lineHeight: "20px", whiteSpace: "nowrap" }}>
        <span style={{ display: "flex", fontSize: 13, color: "var(--tx-999)" }}>
          {props.name && <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{props.name.split(" (")[0]}</span>}
          <span style={{ flexShrink: 0, whiteSpace: "pre" }}>{(props.name ? ", подход " : "Подход ") + (props.setIdx + 1)}</span>
        </span>
        <span style={{ display: "block", fontSize: 14, color: "var(--tx-ccc)" }}>{known ? "Записано " + props.reps : "Сколько повторов?"}{hit && (hit.ok
          ? <span key="ok" className="app-anim" style={{ animation: "menuFade 0.25s ease-out", color: "var(--tx-00d4aa)", fontWeight: 600 }}>{hit.text}</span> : hit.text)}</span>
      </span>
      <RpField reps={props.reps} onSet={props.onPick} label={"Повторы, подход " + (props.setIdx + 1)}
        style={{ width: 84, height: 44, flexShrink: 0, boxSizing: "border-box", textAlign: "center", borderRadius: 10, border: "1px solid " + (known ? props.color : "var(--bd-333)"), background: "var(--bg-1a1a22)" }} />
    </label>
  );
}

// Цель следующего подхода в карточке. Высота постоянная: меняется текст, а кнопки под ним не сдвигаются
function RpGoal(props) {
  const a = props.aim;
  return (
    <div style={{ padding: "0 14px 10px" }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, fontSize: 14, lineHeight: "20px", color: "var(--tx-ccc)", whiteSpace: "nowrap" }}>
        <span key={a.no + "|" + a.goal} className="app-anim" style={{ animation: "menuFade 0.25s ease-out" }}>Подход {a.no}: цель <span style={{ fontWeight: 700, color: "var(--tx-fff)" }}>{a.goal}</span> повт.</span>
        {a.was && <span style={{ fontSize: 12, color: "var(--tx-888)", overflow: "hidden", textOverflow: "ellipsis" }}>было {ruText(a.was)}</span>}
      </div>
      {a.grow !== null && <div style={{ fontSize: 12, lineHeight: "18px", minHeight: 18, color: "var(--tx-888)" }}>{a.grow}</div>}
    </div>
  );
}

// Окно для подхода из журнала: вписать, исправить или убрать повторы. Стоит вверху экрана: низ занимает клавиатура.
// Вписали пустой подход - окно само переходит к следующему пустому, поле остаётся открытым для набора
function RpSheet(props) {
  const p = props.pick, id = p.name + "|" + p.setIdx + "|" + (p.at || 0), box = useRef(null);
  const [typed, setTyped] = useState("");
  useEffect(() => { setTyped(rxValid(props.reps) ? String(props.reps) : ""); if (box.current) { box.current.focus(); box.current.select(); } }, [id]);
  const val = rxTyped(typed), ready = !!val && val.reps !== null;
  const wide = { flex: 1, minHeight: 48, borderRadius: 10, border: "1px solid var(--bd-2a2a2a)", background: "none", color: "var(--tx-999)", fontSize: 12, letterSpacing: 1, cursor: "pointer", fontFamily: "inherit" };
  return (
    <div className="app-anim" onClick={props.onClose} style={{ animation: "menuFade 0.18s ease-out", position: "fixed", inset: 0, background: "var(--scrim)", zIndex: 640, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "calc(28px + var(--sat)) 14px 14px" }}>
      <form className="app-anim" role="dialog" aria-modal="true" aria-label={"Повторы, подход " + (p.setIdx + 1)} onClick={e => e.stopPropagation()}
        onSubmit={e => { e.preventDefault(); if (!ready) return; props.onPick(val.reps); if (p.left > 0 && box.current) box.current.focus(); }}
        style={{ animation: "upIn 0.25s ease-out", background: "var(--bg-111)", border: "1px solid var(--bd-2a2a35)", borderRadius: 16, padding: 20, width: "100%", maxWidth: 420, boxSizing: "border-box", boxShadow: "var(--shadow-pop)" }}>
        <div style={{ fontSize: 16, fontWeight: 700, color: "var(--tx-fff)" }}>Повторы, подход {p.setIdx + 1}</div>
        <div style={{ fontSize: 13, lineHeight: 1.5, color: "var(--tx-999)", margin: "4px 0 14px" }}><span key={p.at || 0} className="app-anim" style={{ animation: p.at ? "menuFade 0.25s ease-out" : undefined }}>{p.name}{p.w ? ", " + ruText(p.w) : ""}.{p.plan ? <> По программе <span style={{ whiteSpace: "nowrap" }}>{p.plan}</span>.</> : null}{p.left > 0 ? " Дальше ещё без повторов: " + p.left + "." : ""}</span></div>
        <div style={{ display: "flex", gap: 8 }}>
          <input ref={box} className="rp" type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" enterKeyHint={p.left > 0 ? "next" : "done"} aria-label="Число повторов" placeholder="повт." value={typed}
            onChange={e => { const v = rxTyped(e.target.value); if (v) setTyped(v.text); }}
            style={{ flex: 1, minWidth: 0, height: 52, padding: 0, boxSizing: "border-box", textAlign: "center", borderRadius: 10, border: "1px solid " + (ready ? props.color : "var(--bd-333)"), background: "var(--bg-1a1a22)", color: "var(--tx-fff)", fontSize: 22, fontWeight: 700, fontFamily: "inherit", outline: "none" }} />
          <button type="submit" disabled={!ready} style={{ flex: 1, height: 52, borderRadius: 10, border: "none", background: ready ? props.color : "var(--bg-1a1a22)", color: ready ? "#000" : "var(--tx-888)", fontSize: 12, letterSpacing: 1, fontWeight: 700, cursor: ready ? "pointer" : "default", fontFamily: "inherit" }}>{p.left > 0 ? "ДАЛЬШЕ" : "СОХРАНИТЬ"}</button>
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
          {rxValid(props.reps) && <button type="button" style={wide} onClick={() => props.onPick(null)}>УБРАТЬ ПОВТОРЫ</button>}
          <button type="button" style={wide} onClick={props.onClose}>ЗАКРЫТЬ</button>
        </div>
      </form>
    </div>
  );
}
