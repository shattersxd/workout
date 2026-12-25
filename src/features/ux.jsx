// ==== УДОБСТВА ТРЕНИРОВКИ (обе версии) ====
// Проверено в тестовой версии, теперь берут обе сборки. Три вещи:
//   1. рекорд прямо во время тренировки: всплывашка, когда вес выше всех прежних;
//   2. итог после сохранения: время, рекорды, сравнение с прошлой такой же тренировкой;
//   3. календарь в журнале: месяц, дни с тренировками, по нажатию окно со сведениями о дне.
// Звук лежит отдельно (src/beta/sound.jsx, только в тестовой версии): Web Audio ронял приложение с экрана "Домой"
// при отметке подхода, в основной сборке его быть не должно (тест проверяет).
//
// Тексты без "ты" и "вы": одни и те же для обеих версий; подписи и кнопки проходят через uxCap (в основной версии
// они заглавными). Цвета - только токены head.html, шрифт не мельче 11. Функции nx* есть лишь в бете: каждая под typeof.
// Всё, что тесты исполняют, лежит выше разделителя "Интерфейс" (его строка ниже) и написано обычным JS
// (глобальные todayKey и APP_VARIANT берутся из основного файла); компоненты - ниже.

const UX_DUR_MAX = 240;        // минут: дольше - тренировку забыли закончить, время не показываем
const UX_RECORDS_SHOWN = 4;    // сколько рекордов перечислять в итоге

// ---- Рекорды ----
function uxFlat(history) {
  const out = [];
  Object.keys(history || {}).forEach(function (k) {
    (history[k] || []).forEach(function (e) { if (e && typeof e === "object") out.push(e); });
  });
  return out;
}

// Лучший вес упражнения среди отмеченных подходов записей entries (плоский список)
// mode - единица веса гантелей: записи "за одну" и "общий" друг с другом не сравниваются
function uxPriorBest(entries, exId, mode) {
  let best = 0;
  (entries || []).forEach(function (e) {
    (e.detail || []).forEach(function (d) {
      if (!d || d.id !== exId) return;
      if (mode && e.dbMode && e.dbMode !== mode && wtDumbbell(d.name)) return;
      (d.sets || []).forEach(function (s) {
        if (!s || !s.done) return;
        const w = parseFloat(s.w) || 0;
        if (w > best) best = w;
      });
    });
  });
  return best;
}

// Рекорд: вес выше всего, что было раньше - в журнале (entries), в других подходах этой тренировки
// (others) и уже отпразднованного сегодня (celebrated). Первое выполнение упражнения рекордом не
// считается, как и в ачивках. Возвращает { weight, prior, gain } или null.
function uxRecordCheck(o) {
  const w = parseFloat(o.weight) || 0;
  if (!(w > 0)) return null;
  const prior = uxPriorBest(o.entries, o.exId, o.mode);
  if (!(prior > 0)) return null;
  let bar = prior;
  (o.others || []).forEach(function (x) { if (x > bar) bar = x; });
  if ((o.celebrated || 0) > bar) bar = o.celebrated;
  if (!(w > bar)) return null;
  return { weight: w, prior: prior, gain: Math.round((w - prior) * 100) / 100 };
}

function uxNum(x) { return String(Math.round(x * 100) / 100); }

const uxCelebrated = {};   // "ключ тренировки|упражнение" -> самый большой уже отпразднованный вес

// Отметили подход (вызывается из toggleDone). p: data, setData, sessionKey, activeDay, session, exId,
// setIdx, weight, name, unit, show. Включает звук (нужно нажатие), запоминает начало тренировки и,
// если вес - рекорд, показывает всплывашку.
function uxOnSetDone(p) {
  try {
    if (typeof uxAudioUnlock === "function") uxAudioUnlock();
    if (p.setData && p.sessionKey) {
      p.setData(function (prev) {
        if (prev.started && prev.started[p.sessionKey]) return prev;
        const s = Object.assign({}, prev.started || {});
        s[p.sessionKey] = Date.now();
        return Object.assign({}, prev, { started: s });
      });
    }
    const res = p.data.resuming;
    const today = todayKey();
    // дополняемая запись и автосохранение сегодняшней тренировки не считаются "прошлым"
    const entries = uxFlat(p.data.history).filter(function (e) {
      return !(res && e.ts === res.ts) && !(e.date === today && e.workout === p.activeDay);
    });
    const others = [];
    const cur = (p.session && p.session[p.exId]) || {};
    Object.keys(cur).forEach(function (i) {
      if (+i === p.setIdx) return;
      if (cur[i] && cur[i].done) others.push(parseFloat(cur[i].weight) || 0);
    });
    const memo = p.sessionKey + "|" + p.exId;
    const rec = uxRecordCheck({ entries: entries, exId: p.exId, mode: p.data.dbMode || "single", weight: p.weight, others: others, celebrated: uxCelebrated[memo] });
    if (!rec) return;
    uxCelebrated[memo] = rec.weight;
    if (typeof uxPlay === "function") uxPlay("record");
    if (p.show) p.show({ id: Date.now(), name: p.name, weight: rec.weight, prior: rec.prior, gain: rec.gain, unit: p.unit });
  } catch (e) {}
}

