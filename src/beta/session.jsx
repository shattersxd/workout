// ==== ТРЕНИРОВКА (тестовая версия) ====
// Экран подходов. Отличия от основной версии:
//   - раскрыто одно упражнение, остальные - строки списка; закончилось одно - само открывается следующее;
//   - подходы таблицей: рядом с полем веса видно, что было в этом же подходе прошлый раз (вес и повторы);
//   - день выбирается в окне по нажатию на заголовок, а не лентой карточек над списком;
//   - техника, заметка, блины и разминочные подходы - кнопками под таблицей, открывается что-то одно;
//   - сверху остаётся узкая полоса: день, время, счёт подходов и штанга дня.
// Правила те же: нельзя закрыть подход без веса, вес закрытого не меняется, для сохранения нужно 3 упражнения.
// Тексты без "ты" и "вы". Всё, что тесты исполняют, лежит выше разделителя "Интерфейс" (его строка ниже).

const NX_NEED = 3;               // упражнений для сохранения (то же правило в finishWorkout)

// Подход прошлого раза строкой: "95 x 8", без повторов - "95", не было - ""
function nxPrev(past, i) {
  const s = past && past.sets[i];
  if (!s) return "";
  return String(s.w).replace(".", ",") + (s.r ? " x " + s.r : "");
}

// Разминочные подходы к рабочему весу. barbell: начинаем с пустого грифа (bar), вес кратен 2.5;
// иначе - половина и три четверти рабочего, шаг 1 кг. Лёгкому весу разминка не нужна - пусто.
function nxWarmSets(work, barbell, bar) {
  const w = parseFloat(String(work === undefined || work === null ? "" : work).replace(",", "."));
  if (!(w > 0)) return [];
  const out = [];
  const push = function (kg, reps) { if (kg > 0 && kg < w && (!out.length || kg > out[out.length - 1].kg)) out.push({ kg: kg, reps: reps }); };
  if (barbell) {
    if (w < bar * 1.5) return [];
    const near = function (k) { return Math.max(bar, Math.round(w * k / 2.5) * 2.5); };
    push(bar, 10);
    push(near(0.5), 6);
    push(near(0.7), 4);
    if (w >= bar * 3) push(near(0.85), 2);
    return out;
  }
  if (w < 10) return [];
  push(Math.round(w * 0.5), 10);
  push(Math.round(w * 0.75), 5);
  return out;
}

// Строка выполненного: "4 x 95 кг, повторы 8, 8, 7" (функции fx и rx - focus.jsx и reps.jsx)
function nxDoneLine(sets, n, unit) {
  const w = fxSummary(sets, n);
  const r = rxList(sets, n);
  return (w ? w.replace(/\./g, ",") + " " + unit : "Сделано") + (r ? ", повторы " + r : "");
}

// Можно ли убрать последний подход: он не отмечен и не единственный
function nxCanDrop(sets, n) { return n > 1 && !(sets[n - 1] && sets[n - 1].done); }

// ---- Интерфейс ----
function NxElapsed(props) {
  const [, tick] = useState(0);
  useEffect(function () { const t = setInterval(function () { tick(function (n) { return n + 1; }); }, 20000); return function () { clearInterval(t); }; }, []);
  const min = props.from ? Math.floor((Date.now() - props.from) / 60000) : -1;
  return min >= 0 && min <= UX_DUR_MAX ? <span>{uxDur(min)}</span> : null;
}

