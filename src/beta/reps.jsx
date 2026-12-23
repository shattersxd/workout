// ==== ФАКТИЧЕСКИЕ ПОВТОРЫ (тестовая версия) ====
// Раньше в подходе хранился только вес, повторы были диапазоном из программы ("8-10"). Теперь к подходу можно
// записать, сколько повторов сделано на самом деле:
//   - после отметки подхода в карточке отдыха появляется ряд чисел: одно нажатие во время отдыха - и повторы
//     записаны (лишнего шага в самой тренировке нет: отдыхать всё равно надо);
//   - в строке подхода вместо "8-10 повт." стоит кнопка: показывает записанное число, по нажатию - окно с числами
//     (можно поправить или записать заранее);
//   - ничего не выдумывается: если число не выбрано, повторы остаются неизвестными, как раньше;
//   - запись уходит в журнал (95x8), на свёрнутую выполненную карточку и в подсказку перед следующей тренировкой:
//     "прошлый раз 8, 8, 7 - сначала 10 во всех подходах, потом прибавка веса" (двойная прогрессия).
// У упражнений на время ("30 сек") повторов нет, там всё по-прежнему.
// Данные: sessions[ключ][id упражнения][номер подхода].reps (число) и поле r у подхода в записи журнала.
// Тексты без "ты" и "вы". Всё, что тесты исполняют, лежит выше разделителя "Интерфейс" (его строка ниже).

const RX_MAX = 200;        // больше в подходе не бывает: защита от опечатки
const RX_ASK_H = 84;       // на столько вырастает карточка отдыха, когда в ней ряд чисел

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

// Подпись подхода в журнале: "95x8", без повторов - как раньше
function rxLabel(s) {
  if (!s || !s.w) return "-";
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

// Прошлое выполнение упражнения по журналу дня: { date, sets: [{ w, r }] } (только отмеченные подходы).
// skipDate - сегодняшняя дата, skipTs - запись, которую сейчас дополняют: их не считаем "прошлым разом".
function rxPast(entries, exId, skipDate, skipTs) {
  let best = null;
  (entries || []).forEach(function (e) {
    if (!e || e.date === skipDate || (skipTs && e.ts === skipTs)) return;
    let d = null;
    (e.detail || []).forEach(function (x) { if (x && x.id === exId) d = x; });
    if (!d) return;
    const sets = (d.sets || []).filter(function (s) { return s && s.done && s.w; }).map(function (s) { return { w: String(s.w), r: rxValid(s.r) ? s.r : null }; });
    if (!sets.length) return;
    if (!best || String(e.date) > String(best.date)) best = { date: e.date, sets: sets };
  });
  return best;
}

// То же упражнение по журналу ВСЕХ дней: { date, sets, workout } или null. Нужно, когда в этом дне его ещё не было, а в
// другом было (поставили заменой, добавили на лету, фулбади). Сравнивается id, а затем название (lvKeyOf,
// src/features/liveedit.jsx): у фулбади свои id тех же упражнений.
function rxPastOther(history, exId, skipDate, skipTs) {
  const rec = lvFind(exId);
  const name = rec ? lvKeyOf(rec.name) : "";
  let best = null;
  Object.keys(history || {}).forEach(function (day) {
    (history[day] || []).forEach(function (e) {
      (e && e.detail || []).forEach(function (d) {
        if (!d || (d.id !== exId && !(name && lvKeyOf(d.name) === name))) return;
        const p = rxPast([e], d.id, skipDate, skipTs);
        if (p && (!best || String(p.date) > String(best.date))) best = { date: p.date, sets: p.sets, workout: day };
      });
    });
  });
  return best;
}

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

// ---- Интерфейс ----
// Ряд чисел в карточке отдыха: сколько повторов было в только что отмеченном подходе
function RxAsk(props) {
  const plan = rxPlan(props.plan);
  if (!plan) return null;
  const chips = rxChips(plan);
  const known = rxValid(props.reps);
  const cell = { minHeight: 44, border: 0, borderRadius: 11, fontSize: 17, fontWeight: 700, padding: 0, background: "var(--nx-3)", color: "var(--nx-t1)" };
  return (
    <div style={{ marginTop: 10, marginLeft: -6 }}>
      <div className="nx-s" style={{ marginBottom: 6, paddingLeft: 6 }}>
        {(props.name ? props.name + ", подход " : "Подход ") + (props.setIdx + 1) + (known ? ": записано " + props.reps : ": сколько повторов?")}
      </div>
      <div className="nx-num" style={{ display: "grid", gridTemplateColumns: "repeat(" + (chips.length + 1) + ", 1fr)", gap: 5 }}>
        {chips.map(n => {
          const sel = props.reps === n;
          const inPlan = n >= plan.lo && n <= plan.hi;
          return <button key={n} onClick={() => props.onPick(n)} aria-pressed={sel} style={Object.assign({}, cell, sel ? { background: props.color, color: "#000" } : inPlan ? {} : { background: "none", color: "var(--nx-t2)" })}>{n}</button>;
        })}
        <button onClick={props.onMore} aria-label="Другое число повторов" style={Object.assign({}, cell, { background: "none", color: "var(--nx-t2)", display: "flex", alignItems: "center", justifyContent: "center" })}><NxIcon name="dots" /></button>
      </div>
    </div>
  );
}

// Окно выбора: все числа; диапазон программы светлее остальных
function RxSheet(props) {
  const p = props.pick;
  const plan = rxPlan(p.plan);
  const max = rxGridMax(plan);
  const nums = [];
  for (let i = 1; i <= max; i++) nums.push(i);
  const known = rxValid(props.reps);
  return (
    <NxSheet title={"Повторы, подход " + (p.setIdx + 1)} onClose={props.onClose}>
      <div className="nx-s" style={{ marginBottom: 14 }}>{p.name}. По программе <span style={{ whiteSpace: "nowrap" }}>{p.plan}</span></div>
      <div className="nx-num" style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 6 }}>
        {nums.map(n => {
          const sel = props.reps === n;
          const inPlan = plan && n >= plan.lo && n <= plan.hi;
          return (
            <button key={n} onClick={() => props.onPick(n)} aria-pressed={sel}
              style={{ minHeight: 48, border: 0, borderRadius: 12, background: sel ? props.color : inPlan ? "var(--nx-3)" : "var(--nx-2)", color: sel ? "#000" : inPlan ? "var(--nx-t1)" : "var(--nx-t2)", fontSize: 18, fontWeight: 700, padding: 0 }}>{n}</button>
          );
        })}
      </div>
      {known && <button className="nx-btn" style={{ marginTop: 12 }} onClick={() => props.onPick(null)}>Убрать запись</button>}
    </NxSheet>
  );
}