// ---- Итог тренировки ----
function uxDay(key) {
  const p = String(key).split("-");
  return Math.floor(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000);
}
// Номер недели (с понедельника 2024-01-01)
function uxWeek(key) { return Math.floor((uxDay(key) - uxDay("2024-01-01")) / 7); }

function uxVolumeOf(detail) {
  let v = 0;
  (detail || []).forEach(function (d) {
    ((d && d.sets) || []).forEach(function (s) { if (s && s.done) v += parseFloat(s.w) || 0; });
  });
  return Math.round(v);
}

function uxSetsOf(e) {
  let n = 0;
  (e.detail || []).forEach(function (d) { ((d && d.sets) || []).forEach(function (s) { if (s && s.done) n++; }); });
  return n;
}
// Сравнение с прошлой такой же тренировкой одной строкой: { text, up }. По поднятому весу, если повторы известны в
// обеих, иначе по числу подходов: сумма весов без повторов ничего не говорит о работе.
function uxCompare(s) {
  if (!s.hasPrev) return { text: "Первая такая тренировка в журнале", up: false };
  if (s.tons !== null && s.prevTons) {
    const p = Math.round((s.tons - s.prevTons) / s.prevTons * 100);
    return p === 0 ? { text: "Поднято столько же, сколько в прошлый раз", up: false } : { text: "Поднято на " + Math.abs(p) + "% " + (p > 0 ? "больше" : "меньше") + ", чем в прошлый раз", up: p > 0 };
  }
  const d = s.sets - s.prevSets;
  return d === 0 ? { text: "Подходов столько же, сколько в прошлый раз", up: false } : { text: "Подходов на " + Math.abs(d) + " " + (d > 0 ? "больше" : "меньше") + ", чем в прошлый раз", up: d > 0 };
}

// Минуты -> части для плитки: 52 -> {52, мин}, 65 -> {1:05, ч}
function uxDurParts(min) {
  const m = Math.round(min);
  if (m < 60) return { value: String(m), unit: "мин" };
  const r = m % 60;
  return { value: Math.floor(m / 60) + ":" + (r < 10 ? "0" : "") + r, unit: "ч" };
}
function uxDur(min) {
  const m = Math.round(min);
  if (m < 60) return m + " мин";
  const r = m % 60;
  return Math.floor(m / 60) + " ч " + (r < 10 ? "0" : "") + r + " мин";
}

// У каких упражнений вырос расчётный максимум (rxBest, reps.jsx) против лучшей прежней оценки: прогресс при том же
// весе, но с большим числом повторов. Рекорды веса (records) не повторяются. Молчим, когда сравнение было бы нечестным:
// прежней оценки нет; раньше уже поднимали такой вес; с начала записи повторов была тренировка с этим же или большим
// весом, но без повторов; гантели записаны в другом режиме (одна или пара).
function uxE1Grown(entry, before, records) {
  if (typeof rxBest !== "function") return [];
  const out = [];
  (entry.detail || []).forEach(function (d) {
    if (!d || records.some(function (r) { return r.id === d.id; })) return;
    const now = rxBest(d.name, d.reps, (d.sets || []).filter(function (s) { return s && s.done; }));
    if (!now) return;
    const past = rxE1Past(before, d.id, d.name, entry.dbMode), gain = rxE1Gain(past, now);
    if (gain > 0) out.push({ id: d.id, name: d.name, e1: now.e1, prior: past.prior, gain: gain, from: now.w + " кг x " + now.r });
  });
  return out.sort(function (a, b) { return b.gain - a.gain; });
}

// Что показать после сохранения. entry - сохранённая запись, history - журнал ДО сохранения.
// Сама запись (и её прежняя версия за ту же дату) не сравнивается с собой.
function uxSummary(entry, history, schedule) {
  const detail = entry.detail || [];
  let sets = 0, exDone = 0;
  detail.forEach(function (d) {
    const all = (d && d.sets) || [];
    let n = 0;
    all.forEach(function (s) { if (s && s.done) { n++; sets++; } });
    if (all.length > 0 && n === all.length) exDone++;
  });
  const volume = uxVolumeOf(detail);
  const before = [];
  let weekOthers = 0;
  uxFlat(history).forEach(function (e) {
    // автозапись этого дня - та же тренировка до сохранения; завершённая раньше сегодня - уже другая ("Ещё раз")
    if (e.ts === entry.ts || (e.date === entry.date && e.workout === entry.workout && e.src === "auto")) return;
    if (uxWeek(e.date) === uxWeek(entry.date)) weekOthers++;
    if (e.date < entry.date || (e.date === entry.date && (e.ts || 0) < (entry.ts || 0))) before.push(e);
  });
  // прошлая такая же тренировка (тот же день программы)
  let prev = null;
  before.forEach(function (e) {
    if (e.workout !== entry.workout) return;
    if (!prev || e.date > prev.date || (e.date === prev.date && (e.ts || 0) > (prev.ts || 0))) prev = e;
  });
  const prevVolume = prev ? uxVolumeOf(prev.detail) : 0;
  const delta = prev && prevVolume > 0 ? Math.round((volume - prevVolume) / prevVolume * 100) : null;
  const records = [];
  detail.forEach(function (d) {
    if (!d) return;
    let m = 0;
    (d.sets || []).forEach(function (s) { if (s && s.done) { const x = parseFloat(s.w) || 0; if (x > m) m = x; } });
    if (!(m > 0)) return;
    const prior = uxPriorBest(before, d.id, entry.dbMode);
    if (prior > 0 && m > prior) records.push({ id: d.id, name: d.name, weight: m, prior: prior, gain: Math.round((m - prior) * 100) / 100 });
  });
  records.sort(function (a, b) { return b.gain - a.gain; });
  return {
    name: entry.name, workout: entry.workout, date: entry.date,
    dur: entry.dur || 0, volume: volume, sets: sets, setsTotal: entry.total || 0, exDone: exDone, exTotal: detail.length,
    hasPrev: !!prev, delta: delta, records: records, grown: uxE1Grown(entry, before, records),
    weekCount: weekOthers + 1,
    planned: (schedule || []).filter(Boolean).length,
    // поднято с учётом повторов (rxTonnage, reps.jsx); null - повторы записаны не у всех подходов
    tons: typeof rxTonnage === "function" ? rxTonnage(entry) : null,
    prevTons: prev && typeof rxTonnage === "function" ? rxTonnage(prev) : null,
    prevSets: prev ? uxSetsOf(prev) : 0, prevDate: prev ? prev.date : "",
  };
}