function NxSession(props) {
  const x = props.x, data = x.data, prog = x.prog, color = x.w.color;
  const [opened, setOpened] = useState(null);     // что раскрыто вручную; null - текущее упражнение
  const [days, setDays] = useState(false);
  const items = x.fxItems || [];
  const cur = x.fxNow;
  const openId = opened !== null ? opened : cur;
  const first = useRef(true);
  const key = x.sessionKey;
  const all = prog.total > 0 && prog.done >= prog.total;

  // текущее упражнение сменилось: раскрываем его и подводим под шапку; всё сделано - подводим к кнопке завершения
  useEffect(function () {
    setOpened(null);
    if (first.current) { first.current = false; return; }
    if (!cur && !all) return;
    const t = setTimeout(function () {
      nxScrollTo(document.getElementById(cur ? "exc-" + cur : "nx-finish"), cur ? "start" : "center");
    }, 60);
    return function () { clearTimeout(t); };
  }, [cur, key]);

  const can = prog.exDone >= NX_NEED;
  const left = NX_NEED - prog.exDone;
  const wu = WARMUP[x.activeDay];
  const res = kpRes(data, key);
  // эта тренировка сегодня уже записана: новая встанет рядом, а не вместо неё (kpIndex, keep.jsx)
  const saved = !res && prog.done === 0 ? ((data.history || {})[x.activeDay] || []).filter(e => e.date === todayKey() && e.src !== "auto")[0] : null;
  return (
    <div className="nx" style={{ "--c": color, paddingTop: 0 }}>
      <div className="nx-top">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button className="nx-link nx-grow" style={{ color: "var(--nx-t1)", fontSize: 22, fontWeight: 700, padding: 0 }} onClick={() => setDays(true)} aria-label={"Тренировка: " + x.nameOf(x.activeDay) + ". Выбрать другую"}>
            <span className="nx-cut">{x.nameOf(x.activeDay)}</span><span style={{ color: "var(--nx-t3)", display: "flex" }}><NxIcon name="down" size={18} /></span>
          </button>
          <div className="nx-s nx-num" style={{ textAlign: "right", whiteSpace: "nowrap", lineHeight: 1.25 }}>
            <div style={{ color: "var(--nx-t1)", fontWeight: 700, fontSize: 16 }}>{prog.done} из {prog.total}</div>
            <NxElapsed from={data.started && data.started[key]} />
          </div>
          <button className="nx-ic" style={{ background: "var(--nx-1)" }} onClick={() => x.setLiveEdit({ sheet: "list" })} aria-label="Состав тренировки"><NxIcon name="list" /></button>
        </div>
        <div style={{ marginTop: 8 }}><NxBarbell items={items.map(it => ({ n: it.n, done: fxDone(it) }))} color={color} /></div>
      </div>

      {res && (
        <div className="nx-box" style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 8px 8px 14px", marginBottom: 8 }}>
          <span className="nx-grow nx-s">Дополняется запись от {nxDate(res.date)}</span>
          <button className="nx-link" onClick={x.cancelResume} style={{ padding: "0 10px" }}>Отменить</button>
        </div>
      )}

      {saved && (
        <div className="nx-box" style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 8px 8px 14px", marginBottom: 8 }}>
          <span className="nx-grow nx-s">Сегодня уже записана. Отметки ниже начнут ещё одну</span>
          <button className="nx-link" onClick={() => x.resume(saved)} style={{ padding: "0 10px", color: "var(--nx-t1)" }}>Изменить</button>
        </div>
      )}

      {wu && prog.done === 0 && (
        <button className="nx-row nx-solo" style={{ marginBottom: 8 }} onClick={() => x.go("warmup")}>
          <span className="nx-no" style={{ color }}><NxIcon name="flame" size={18} /></span>
          <span className="nx-grow"><span style={{ display: "block" }}>Разминка</span><span className="nx-xs">{wu.duration}</span></span>
          <span className="nx-xs"><NxIcon name="right" size={18} /></span>
        </button>
      )}

      {items.map((it, i) => (
        <NxExercise key={it.id} x={x} it={it} no={i + 1} open={openId === it.id} now={cur === it.id} first={i === 0}
          onToggle={() => setOpened(openId === it.id ? "" : it.id)} />
      ))}

      <LvSkipped data={data} setData={x.setData} sessionKey={key} base={x.baseOf(x.activeDay)} />

      <button className="nx-btn" style={{ background: "none", color: "var(--nx-t2)" }} onClick={x.openAdd}><NxIcon name="plus" size={20} />Добавить упражнение</button>
      <button id="nx-finish" className={"nx-btn " + (all ? "nx-btn-main" : can ? "" : "nx-btn-off")} style={{ marginTop: 8 }} disabled={!can} onClick={x.finish}>
        {can ? "Завершить тренировку" : prog.exDone === 0 ? "Для сохранения нужно 3 упражнения" : "До сохранения " + nxCount(left, "упражнение", "упражнения", "упражнений")}
      </button>

      {days && (
        <NxSheet title="Какая тренировка" onClose={() => setDays(false)}>
          <div className="nx-list">
            {x.dayKeys().map(k => {
              const last = nxEntries(data.history).filter(e => e.workout === k)[0];
              const on = k === x.activeDay;
              return (
                <button key={k} className="nx-row" aria-pressed={on} onClick={() => { setDays(false); if (!on) x.pickDay(k); }}>
                  <span style={{ width: 12, height: 34, borderRadius: 4, background: x.colorOf(k), flexShrink: 0 }} />
                  <span className="nx-grow">
                    <span style={{ display: "block", fontWeight: on ? 700 : 500 }}>{x.nameOf(k)}</span>
                    <span className="nx-xs">{last ? "Последний раз " + nxAgo(last.date, todayKey()) : "Ещё не было"}</span>
                  </span>
                  {on && <NxIcon name="check" size={20} />}
                </button>
              );
            })}
          </div>
          <button className="nx-btn" style={{ background: "none", color: "var(--nx-t2)", marginTop: 8 }} onClick={() => { setDays(false); x.openPlan("list"); }}>Изменить план</button>
        </NxSheet>
      )}
    </div>
  );
}

