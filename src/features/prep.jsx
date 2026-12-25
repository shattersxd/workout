// ==== ЧТО ДАЛЬШЕ, РАЗМИНОЧНЫЕ ПОДХОДЫ, ЗАМЕТКИ (обе версии) ====
//   1. текущее упражнение (fxCurrent) и следующий подход (fxNext): строка на панели отдыха;
//   2. разминочные подходы к рабочему весу (prWarm) - весами, которые в зале есть: пустой гриф, блины, ряд гантелей;
//   3. заметка к упражнению ("сиденье 4, хват шире плеч"): хранится по id упражнения и видна каждый раз.
// Первая и третья части раньше жили в src/beta/focus.jsx, вторая - в src/beta/session.jsx.
// Тексты без "ты" и "вы": модуль общий. Всё, что тесты исполняют, лежит выше разделителя "Интерфейс" и написано обычным JS.

const FX_NOTE_MAX = 240;
const PR_NOTE_WAIT_MS = 800;   // заметка сохраняется сама, когда печатать перестали

// ---- Текущее упражнение ----
// items - видимые упражнения по порядку: [{ id (слот), exId (что делается), name, n, sets: [{ done, weight }] }]
function fxDone(it) {
  let d = 0;
  for (let i = 0; i < it.n; i++) if (it.sets[i] && it.sets[i].done) d++;
  return d;
}
// Начатое, но не законченное; если такого нет - первое незаконченное; всё сделано - null.
// last - id упражнения, где отмечен последний подход: из нескольких начатых текущее - оно (станок заняли, сделали
// подход другого - дальше идёт другое, а не первое начатое)
function fxCurrent(items, last) {
  let first = null, started = null, recent = null;
  (items || []).forEach(function (it) {
    const d = fxDone(it);
    if (d >= it.n) return;
    if (first === null) first = it.id;
    if (started === null && d > 0) started = it.id;
    if (last && d > 0 && it.exId === last) recent = it.id;
  });
  return recent !== null ? recent : started !== null ? started : first;
}
// Что делать после отдыха: { id, exId, name, set, of, weight } - следующий неотмеченный подход текущего упражнения
function fxNext(items, last) {
  const id = fxCurrent(items, last);
  if (id === null) return null;
  let it = null;
  items.forEach(function (x) { if (x.id === id) it = x; });
  for (let i = 0; i < it.n; i++) {
    if (!(it.sets[i] && it.sets[i].done)) return { id: it.id, exId: it.exId, name: it.name, set: i + 1, of: it.n, weight: it.sets[i] && it.sets[i].weight ? String(it.sets[i].weight) : "" };
  }
  return null;
}
// Строки для панели отдыха: подход, вес и цель (rxAim, reps.jsx), если она известна. last - упражнение последнего подхода: оно же и дальше - номер и вес, другое - его название.
// После перезапуска last неизвестен: начатое упражнение (подход не первый) - то самое, после которого идёт отдых
function prSame(next, last) { return next.exId === last || (!last && next.set > 1); }
function prNextText(next, last, unit) {
  if (!next) return ["Всё сделано", ""];
  if (!prSame(next, last)) return ["Дальше", next.name];
  return ["Подход " + next.set, next.weight ? next.weight + " " + unit : ""].concat(next.goal ? ["цель " + next.goal] : []);
}

// ---- Разминочные подходы ----
// Свой вес: "вес" там - добавка или помощь, проценты от него ничего не значат
function prWarmFits(name) { return !/подтягив|отжиман|брусья|гравитрон|помощь/i.test(String(name || "")); }
// work - рабочий вес, o - как упражнение берёт вес (wtOf из weights.jsx). Штанга: пустой гриф, 50, 70 и 85%, вес кратен
// 2.5; остальное - половина и три четверти ближайшими настоящими весами. Лёгкому весу разминка не нужна - пусто.
function prWarm(work, name, o) {
  const w = fxWeight(work), out = [];
  if (!(w > 0) || !prWarmFits(name)) return out;
  // шаг меньше восьмой части рабочего веса - это тот же вес ещё раз (50 кг: 20, 25, 35 - лишний 25)
  const push = function (kg, reps) { if (kg > 0 && kg < w && (!out.length || kg - out[out.length - 1].kg >= w * 0.12)) out.push({ kg: kg, reps: reps }); };
  if (o.kind === "bar") {
    if (w < o.bar * 1.5) return out;
    const near = function (k) { return Math.max(o.bar, o.bar + Math.round((w * k - o.bar) / 2.5) * 2.5); };
    push(o.bar, 10);
    push(near(0.5), 6);
    push(near(0.7), 4);
    if (w >= o.bar * 3) push(near(0.85), 2);
    return out;
  }
  if (w < (o.total ? 20 : 10)) return out;
  const row = wtRow(o, w);
  const real = function (x) {
    if (!row) return Math.round(x / 2.5) * 2.5;
    return row.reduce(function (a, b) { return Math.abs(b - x) < Math.abs(a - x) ? b : a; });
  };
  push(real(w * 0.5), 10);
  push(real(w * 0.75), 5);
  return out;
}
// "20 кг x 10, 50 x 6": единица один раз, чтобы было видно, где вес, а где повторы
function prWarmLine(sets, unit) { return sets.map(function (s, i) { return fxNum(s.kg) + (i || !unit ? "" : " " + unit) + " x " + s.reps; }).join(", "); }