// Дополнительные поля записи при сохранении: сколько шла тренировка (минуты). Доп. запись (res) хранит
// прежнее время: новое от первого подхода дополнения было бы неполным.
function uxEntryExtra(data, sessionKey, res, now) {
  if (res && !res.own) {      // own - та же сегодняшняя тренировка, её время идёт с первого подхода
    const arr = (data.history || {})[res.workout] || [];
    const old = arr.filter(function (e) { return e.ts === res.ts; })[0];
    return old && old.dur ? { dur: old.dur } : null;
  }
  const st = data.started && data.started[sessionKey];
  if (!st) return null;
  const min = Math.round(((now === undefined ? Date.now() : now) - st) / 60000);
  return min >= 1 && min <= UX_DUR_MAX ? { dur: min } : null;
}

// Вызывается из finishWorkout после сохранения. p: entry, data (состояние ДО сохранения), sessionKey,
// setData, show, update. Возвращает true, если итог показан (тогда обычный тост не нужен).
function uxOnFinish(p) {
  try {
    const res = p.res !== undefined ? p.res : p.data.resuming;
    const e = res ? Object.assign({}, p.entry, { date: res.date, ts: res.ts }) : p.entry;
    const sum = uxSummary(e, p.data.history, p.data.schedule);
    sum.update = !!p.update;
    p.show(sum);
    p.setData(function (prev) {
      if (!prev.started || prev.started[p.sessionKey] === undefined || (res && !res.own)) return prev;   // после правки начало вернул kpClose
      const s = Object.assign({}, prev.started);
      delete s[p.sessionKey];
      return Object.assign({}, prev, { started: s });
    });
    return true;
  } catch (e2) { return false; }
}

// ---- Календарь ----
const UX_MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
const UX_WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

function uxPad(n) { return n < 10 ? "0" + n : String(n); }
function uxDateKey(y, m, d) { return y + "-" + uxPad(m + 1) + "-" + uxPad(d); }

// Месяц сеткой: недели с понедельника, пустые клетки (date: null) до первого и после последнего дня.
// month - 0..11. entries - записи журнала (плоский список), today - "YYYY-MM-DD".
function uxCalMonth(entries, year, month, today) {
  const offset = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
  const count = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const byDate = {};
  (entries || []).forEach(function (e) { if (e && e.date) (byDate[e.date] = byDate[e.date] || []).push(e); });
  const cells = [];
  for (let i = 0; i < offset; i++) cells.push({ date: null });
  let volume = 0, sets = 0, workouts = 0, days = 0, dur = 0;
  for (let d = 1; d <= count; d++) {
    const key = uxDateKey(year, month, d);
    const items = (byDate[key] || []).slice().sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
    if (items.length) days++;
    items.forEach(function (e) {
      workouts++;
      dur += e.dur || 0;
      const det = e.detail || [];
      if (!det.length) sets += e.done || 0;
      det.forEach(function (x) {
        ((x && x.sets) || []).forEach(function (s) { if (s && s.done) { sets++; volume += parseFloat(s.w) || 0; } });
      });
    });
    cells.push({ date: key, day: d, items: items, today: key === today, future: key > today });
  }
  while (cells.length % 7 !== 0) cells.push({ date: null });
  return { year: year, month: month, title: UX_MONTHS[month] + " " + year, cells: cells, rows: cells.length / 7,
    stats: { workouts: workouts, days: days, sets: sets, volume: Math.round(volume), dur: dur } };
}

// Сдвиг месяца: { y, m } на delta месяцев (через границу года тоже)
function uxCalShift(ym, delta) {
  const n = ym.y * 12 + ym.m + delta;
  return { y: Math.floor(n / 12), m: ((n % 12) + 12) % 12 };
}

// Самый ранний месяц журнала { y, m } или null
function uxCalFirst(entries) {
  let min = "";
  (entries || []).forEach(function (e) { if (e && e.date && (!min || e.date < min)) min = e.date; });
  return min ? { y: +min.slice(0, 4), m: +min.slice(5, 7) - 1 } : null;
}