function NxExercise(props) {
  const x = props.x, it = props.it, data = x.data, color = x.w.color;
  const ex = x.getExercise(it.id);
  const done = fxDone(it), all = done >= it.n;
  const unit = x.unit(ex.name);
  const note = data.notes && data.notes[ex.id];
  const plan = rxPlan(ex.reps);
  const sub = all ? nxDoneLine(it.sets, it.n, unit) : done > 0 ? "Сделано " + done + " из " + it.n : nxSets(it.n) + " по " + ex.reps;
  return (
    <div id={"exc-" + it.id} className="nx-ex">
      <div style={{ display: "flex", alignItems: "center" }}>
        <button className="nx-row nx-grow" style={{ paddingRight: 4 }} onClick={props.onToggle} aria-expanded={props.open}>
          <span className={"nx-no nx-num" + (all ? " nx-no-done" : "")}>{all ? <NxIcon name="check" size={18} w={3} /> : props.no}</span>
          <span className="nx-grow">
            <span className={all && !props.open ? "nx-cut" : ""} style={{ display: "block", fontWeight: props.open ? 700 : 500, fontSize: props.open ? 17 : 16, color: all && !props.open ? "var(--nx-t2)" : undefined }}>{ex.name}</span>
            <span className={"nx-xs" + (props.open ? "" : " nx-cut")} style={{ display: "block", marginTop: 1 }}>{sub}{props.open && !all ? ", отдых " + ex.rest : ""}{ex._isSwapped ? ", замена" : ""}</span>
          </span>
        </button>
        <button className="nx-ic" onClick={() => x.setLiveEdit({ sheet: "menu", id: it.id })} aria-label={"Изменить упражнение: " + ex.name}><NxIcon name="dots" /></button>
      </div>
      {note && props.open && <div className="nx-s" style={{ padding: "0 16px 10px 56px", overflowWrap: "anywhere" }}>{note}</div>}
      {props.open && <NxSets x={x} it={it} ex={ex} unit={unit} color={color} first={props.first} />}
    </div>
  );
}

