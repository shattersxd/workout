// ==== НАСТОЯЩИЕ ВЕСА (обе версии) ====
// Кнопки "-" и "+" ходят по весам, которые в зале есть на самом деле:
//   гантели - 1, 2 ... 10, дальше через 2 кг (12, 14, 16) или через 2.5 (12.5, 15, 17.5). Какой ряд в зале, видно по
//             журналу (wtGuess), в "Настройках" можно выбрать самому (data.dbRow);
//   штанга  - от пустого грифа по 2.5 кг: самый маленький блин 1.25 вешают с двух сторон;
//   можно и так и так (выпады, болгарский присед, французский жим) - оба ряда сразу, выбор больше;
//   блоки и тренажёры - как раньше, по 2.5.
// Коснулись веса - под подходом открывается лента этих весов (WtStrip, основная версия), у штанги с блинами на сторону.
// Введённое руками не исправляется. Блины и грифы (fx*) раньше жили в src/beta/focus.jsx.
// Всё, что тесты исполняют, лежит выше разделителя "Интерфейс" и написано обычным JS.

const FX_BARS = [20, 15, 12.5, 10];                          // грифы, кг
const FX_PLATES = [25, 20, 15, 10, 5, 2.5, 1.25];      // блины, кг
// Вес грифа - настройка устройства, как тема и звук: отдельный ключ, не в data (иначе уедет в файл копии)
const FX_BAR_KEY = APP_VARIANT === "beta" ? "sila_bar_beta" : "sila_bar";

function fxWeight(x) {
  const v = parseFloat(String(x === undefined || x === null ? "" : x).replace(",", "."));
  return isFinite(v) ? v : 0;
}
function fxNum(x) { return String(Math.round(x * 100) / 100); }

// ---- Блины ----
// Упражнение со штангой: по названию. Ошибка не страшна - блок блинов свёрнут и открывается по нажатию.
function fxIsBarbell(name) {
  const s = String(name || "").toLowerCase();
  if (/гантел|тренаж|смит|блок|кроссовер|резин|хаммер/.test(s)) return false;
  return /штанг|гриф|становая|румынск|жим узким|гуд морнинг|шраги|пендлея|\(ez\)|ohp/.test(s);
}
function fxBarDefault(name) {
  return /\(ez\)|ez-|ez /i.test(String(name || "")) ? 10 : 20;
}
function fxBarGet(exId, name) {
  try {
    const map = JSON.parse(localStorage.getItem(FX_BAR_KEY) || "{}");
    if (map && FX_BARS.indexOf(map[exId]) >= 0) return map[exId];
  } catch (e) {}
  return fxBarDefault(name);
}
function fxBarSet(exId, kg) {
  try {
    const map = JSON.parse(localStorage.getItem(FX_BAR_KEY) || "{}") || {};
    map[exId] = kg;
    localStorage.setItem(FX_BAR_KEY, JSON.stringify(map));
  } catch (e) {}
}
// Раскладка: total - вес штанги целиком, bar - гриф. Возвращает { side: [блины на ОДНУ сторону], rest: сколько
// не набралось (на всю штангу), under: вес меньше грифа }
function fxPlates(total, bar, plates) {
  const t = fxWeight(total), b = fxWeight(bar);
  if (!(t > 0)) return { side: [], rest: 0, under: false, empty: true };
  if (t < b) return { side: [], rest: 0, under: true, empty: false };
  let left = Math.round((t - b) / 2 * 1000) / 1000;
  const side = [];
  (plates || FX_PLATES).forEach(function (p) {
    while (left >= p - 0.0005) { side.push(p); left = Math.round((left - p) * 1000) / 1000; }
  });
  return { side: side, rest: Math.round(left * 2 * 100) / 100, under: false, empty: false };
}

