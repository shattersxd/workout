// ==== ПРОГРЕСС (тестовая версия) ====
// Раньше "Прогрессия" пряталась в журнале и сравнивала неполную неделю с целой прошлой (в среду выходило -72%).
// Теперь: подходы по неделям, нагрузка на мышцы за 7 дней с ориентиром, упражнения с графиком веса и расчётным
// максимумом. Всё считается по журналу, ничего не хранится.
// Тексты без "ты" и "вы". Всё, что тесты исполняют, лежит выше разделителя "Интерфейс" (его строка ниже).

const NX_SETS_LO = 10, NX_SETS_HI = 20;    // ориентир: столько рабочих подходов на мышцу в неделю
const NX_E1_MAX_REPS = 12;                 // при большем числе повторов формула максимума сильно врёт
// группы из getAllExercises (App) -> короткие названия на экране; порядок - порядок строк
const NX_MUSCLES = [["Грудь", ["Грудь"]], ["Спина", ["Спина", "Широчайшие"]], ["Плечи", ["Плечи", "Осанка"]], ["Бицепс", ["Бицепс"]], ["Трицепс", ["Трицепс"]],
  ["Квадрицепс", ["Квадрицепс"]], ["Бёдра сзади", ["ЗПБ"]], ["Икры", ["Икры"]], ["Бёдра", ["Бёдра"]], ["Пресс", ["Пресс и кор"]], ["Предплечья", ["Предплечья и хват"]]];
const NX_MUSCLES_MAIN = 8;                 // первые восемь видны всегда, остальные - когда есть подходы

// Указатель "упражнение -> группа" по id и по названию (у фулбади свои id тех же упражнений)
function nxGroupMap(pool) {
  const m = {};
  const short = {};
  NX_MUSCLES.forEach(function (g) { g[1].forEach(function (x) { short[x] = g[0]; }); });
  pool.forEach(function (e) {
    const g = short[e._group];
    if (!g) return;
    m[e.id] = g;
    const k = "n:" + lvKeyOf(e.name);
    if (!m[k]) m[k] = g;
  });
  return m;
}
function nxGroupOf(map, d) { return map[d.id] || map["n:" + lvKeyOf(d.name)] || null; }

// Сделанные подходы по группам за последние 7 дней (пока сегодня тренировки не было - по вчерашний день, иначе с утра
// пропадала бы такая же тренировка прошлой недели): [{ name, n }]; other - подходы без группы (свои упражнения)
function nxMuscles(history, today, map) {
  const now = nxEntries(history).some(function (e) { return e.date === today; });
  const to = nxDn(today) - (now ? 0 : 1), by = {};
  let other = 0;
  nxEntries(history).forEach(function (e) {
    const d = nxDn(e.date);
    if (d > to || d <= to - 7) return;
    (e.detail || []).forEach(function (x) {
      const n = ((x && x.sets) || []).filter(function (s) { return s && s.done; }).length;
      if (!n) return;
      const g = nxGroupOf(map, x);
      if (g) by[g] = (by[g] || 0) + n; else other += n;
    });
  });
  const rows = NX_MUSCLES.map(function (g) { return { name: g[0], n: by[g[0]] || 0 }; });
  return { rows: rows.filter(function (r, i) { return i < NX_MUSCLES_MAIN || r.n > 0; }), other: other };
}

// Подходы и дни по неделям, старые первыми; последняя - текущая: [{ from, sets, days }]
function nxWeeks(history, today, count) {
  const mon = nxMonday(nxDn(today)), out = [];
  for (let i = count - 1; i >= 0; i--) out.push({ from: nxKey(mon - 7 * i), sets: 0, days: 0, seen: {} });
  nxEntries(history).forEach(function (e) {
    const i = count - 1 - (mon - nxMonday(nxDn(e.date))) / 7;
    if (i < 0 || i >= count) return;
    out[i].sets += nxDoneSets(e);
    if (!out[i].seen[e.date]) { out[i].seen[e.date] = true; out[i].days++; }
  });
  return out.map(function (w) { return { from: w.from, sets: w.sets, days: w.days }; });
}

// Расчётный максимум на один повтор (формула Эпли); без повторов или при большом их числе - null
function nxE1(w, r) {
  if (!(w > 0) || !rxValid(r) || r > NX_E1_MAX_REPS) return null;
  return r === 1 ? w : Math.round(w * (1 + r / 30) * 10) / 10;
}