// Плавная прокрутка к элементу; при "уменьшении движения" - сразу
function nxScrollTo(el, block) {
  if (!el || !el.scrollIntoView) return;
  let calm = false;
  try { calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}
  el.scrollIntoView({ block: block, behavior: calm ? "auto" : "smooth" });
}

function NxSets(props) {
  const x = props.x, it = props.it, ex = props.ex, data = x.data;
  const [panel, setPanel] = useState(null);
  const box = useRef(null);
  // раскрытая панель не должна остаться под нижними вкладками
  useEffect(function () {
    if (!panel) return;
    const t = setTimeout(function () { nxScrollTo(box.current, "nearest"); }, 60);
    return function () { clearTimeout(t); };
  }, [panel]);
  const res = kpRes(data, x.sessionKey), today = todayKey();
  // при правке старой записи "было" - то, что было ДО неё
  const past = rxPast(((data.history || {})[x.activeDay] || []).filter(e => !res || e.date < res.date), ex.id, today, res ? res.ts : null) || (res ? null : rxPastOther(data.history, ex.id, today, null));
  const fresh = it.sets.every(s => !s.weight && !s.done);
  const tip = fresh ? rxAdvice(past, ex.reps) : null;
  const hint = fresh && !(tip && !tip.up) ? x.progHint(ex.id, ex.name) : null;
  const plan = rxPlan(ex.reps);
  let next = -1;
  it.sets.forEach((s, i) => { if (next < 0 && !s.done) next = i; });
  const work = next >= 0 ? it.sets[next].weight || x.suggest(ex.id, next) : "";
  const barbell = fxIsBarbell(ex.name);
  const warm = props.first || barbell ? nxWarmSets(work, barbell, fxBarGet(ex.id, ex.name)) : [];
  const tabs = [["how", "Техника"], ["note", "Заметка"]].concat(barbell ? [["plates", "Блины"]] : []).concat(warm.length && fxDone(it) === 0 ? [["warm", "Разминочные подходы"]] : []);
  const drop = nxCanDrop(it.sets, it.n);
  return (
    <div>
      {tip && !tip.up && <div className="nx-s" style={{ padding: "0 16px 12px" }}>Прошлый раз повторов {tip.reps}. Сначала {tip.goal} в каждом подходе, потом прибавка веса.</div>}
      {hint && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "0 12px 12px 16px" }}>
          <div className="nx-grow nx-s">{tip ? "Прошлый раз повторов " + tip.reps + ": верх диапазона взят" : "Прошлый раз все подходы сделаны"}. Можно прибавить {nxNum(hint.step)}.</div>
          <button className="nx-chip" style={{ background: "var(--nx-2)", color: "var(--nx-t1)" }} onClick={() => x.applyProg(ex.id, it.n, hint.to)}>Взять {nxNum(hint.to)}</button>
        </div>
      )}

      {past && past.workout && fresh && <div className="nx-s" style={{ padding: "0 16px 12px" }}>Веса из другой тренировки: {x.nameOf(past.workout)}, {nxDate(past.date)}</div>}

      <div className="nx-grid nx-xs" style={{ padding: "0 10px 6px 14px" }}>
        <span /><span>Было</span><span style={{ textAlign: "center" }}>{props.unit}</span><span style={{ textAlign: "center" }}>{plan ? "Повторы" : "Время"}</span><span />
      </div>
      {it.sets.map((s, i) => {
        const known = rxValid(s.reps);
        return (
          <div key={i} className={"nx-grid nx-set" + (s.done ? " nx-set-done" : "")}>
            <span className="nx-num" style={{ color: "var(--nx-t3)", fontWeight: 600 }}>{i + 1}</span>
            <span className="nx-num nx-cut" style={{ color: "var(--nx-t2)", fontSize: 15 }}>{nxPrev(past, i) || "-"}</span>
            <input type="number" inputMode="decimal" className="nx-cell nx-num" value={s.weight} placeholder={x.suggest(ex.id, i) || "0"} readOnly={s.done} aria-label={"Вес, подход " + (i + 1)}
              onClick={() => { if (s.done) x.toast("Чтобы изменить вес, нужно снять отметку"); }}
              onChange={e => x.updateSet(ex.id, i, "weight", e.target.value)} />
            {plan
              ? <button className={"nx-cell nx-num" + (known ? "" : " nx-cell-s")} aria-label={known ? "Повторов " + s.reps + ". Изменить" : "Записать повторы, по плану " + ex.reps} onClick={() => x.setRxPick({ exId: ex.id, setIdx: i, name: ex.name, plan: ex.reps })}>{known ? s.reps : String(ex.reps).replace(/[^0-9-]+.*$/, "")}</button>
              : <span className="nx-xs" style={{ textAlign: "center" }}>{ex.reps}</span>}
            <button className={"nx-tick" + (s.done ? " nx-tick-on" : i === next ? " nx-tick-next" : "")} aria-pressed={!!s.done} aria-label={"Подход " + (i + 1) + (s.done ? " сделан. Снять отметку" : ": отметить")} onClick={() => x.toggle(ex.id, i, ex.rest, ex.name, ex.reps)}><NxIcon name="check" w={3} /></button>
          </div>
        );
      })}

      <div style={{ display: "flex", gap: 14, padding: "4px 14px 0" }}>
        <button className="nx-link" onClick={() => x.setExSets(it.id, it.n + 1)}><NxIcon name="plus" size={18} />Подход</button>
        {drop && <button className="nx-link" onClick={() => x.setExSets(it.id, it.n - 1)}><NxIcon name="minus" size={18} />Убрать</button>}
      </div>
      <div className="nx-chips" style={{ margin: 0, padding: "6px 14px 14px" }}>
        {tabs.map(t => <button key={t[0]} className="nx-chip" style={panel === t[0] ? undefined : { background: "var(--nx-2)" }} aria-expanded={panel === t[0]} onClick={() => setPanel(panel === t[0] ? null : t[0])}>{t[1]}</button>)}
      </div>

      {panel && (
        <div ref={box} className="nx-panel" style={{ padding: "0 16px 16px" }}>
          {panel === "how" && (
            <>
              <ExerciseMedia key={ex.id} exId={ex.id} name={ex.name} />
              <ol style={{ margin: 0, padding: "0 0 0 22px" }}>
                {(ex.steps || []).map((s, i) => <li key={i} style={{ fontSize: 15, lineHeight: 1.45, marginBottom: 8, color: "var(--nx-t1)" }}>{s}</li>)}
              </ol>
              {ex.danger && <div style={{ marginTop: 12 }}><div style={{ fontWeight: 600, color: "var(--nx-bad)" }}>Частые ошибки</div><div className="nx-s" style={{ marginTop: 3 }}>{ex.danger}</div></div>}
            </>
          )}
          {panel === "note" && <FxNote value={data.notes && data.notes[ex.id]} onSave={text => x.setData(prev => fxNoteSet(prev, ex.id, text))} />}
          {panel === "plates" && <FxPlates key={"pl-" + ex.id} exId={ex.id} name={ex.name} weight={work || x.lastWeight(ex.id)} color={props.color} />}
          {panel === "warm" && (
            <>
              {warm.map((s, i) => (
                <div key={i} className="nx-num" style={{ display: "flex", justifyContent: "space-between", minHeight: 34, alignItems: "center", borderTop: i ? "1px solid var(--nx-line)" : "none" }}>
                  <span style={{ fontWeight: 600 }}>{nxNum(s.kg)} {props.unit}</span><span className="nx-s">{barbell && i === 0 ? "пустой гриф, " : ""}{nxCount(s.reps, "повтор", "повтора", "повторов")}</span>
                </div>
              ))}
              <div className="nx-xs" style={{ marginTop: 8 }}>К рабочему весу {nxNum(parseFloat(String(work).replace(",", ".")))}. В счёт подходов не идут, отдых минута.</div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
