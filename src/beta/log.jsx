// ==== ЖУРНАЛ (тестовая версия) ====
// Список тренировок по месяцам и календарь (UxCalendar, ux.jsx). Отличия от основной версии: строка вместо карточки,
// пометка только у незаконченных, "Удалить" - внутри открытой записи (раньше кнопка была на каждой карточке),
// поднятый вес - только когда известны повторы всех подходов (сумма весов без повторов ничего не значит).
// Тексты без "ты" и "вы". Всё, что тесты исполняют, лежит выше разделителя "Интерфейс" (его строка ниже).

const NX_LOG_PAGE = 20;

// Поднято за тренировку, кг: вес x повторы. null - если хоть у одного сделанного подхода повторы неизвестны.
// "кг/шт" у гантелей - вес одной, поэтому считаем пару.
function nxTonnage(entry) {
  let sum = 0, any = false, ok = true;
  (entry.detail || []).forEach(function (d) {
    const two = /гантел/i.test(d.name || "") && (entry.dbMode || "single") === "single" ? 2 : 1;
    (d.sets || []).forEach(function (s) {
      if (!s || !s.done) return;
      const w = parseFloat(String(s.w).replace(",", ".")) || 0;
      if (!(w > 0)) return;
      if (!rxValid(s.r)) { ok = false; return; }
      sum += w * s.r * two; any = true;
    });
  });
  return ok && any ? Math.round(sum) : null;
}
function nxTons(kg) { return kg < 1000 ? kg + " кг" : nxNum(Math.round(kg / 100) / 10) + " т"; }

// Подходы упражнения строкой. Один вес: "105 кг: 6, 6, 4", без повторов "4 x 105 кг"; разные: "60 x 10, 62,5 x 8 кг"
function nxSetsLine(sets, unit) {
  const did = (sets || []).filter(function (s) { return s && s.done && s.w; });
  if (!did.length) return "";
  const w = function (s) { return String(s.w).replace(".", ","); };
  const same = did.every(function (s) { return w(s) === w(did[0]); });
  if (same && did.every(function (s) { return rxValid(s.r); })) return w(did[0]) + " " + unit + ": " + did.map(function (s) { return s.r; }).join(", ");
  if (same && did.every(function (s) { return !rxValid(s.r); })) return did.length + " x " + w(did[0]) + " " + unit;
  return did.map(function (s) { return w(s) + (rxValid(s.r) ? " x " + s.r : ""); }).join(", ") + " " + unit;
}

// Записи по месяцам, порядок сохраняется: [{ id, title, items }]; год пишется, если он не текущий
function nxByMonth(entries, today) {
  const out = [];
  entries.forEach(function (e) {
    const id = e.date.slice(0, 7);
    let g = out[out.length - 1];
    if (!g || g.id !== id) { g = { id: id, title: NX_MONTHS[+e.date.slice(5, 7) - 1] + (e.date.slice(0, 4) === today.slice(0, 4) ? "" : " " + e.date.slice(0, 4)), items: [] }; out.push(g); }
    g.items.push(e);
  });
  return out;
}

// Пометка строки: незаконченной бывает только автосохранённая запись (как в основной версии)
function nxEntryMark(e, resuming) {
  if (resuming && resuming.ts === e.ts) return "Дополняется";
  return e.src === "auto" && e.total > 0 && e.done < e.total ? "Не закончена" : "";
}

