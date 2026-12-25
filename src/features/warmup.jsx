// ==== РАЗМИНКА СВОЕЙ ТРЕНИРОВКИ ====
// Собирается из упражнений тренировки каждый раз заново и нигде не хранится: поменялся состав - поменялась и разминка,
// работает и для тренировок, созданных раньше. Пункты берутся из готовых разминок (WARMUP) по названию, поэтому описания
// техники одни и те же. У тренировок программы разминка по-прежнему своя, написанная вручную.
// Вид основной версии: вкладка "Разминка" (App) и строка в конструкторе (WmPreview). Бета пока показывает только готовые.
// Всё, что тесты исполняют, лежит выше разделителя "Интерфейс".

// Зона - что в упражнении надо подготовить. name - слова для человека; mob, act - пункты по важности: [день, название] в WARMUP;
// avoid - [день, номер строки]. heavy - зоны с тяжёлыми движениями: они получают место в разминке первыми
const WM_ZONES = {
  squat: { name: "таз и колени", heavy: true, mob: [["fullbody_a", "Наклон колена к стене"], ["legs", "Выпад с вращением корпуса (Lunge + Twist)"]],
    act: [["legs", "Приседания с весом тела"], ["legs", "Ягодичный мостик (Glute Bridge)"]], avoid: [["legs", 2], ["legs", 0]] },
  hinge: { name: "поясница и бёдра сзади", heavy: true, mob: [["pull", "Кошка-Корова (Cat-Cow)"], ["fullbody_a", "Вращения в тазобедренном суставе"]],
    act: [["fullbody_c", "Тазобедренный шарнир без веса"], ["pull", "Планка на предплечьях"]], avoid: [["pull", 0], ["pull", 1]] },
  press: { name: "грудь и плечи", heavy: true, mob: [["push", "Вращение руками вперёд и назад"], ["push", "Раскрытие груди махами рук"]],
    act: [["push", "Отжимания от стены или от колен"], ["push", "Разведения рук с резинкой стоя"]], avoid: [["push", 2], ["push", 0]] },
  pull: { name: "спина и лопатки", heavy: true, mob: [["pull", "Ротация грудного отдела на четвереньках"], ["push", "Вращение руками вперёд и назад"]],
    act: [["pull", "Тяга резинки к поясу стоя"], ["push", "Тяга резинки к лицу (Face Pull)"]], avoid: [["pull", 1]] },
  shoulder: { name: "плечи", mob: [["push", "Вращение руками вперёд и назад"], ["push", "Шраги с вращением плеч"]],
    act: [["push", "Тяга резинки к лицу (Face Pull)"]], avoid: [] },
  glute: { name: "ягодицы", mob: [["fullbody_a", "Вращения в тазобедренном суставе"]],
    act: [["legs", "Ягодичный мостик (Glute Bridge)"], ["legs", "Шаги в стороны с резинкой (Monster Walk)"]], avoid: [["fullbody_b", 2]] },
  calf: { name: "голеностоп", mob: [["legs", "Вращение стоп сидя"]], act: [], avoid: [] },
  arm: { name: "локти и кисти", mob: [["own", "Вращения в локтях и кистях"]], act: [], avoid: [] },
  core: { name: "корпус", mob: [["pull", "Кошка-Корова (Cat-Cow)"]], act: [["pull", "Планка на предплечьях"]], avoid: [] },
};
const WM_LEGS = ["squat", "hinge", "glute", "calf"];
// Пункт, которого в готовых разминках нет
const WM_OWN = [
  { name: "Вращения в локтях и кистях", sets: "2 x 10 в каждую сторону", tip: "Готовит локти к сгибаниям и разгибаниям",
    steps: ["Встань прямо, плечи опущены, локти прижаты к корпусу", "Рисуй предплечьями круги: 10 наружу, 10 внутрь", "Сожми кулаки и так же вращай кистями", "Движение плавное, без рывков и боли"] },
];
// Группа мышц (muGroupMap) -> зона: для упражнений, которых не видно по названию
const WM_GROUP = { "Грудь": "press", "Спина": "pull", "Плечи": "shoulder", "Бицепс": "arm", "Трицепс": "arm", "Предплечья": "arm",
  "Квадрицепс": "squat", "Бёдра сзади": "hinge", "Икры": "calf", "Бёдра": "glute", "Пресс": "core" };