// ---- Ряды весов ----
// Чем делают упражнение, по названию: "db" гантели, "bar" штанга, "free" и то и другое, "" блок, тренажёр, свой вес.
// У Т-грифа и трэп-грифа вес считают по-разному (с грифом и без), поэтому пустой гриф им не навязываем
function wtKind(name) {
  const s = String(name || "").toLowerCase();
  if (/тренаж|смит|блок|кроссовер|резин|хаммер|канат|т-гриф|трэп/.test(s)) return "";
  if (/гантел|молотков|арнольда|концентрирован|паучьи|зоттман|kickback|фермерск/.test(s)) return "db";
  if (/штанг|гриф|\(ez\)|плинтов/.test(s)) return "bar";
  if (/выпад|сплит-присед|зашагивани|на одной ноге|фронтальн|французск|скотта|волочением|обратные сгибания|запяст|медоуза|seal row|перекатной|сгибания на наклонной/.test(s)) return "free";
  return fxIsBarbell(name) ? "bar" : "";
}

// Гантели ли это: от ответа зависят подпись "кг/шт", сравнение записей и поднятый вес. Раньше искали слово "гантел", и
// молотковые сгибания с жимом Арнольда числились без пары
function wtDumbbell(name) { return wtKind(name) === "db"; }

// Ряд гантелей в зале по записям журнала: "2.5", если там чаще 12.5 / 17.5 / 22.5, иначе "2". Помнится, пока журнал тот же
let wtSeen = { history: null, row: "2" };
function wtGuess(history) {
  if (wtSeen.history === history && history) return wtSeen.row;
  let two = 0, half = 0;
  Object.keys(history || {}).forEach(function (day) {
    (history[day] || []).forEach(function (e) {
      (e && e.detail || []).forEach(function (d) {
        if (!d || !wtDumbbell(d.name)) return;
        (d.sets || []).forEach(function (s) {
          const w = fxWeight(s && s.w) / (e.dbMode === "total" ? 2 : 1);
          if (!s || !s.done || !(w > 10)) return;
          if (w % 2 === 0 && w % 5 !== 0) two++;            // 12, 14, 16: в ряду через 2.5 таких нет
          else if (w % 2.5 === 0 && w % 2 !== 0) half++;    // 12.5, 15, 17.5; 20 и 30 есть в обоих рядах
        });
      });
    });
  });
  wtSeen = { history: history, row: half > two ? "2.5" : "2" };
  return wtSeen.row;
}
function wtDbRow(data) { return data.dbRow === "2" || data.dbRow === "2.5" ? data.dbRow : wtGuess(data.history); }

// Как упражнение берёт вес: { kind, row, total (вес пары гантелей), bar }
function wtOf(data, exId, name) {
  const kind = wtKind(name);
  return { kind: kind, row: kind === "db" || kind === "free" ? wtDbRow(data) : "2", total: data.dbMode === "total" && kind === "db", bar: kind === "bar" ? fxBarGet(exId, name) : 0 };
}

function wtDumbbells(row, max) {
  const out = [];
  for (let w = 1; w <= 10; w++) out.push(w);
  const step = row === "2.5" ? 2.5 : 2;
  for (let w = 10 + step; w <= max; w += step) out.push(w);
  return out;
}
// Все веса по возрастанию; ряд продолжается и за тяжёлым весом cur. Для "" - null: ряда нет
function wtRow(o, cur) {
  const top = fxWeight(cur) + 40;
  if (o.kind === "db") {
    const k = o.total ? 2 : 1;
    return wtDumbbells(o.row, Math.max(60, top / k)).map(function (w) { return w * k; });
  }
  if (o.kind !== "bar" && o.kind !== "free") return null;
  const out = o.kind === "free" ? wtDumbbells(o.row, Math.max(100, top)) : [];
  for (let w = o.kind === "bar" ? o.bar : 2.5; w <= Math.max(o.kind === "bar" ? 200 : 100, top); w += 2.5) if (out.indexOf(w) < 0) out.push(w);
  return out.sort(function (a, b) { return a - b; });
}
// Соседний настоящий вес: dir 1 - тяжелее, -1 - легче; "" - поле снова пустое.
// Легче пустого грифа (пишут вес без грифа) - обычный шаг 2.5, а не прыжок на 20
function wtNext(o, cur, dir) {
  const w = fxWeight(cur), row = wtRow(o, cur);
  if (!row || (o.kind === "bar" && w > 0 && w < o.bar)) {
    const to = Math.round((w + dir * 2.5) * 100) / 100;
    return to > 0 ? String(to) : "";
  }
  if (dir > 0) return String(row.filter(function (x) { return x > w; })[0]);
  const less = row.filter(function (x) { return x < w; });
  return less.length ? String(less[less.length - 1]) : "";
}
// Прибавка для совета "можно попробовать": ближайшие гантели или блины. Где есть и то и другое - 2.5: полкило не прибавка
function wtUp(o, top) { return fxWeight(o.kind === "free" ? top + 2.5 : wtNext(o, top, 1)); }
// Вес полегче: доля share от top, вниз до настоящих гантелей или блинов; null - легче уже некуда
function wtLess(o, top, share) {
  const want = top * share, row = wtRow(o, top);
  if (!row || (o.kind === "bar" && top <= o.bar)) {
    const w = Math.floor(want / 2.5 + 0.001) * 2.5;
    return w > 0 && w < top ? w : null;
  }
  const less = row.filter(function (x) { return x <= want + 0.001; });
  const to = less.length ? less[less.length - 1] : row[0];
  return to < top ? to : null;
}

