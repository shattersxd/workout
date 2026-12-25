// ==== НАГРУЗКА НА МЫШЦЫ (обе версии) ====
// Сколько рабочих подходов пришлось на каждую мышцу за последние 7 дней, рядом - ориентир для роста. Считается по журналу,
// ничего не хранится. Группы упражнений - из getAllExercises (App). Вид беты - в src/beta/stats.jsx, основной - ниже.
// Всё, что тесты исполняют, лежит выше разделителя "Интерфейс".

const MU_LO = 10, MU_HI = 20, MU_MAX = 24;    // ориентир подходов на мышцу в неделю и длина шкалы
// группы из getAllExercises -> короткие названия на экране; порядок - порядок строк
const MU_GROUPS = [["Грудь", ["Грудь"]], ["Спина", ["Спина", "Широчайшие"]], ["Плечи", ["Плечи", "Осанка"]], ["Бицепс", ["Бицепс"]], ["Трицепс", ["Трицепс"]],
  ["Квадрицепс", ["Квадрицепс"]], ["Бёдра сзади", ["ЗПБ"]], ["Икры", ["Икры"]], ["Бёдра", ["Бёдра"]], ["Пресс", ["Пресс и кор"]], ["Предплечья", ["Предплечья и хват"]]];
const MU_MAIN = 8;                 // первые восемь видны всегда, остальные - когда есть подходы

// Указатель "упражнение -> группа" по id и по названию (у фулбади свои id тех же упражнений)
function muGroupMap(pool) {
  const m = {}, short = {};
  MU_GROUPS.forEach(function (g) { g[1].forEach(function (x) { short[x] = g[0]; }); });
  pool.forEach(function (e) {
    const g = short[e._group];
    if (!g) return;
    m[e.id] = g;
    const k = "n:" + lvKeyOf(e.name);
    if (!m[k]) m[k] = g;
  });
  return m;
}
function muGroupOf(map, d) { return map[d.id] || map["n:" + lvKeyOf(d.name)] || null; }

// Мышцы своей тренировки строкой, как у готовых ("Грудь  |  Плечи"): по тому, что стоит в ней сейчас. list - [{ ex, n }],
// n - подходы; первыми те, на которые подходов больше
function muLine(map, list) {
  const by = {}, order = [];
  list.forEach(function (s) {
    const g = muGroupOf(map, s.ex);
    if (!g) return;
    if (!by[g]) { by[g] = 0; order.push(g); }
    by[g] += s.n;
  });
  return order.map(function (g, i) { return { g: g, i: i }; }).sort(function (a, b) { return by[b.g] - by[a.g] || a.i - b.i; }).slice(0, 4).map(function (x) { return x.g; }).join("  |  ");
}

// Сделанные подходы по группам за последние 7 дней (пока сегодня тренировки не было - по вчерашний день, иначе с утра
// пропадала бы такая же тренировка прошлой недели): [{ name, n }]; other - подходы без группы (свои упражнения), all - всего
function muLoad(history, today, map) {
  const dn = function (s) { const p = String(s).split("-"); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000); };
  const list = [];
  Object.keys(history || {}).forEach(function (k) { (history[k] || []).forEach(function (e) { if (e && e.date) list.push(e); }); });
  const to = dn(today) - (list.some(function (e) { return e.date === today; }) ? 0 : 1), by = {};
  let other = 0, all = 0;
  list.forEach(function (e) {
    const t = dn(e.date);
    if (t > to || t <= to - 7) return;
    (e.detail || []).forEach(function (x) {
      const n = ((x && x.sets) || []).filter(function (s) { return s && s.done; }).length;
      if (!n) return;
      const g = muGroupOf(map, x);
      all += n;
      if (g) by[g] = (by[g] || 0) + n; else other += n;
    });
  });
  const rows = MU_GROUPS.map(function (g) { return { name: g[0], n: by[g[0]] || 0 }; });
  return { rows: rows.filter(function (r, i) { return i < MU_MAIN || r.n > 0; }), other: other, all: all };
}

// ---- Интерфейс ----
// Основная версия: блок в "Прогрессии". load - muLoad(), color - цвет полосок
function MuLoad(props) {
  const m = props.load, at = function (n) { return Math.min(100, n / MU_MAX * 100) + "%"; };
  const grid = { display: "grid", gridTemplateColumns: "92px 1fr 24px", gap: 10, alignItems: "center" };
  return (
    <div style={{ marginBottom: 24 }}>
      <div style={{ fontSize: 11, letterSpacing: 1, color: "var(--tx-888)", marginBottom: 10 }}>МЫШЦЫ ЗА 7 ДНЕЙ, ПОДХОДЫ</div>
      <div style={{ background: "var(--bg-0f0f12)", border: "1px solid var(--bd-1a1a22)", borderRadius: 12, padding: "14px 16px" }}>
        {!m.all ? <div style={{ fontSize: 13, color: "var(--tx-999)" }}>За последние 7 дней подходов нет</div> : (
          <>
            {m.rows.map(r => (
              <div key={r.name} role="img" aria-label={r.name + ": подходов " + r.n} style={Object.assign({ height: 26 }, grid)}>
                <span style={{ fontSize: 13, color: "var(--tx-ccc)", whiteSpace: "nowrap" }}>{r.name}</span>
                <span style={{ position: "relative", height: 10, borderRadius: 3, background: "var(--bg-1a1a22)", overflow: "hidden" }}>
                  <span style={{ position: "absolute", top: 0, bottom: 0, left: at(MU_LO), width: at(MU_HI - MU_LO), background: "var(--bg-2a2a3a)" }} />
                  <span style={{ position: "absolute", top: 2, bottom: 2, left: 0, width: at(r.n), borderRadius: 3, background: props.color }} />
                </span>
                <span style={{ fontSize: 13, fontWeight: 700, textAlign: "right", color: r.n ? "var(--tx-fff)" : "var(--tx-888)" }}>{r.n}</span>
              </div>
            ))}
            <div aria-hidden="true" style={Object.assign({ fontSize: 11, color: "var(--tx-888)" }, grid)}>
              <span /><span style={{ position: "relative", height: 16 }}>
                {[MU_LO, MU_HI].map(n => <span key={n} style={{ position: "absolute", left: at(n), transform: "translateX(-50%)" }}>{n}</span>)}
              </span><span />
            </div>
            <div style={{ fontSize: 12, lineHeight: 1.5, color: "var(--tx-888)", marginTop: 8 }}>
              Выделены {MU_LO}-{MU_HI} подходов в неделю - ориентир для роста. Бицепс и трицепс работают ещё в тягах и жимах, здесь это не посчитано.{m.other ? " Без группы: " + m.other + "." : ""}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