// Зона упражнения. Название важнее группы: "Становая тяга" и "Тяга блока" обе в группе "Спина", а готовить надо разное.
// Порядок строк важен: "Подъёмы на носки в жиме ногами" - икры, "Жим ногами" - ноги, а не жим
function wmZone(name, group) {
  const s = String(name || "").toLowerCase().replace(/ё/g, "е"), is = function (re) { return re.test(s); };
  if (is(/на носки/)) return "calf";
  if (is(/паллоф|планка|скручивани|ног в висе|ролик|мертвый жук/)) return "core";
  if (is(/мостик|отведение|приведение/)) return "glute";
  if (is(/станов|румынск|гуд морнинг|гиперэкст|протяжка|с плинтов|трэп|фермерск|сгибания ног|скандинавск/)) return "hinge";
  if (is(/присед|жим ногами|выпад|зашагив|сплит|разгибания ног/)) return "squat";
  if (is(/махи|дельт|к лицу|подбородк|перед собой|ангелы|лопаток|y-t|шраги/)) return "shoulder";
  if (is(/отжимани|брусья|узким хватом/)) return "press";
  if (is(/бицепс|трицепс|француз|молотк|сгибани|разгибани/)) return "arm";
  if (is(/тяга|подтягивани|пуловер|прямые руки|вис на/)) return "pull";
  if (is(/жим/)) return "press";
  if (is(/разводка|разведени|кроссовер|сведения/)) return group === "Плечи" ? "shoulder" : "press";
  return WM_GROUP[group] || null;
}
// Упражнение, вес в котором надо набирать подходами: тяжёлое движение с отягощением, не изоляция
function wmMain(ex, zone) {
  return !!(zone && WM_ZONES[zone].heavy) && wmLoaded(ex) && !/разводка|разведени|кроссовер|сведения|разгибани|сгибани|гиперэкст|пуловер|прямые руки|протяжка|фермерск|дыхательный|буквой W/i.test(ex.name);
}
function wmLoaded(ex) { return !repsTimed(ex.reps) && !rxNoWeight(ex.name) && prWarmFits(ex.name); }

function wmItem(ref) {
  const from = ref[0] === "own" ? WM_OWN : WARMUP[ref[0]].blocks.reduce(function (a, b) { return a.concat(b.items); }, []);
  return from.filter(function (i) { return i.name === ref[1]; })[0] || null;
}
// Пункты зон по кругу: сначала главный пункт каждой зоны, потом вторые, пока их не наберётся few
function wmPick(zones, field, few, most) {
  const out = [];
  [0, 1].forEach(function (n) {
    zones.forEach(function (z) {
      const ref = WM_ZONES[z][field][n];
      if (!ref || out.length >= (n ? few : most) || out.some(function (i) { return i.name === ref[1]; })) return;
      const it = wmItem(ref);
      if (it) out.push(it);
    });
  });
  return out;
}
function wmTime(min) { const a = Math.max(1, Math.round(min * 0.9)); return a + "-" + Math.max(a + 1, Math.round(min * 1.25)) + " мин"; }