// Блины на сторону словами: "20 + 2.5"
function wtSide(weight, bar) {
  const r = fxPlates(weight, bar);
  if (r.empty) return "";
  if (r.under) return "Легче грифа";
  const side = r.side.length ? "На сторону: " + r.side.map(fxNum).join(" + ") : "Пустой гриф";
  return r.rest > 0 ? side + ", не хватает " + fxNum(r.rest) + " кг" : side;
}

// ---- Интерфейс ----
// Лента весов под подходом. value - что в поле (или серая подсказка), onPick(вес); onBar - гриф сменили, перерисовать карточку
function WtStrip(props) {
  const o = props.of, bar = o.bar, cur = fxWeight(props.value);
  const box = useRef(null);
  const row = wtRow(o, props.value);
  useEffect(function () {
    const el = box.current, on = el && (el.querySelector("[aria-pressed=true]") || el.querySelector("[data-near]"));
    if (on) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
  }, [cur, bar]);
  const near = row.filter(function (w) { return w >= cur; })[0];
  const chip = function (on) {
    return { minWidth: 52, height: 44, padding: "0 6px", borderRadius: 10, border: "1px solid " + (on ? props.color : "var(--bd-2a2a2a)"), background: on ? props.color : "var(--bg-0c0c0f)", color: on ? "#000" : "var(--tx-ccc)", fontSize: 14, fontWeight: on ? 700 : 500, cursor: "pointer", fontFamily: "inherit", flexShrink: 0 };
  };
  return (
    <div className="app-anim" style={{ margin: "8px 0 2px", animation: "achIn 0.2s ease-out" }}>
      <div ref={box} role="group" aria-label="Выбор веса" style={{ position: "relative", display: "flex", gap: 6, overflowX: "auto", WebkitOverflowScrolling: "touch", paddingBottom: 4 }}>
        {row.map(w => (
          <button key={w} onClick={() => props.onPick(String(w))} aria-pressed={w === cur} data-near={w === near ? "1" : undefined} aria-label={ruText(fxNum(w)) + " " + props.unit} style={chip(w === cur)}>{ruText(fxNum(w))}</button>
        ))}
      </div>
      {o.kind === "bar" && (
        <>
        <div style={{ fontSize: 13, color: "var(--tx-ccc)", lineHeight: 1.4, minHeight: 18, marginTop: 6 }}>{ruText(wtSide(props.value, bar))}</div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6 }}>
          <span style={{ fontSize: 12, color: "var(--tx-888)", marginRight: 4 }}>Гриф</span>
          {FX_BARS.map(b => (
            <button key={b} onClick={() => { fxBarSet(props.exId, b); props.onBar(); }} aria-pressed={bar === b} aria-label={"Гриф " + b + " кг"}
              style={{ width: 44, height: 44, padding: 0, borderRadius: 10, border: "1px solid " + (bar === b ? props.color : "var(--bd-2a2a2a)"), background: "none", color: bar === b ? "var(--tx-fff)" : "var(--tx-888)", fontSize: 13, fontWeight: bar === b ? 700 : 500, cursor: "pointer", fontFamily: "inherit" }}>{ruText(b)}</button>
          ))}
        </div>
        </>
      )}
    </div>
  );
}
