// ==== ФАКТИЧЕСКИЕ ПОВТОРЫ: ВИД ТЕСТОВОЙ ВЕРСИИ ====
// Правила и данные общие для обеих версий - src/features/reps.jsx; там же вид основной (RpAsk, RpSheet).
// Тексты без "ты" и "вы".

// ---- Интерфейс ----
// Ряд чисел в карточке отдыха: сколько повторов было в только что отмеченном подходе
function RxAsk(props) {
  const plan = rxPlan(props.plan);
  if (!plan) return null;
  const chips = rxChips(plan);
  const known = rxValid(props.reps), hit = rxHit(props.goal, props.reps);
  const cell = { minHeight: 44, border: 0, borderRadius: 11, fontSize: 17, fontWeight: 700, padding: 0, background: "var(--nx-3)", color: "var(--nx-t1)" };
  return (
    <div style={{ marginTop: 10, marginLeft: -6 }}>
      <div className="nx-s" style={{ marginBottom: 6, paddingLeft: 6, display: "flex", overflow: "hidden", whiteSpace: "nowrap" }}>
        {props.name && <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{props.name}</span>}
        <span style={{ flexShrink: 0, whiteSpace: "pre" }}>{(props.name ? ", подход " : "Подход ") + (props.setIdx + 1) + (known ? ": записано " + props.reps : ": сколько повторов?")}{hit && (hit.ok
          ? <span key="ok" className="app-anim" style={{ animation: "menuFade 0.25s ease-out", color: "var(--nx-good)", fontWeight: 600 }}>{hit.text}</span> : hit.text)}</span>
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

// Цель подхода под таблицей (rxAim). Вторая строка держит место: кнопки веса ниже не прыгают
function RxGoal(props) {
  const a = props.aim;
  return (
    <div style={{ padding: "10px 16px 0" }}>
      <div style={{ fontSize: 16, lineHeight: "22px" }}>Подход {a.no}: цель <span className="nx-num" style={{ fontWeight: 700 }}>{a.goal}</span> повт.</div>
      {a.grow !== null && <div className="nx-xs" style={{ lineHeight: "18px", minHeight: 18 }}>{a.grow}</div>}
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
      <div className="nx-s" style={{ marginBottom: 14 }}><span key={p.at || 0} className="app-anim" style={{ animation: p.at ? "menuFade 0.25s ease-out" : undefined }}>{p.name}{p.w ? ", " + p.w : ""}.{p.plan ? <> По программе <span style={{ whiteSpace: "nowrap" }}>{p.plan}</span>.</> : null}{p.left > 0 ? " Дальше ещё без повторов: " + p.left + "." : ""}</span></div>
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
