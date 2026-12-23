// ==== СЕГОДНЯ (тестовая версия) ====
// Первый экран: что делать сегодня и как идёт неделя. Раньше приложение сразу открывало список упражнений, а до
// первого подхода было два экрана шапки, выбора дня и подсказок.
// Тексты без "ты" и "вы". Всё, что тесты исполняют, лежит выше разделителя "Интерфейс" (его строка ниже).

const NX_SCHEDULE = ["push", null, "pull", null, "legs", null, null];
const NX_SET_SEC = 45;           // сколько занимает сам подход, когда время считается по плану
const NX_MISSED = ["в понедельник", "во вторник", "в среду", "в четверг", "в пятницу", "в субботу", "в воскресенье"];
const NX_RECORD_DAYS = 21;       // рекорды этого срока считаются свежими

function nxSchedule(data) { return data.schedule || NX_SCHEDULE; }

// Незаконченная сегодняшняя тренировка: { key, done } с самым большим числом отмеченных подходов, или null
// Подходы удалённой тренировки не в счёт: её нет ни в плане, ни в журнале, а "Продолжить" открывало бы чужие упражнения
function nxActive(data, today) {
  let best = null;
  Object.keys(data.sessions || {}).forEach(function (k) {
    if (k.slice(0, 11) !== today + "_") return;
    if (!PROGRAM[k.slice(11)] && !(data.customWorkouts || {})[k.slice(11)] && !(data.resuming && data.resuming.key === k)) return;
    let done = 0;
    const s = data.sessions[k] || {};
    Object.keys(s).forEach(function (ex) { Object.keys(s[ex] || {}).forEach(function (i) { if (s[ex][i] && s[ex][i].done) done++; }); });
    if (done > 0 && (!best || done > best.done)) best = { key: k.slice(11), done: done };
  });
  return best;
}

// Ближайший следующий день по расписанию: { key, days } или null
function nxNextDay(schedule, today) {
  const dow = nxDow(nxDn(today));
  for (let i = 1; i <= 7; i++) { const k = schedule[(dow + i) % 7]; if (k) return { key: k, days: i }; }
  return null;
}

// Что показать на экране: active - идёт, done - сделана, plan - сегодня по плану, rest - отдых
function nxToday(data, today) {
  const sched = nxSchedule(data);
  const next = nxNextDay(sched, today);
  const act = nxActive(data, today);
  if (act) return { kind: "active", key: act.key, next: next, resume: !!(data.resuming && data.resuming.key === today + "_" + act.key) };
  const done = nxEntries(data.history).filter(function (e) { return e.date === today; })[0];
  if (done) return { kind: "done", key: done.workout, entry: done, next: next };
  const key = sched[nxDow(nxDn(today))];
  if (key) return { kind: "plan", key: key, next: next };
  const missed = nxMissed(data, today);
  return { kind: "rest", key: missed ? missed.key : next ? next.key : null, next: next, missed: missed };
}

// Пропущенная на этой неделе тренировка, которую так и не сделали: { key, dow } или null. Из нескольких - ближайшая к
// сегодняшнему дню
function nxMissed(data, today) {
  const t = nxDn(today), mon = nxMonday(t), sched = nxSchedule(data);
  const did = {};
  nxEntries(data.history).forEach(function (e) { const d = nxDn(e.date); if (d >= mon && d <= t) did[e.workout] = true; });
  for (let i = t - mon - 1; i >= 0; i--) if (sched[i] && !did[sched[i]]) return { key: sched[i], dow: i };
  return null;
}

// Семь дней этой недели: { date, label, key (план), items (сделано), state: done | missed | plan | rest, now }
function nxWeekDays(data, today) {
  const t = nxDn(today), mon = nxMonday(t), sched = nxSchedule(data);
  const by = {};
  nxEntries(data.history).forEach(function (e) { (by[e.date] = by[e.date] || []).push(e); });
  return NX_WD.map(function (label, i) {
    const date = nxKey(mon + i);
    const items = by[date] || [];
    const state = items.length ? "done" : !sched[i] ? "rest" : mon + i < t ? "missed" : "plan";
    return { date: date, label: label, day: +date.slice(8), key: items.length ? items[0].workout : sched[i], items: items, state: state, now: mon + i === t };
  });
}