// ---- Заметки ----
function fxNoteClean(text) {
  return String(text === undefined || text === null ? "" : text).replace(/\s+/g, " ").trim().slice(0, FX_NOTE_MAX);
}
// Новая копия data с заметкой упражнения; пустая заметка убирается; без изменений - тот же объект
function fxNoteSet(data, exId, text) {
  const clean = fxNoteClean(text);
  const cur = (data.notes && data.notes[exId]) || "";
  if (clean === cur) return data;
  const notes = Object.assign({}, data.notes || {});
  if (clean) notes[exId] = clean; else delete notes[exId];
  return Object.assign({}, data, { notes: notes });
}

// ---- Интерфейс ----
// Поле заметки. Сохраняется, когда перестали печатать, при потере фокуса и при закрытии: если поле убрать с экрана вместе
// с курсором, события blur не будет.
function FxNote(props) {
  const [text, setText] = useState(props.value || "");
  const now = useRef(null);
  now.current = { text: text, save: props.onSave };
  useEffect(function () { if (fxNoteClean(now.current.text) !== (props.value || "")) setText(props.value || ""); }, [props.value]);
  useEffect(function () {
    if (fxNoteClean(text) === (props.value || "")) return;
    const t = setTimeout(function () { props.onSave(text); }, PR_NOTE_WAIT_MS);
    return function () { clearTimeout(t); };
  }, [text]);
  useEffect(function () { return function () { now.current.save(now.current.text); }; }, []);
  return (
    <div>
      <textarea className={props.cls} value={text} rows={2} maxLength={FX_NOTE_MAX} placeholder="Например: сиденье 4, хват шире плеч" aria-label="Заметка к упражнению" autoFocus={!!props.auto && !text}
        onChange={e => setText(e.target.value)} onBlur={() => props.onSave(text)}
        style={Object.assign({ width: "100%", boxSizing: "border-box", padding: "11px 14px", resize: "vertical", lineHeight: 1.4, fontSize: 16 }, props.cls ? { background: "var(--nx-2)" } : { background: "var(--bg-0c0c0f)", border: "1px solid var(--bd-2a2a2a)", borderRadius: 10, color: "var(--tx-fff)", fontFamily: "inherit", display: "block" })} />
      <div className={props.cls ? "nx-xs" : undefined} style={props.cls ? { marginTop: 6 } : { marginTop: 6, fontSize: 12, color: "var(--tx-888)" }}>Показывается под названием на каждой тренировке</div>
    </div>
  );
}

// Что дальше на панели отдыха (основная версия; в бете своя карточка - FxTimer). room - ширина места между кольцом и кнопками
function PrNext(props) {
  const t = prNextText(props.next, props.last, props.unit).map(ruText), other = props.next && !prSame(props.next, props.last);
  const cut = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
  if (props.done) {
    return (
      <div key="done" className="app-anim" style={{ flex: 1, minWidth: 0, animation: "menuFade 0.25s ease-out" }}>
        <div style={Object.assign({ fontSize: 14, fontWeight: 700, color: "var(--tx-00d4aa)" }, cut)}>Отдых окончен</div>
        <div style={Object.assign({ fontSize: 13, color: "var(--tx-ccc)", marginTop: 2 }, cut)}>{other ? t[1] : t.filter(Boolean).join(", ")}</div>
      </div>
    );
  }
  if (props.room < 64) return <div style={{ flex: 1 }} />;
  return (
    <div key={t.join("|")} className="app-anim" style={{ flex: 1, minWidth: 0, animation: "menuFade 0.25s ease-out" }}>
      <div style={Object.assign({ fontSize: other ? 11 : 13, color: other ? "var(--tx-888)" : "var(--tx-ccc)" }, other ? {} : cut)}>{t[0]}</div>
      {t[1] && <div style={Object.assign({ marginTop: 1, fontWeight: 600, color: "var(--tx-fff)" }, other
        ? { fontSize: 12, lineHeight: 1.25, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }
        : Object.assign({ fontSize: 14 }, cut))}>{t[1]}</div>}
      {t[2] && <div style={Object.assign({ fontSize: 12, lineHeight: "14px", color: "var(--tx-ccc)" }, cut)}>{t[2]}</div>}
    </div>
  );
}