// ---- Интерфейс ----
// Подписи: в бете обычным регистром, в основной версии заглавными, как остальные её кнопки и заголовки
function uxCap(t) { return APP_VARIANT === "beta" ? t : t.toUpperCase(); }
function uxTitle(n) { return typeof nxName === "function" ? nxName(n) : n; }

// Ключевые кадры лежат здесь, а не в head.html: пока функция бета, боевая страница не меняется. Каждый
// движущийся элемент помечен классом app-anim, правило "уменьшить движение" из head.html их отключает.
// Без анимации окно выглядит итоговым: кадры только "from", скрытых по умолчанию слоёв нет.
const UX_CSS = [
  "@keyframes uxDrop{from{opacity:0;transform:translateY(-130%) scale(.96)}60%{opacity:1;transform:translateY(5%) scale(1.01)}to{transform:none}}",
  "@keyframes uxShine{from{transform:translateX(-140%) skewX(-18deg)}to{transform:translateX(340%) skewX(-18deg)}}",
  "@keyframes uxRing{from{opacity:.7;transform:scale(.8)}to{opacity:0;transform:scale(1.9)}}",
  "@keyframes uxFade{from{opacity:0}to{opacity:1}}",
  "@keyframes uxUp{from{opacity:0;transform:translateY(70px)}to{opacity:1;transform:none}}",
  "@keyframes uxPop{from{opacity:0;transform:scale(.7) translateY(10px)}to{opacity:1;transform:none}}",
  "@keyframes uxBadge{0%{opacity:0;transform:scale(.3) rotate(-30deg)}60%{opacity:1;transform:scale(1.18) rotate(6deg)}100%{transform:none}}",
  "@keyframes uxRest{0%{box-shadow:0 0 0 0 rgba(0,212,170,.55)}100%{box-shadow:0 0 0 20px rgba(0,212,170,0)}}",
  ".ux-fade{animation:uxFade .25s ease-out backwards}",
  ".ux-drop{animation:uxDrop .6s cubic-bezier(.2,.9,.3,1) backwards}",
  ".ux-shine{animation:uxShine 1.3s ease-in-out .5s 2 backwards}",
  ".ux-ring{animation:uxRing 1.4s ease-out .3s 2 backwards}",
  ".ux-up{animation:uxUp .4s cubic-bezier(.2,.9,.3,1) backwards}",
  ".ux-pop{animation:uxPop .45s cubic-bezier(.2,.9,.3,1.25) backwards;animation-delay:var(--d,0s)}",
  ".ux-badge{animation:uxBadge .6s cubic-bezier(.2,.9,.3,1) .15s backwards}",
  ".ux-rest-done{animation:uxRest 1.1s ease-out 3}",
].join("\n");

// Класс карточки таймера, когда отдых закончился: бирюзовая волна
const uxRestDoneClass = "app-anim ux-rest-done";

function UxChevron(props) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={props.dir === "left" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} />
    </svg>
  );
}

// Всплывашка рекорда сверху: сама исчезает через 4 секунды, закрывается нажатием
function UxRecordPop(props) {
  const pop = props.pop;
  const close = props.onClose;
  useEffect(function () {
    if (!pop) return;
    const t = setTimeout(close, 4200);
    return function () { clearTimeout(t); };
  }, [pop ? pop.id : 0]);
  if (!pop) return null;
  return (
    <div role="status" aria-live="polite" style={{ position: "fixed", top: "calc(var(--sat) + 10px)", left: 0, right: 0, zIndex: 650, display: "flex", justifyContent: "center", padding: "0 14px", pointerEvents: "none" }}>
      <div className="app-anim ux-drop" onClick={close}
        style={{ pointerEvents: "auto", position: "relative", overflow: "hidden", width: "100%", maxWidth: 420, display: "flex", alignItems: "center", gap: 14, padding: "12px 16px 12px 12px", borderRadius: 20, background: "var(--bg-1a1206)", border: "1px solid #f7a84470", boxShadow: "var(--shadow-pop), 0 0 28px #f7a84430", cursor: "pointer" }}>
        <div style={{ position: "relative", width: 56, height: 56, flexShrink: 0 }}>
          <div className="app-anim ux-ring" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, borderRadius: "50%", border: "2px solid #f7a844" }} />
          <div className="app-anim ux-badge" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, borderRadius: "50%", background: "linear-gradient(135deg, #f7a844, #ffd98a)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 28, boxShadow: "0 4px 14px #f7a84455" }}>🏆</div>
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 11, letterSpacing: 1, fontWeight: 700, color: "var(--tx-f7a844)", marginBottom: 3 }}>{uxCap("Новый рекорд")}</div>
          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--tx-fff)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginBottom: 4 }}>{pop.name}</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontSize: 22, fontWeight: 800, color: "var(--tx-fff)", lineHeight: 1 }}>{ruText(uxNum(pop.weight))}<span style={{ fontSize: 11, fontWeight: 600, color: "var(--tx-a89060)", marginLeft: 4 }}>{pop.unit}</span></span>
            <span style={{ fontSize: 11, fontWeight: 700, color: "#000", background: "#f7a844", borderRadius: 20, padding: "2px 8px" }}>+{ruText(uxNum(pop.gain))}</span>
            <span style={{ fontSize: 11, color: "var(--tx-a89060)" }}>раньше {ruText(uxNum(pop.prior))}</span>
          </div>
        </div>
        <div className="app-anim ux-shine" style={{ position: "absolute", top: 0, bottom: 0, left: 0, width: "28%", background: "linear-gradient(90deg, transparent, rgba(255,255,255,.22), transparent)", pointerEvents: "none" }} />
      </div>
    </div>
  );
}