function nxDoneSets(e) {
  let n = 0;
  (e.detail || []).forEach(function (d) { ((d && d.sets) || []).forEach(function (s) { if (s && s.done) n++; }); });
  return e.detail && e.detail.length ? n : e.done || 0;
}

// Эта неделя и прошлая К ТОМУ ЖЕ дню недели: целую прошлую неделю с неполной этой не сравниваем. Пока сегодня
// тренировки не было, сегодняшний день не считается ни там, ни тут: иначе с утра всегда выходит "меньше".
function nxWeekCompare(history, today) {
  const mon = nxMonday(nxDn(today));
  const t = nxEntries(history).some(function (e) { return e.date === today; }) ? nxDn(today) : nxDn(today) - 1;
  const out = { days: 0, sets: 0, prevDays: 0, prevSets: 0, hasPrev: false };
  const seen = {};
  nxEntries(history).forEach(function (e) {
    const d = nxDn(e.date);
    const cur = d >= mon && d <= t, prev = d >= mon - 7 && d <= t - 7;
    if (d >= mon - 7 && d < mon) out.hasPrev = true;
    if (!cur && !prev) return;
    const n = nxDoneSets(e);
    if (cur) { out.sets += n; if (!seen[d]) out.days++; } else { out.prevSets += n; if (!seen[d]) out.prevDays++; }
    seen[d] = true;
  });
  return out;
}

// Отдых в секундах: "2-3 мин" -> 150, "90 сек" -> 90
function nxRestSec(str) {
  const s = String(str || "").toLowerCase().replace(/,/g, ".");
  const m = s.match(/\d+(\.\d+)?/g);
  if (!m) return 90;
  const a = parseFloat(m[0]), b = m.length > 1 ? parseFloat(m[1]) : a;
  return Math.round((a + b) / 2 * (/сек/.test(s) ? 1 : 60));
}

// Сколько минут займёт тренировка: середина пяти последних замеров, а без них - расчёт по подходам и отдыху
function nxMinutes(history, key, items) {
  const past = nxEntries(history).filter(function (e) { return e.workout === key && e.dur > 0; }).slice(0, 5).map(function (e) { return e.dur; }).sort(function (a, b) { return a - b; });
  let min;
  if (past.length >= 2) min = past[Math.floor(past.length / 2)];
  else {
    let sec = 0;
    (items || []).forEach(function (it) { sec += it.n * (NX_SET_SEC + nxRestSec(it.rest)); });
    min = sec / 60;
  }
  return Math.max(5, Math.round(min / 5) * 5);
}

// Свежие рекорды веса, по одному на упражнение, новые первыми: { id, name, w, gain, date, mode }
function nxRecords(history, today, limit) {
  const best = {}, rec = {};
  const from = nxDn(today) - NX_RECORD_DAYS;
  nxEntries(history).reverse().forEach(function (e) {
    (e.detail || []).forEach(function (d) {
      let m = 0;
      ((d && d.sets) || []).forEach(function (s) { if (s && s.done) m = Math.max(m, parseFloat(String(s.w).replace(",", ".")) || 0); });
      if (!(m > 0)) return;
      const b = best[d.id] || 0;
      if (b > 0 && m > b && nxDn(e.date) >= from) rec[d.id] = { id: d.id, name: d.name, w: m, gain: Math.round((m - b) * 100) / 100, date: e.date, mode: e.dbMode };
      if (m > b) best[d.id] = m;
    });
  });
  return Object.keys(rec).map(function (k) { return rec[k]; })
    .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : b.gain - a.gain; }).slice(0, limit || 3);
}

// Упражнения тренировки на сегодня с учётом замен, пропусков и порядка (функции lv* - src/features/liveedit.jsx)
function nxItems(data, sessionKey, base) {
  return lvList(data, sessionKey, base).filter(function (e) { return !lvIsSkipped(data, sessionKey, e.id); }).map(function (e) {
    const s = lvSlot(data, sessionKey, base, e.id);
    return { id: e.id, exId: s.ex.id, name: s.ex.name, n: s.n, done: s.done, rest: s.ex.rest, reps: s.ex.reps };
  });
}