// Все упражнения журнала: [{ id, name, mode, runs: [{ date, top, e1, sets: [{ w, r }] }] }], runs - старые первыми
function nxExercises(history) {
  const by = {};
  nxEntries(history).reverse().forEach(function (e) {
    (e.detail || []).forEach(function (d) {
      if (!d) return;
      const sets = (d.sets || []).filter(function (s) { return s && s.done && parseFloat(s.w) > 0; });
      if (!sets.length) return;
      const run = { date: e.date, top: 0, e1: null, sets: sets };
      sets.forEach(function (s) {
        const w = parseFloat(String(s.w).replace(",", ".")) || 0;
        const v = nxE1(w, s.r);
        if (w > run.top) run.top = w;
        if (v !== null && (run.e1 === null || v > run.e1)) run.e1 = v;
      });
      if (!by[d.id]) by[d.id] = { id: d.id, name: d.name, runs: [] };
      by[d.id].name = d.name; by[d.id].mode = e.dbMode;
      by[d.id].runs.push(run);
    });
  });
  return Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) {
    const x = a.runs[a.runs.length - 1].date, y = b.runs[b.runs.length - 1].date;
    return b.runs.length - a.runs.length || (x < y ? 1 : x > y ? -1 : 0);
  });
}

// Изменение рабочего веса за последние 8 недель: { delta, weeks } или null, если сравнивать не с чем
function nxTrend(runs) {
  const last = runs[runs.length - 1];
  const from = nxDn(last.date) - 56;
  const first = runs.filter(function (r) { return nxDn(r.date) >= from; })[0];
  const span = nxDn(last.date) - nxDn(first.date);
  if (span < 6) return null;
  return { delta: Math.round((last.top - first.top) * 100) / 100, weeks: Math.max(1, Math.round(span / 7)) };
}

// Точки линии графика: значения -> координаты в поле w x h. Ось не от нуля: важно изменение, поэтому подписаны
// и верх, и низ. Одинаковые значения - ровная линия посередине.
function nxLine(vals, w, h) {
  const lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
  return vals.map(function (v, i) {
    return { x: vals.length === 1 ? w / 2 : Math.round(i / (vals.length - 1) * w * 10) / 10, y: hi === lo ? h / 2 : Math.round((hi - v) / (hi - lo) * h * 10) / 10 };
  });
}