// ---- Интерфейс ----
function NxJournal(props) {
  const x = props.x, data = x.data, today = todayKey();
  const [count, setCount] = useState(NX_LOG_PAGE);
  const entries = nxEntries(data.history);
  const days = [];
  entries.forEach(e => { if (days.indexOf(e.workout) < 0) days.push(e.workout); });
  const day = days.indexOf(x.journalDay) >= 0 ? x.journalDay : null;
  const shown = filterJournal(entries, day, x.journalQ);
  const needle = normText(x.journalQ);
  const calendar = x.journalMode === "calendar";
  // открытая из календаря или с экрана "Сегодня" запись должна попасть в показанную часть списка
  const at = shown.findIndex(e => e.ts === x.openTs);
  const limit = Math.max(count, at + 1);
  const trash = data.trash || [];

  useEffect(function () {
    if (!x.openTs) return;
    const t = setTimeout(function () { const el = document.getElementById("jr-" + x.openTs); if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" }); }, 60);
    return function () { clearTimeout(t); };
  }, [x.openTs, calendar]);

  return (
    <div className="nx">
      <div className="nx-h1" style={{ marginBottom: 16 }}>Журнал</div>
      {entries.length === 0 ? (
        <div className="nx-box">
          <div style={{ fontWeight: 600 }}>Здесь появятся тренировки</div>
          <div className="nx-s" style={{ margin: "4px 0 14px" }}>После завершения сюда попадают упражнения, веса и повторы. Историю из основной версии можно перенести файлом.</div>
          <button className="nx-btn" onClick={() => x.go("data")}>Перенести историю</button>
        </div>
      ) : (
        <>
          <div className="nx-seg" style={{ marginBottom: 12 }}>
            {[["log", "Список"], ["calendar", "Календарь"]].map(m => <button key={m[0]} aria-pressed={calendar === (m[0] === "calendar")} onClick={() => x.setJournalMode(m[0])}>{m[1]}</button>)}
          </div>
          {calendar ? (
            <UxCalendar entries={entries} today={today} colorOf={x.colorOf} ink={x.ink} onOpen={x.openEntry} />
          ) : (
            <>
              <input className="nx-input" type="search" value={x.journalQ} onChange={e => x.setJournalQ(e.target.value)} placeholder="Найти упражнение" aria-label="Найти упражнение" />
              {days.length > 1 && (
                <div className="nx-chips" style={{ marginTop: 10 }}>
                  {[null].concat(days).map(k => <button key={k || "all"} className="nx-chip" aria-pressed={day === k} onClick={() => x.setJournalDay(k)}>{k ? x.nameOf(k) : "Все"}</button>)}
                </div>
              )}
              {shown.length === 0 && <div className="nx-s" style={{ padding: "28px 0", textAlign: "center" }}>Таких тренировок нет<br /><button className="nx-link" onClick={() => { x.setJournalDay(null); x.setJournalQ(""); }}>Показать все</button></div>}
              {nxByMonth(shown.slice(0, limit), today).map(g => (
                <div key={g.id}>
                  <div className="nx-h2" style={{ marginTop: 22 }}>{g.title}</div>
                  <div className="nx-list">
                    {g.items.map(e => <NxEntry key={e.ts} x={x} e={e} needle={needle} open={x.openTs === e.ts} />)}
                  </div>
                </div>
              ))}
              {shown.length > limit && <button className="nx-btn" style={{ marginTop: 12 }} onClick={() => setCount(limit + NX_LOG_PAGE)}>Показать ещё</button>}
              {trash.length > 0 && <NxTrash x={x} list={trash} />}
            </>
          )}
        </>
      )}
    </div>
  );
}

function NxEntry(props) {
  const x = props.x, e = props.e, detail = e.detail || [];
  const color = x.colorOf(e.workout);
  const mark = nxEntryMark(e, x.resuming);
  const mine = mark === "Дополняется";
  const kg = props.open ? nxTonnage(e) : null;
  const hits = props.needle ? detail.filter(d => exMatches(d, props.needle)) : [];
  return (
    <div id={"jr-" + e.ts} className="nx-group" style={{ scrollMarginBottom: 90 }}>
      <button className="nx-row" aria-expanded={props.open} onClick={() => x.setOpenTs(props.open ? null : e.ts)}>
        <span style={{ width: 12, height: 36, borderRadius: 4, background: color, flexShrink: 0 }} />
        <span className="nx-grow">
          <span className="nx-cut" style={{ display: "block", fontWeight: 600 }}>{nxName(e.name)}</span>
          <span className="nx-xs">{nxDateWd(e.date)}, {mark ? e.done + " из " + e.total + " подходов" : nxSets(nxDoneSets(e))}{e.dur ? ", " + uxDur(e.dur) : ""}</span>
          {hits.map((d, i) => <span key={i} className="nx-s" style={{ display: "block", color: "var(--nx-t1)" }}>{d.name}, {nxSetsLine(d.sets, x.unit(d.name, e.dbMode)) || "без веса"}</span>)}
        </span>
        {mark && <span className="nx-xs" style={{ color: "var(--nx-warn)", whiteSpace: "nowrap" }}>{mark}</span>}
        <span className="nx-xs" style={{ display: "flex" }}><NxIcon name={props.open ? "up" : "down"} size={18} /></span>
      </button>
      {props.open && (
        <div style={{ padding: "0 14px 10px 38px" }}>
          {detail.length === 0 && <div className="nx-s" style={{ paddingBottom: 8 }}>В старых записях подходы не сохранялись</div>}
          {detail.map((d, i) => {
            const did = (d.sets || []).filter(s => s && s.done);
            return (
              <button key={i} onClick={() => x.openExercise({ id: d.id, name: d.name })} style={{ display: "block", width: "100%", minHeight: 44, padding: "6px 0", border: 0, background: "none", textAlign: "left", color: did.length ? "var(--nx-t1)" : "var(--nx-t3)", fontSize: 15 }}>
                <span style={{ display: "block" }}>{d.name}</span>
                <span className="nx-s nx-num">{did.length ? nxSetsLine(did, x.unit(d.name, e.dbMode)) || nxSets(did.length) : "Не сделано"}</span>
              </button>
            );
          })}
          {kg !== null && <div className="nx-s" style={{ padding: "6px 0 2px" }}>Поднято за тренировку {nxTons(kg)}</div>}
          <div style={{ display: "flex", gap: 20, marginTop: 4 }}>
            {mine && <button className="nx-link" style={{ color: "var(--nx-t1)" }} onClick={() => x.startDay(e.workout)}>Продолжить</button>}
            {mine && <button className="nx-link" onClick={x.cancelResume}>Отменить правку</button>}
            {!mine && detail.length > 0 && <button className="nx-link" style={{ color: "var(--nx-t1)" }} onClick={() => x.resume(e)}>{e.done < e.total ? "Дополнить" : "Изменить"}</button>}
            {!mine && <button className="nx-link" style={{ color: "var(--nx-bad)" }} onClick={() => { x.setOpenTs(null); x.remove(e.workout, e.ts); }}>Удалить</button>}
          </div>
        </div>
      )}
    </div>
  );
}

function NxTrash(props) {
  const x = props.x;
  const [open, setOpen] = useState(false);
  const [sure, setSure] = useState(false);
  return (
    <div style={{ marginTop: 24 }}>
      <button className="nx-link" aria-expanded={open} onClick={() => setOpen(!open)}><NxIcon name="trash" size={18} />Удалённые: {props.list.length}</button>
      {open && (
        <div className="nx-list">
          {props.list.map((e, i) => (
            <div key={i} className="nx-row">
              <span className="nx-grow"><span style={{ display: "block" }}>{nxName(e.name)}</span><span className="nx-xs">{nxDateWd(e.date)}, {nxSets(nxDoneSets(e))}</span></span>
              <button className="nx-link" style={{ color: "var(--nx-t1)" }} onClick={() => x.restore(e.ts)}>Вернуть</button>
            </div>
          ))}
          <button className="nx-row" style={{ color: "var(--nx-bad)" }} onClick={() => { if (sure) x.purge(); else setSure(true); }}>{sure ? "Точно удалить? Вернуть будет нельзя" : "Удалить навсегда"}</button>
        </div>
      )}
    </div>
  );
}
