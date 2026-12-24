// ==== ФОКУС НА ТРЕНИРОВКЕ (тестовая версия) ====
// Детали экрана тренировки (сам экран - session.jsx):
//   1. текущее упражнение: начатое, а если такого нет - первое несделанное;
//   2. заметка к упражнению ("сиденье 4, хват шире плеч"): хранится по id упражнения и видна каждый раз;
//   3. таймер отдыха с крупными кнопками (-30, +30, пропустить) и строкой "Далее подход 3, 95 кг";
//   4. блины на штангу: сколько вешать на каждую сторону для нужного веса.
// Тексты без "ты" и "вы". Всё, что тесты исполняют, лежит выше разделителя "Интерфейс" (его строка ниже) и
// написано обычным JS.

const FX_NOTE_MAX = 240;
// Блины, грифы и числа веса (FX_BARS, fxPlates, fxWeight...) - общие для обеих версий: src/features/weights.jsx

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

// Веса выполненного упражнения одной строкой: "4 x 95" при одинаковых, иначе "95 / 95 / 92.5"
// Все без веса (упражнение на время) - пустая строка
function fxSummary(sets, n) {
  const ws = [];
  let any = false;
  for (let i = 0; i < n; i++) if (sets[i] && sets[i].done) { ws.push(fxNum(fxWeight(sets[i].weight))); if (sets[i].weight) any = true; }
  if (!any) return "";
  if (ws.every(function (w) { return w === ws[0]; })) return ws.length + " x " + ws[0];
  return ws.join(" / ");
}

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
// Поле заметки. Сохраняется, когда поле теряет фокус.
function FxNote(props) {
  const [text, setText] = useState(props.value || "");
  useEffect(function () { setText(props.value || ""); }, [props.value]);
  return (
    <div>
      <textarea className="nx-input" value={text} rows={2} maxLength={FX_NOTE_MAX} placeholder="Например: сиденье 4, хват шире плеч" aria-label="Заметка к упражнению"
        onChange={e => setText(e.target.value)} onBlur={() => props.onSave(text)}
        style={{ background: "var(--nx-2)", padding: "11px 14px", resize: "vertical", lineHeight: 1.4, fontSize: 16 }} />
      <div className="nx-xs" style={{ marginTop: 6 }}>Показывается под названием на каждой тренировке</div>
    </div>
  );
}

// Блины на штангу
function FxPlates(props) {
  const [weight, setWeight] = useState(props.weight ? String(props.weight) : "");
  const [bar, setBar] = useState(function () { return fxBarGet(props.exId, props.name); });
  const r = fxPlates(weight, bar);
  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginBottom: 12 }}>
        <input className="nx-cell nx-num" type="number" inputMode="decimal" value={weight} placeholder="вес" aria-label="Вес штанги" onChange={e => setWeight(e.target.value)} style={{ width: 84, minHeight: 44, fontSize: 18 }} />
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: "auto" }}>
          <span className="nx-s" style={{ marginRight: 2 }}>Гриф</span>
          {FX_BARS.map(b => (
            <button key={b} className="nx-chip nx-num" onClick={() => { setBar(b); fxBarSet(props.exId, b); }} aria-pressed={bar === b} style={{ minWidth: 44, padding: 0, background: bar === b ? undefined : "var(--nx-2)" }}>{fxNum(b).replace(".", ",")}</button>
          ))}
        </div>
      </div>
      {r.empty && <div className="nx-s">Нужен вес штанги целиком</div>}
      {r.under && <div className="nx-s">Это меньше веса грифа ({bar} кг)</div>}
      {!r.empty && !r.under && (
        <>
          <div className="nx-s" style={{ marginBottom: 8 }}>{r.side.length ? "На каждую сторону" : "Пустой гриф"}</div>
          {/* блины в том порядке, в каком их вешают: высота по весу */}
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            {r.side.map((p, i) => (
              <span key={i} className="nx-num" style={{ minWidth: 40, height: 34 + Math.min(25, p) * 1.6, padding: "0 6px", borderRadius: 7, background: props.color, color: "#000", fontSize: 15, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center" }}>{fxNum(p).replace(".", ",")}</span>
            ))}
          </div>
          {r.rest > 0 && <div className="nx-s" style={{ marginTop: 8 }}>Не набирается {fxNum(r.rest).replace(".", ",")} кг: таких блинов в наборе нет</div>}
        </>
      )}
    </div>
  );
}

// Таймер отдыха. lift - на сколько поднять над нижней панелью. Полоса сверху убывает вместе с отдыхом.
function FxTimer(props) {
  const timer = props.timer;
  const pct = timer.total > 0 ? Math.min(100, (timer.left / timer.total) * 100) : 0;
  const done = timer.left === 0;
  const next = props.next;
  const btn = { width: 48, height: 44, border: 0, borderRadius: 12, background: "var(--nx-3)", color: "var(--nx-t1)", fontSize: 15, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, padding: 0 };
  return (
    <div style={{ position: "fixed", left: 0, right: 0, bottom: `calc(${8 + (props.lift || 0)}px + env(safe-area-inset-bottom))`, zIndex: 500, display: "flex", justifyContent: "center", padding: "0 10px", pointerEvents: "none" }}>
      <div role="timer" className={"nx" + (done && props.doneClass ? " " + props.doneClass : "")}
        style={{ position: "relative", overflow: "hidden", pointerEvents: "auto", width: "100%", maxWidth: 540, background: "var(--nx-2)", borderRadius: 18, padding: "12px 10px 10px 16px", boxShadow: "var(--shadow-pop)" }}>
        <div aria-hidden="true" style={{ position: "absolute", top: 0, left: 0, height: 4, width: pct + "%", background: props.color, transition: "width 0.5s linear" }} />
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="nx-num" style={{ fontSize: done ? 18 : 26, lineHeight: 1.1, fontWeight: 700 }}>{done ? "Отдых окончен" : Math.floor(timer.left / 60) + ":" + String(timer.left % 60).padStart(2, "0")}</div>
            <div className="nx-xs nx-cut" style={{ marginTop: 2, color: "var(--nx-t2)" }}>
              {next ? "Далее подход " + next.set + (next.weight ? ", " + String(next.weight).replace(".", ",") + " " + (props.unitOf ? props.unitOf(next.name) : "кг") : "") : "Все подходы сделаны"}
            </div>
          </div>
          {done ? (
            <button onClick={props.onStop} style={Object.assign({}, btn, { width: "auto", padding: "0 18px", background: props.color, color: "#000" })}>Готово</button>
          ) : (
            <>
              <button onClick={() => props.onAdd(-30)} aria-label="Убавить 30 секунд" style={btn}>-30</button>
              <button onClick={() => props.onAdd(30)} aria-label="Добавить 30 секунд" style={btn}>+30</button>
              <button onClick={props.onStop} aria-label="Пропустить отдых" style={btn}><NxIcon name="close" size={20} /></button>
            </>
          )}
        </div>
        {/* дополнение от других модулей: вопрос о повторах только что отмеченного подхода (src/beta/reps.jsx) */}
        {props.extra}
      </div>
    </div>
  );
}