// ---- Интерфейс ----
function NxStats(props) {
  const x = props.x, data = x.data, today = todayKey();
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const [week, setWeek] = useState(7);
  const list = nxExercises(data.history);
  if (x.exercise) {
    const found = list.filter(e => e.id === x.exercise.id)[0];
    return <NxExerciseStats key={x.exercise.id} x={x} ex={found || Object.assign({ runs: [] }, x.exercise)} />;
  }
  const mus = nxMuscles(data.history, today, nxGroupMap(x.pool()));
  const weeks = nxWeeks(data.history, today, 8);
  const maxW = Math.max.apply(null, weeks.map(w => w.sets).concat([1]));
  const needle = normText(q);
  const found = needle ? list.filter(e => exMatches(e, needle)) : list;
  const shown = all || needle ? found : found.slice(0, 8);
  const got = achUnlocked(achStats(data, today)).length;
  const sel = weeks[week];
  return (
    <div className="nx" style={{ "--c": "var(--nx-t1)" }}>
      <div className="nx-h1" style={{ marginBottom: 16 }}>Прогресс</div>
      {list.length === 0 ? (
        <div className="nx-box">
          <div style={{ fontWeight: 600 }}>Графики появятся после первой тренировки</div>
          <div className="nx-s" style={{ marginTop: 4 }}>Здесь будут подходы по неделям, нагрузка на мышцы и рост весов в каждом упражнении.</div>
        </div>
      ) : (
        <>
          <div className="nx-box">
            <div className="nx-s">{week === 7 ? "Эта неделя" : "Неделя с " + nxDate(sel.from)}</div>
            <div style={{ fontSize: 20, fontWeight: 700, margin: "2px 0 14px" }}>{nxSets(sel.sets)}, {nxCount(sel.days, "тренировка", "тренировки", "тренировок")}</div>
            <div className="nx-bars">
              {weeks.map((w, i) => <button key={w.from} aria-pressed={i === week} aria-label={"Неделя с " + nxDate(w.from) + ": " + nxSets(w.sets)} onClick={() => setWeek(i)}><i style={{ height: Math.max(3, w.sets / maxW * 100) + "%" }} /></button>)}
            </div>
            <div className="nx-xs" style={{ display: "flex", justifyContent: "space-between", marginTop: 8 }}><span>{nxDate(weeks[0].from)}</span><span>сейчас</span></div>
          </div>

          <div className="nx-h2">Мышцы за 7 дней</div>
          <div className="nx-box" style={{ padding: "10px 16px 14px" }}>
            {mus.rows.map(r => (
              <div key={r.name} className="nx-mus" role="img" aria-label={r.name + ": " + nxSets(r.n)}>
                <span style={{ fontSize: 15 }}>{r.name}</span>
                <span className="nx-mus-t">
                  <span className="nx-mus-z" style={{ left: NX_SETS_LO / 24 * 100 + "%", width: (NX_SETS_HI - NX_SETS_LO) / 24 * 100 + "%" }} />
                  <span className="nx-mus-f" style={{ width: Math.min(100, r.n / 24 * 100) + "%" }} />
                </span>
                <span className="nx-num" style={{ textAlign: "right", fontWeight: 700, color: r.n ? "var(--nx-t1)" : "var(--nx-t3)" }}>{r.n}</span>
              </div>
            ))}
            <div className="nx-xs" style={{ marginTop: 8 }}>Светлая зона - ориентир для роста, 10-20 подходов в неделю. Считаются прямые подходы: трицепс и бицепс работают ещё в жимах и тягах.{mus.other ? " Без группы: " + mus.other + "." : ""}</div>
          </div>

          <div className="nx-h2">Упражнения</div>
          <input className="nx-input" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Найти упражнение" aria-label="Найти упражнение" style={{ marginBottom: 10 }} />
          {shown.length === 0 && <div className="nx-s" style={{ padding: 16, textAlign: "center" }}>Такого упражнения в журнале нет</div>}
          {shown.length > 0 && (
            <div className="nx-list">
              {shown.map(e => {
                const last = e.runs[e.runs.length - 1], t = nxTrend(e.runs);
                return (
                  <button key={e.id} className="nx-row" onClick={() => x.openExercise(e)}>
                    <span className="nx-grow">
                      <span className="nx-cut" style={{ display: "block" }}>{e.name}</span>
                      <span className="nx-xs">{!t ? nxCount(e.runs.length, "тренировка", "тренировки", "тренировок") : t.delta === 0 ? "Без изменений за " + nxCount(t.weeks, "неделю", "недели", "недель") : (t.delta > 0 ? "+" : "") + nxNum(t.delta) + " за " + nxCount(t.weeks, "неделю", "недели", "недель")}</span>
                    </span>
                    <NxSpark runs={e.runs} />
                    <span className="nx-num" style={{ minWidth: 44, textAlign: "right", fontWeight: 700 }}>{nxNum(last.top)}</span>
                  </button>
                );
              })}
            </div>
          )}
          {!all && !needle && found.length > 8 && <button className="nx-btn" style={{ marginTop: 10 }} onClick={() => setAll(true)}>Все упражнения: {found.length}</button>}

          <div className="nx-list" style={{ marginTop: 28 }}>
            <button className="nx-row" onClick={() => x.go("achievements")}>
              <NxIcon name="trophy" /><span className="nx-grow">Ачивки</span><span className="nx-s">{got} из {ACHIEVEMENTS.length}</span><span className="nx-xs"><NxIcon name="right" size={18} /></span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function NxSpark(props) {
  const vals = props.runs.slice(-10).map(r => r.top);
  if (vals.length < 2) return null;
  const pts = nxLine(vals, 56, 20);
  const end = pts[pts.length - 1];
  return (
    <svg width="64" height="28" viewBox="-4 -4 64 28" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
      <polyline points={pts.map(p => p.x + "," + p.y).join(" ")} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" style={{ stroke: "var(--nx-t3)" }} />
      <circle cx={end.x} cy={end.y} r="3" style={{ fill: "var(--c)" }} />
    </svg>
  );
}

function NxExerciseStats(props) {
  const x = props.x, ex = props.ex, today = todayKey();
  const [kind, setKind] = useState("top");
  const [pick, setPick] = useState(-1);
  const [count, setCount] = useState(10);
  const unit = x.unit(ex.name, ex.mode);
  const withE1 = ex.runs.filter(r => r.e1 !== null);
  const runs = (kind === "e1" ? withE1 : ex.runs).slice(-24);
  const vals = runs.map(r => (kind === "e1" ? r.e1 : r.top));
  const i = pick >= 0 && pick < runs.length ? pick : runs.length - 1;
  const best = ex.runs.reduce((a, r) => (a && a.top >= r.top ? a : r), null);
  const W = 300, H = 120;
  const pts = vals.length ? nxLine(vals, W, H) : [];
  const choose = e => {
    const b = e.currentTarget.getBoundingClientRect();
    const f = (e.clientX - b.left) / b.width;
    setPick(Math.max(0, Math.min(runs.length - 1, Math.round(((f * (W + 20) - 10) / W) * (runs.length - 1)))));
  };
  return (
    <div style={{ "--c": "var(--nx-t1)" }}>
      <NxBack title={ex.name} onBack={() => x.openExercise(null)} />
      <div className="nx" style={{ paddingTop: 0 }}>
        {!runs.length ? <div className="nx-s">Записей с весом пока нет</div> : (
          <>
            {withE1.length > 1 && (
              <div className="nx-seg" style={{ marginBottom: 12 }}>
                {[["top", "Рабочий вес"], ["e1", "Расчётный максимум"]].map(m => <button key={m[0]} aria-pressed={kind === m[0]} onClick={() => { setKind(m[0]); setPick(-1); }}>{m[1]}</button>)}
              </div>
            )}
            <div className="nx-box">
              <div className="nx-num" style={{ fontSize: 28, fontWeight: 700, lineHeight: 1.2 }}>{nxNum(vals[i])} {unit}</div>
              <div className="nx-s">{nxDateWd(runs[i].date)}: {nxSetsLine(runs[i].sets, unit)}</div>
              {runs.length > 1 && (
                <div style={{ position: "relative", marginTop: 14 }}>
                  <svg viewBox={"-10 -10 " + (W + 20) + " " + (H + 20)} width="100%" role="img" aria-label={"График: от " + nxNum(vals[0]) + " до " + nxNum(vals[vals.length - 1])} onPointerDown={choose} onPointerMove={e => { if (e.buttons) choose(e); }} style={{ display: "block", touchAction: "pan-y" }}>
                    <line x1="0" x2={W} y1="0" y2="0" strokeWidth="1" style={{ stroke: "var(--nx-line)" }} />
                    <line x1="0" x2={W} y1={H} y2={H} strokeWidth="1" style={{ stroke: "var(--nx-line)" }} />
                    <line x1={pts[i].x} x2={pts[i].x} y1="0" y2={H} strokeWidth="1" style={{ stroke: "var(--nx-3)" }} />
                    <polyline points={pts.map(p => p.x + "," + p.y).join(" ")} fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" style={{ stroke: "var(--c)" }} />
                    <circle cx={pts[i].x} cy={pts[i].y} r="5" strokeWidth="2" style={{ fill: "var(--c)", stroke: "var(--nx-1)" }} />
                  </svg>
                  <div className="nx-xs" style={{ display: "flex", justifyContent: "space-between" }}><span>{nxDate(runs[0].date)}</span><span>от {nxNum(Math.min.apply(null, vals))} до {nxNum(Math.max.apply(null, vals))}</span><span>{nxDate(runs[runs.length - 1].date)}</span></div>
                </div>
              )}
              {kind === "e1" && <div className="nx-xs" style={{ marginTop: 10 }}>Оценка по весу и повторам лучшего подхода, до 12 повторов. Это не проверенный максимум.</div>}
            </div>
            <div className="nx-s" style={{ marginTop: 12 }}>Лучший вес {nxNum(best.top)} {unit}, {nxAgo(best.date, today)}</div>
            <div className="nx-h2">Все тренировки</div>
            <div className="nx-list">
              {ex.runs.slice().reverse().slice(0, count).map((r, k) => (
                <div key={k} className="nx-row" style={{ minHeight: 48 }}>
                  <span className="nx-s" style={{ width: 104, flexShrink: 0 }}>{nxDate(r.date)}</span>
                  <span className="nx-grow nx-num" style={{ fontSize: 15 }}>{nxSetsLine(r.sets, unit)}</span>
                </div>
              ))}
            </div>
            {ex.runs.length > count && <button className="nx-btn" style={{ marginTop: 10 }} onClick={() => setCount(count + 20)}>Показать ещё</button>}
          </>
        )}
      </div>
    </div>
  );
}