// Итог после сохранения тренировки: плитки, сравнение с прошлым разом, рекорды, неделя
function UxSummary(props) {
  const s = props.summary;
  if (!s) return null;
  const col = props.color || "#f7a844";
  const ink = props.ink || function (c) { return c; };
  const tons = s.tons === null ? null : rxTonText(s.tons).split(" ");
  const dur = s.dur ? uxDurParts(s.dur) : null;
  const tiles = [
    { label: "Время", value: dur ? dur.value : "-", unit: dur ? dur.unit : "" },
    tons ? { label: "Поднято", value: tons[0], unit: tons[1] } : { label: "Рекордов", value: String(s.records.length), unit: "" },
    { label: "Подходов", value: String(s.sets), unit: s.setsTotal ? "из " + s.setsTotal : "" },
    { label: "Упражнений", value: String(s.exDone), unit: s.exTotal ? "из " + s.exTotal : "" },
  ];
  const cmp = uxCompare(s);
  const cmpStyle = cmp.up
    ? { background: "var(--bg-0e1a13)", border: "1px solid var(--bd-1d3a28)", color: "var(--tx-7fc79a)" }
    : { background: "var(--bg-0c0c0f)", border: "1px solid var(--bd-1a1a22)", color: "var(--tx-888)" };
  const shown = s.records.slice(0, UX_RECORDS_SHOWN);
  const grown = s.grown.slice(0, Math.max(2, 5 - shown.length));
  const dots = Math.max(s.planned, s.weekCount);
  return (
    <div role="dialog" aria-modal="true" aria-label="Итог тренировки" className="app-anim ux-fade" onClick={props.onClose}
      style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, zIndex: 650, background: "var(--scrim)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div className="app-anim ux-up" onClick={e => e.stopPropagation()}
        style={{ width: "100%", maxWidth: 520, maxHeight: "92vh", display: "flex", flexDirection: "column", overflow: "hidden", background: "var(--bg-111)", borderRadius: "22px 22px 0 0", borderTop: "1px solid var(--bd-2a2a35)", boxShadow: "var(--shadow-pop)" }}>
        <div style={{ height: 4, flexShrink: 0, background: `linear-gradient(90deg, ${col}, ${col}55)` }} />
        {/* прокручивается только содержимое: "Готово" видно всегда, сколько бы рекордов ни было */}
        <div style={{ flex: "0 1 auto", minHeight: 0, overflowY: "auto", WebkitOverflowScrolling: "touch", padding: "22px 20px 0" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 20 }}>
          <div className="app-anim ux-badge" style={{ width: 58, height: 58, borderRadius: 18, background: `${col}22`, border: `1px solid ${col}66`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 30, flexShrink: 0 }}>🏁</div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11, letterSpacing: 1, fontWeight: 700, color: ink(col), marginBottom: 4 }}>{uxCap(s.update ? "Тренировка обновлена" : "Тренировка сохранена")}</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: "var(--tx-fff)", letterSpacing: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{uxTitle(s.name)}</div>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 12 }}>
          {tiles.map((t, i) => (
            <div key={t.label} className="app-anim ux-pop" style={{ "--d": (0.12 + i * 0.07) + "s", background: "var(--bg-0c0c0f)", border: "1px solid var(--bd-1a1a22)", borderRadius: 14, padding: "14px 14px 12px" }}>
              <div style={{ fontSize: 11, letterSpacing: 0.3, color: "var(--tx-888)", marginBottom: 8 }}>{t.label}</div>
              <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
                <span style={{ fontSize: 26, fontWeight: 800, color: t.value === "-" ? "var(--tx-888)" : "var(--tx-fff)", lineHeight: 1 }}>{t.value}</span>
                {t.unit && <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.3, color: ink(col) }}>{t.unit}</span>}
              </div>
            </div>
          ))}
        </div>

        <div className="app-anim ux-pop" style={Object.assign({ "--d": "0.42s", borderRadius: 12, padding: "11px 14px", fontSize: 12, lineHeight: 1.5, marginBottom: 12 }, cmpStyle)}>{cmp.text}</div>

        {shown.length > 0 && (
          <div className="app-anim ux-pop" style={{ "--d": "0.5s", background: "var(--bg-1a1206)", border: "1px solid #f7a84450", borderRadius: 14, padding: "14px 14px 6px", marginBottom: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
              <span style={{ fontSize: 18 }}>🏆</span>
              <span style={{ fontSize: 11, letterSpacing: 0.3, fontWeight: 700, color: "var(--tx-f7a844)" }}>Рекорды: {s.records.length}</span>
            </div>
            {shown.map(r => (
              <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 0", borderTop: "1px solid var(--bd-3a2a10)" }}>
                <div style={{ flex: 1, minWidth: 0, fontSize: 12, color: "var(--tx-ddd)", fontWeight: 600, lineHeight: 1.35 }}>{r.name}</div>
                <div style={{ fontSize: 14, fontWeight: 800, color: "var(--tx-fff)", whiteSpace: "nowrap" }}>{ruText(uxNum(r.weight))}</div>
                <div style={{ fontSize: 11, fontWeight: 700, color: "#000", background: "#f7a844", borderRadius: 20, padding: "2px 8px", whiteSpace: "nowrap" }}>+{ruText(uxNum(r.gain))}</div>
              </div>
            ))}
            {s.records.length > shown.length && (
              <div style={{ fontSize: 11, color: "var(--tx-a89060)", padding: "6px 0 8px" }}>и ещё {s.records.length - shown.length}</div>
            )}
          </div>
        )}

        {grown.length > 0 && (
          <div className="app-anim ux-pop" style={{ "--d": "0.58s", background: "var(--bg-0e1a13)", border: "1px solid var(--bd-1d3a28)", borderRadius: 14, padding: "14px 14px 6px", marginBottom: 12 }}>
            <div style={{ fontSize: 11, letterSpacing: 0.3, fontWeight: 700, color: "var(--tx-7fc79a)", marginBottom: 10 }}>Вырос расчётный максимум: {s.grown.length}</div>
            {grown.map(r => (
              <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 0", borderTop: "1px solid var(--bd-1d3a28)" }}>
                <div style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 1.35 }}>
                  <div style={{ color: "var(--tx-ddd)", fontWeight: 600 }}>{r.name}</div>
                  <div style={{ color: "var(--tx-999)", marginTop: 2 }}>{ruText(r.from)}, раньше оценка {ruText(r.prior)}</div>
                </div>
                <div style={{ fontSize: 14, fontWeight: 800, color: "var(--tx-fff)", whiteSpace: "nowrap" }}>{r.e1}</div>
                <div style={{ fontSize: 11, fontWeight: 700, color: "var(--tx-7fc79a)", border: "1px solid var(--tx-7fc79a)", borderRadius: 20, padding: "1px 7px", whiteSpace: "nowrap" }}>+{ruText(r.gain)}</div>
              </div>
            ))}
            {s.grown.length > grown.length && <div style={{ fontSize: 11, color: "var(--tx-999)", padding: "6px 0 8px" }}>и ещё {s.grown.length - grown.length}</div>}
          </div>
        )}

        {/* у дополненной старой записи неделя не нынешняя: строка про "эту неделю" была бы неправдой */}
        {uxWeek(s.date) === uxWeek(todayKey()) && <div style={{ display: "flex", alignItems: "center", gap: 12, background: "var(--bg-0c0c0f)", border: "1px solid var(--bd-1a1a22)", borderRadius: 12, padding: "12px 14px", marginBottom: 4 }}>
          <div style={{ display: "flex", gap: 5, flexShrink: 0 }}>
            {Array.from({ length: Math.min(dots, 7) }, (_, i) => (
              <span key={i} style={{ width: 10, height: 10, borderRadius: "50%", background: i < s.weekCount ? col : "var(--bg-1e1e28)", boxShadow: i < s.weekCount ? `0 0 6px ${col}80` : "none" }} />
            ))}
          </div>
          <div style={{ fontSize: 11, color: "var(--tx-888)", lineHeight: 1.4 }}>
            {s.weekCount}-я тренировка на этой неделе{s.planned > 0 ? ", по плану " + s.planned : ""}
          </div>
        </div>}
        </div>

        <div style={{ flexShrink: 0, padding: "14px 20px calc(24px + env(safe-area-inset-bottom))" }}>
          <button onClick={props.onClose}
            style={{ width: "100%", minHeight: 52, borderRadius: 14, border: "none", background: col, color: "#000", fontSize: 12, fontWeight: 800, letterSpacing: 1, cursor: "pointer", fontFamily: "inherit" }}>
            {uxCap("Готово")}
          </button>
        </div>
      </div>
    </div>
  );
}