// ---- Интерфейс ----
// x - доступ к состоянию приложения, один объект на все новые экраны (собирается в App)
function NxHome(props) {
  const x = props.x, data = x.data, today = todayKey();
  const now = nxToday(data, today);
  const week = nxWeekDays(data, today);
  const cmp = nxWeekCompare(data.history, today);
  const plan = nxSchedule(data).filter(Boolean).length;
  const records = nxRecords(data.history, today, 3);
  const tip = typeof coachAnalyze === "function" ? coachVisible(coachAnalyze(data, today).advice, data.coachDismissed, today).filter(a => a.kind !== "good")[0] : null;
  const due = now.kind !== "active" && backupDue(data, today);
  const d = nxDn(today);
  return (
    <div className="nx">
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 18 }}>
        <div className="nx-h1">{NX_WEEKDAYS[nxDow(d)]}, {nxDate(today)}</div>
        <div className="nx-xs">Тест</div>
      </div>

      <NxHero x={x} now={now} today={today} />

      <div className="nx-h2">Неделя</div>
      <NxWeek days={week} colorOf={x.colorOf} nameOf={x.nameOf} onOpen={e => x.openEntry(e)} />
      <div className="nx-s" style={{ marginTop: 10 }}>
        {cmp.days === 0 ? "На этой неделе тренировок пока нет" : nxCount(cmp.days, "тренировка", "тренировки", "тренировок") + (plan ? " из " + plan : "") + ", " + nxSets(cmp.sets)}
        {cmp.hasPrev && cmp.days > 0 ? ". К этому дню прошлой недели было " + cmp.prevSets : ""}
      </div>

      {tip && (
        <>
          <div className="nx-h2">Совет тренера</div>
          <button className="nx-row nx-solo" onClick={() => x.go("coach")}>
            <span className="nx-grow">
              <span style={{ display: "block", fontWeight: 600 }}>{tip.title}</span>
              <span className="nx-s" style={{ display: "block", marginTop: 3 }}>{tip.text}</span>
            </span>
            <span className="nx-xs"><NxIcon name="right" size={18} /></span>
          </button>
        </>
      )}

      {records.length > 0 && (
        <>
          <div className="nx-h2">Новые рекорды</div>
          <div className="nx-list">
            {records.map(r => (
              <button key={r.id} className="nx-row" onClick={() => x.openExercise({ id: r.id, name: r.name })}>
                <span className="nx-grow">
                  <span className="nx-cut" style={{ display: "block" }}>{r.name}</span>
                  <span className="nx-xs">{nxAgo(r.date, today)}, прибавка {nxNum(r.gain)}</span>
                </span>
                <span className="nx-num" style={{ fontWeight: 700, whiteSpace: "nowrap" }}>{nxNum(r.w)} {x.unit(r.name, r.mode)}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {due && (
        <div className="nx-box" style={{ marginTop: 28 }}>
          <div style={{ fontWeight: 600 }}>{data.lastBackup ? "Копию данных не делали " + nxCount(backupAgeDays(data, today), "день", "дня", "дней") : "Копии данных ещё нет"}</div>
          <div className="nx-s" style={{ marginTop: 3 }}>История хранится только на этом телефоне. Копия в Файлах спасёт её при сбросе Safari.</div>
          <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
            <button className="nx-btn" onClick={x.exportBackup}>Сохранить копию</button>
            <button className="nx-btn" style={{ width: "auto", background: "none", color: "var(--nx-t2)" }} onClick={() => x.setData(prev => Object.assign({}, prev, { backupSnooze: todayKey() }))}>Позже</button>
          </div>
        </div>
      )}
    </div>
  );
}

function NxHero(props) {
  const x = props.x, now = props.now, today = props.today, data = x.data;
  if (!now.key) {
    return (
      <div className="nx-box">
        <div style={{ fontSize: 22, fontWeight: 700 }}>В расписании нет тренировок</div>
        <div className="nx-s" style={{ margin: "6px 0 16px" }}>Дни и программы выбираются в плане.</div>
        <button className="nx-btn" onClick={() => x.openPlan("list")}>Открыть план</button>
      </div>
    );
  }
  const color = x.colorOf(now.key);
  const items = now.kind === "done"
    ? (now.entry.detail || []).map(d => ({ n: (d.sets || []).length || 1, done: (d.sets || []).filter(s => s && s.done).length }))
    : nxItems(data, today + "_" + now.key, x.baseOf(now.key));
  const done = items.reduce((a, it) => a + it.done, 0), total = items.reduce((a, it) => a + it.n, 0);
  const last = nxEntries(data.history).filter(e => e.workout === now.key && e.date < today)[0];
  const when = now.next ? (now.next.days === 1 ? "завтра" : NX_WEEKDAYS[(nxDow(nxDn(today)) + now.next.days) % 7].toLowerCase()) : "";
  const text = now.kind === "active" ? "Сделано " + done + " из " + nxCount(total, "подхода", "подходов", "подходов")
    : now.kind === "done" ? nxSets(nxDoneSets(now.entry)) + (now.entry.dur ? ", " + uxDur(now.entry.dur) : "") + ". Тренировка сохранена"
    : nxCount(items.length, "упражнение", "упражнения", "упражнений") + ", " + nxSets(total) + ", около " + nxMinutes(data.history, now.key, items) + " мин";
  const title = now.kind === "rest" ? "Сегодня отдых" : x.nameOf(now.key);
  return (
    <div className="nx-box" style={{ "--c": color, padding: "18px 16px 16px" }}>
      <div style={{ fontSize: 26, lineHeight: 1.2, fontWeight: 700, letterSpacing: -0.4 }}>{title}</div>
      <div className="nx-s" style={{ marginTop: 4 }}>{now.missed ? "Не сделана " + NX_MISSED[now.missed.dow] + ": " + x.nameOf(now.key) + ". Можно провести сегодня" : now.kind === "rest" ? "Следующая тренировка: " + x.nameOf(now.key) + ", " + when : text}</div>
      <div style={{ margin: "20px 0" }}><NxBarbell big={true} items={items} color={color} /></div>
      {now.kind === "active" && <button className="nx-btn nx-btn-main" onClick={() => x.startDay(now.key)}>{now.resume ? "Дополнить запись" : "Продолжить"}</button>}
      {now.kind === "plan" && <button className="nx-btn nx-btn-main" onClick={() => x.startDay(now.key)}>Начать тренировку</button>}
      {now.kind === "done" && <button className="nx-btn" onClick={() => x.openEntry(now.entry)}>Открыть запись</button>}
      {now.kind === "rest" && <button className="nx-btn" onClick={() => x.startDay(now.key)}>{now.missed ? "Провести: " + x.nameOf(now.key) : "Провести её сегодня"}</button>}
      {(now.kind === "plan" || now.kind === "active") && last && <div className="nx-xs" style={{ marginTop: 12, textAlign: "center" }}>Прошлый раз {nxAgo(last.date, today)}{last.dur ? ", " + uxDur(last.dur) : ""}</div>}
      {(now.kind === "done" || now.missed) && now.next && <div className="nx-xs" style={{ marginTop: 12, textAlign: "center" }}>Следующая: {x.nameOf(now.next.key)}, {when}</div>}
    </div>
  );
}

// Неделя на одном грифе: блин - тренировка. Закрашен - сделана, контур - впереди, серый - пропущена
function NxWeek(props) {
  return (
    <div className="nx-week">
      {props.days.map(d => {
        const c = d.key ? props.colorOf(d.key) : "";
        const name = d.key ? props.nameOf(d.key) : "";
        const style = d.state === "done" ? { background: c } : d.state === "plan" ? { background: "var(--nx-bg)", border: "2px solid " + c } : { background: "var(--nx-3)", height: 26 };
        const label = d.label + ", " + d.day + ": " + (d.state === "done" ? name + ", сделано" : d.state === "plan" ? name + ", по плану" : d.state === "missed" ? name + ", пропущено" : "отдых");
        const inner = (
          <>
            <span>{d.label}</span>
            <span className="nx-day-slot">{d.state !== "rest" && <span className="nx-day-p" style={style} />}</span>
            <span className="nx-num">{d.day}</span>
          </>
        );
        const cls = "nx-day" + (d.now ? " nx-day-now" : "");
        return d.items.length
          ? <button key={d.date} className={cls} aria-label={label} onClick={() => props.onOpen(d.items[0])}>{inner}</button>
          : <div key={d.date} className={cls} role="img" aria-label={label}>{inner}</div>;
      })}
    </div>
  );
}