// list - упражнения тренировки по порядку: { id, name, sets, reps, group }; line(ex) - готовая строка разминочных весов
// ("20 кг x 10, 45 x 6") или "", если рабочий вес неизвестен. Вид ответа тот же, что у WARMUP. Нет упражнений - null
function wmBuild(label, list, line) {
  const exs = (list || []).filter(function (e) { return e && e.name; }).map(function (e) { return { ex: e, zone: wmZone(e.name, e.group) }; });
  if (!exs.length) return null;
  const sets = {};
  exs.forEach(function (x) { if (x.zone) sets[x.zone] = (sets[x.zone] || 0) + (Number(x.ex.sets) || 3); });
  // тяжёлые зоны первыми, внутри - где больше подходов; при равенстве - порядок тренировки (сортировка устойчивая)
  const rank = function (z) { return (WM_ZONES[z].heavy ? 1000 : 0) + sets[z]; };
  const zones = Object.keys(sets).sort(function (a, b) { return rank(b) - rank(a); });
  const legs = zones.some(function (z) { return WM_LEGS.indexOf(z) >= 0; });

  const blocks = [], add = function (title, items, min) { if (items.length) blocks.push({ title: (blocks.length + 1) + ". " + title, items: items, min: min }); };
  add("Общая разминка", (legs ? [["legs", "Велотренажёр или гребной тренажёр"]] : [["fullbody_a", "Велотренажёр или быстрая ходьба"], ["push", "Джампинг-джек (прыжки ноги врозь)"]]).map(wmItem).filter(Boolean), legs ? 3.5 : 4);
  const mob = wmPick(zones, "mob", 3, 4), act = wmPick(zones, "act", 3, 4);
  add("Мобильность", mob, mob.length);
  add("Активация", act, act.length * 1.3);

  // подводящие подходы: первое тяжёлое упражнение каждой зоны, не больше двух
  const main = [], seen = {};
  exs.forEach(function (x) { if (main.length < 2 && !seen[x.zone] && wmMain(x.ex, x.zone)) { seen[x.zone] = true; main.push(x.ex); } });
  const steps = ["Между подходами 60-90 секунд, перед рабочим - 2-3 минуты", "Опускай спокойно, поднимай бодро, до отказа не доходи", "Техника поплыла уже здесь - возьми сегодня рабочий вес меньше"];
  const ramp = main.map(function (ex, i) {
    return { name: ex.name + ": разминочные подходы", sets: (line && line(ex)) || (wtKind(ex.name) === "bar" ? "50% x 6, 70% x 4, 85% x 2" : "50% x 10, 75% x 5"),
      tip: ex === exs[0].ex ? "После них - сразу рабочий подход" : "Делай перед самим упражнением, а не в начале тренировки", steps: steps };
  });
  if (!ramp.length) {
    const first = exs.filter(function (x) { return wmLoaded(x.ex); })[0];
    if (first) ramp.push({ name: first.ex.name + ": лёгкий подход", sets: "1 x 15 с половиной рабочего веса", tip: "Мышцы привыкают к движению перед рабочим подходом", steps: ["Возьми половину рабочего веса", "15 повторов в полной амплитуде, без отказа", "Отдых минута - и рабочий подход"] });
  }
  add("Разминочные подходы", ramp, main.length ? main.length * 3.5 : 1);

  const avoid = [];
  [0, 1].forEach(function (n) { zones.forEach(function (z) { const r = WM_ZONES[z].avoid[n]; if (r && avoid.length < 3 && WARMUP[r[0]].avoid[r[1]]) avoid.push(WARMUP[r[0]].avoid[r[1]]); }); });
  if (avoid.length < 3) avoid.push("Не начинай сразу с рабочего веса - первому подходу хватит половины");
  const total = blocks.reduce(function (n, b) { return n + b.min; }, 0);
  // называются только зоны, для которых в разминке есть пункт (мест меньше, чем зон); у жимов плечи уже в названии
  const got = mob.concat(act).map(function (i) { return i.name; });
  const about = zones.filter(function (z) {
    if (z === "shoulder" && sets.press) return false;
    return WM_ZONES[z].mob.concat(WM_ZONES[z].act).some(function (r) { return got.indexOf(r[1]) >= 0; });
  }).map(function (z) { return WM_ZONES[z].name; });
  return {
    label: label, sub: about.join("  |  ").replace(/^./, function (c) { return c.toUpperCase(); }), auto: true, duration: wmTime(total), avoid: avoid,
    why: "Собрана по упражнениям этой тренировки" + (about.length ? ": " + about.join(", ") : "") + ". Поменяются упражнения - поменяется и разминка.",
    blocks: blocks.map(function (b) { return { title: b.title, time: wmTime(b.min), items: b.items }; }),
  };
}
function wmCount(wu) { return wu.blocks.reduce(function (n, b) { return n + b.items.length; }, 0); }
// Ключ отметки. У собранной разминки - по названию: состав меняется, и номер пункта указал бы на чужой
function wmKey(day, wu, bi, ii) { return wu.auto ? day + "_" + wu.blocks[bi].items[ii].name : day + "_" + bi + "_" + ii; }

// ---- Интерфейс ----
// Строка в конструкторе: разминка есть и из чего она. Нажатие раскрывает список. wu - wmBuild()
function WmPreview(props) {
  const [open, setOpen] = useState(false);
  const wu = props.wu, n = wmCount(wu);
  return (
    <div style={{ marginBottom: 20 }}>
      <div style={{ fontSize: 11, letterSpacing: 1, color: "var(--tx-888)", marginBottom: 8 }}>РАЗМИНКА</div>
      <div style={{ background: "var(--bg-0f0f12)", border: "1px solid var(--bd-1a1a22)", borderRadius: 10, overflow: "hidden" }}>
        <button onClick={() => setOpen(!open)} aria-expanded={open}
          style={{ width: "100%", minHeight: 56, display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit", textAlign: "left" }}>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: "var(--tx-fff)" }}>Соберётся сама: {n} {plural(n, "пункт", "пункта", "пунктов")}, {wu.duration}</span>
            {wu.sub && <span style={{ display: "block", fontSize: 12, color: "var(--tx-888)", lineHeight: 1.45, marginTop: 3 }}>{wu.sub}</span>}
          </span>
          <span style={{ color: "var(--tx-888)", flexShrink: 0 }}><LineIcon name={open ? "up" : "down"} size={20} /></span>
        </button>
        <MvOpen open={open}>
          <div style={{ padding: "0 14px 12px" }}>
            {wu.blocks.map(b => (
              <div key={b.title} style={{ borderTop: "1px solid var(--bd-1a1a22)", padding: "10px 0 6px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 12, fontWeight: 700, color: "var(--tx-ccc)", marginBottom: 4 }}><span>{b.title}</span><span style={{ fontSize: 11, fontWeight: 400, color: "var(--tx-888)", flexShrink: 0 }}>{b.time}</span></div>
                {b.items.map(i => <div key={i.name} style={{ fontSize: 12, lineHeight: 1.5, color: "var(--tx-999)", padding: "2px 0" }}>{i.name}</div>)}
              </div>
            ))}
            <div style={{ fontSize: 12, lineHeight: 1.5, color: "var(--tx-888)", borderTop: "1px solid var(--bd-1a1a22)", paddingTop: 10 }}>Отмечать и смотреть технику - на вкладке "Разминка".</div>
          </div>
        </MvOpen>
      </div>
    </div>
  );
}