// Всё, что рисуется поверх приложения: стили анимаций, всплывашка рекорда, итог
function UxLayer(props) {
  return (
    <>
      <style>{UX_CSS}</style>
      <UxRecordPop pop={props.recordPop} onClose={props.onRecordClose} />
      <UxSummary summary={props.summary} color={props.color} ink={props.ink} onClose={props.onSummaryClose} />
    </>
  );
}

// Окно дня из календаря: тренировки этого дня и переход к записи в журнале
function UxDaySheet(props) {
  const cell = props.cell;
  if (!cell) return null;
  const ink = props.ink;
  const d = new Date(cell.date + "T12:00:00");
  let title = d.toLocaleDateString("ru", { weekday: "long", day: "numeric", month: "long" });
  title = title.charAt(0).toUpperCase() + title.slice(1);
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="app-anim ux-fade" onClick={props.onClose}
      style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, zIndex: 650, background: "var(--scrim)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div className="app-anim ux-up" onClick={e => e.stopPropagation()}
        style={{ width: "100%", maxWidth: 520, maxHeight: "85vh", overflowY: "auto", WebkitOverflowScrolling: "touch", background: "var(--bg-111)", borderRadius: "22px 22px 0 0", borderTop: "1px solid var(--bd-2a2a35)", padding: "22px 20px calc(24px + env(safe-area-inset-bottom))", boxShadow: "var(--shadow-pop)" }}>
        <div style={{ fontSize: 11, letterSpacing: 0.3, color: "var(--tx-888)", marginBottom: 6 }}>{cell.items.length > 1 ? "Тренировок: " + cell.items.length : "Тренировка"}</div>
        <div style={{ fontSize: 18, fontWeight: 800, color: "var(--tx-fff)", marginBottom: 16 }}>{title}</div>
        {cell.items.map((e, i) => {
          const c = props.colorOf(e.workout);
          const kg = typeof rxTonnage === "function" ? rxTonnage(e) : null;
          const n = uxSetsOf(e) || e.done || 0;
          const bits = [n + " " + plural(n, "подход", "подхода", "подходов")];
          if (e.dur) bits.push(uxDur(e.dur));
          if (kg !== null) bits.push("поднято " + rxTonText(kg));
          return (
            <div key={e.ts} className="app-anim ux-pop" style={{ "--d": (0.05 + i * 0.07) + "s", background: "var(--bg-0f0f12)", border: "1px solid var(--bd-1a1a22)", borderLeft: `3px solid ${c}`, borderRadius: 14, padding: "14px 14px 12px", marginBottom: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 15, fontWeight: 700, color: "var(--tx-fff)", marginBottom: 4 }}>{uxTitle(e.name)}</div>
                  <div style={{ fontSize: 11, color: "var(--tx-999)", lineHeight: 1.5 }}>{bits.join(", ")}</div>
                </div>
              </div>
              <button onClick={() => props.onOpen(e)}
                style={{ width: "100%", minHeight: 44, borderRadius: 10, border: `1px solid ${c}60`, background: `${c}14`, color: ink(c), fontSize: 11, fontWeight: 700, letterSpacing: 1, cursor: "pointer", fontFamily: "inherit" }}>
                {uxCap("Открыть в журнале")}
              </button>
            </div>
          );
        })}
        <button onClick={props.onClose}
          style={{ width: "100%", minHeight: 48, borderRadius: 12, border: "1px solid var(--bd-2a2a2a)", background: "var(--bg-1a1a22)", color: "var(--tx-999)", fontSize: 11, letterSpacing: 1, cursor: "pointer", fontFamily: "inherit", marginTop: 4 }}>
          {uxCap("Закрыть")}
        </button>
      </div>
    </div>
  );
}

// Календарь в журнале. entries - все записи; colorOf(ключ тренировки) -> цвет; ink - цвет для текста;
// onOpen(запись) - показать запись в журнале.
function UxCalendar(props) {
  const parts = props.today.split("-");
  const [ym, setYm] = useState({ y: +parts[0], m: +parts[1] - 1 });
  const [sel, setSel] = useState(null);
  const ink = props.ink || function (c) { return c; };
  const first = uxCalFirst(props.entries);
  const cur = { y: +parts[0], m: +parts[1] - 1 };
  const canPrev = !!first && (ym.y * 12 + ym.m) > (first.y * 12 + first.m);
  const canNext = (ym.y * 12 + ym.m) < (cur.y * 12 + cur.m);
  const cal = uxCalMonth(props.entries, ym.y, ym.m, props.today);
  const dur = cal.stats.dur ? uxDurParts(cal.stats.dur) : null;
  const legend = [];
  cal.cells.forEach(c => {
    (c.items || []).forEach(e => { if (!legend.some(l => l.key === e.workout)) legend.push({ key: e.workout, name: e.name, color: props.colorOf(e.workout) }); });
  });
  // order - порядок тренировок в плане; без него - кто раньше встретился в месяце
  if (props.order) legend.sort((a, b) => props.order.indexOf(a.key) - props.order.indexOf(b.key));
  const nav = { width: 44, height: 44, borderRadius: 12, border: "1px solid var(--bd-2a2a2a)", background: "var(--bg-0f0f12)", display: "flex", alignItems: "center", justifyContent: "center", padding: 0, fontFamily: "inherit", flexShrink: 0 };
  const tiles = [["Тренировок", String(cal.stats.workouts), ""], ["Подходов", String(cal.stats.sets), ""]].concat(dur ? [["Время", dur.value, dur.unit]] : []);
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
        <button onClick={() => canPrev && setYm(uxCalShift(ym, -1))} disabled={!canPrev} aria-label="Предыдущий месяц"
          style={Object.assign({}, nav, { color: canPrev ? "var(--tx-ccc)" : "var(--tx-888)", cursor: canPrev ? "pointer" : "default", opacity: canPrev ? 1 : 0.5 })}><UxChevron dir="left" /></button>
        <div style={{ textAlign: "center" }}>
          <div style={{ fontSize: 17, fontWeight: 800, color: "var(--tx-fff)", letterSpacing: 0.3 }}>{cal.title}</div>
          {canNext && (
            <button onClick={() => setYm(cur)}
              style={{ minHeight: 44, margin: "-10px 0 -12px", padding: "0 10px", background: "none", border: "none", display: "flex", alignItems: "center", cursor: "pointer", fontFamily: "inherit" }}>
              <span style={{ padding: "4px 12px", borderRadius: 14, border: "1px solid var(--bd-333)", background: "none", color: "var(--tx-ccc)", fontSize: 11, letterSpacing: 0.3, fontWeight: 700 }}>Сегодня</span>
            </button>
          )}
        </div>
        <button onClick={() => canNext && setYm(uxCalShift(ym, 1))} disabled={!canNext} aria-label="Следующий месяц"
          style={Object.assign({}, nav, { color: canNext ? "var(--tx-ccc)" : "var(--tx-888)", cursor: canNext ? "pointer" : "default", opacity: canNext ? 1 : 0.5 })}><UxChevron dir="right" /></button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4, marginBottom: 4 }}>
        {UX_WEEKDAYS.map((d, i) => (
          <div key={d} style={{ textAlign: "center", fontSize: 11, letterSpacing: 0.3, padding: "4px 0", color: i > 4 ? "var(--tx-a89060)" : "var(--tx-888)" }}>{d}</div>
        ))}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4, marginBottom: 16 }}>
        {cal.cells.map((c, i) => {
          // «сегодня» - белой рамкой: цветные рамки у дней с тренировками, и жёлтая есть у ФУЛБАДИ B
          if (!c.date) return <div key={i} style={{ height: 48 }} />;
          const has = c.items.length > 0;
          const color = has ? props.colorOf(c.items[0].workout) : "";
          const base = { height: 48, borderRadius: 10, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4, padding: 0, fontFamily: "inherit" };
          const numColor = has ? ink(color) : c.today ? "var(--tx-fff)" : c.future ? "var(--tx-888)" : "var(--tx-999)";
          const inner = (
            <>
              <span style={{ fontSize: 13, fontWeight: has || c.today ? 800 : 500, color: numColor, lineHeight: 1 }}>{c.day}</span>
              <span style={{ display: "flex", gap: 3, height: 5 }}>
                {c.items.slice(0, 3).map((e, k) => <span key={k} style={{ width: 5, height: 5, borderRadius: "50%", background: props.colorOf(e.workout) }} />)}
              </span>
            </>
          );
          if (!has) {
            return <div key={i} style={Object.assign({}, base, { border: c.today ? "1px solid var(--tx-888)" : "1px solid transparent", background: "transparent" })}>{inner}</div>;
          }
          return (
            <button key={i} onClick={() => (c.items.length > 1 ? setSel(c) : props.onOpen(c.items[0]))} aria-label={c.day + (c.today ? ", сегодня" : "") + ": " + c.items.map(e => e.name).join(", ")}
              style={Object.assign({}, base, { cursor: "pointer", border: c.today ? "1px solid var(--tx-fff)" : `1px solid ${color}66`, background: `${color}16` })}>{inner}</button>
          );
        })}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(" + tiles.length + ", 1fr)", gap: 8, marginBottom: 14 }}>
        {tiles.map(t => (
          <div key={t[0]} style={{ background: "var(--bg-0f0f12)", border: "1px solid var(--bd-1a1a22)", borderRadius: APP_VARIANT === "beta" ? 12 : 10, padding: "12px 6px", textAlign: "center" }}>
            {APP_VARIANT === "beta" && <div style={{ fontSize: 11, letterSpacing: 0.3, color: "var(--tx-888)", marginBottom: 6 }}>{t[0]}</div>}
            <div style={APP_VARIANT === "beta" ? { fontSize: 20, fontWeight: 800, color: "var(--tx-fff)", lineHeight: 1 } : { fontSize: 20, fontWeight: 700, color: "var(--tx-ddd)", marginBottom: 2 }}>{t[1]}{APP_VARIANT !== "beta" && t[2] && <span style={{ fontSize: 12, fontWeight: 600, color: "var(--tx-888)", marginLeft: 4 }}>{t[2]}</span>}</div>
            {APP_VARIANT !== "beta" && <div style={{ fontSize: 11, letterSpacing: 0.3, color: "var(--tx-888)" }}>{t[0].toLowerCase()}</div>}
            {APP_VARIANT === "beta" && <div style={{ fontSize: 11, letterSpacing: 1, color: "var(--tx-a89060)", marginTop: 4, height: 13 }}>{t[2]}</div>}
          </div>
        ))}
      </div>

      {legend.length > 0 ? (
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 6 }}>
          {legend.map(l => (
            <div key={l.key} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "var(--tx-888)", letterSpacing: 1 }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: l.color }} />{uxTitle(l.name)}
            </div>
          ))}
        </div>
      ) : (
        <div style={{ textAlign: "center", padding: "10px 20px 4px", color: "var(--tx-888)", fontSize: 12, lineHeight: 1.7 }}>В этом месяце тренировок не было</div>
      )}
      {cal.stats.workouts > 0 && <div style={{ fontSize: 11, color: "var(--tx-888)", marginTop: 8 }}>Нажатие на день открывает запись</div>}

      <UxDaySheet cell={sel} colorOf={props.colorOf} ink={ink} onClose={() => setSel(null)} onOpen={e => { setSel(null); props.onOpen(e); }} />
    </div>
  );
}
