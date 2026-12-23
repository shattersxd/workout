// ==== ПЛАН, НАСТРОЙКИ, РАЗМИНКА (тестовая версия) ====
// Экраны, которые раньше были общими с основной версией и только перекрашивались:
//   - "Мой план": тренировка на день недели выбирается из списка (раньше кнопка "<>" перебирала все по кругу),
//     состав программы виден до того, как её открыть, удаление своей тренировки спрашивает подтверждение;
//   - конструктор своей тренировки: подходы и отдых кнопками, выбор упражнений - отдельным окном с группами мышц,
//     выход без сохранения переспрашивает;
//   - "Добавить упражнение" - то же окно выбора;
//   - "Настройки": выключатели вместо пар кнопок; здесь же включаются уведомления (кнопка для них была только в
//     прежней карточке отдыха, которой в тестовой версии нет);
//   - "Разминка": смена дня не переключает идущую тренировку, сделанное можно отмечать.
// Состояние конструктора и расписание по-прежнему в App (объект x, см. nx), здесь только экраны.
// Тексты без "ты" и "вы". Всё, что тесты исполняют, лежит выше разделителя "Интерфейс" (его строка ниже).

const NX_REST = ["45 сек", "60 сек", "90 сек", "2 мин", "3 мин", "4 мин", "5 мин"];
const NX_COLORS = ["#ff6b35", "#00d4aa", "#c084fc", "#4488ff", "#f7c948", "#ff4d88", "#44ddaa", "#ff8844"];
const NX_PICK_MAX = 60;          // строк в окне выбора сразу: весь пул (210) на телефоне рисуется с задержкой

// Новая копия data: на день недели dow (0 - понедельник) стоит тренировка key (null - отдых)
function nxSetDay(data, dow, key) {
  const s = nxSchedule(data).slice();
  while (s.length < 7) s.push(null);
  s[dow] = key;
  return Object.assign({}, data, { schedule: s });
}

// "8 упражнений, 28 подходов"
function nxVolume(list) {
  const n = (list || []).reduce(function (a, e) { return a + (parseInt(e.sets, 10) || 0); }, 0);
  return nxCount((list || []).length, "упражнение", "упражнения", "упражнений") + ", " + nxSets(n);
}

// Соседний отдых: dir -1 короче, 1 дольше. Стоящий сейчас может быть не из списка ("2-3 мин") - ищем по секундам
// (nxRestSec, home.jsx); дальше края списка - то же значение
function nxRestStep(cur, dir) {
  const now = nxRestSec(cur);
  const rest = NX_REST.filter(function (r) { return dir > 0 ? nxRestSec(r) > now : nxRestSec(r) < now; });
  return rest.length ? (dir > 0 ? rest[0] : rest[rest.length - 1]) : cur;
}

// Окно выбора: { groups - группы пула по порядку, rows - что показать }. Слова запроса ищутся по отдельности в
// названии и группе, ё = е
function nxPickRows(pool, q, group) {
  const groups = [];
  (pool || []).forEach(function (e) { const g = e._group || "Другое"; if (groups.indexOf(g) < 0) groups.push(g); });
  const words = lvNorm(q).split(/\s+/).filter(Boolean);
  const rows = (pool || []).filter(function (e) {
    if (words.length) { const hay = lvNorm(e.name) + " " + lvNorm(e._group); return words.every(function (w) { return hay.indexOf(w) >= 0; }); }
    return !group || (e._group || "Другое") === group;
  });
  return { groups: groups, rows: rows };
}

// Что с уведомлениями: "none" - не поддерживаются (на iPhone - если приложение открыто не с экрана "Домой"),
// "on", "ask" - ещё не спрашивали, "off" - запрещены в настройках телефона
function nxNotifyState(win) {
  if (!win || !("Notification" in win)) return "none";
  const p = win.Notification.permission;
  return p === "granted" ? "on" : p === "denied" ? "off" : "ask";
}

// ---- Интерфейс ----
function NxSwatch(props) { return <span aria-hidden="true" style={{ width: 12, height: 34, borderRadius: 4, background: props.color, flexShrink: 0 }} />; }

function NxPlan(props) {
  const x = props.x, data = x.data;
  const [dow, setDow] = useState(-1);          // для какого дня недели открыт выбор
  const [show, setShow] = useState(null);      // состав какой тренировки открыт
  const [sure, setSure] = useState(false);
  const sched = nxSchedule(data);
  const now = nxDow(nxDn(todayKey()));
  const own = Object.keys(data.customWorkouts || {});
  const keys = x.allDays();
  const row = k => (
    <button key={k} className="nx-row" onClick={() => { setSure(false); setShow(k); }}>
      <NxSwatch color={x.colorOf(k)} />
      <span className="nx-grow"><span style={{ display: "block" }}>{x.nameOf(k)}</span><span className="nx-xs">{nxVolume(x.planOf(k))}</span></span>
      <span className="nx-xs" style={{ display: "flex" }}><NxIcon name="right" size={18} /></span>
    </button>
  );
  return (
    <div className="nx" style={{ paddingTop: 4 }}>
      <div className="nx-list">
        {NX_WEEKDAYS.map((d, i) => (
          <button key={d} className="nx-row" onClick={() => setDow(i)} aria-label={d + ": " + (sched[i] ? x.nameOf(sched[i]) : "отдых") + ". Изменить"}>
            <span style={{ width: 116, flexShrink: 0, color: i === now ? "var(--nx-t1)" : "var(--nx-t2)", fontWeight: i === now ? 700 : 400 }}>{d}</span>
            {sched[i] && <NxSwatch color={x.colorOf(sched[i])} />}
            <span className="nx-grow nx-cut" style={{ color: sched[i] ? "var(--nx-t1)" : "var(--nx-t3)", fontWeight: sched[i] ? 600 : 400 }}>{sched[i] ? x.nameOf(sched[i]) : "Отдых"}</span>
            <span className="nx-xs" style={{ display: "flex" }}><NxIcon name="down" size={18} /></span>
          </button>
        ))}
      </div>

      {own.length > 0 && <div className="nx-h2">Свои тренировки</div>}
      {own.length > 0 && <div className="nx-list">{own.map(row)}</div>}
      <button className="nx-btn" style={{ marginTop: own.length ? 10 : 28 }} onClick={() => x.builder.open(null)}><NxIcon name="plus" size={20} />Новая тренировка</button>
      <div className="nx-h2">Готовые программы</div>
      <div className="nx-list">{keys.filter(k => own.indexOf(k) < 0).map(row)}</div>

      {dow >= 0 && (
        <NxSheet title={NX_WEEKDAYS[dow]} onClose={() => setDow(-1)}>
          <div className="nx-list" style={{ background: "var(--nx-2)" }}>
            {[null].concat(own, keys.filter(k => own.indexOf(k) < 0)).map(k => {
              const on = (sched[dow] || null) === k;
              return (
                <button key={k || "rest"} className="nx-row" aria-pressed={on} onClick={() => { const d = dow; x.setData(prev => nxSetDay(prev, d, k)); setDow(-1); }}>
                  <NxSwatch color={k ? x.colorOf(k) : "var(--nx-3)"} />
                  <span className="nx-grow" style={{ fontWeight: on ? 700 : 400 }}>{k ? x.nameOf(k) : "Отдых"}</span>
                  {on && <NxIcon name="check" size={20} />}
                </button>
              );
            })}
          </div>
        </NxSheet>
      )}

      {show && (
        <NxSheet title={x.nameOf(show)} onClose={() => setShow(null)}>
          <div className="nx-s" style={{ marginBottom: 10 }}>{nxVolume(x.planOf(show))}, около {nxMinutes(data.history, show, x.planOf(show).map(e => ({ n: e.sets, rest: e.rest })))} мин</div>
          <div style={{ marginBottom: 16 }}>
            {x.planOf(show).map((e, i) => (
              <div key={e.id} style={{ display: "flex", gap: 12, padding: "8px 0", borderTop: i ? "1px solid var(--nx-3)" : 0, fontSize: 15 }}>
                <span className="nx-grow">{e.name}</span><span className="nx-num" style={{ color: "var(--nx-t2)", whiteSpace: "nowrap" }}>{e.sets} x {e.reps}</span>
              </div>
            ))}
          </div>
          <button className="nx-btn nx-btn-main" style={{ "--c": x.colorOf(show) }} onClick={() => x.startDay(show)}>Открыть тренировку</button>
          <button className="nx-btn" style={{ marginTop: 8 }} onClick={() => { const k = show; setShow(null); if (own.indexOf(k) >= 0) x.builder.open(k); else x.fork(k); }}>{own.indexOf(show) >= 0 ? "Изменить" : "Сделать свою на основе этой"}</button>
          {own.indexOf(show) >= 0 && (
            <button className="nx-btn" style={{ marginTop: 8, background: "none", color: "var(--nx-bad)" }} onClick={() => { if (!sure) { setSure(true); return; } const k = show; setShow(null); x.dropDay(k); }}>{sure ? "Точно удалить? Вернуть будет нельзя" : "Удалить"}</button>
          )}
        </NxSheet>
      )}
    </div>
  );
}

// Конструктор: поверх вкладок, выход - стрелкой
function NxBuilder(props) {
  const x = props.x, b = x.builder;
  const [open, setOpen] = useState(null);      // id упражнения, у которого раскрыта настройка
  const [pick, setPick] = useState(false);
  const [leave, setLeave] = useState(false);
  const start = useRef(null);
  const snap = JSON.stringify([b.name, b.color, b.list.map(e => [e.id, e.sets, e.reps, e.rest])]);
  if (start.current === null) start.current = snap;
  const can = b.name.trim() !== "" && b.list.length > 0;
  const back = () => { if (snap !== start.current) setLeave(true); else b.close(); };
  const minus = e => b.update(e.id, "sets", Math.max(1, (parseInt(e.sets, 10) || 1) - 1));
  const plus = e => b.update(e.id, "sets", Math.min(10, (parseInt(e.sets, 10) || 1) + 1));
  const step = { width: 48, height: 44, border: 0, borderRadius: 10, background: "var(--nx-2)", color: "var(--nx-t1)", display: "flex", alignItems: "center", justifyContent: "center", padding: 0 };
  return (
    <div className="nx nx-full" role="dialog" aria-modal="true" aria-label={b.id ? "Изменить тренировку" : "Новая тренировка"} style={{ "--c": b.color, paddingTop: "env(safe-area-inset-top)" }}>
      <div className="nx-full-in">
        <div className="nx-full-top"><NxBack title={b.id ? "Изменить тренировку" : "Новая тренировка"} onBack={back} /></div>
        <input className="nx-input" value={b.name} maxLength={40} onChange={e => b.setName(e.target.value)} placeholder="Название" aria-label="Название тренировки" />
        <div role="group" aria-label="Цвет" style={{ display: "flex", justifyContent: "space-between", margin: "10px -6px 0" }}>
          {NX_COLORS.map((c, i) => (
            <button key={c} onClick={() => b.setColor(c)} aria-pressed={b.color === c} aria-label={"Цвет " + (i + 1)} style={{ flex: 1, height: 44, border: 0, background: "none", padding: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <span style={{ width: 28, height: 28, borderRadius: "50%", background: c, boxShadow: b.color === c ? "0 0 0 3px var(--nx-bg), 0 0 0 5px " + c : "none" }} />
            </button>
          ))}
        </div>

        <div className="nx-h2" style={{ marginTop: 22 }}>{b.list.length ? nxVolume(b.list) : "Упражнения"}</div>
        {b.list.length > 0 && (
          <div className="nx-list">
            {b.list.map((e, i) => (
              <div key={e.id} className="nx-group">
                <button className="nx-row" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>
                  <span className="nx-no nx-num">{i + 1}</span>
                  <span className="nx-grow"><span style={{ display: "block" }}>{e.name}</span><span className="nx-xs">{nxSets(parseInt(e.sets, 10) || 1)} по {e.reps}, отдых {e.rest}</span></span>
                  <span className="nx-xs" style={{ display: "flex" }}><NxIcon name={open === e.id ? "up" : "down"} size={18} /></span>
                </button>
                {open === e.id && (
                  <div style={{ padding: "0 14px 14px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span className="nx-grow nx-s">Подходов</span>
                      <button style={step} onClick={() => minus(e)} aria-label="Меньше подходов"><NxIcon name="minus" size={20} /></button>
                      <span className="nx-num" style={{ width: 74, textAlign: "center", fontSize: 16, fontWeight: 700 }}>{e.sets}</span>
                      <button style={step} onClick={() => plus(e)} aria-label="Больше подходов"><NxIcon name="plus" size={20} /></button>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
                      <span className="nx-grow nx-s">Повторы</span>
                      <input className="nx-cell nx-num" value={e.reps} maxLength={14} aria-label="Повторы" onChange={v => b.update(e.id, "reps", v.target.value)} onBlur={v => { if (!v.target.value.trim()) b.update(e.id, "reps", "8-12"); }} style={{ width: 186 }} />
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
                      <span className="nx-grow nx-s">Отдых</span>
                      <button style={step} onClick={() => b.update(e.id, "rest", nxRestStep(e.rest, -1))} aria-label="Отдых короче"><NxIcon name="minus" size={20} /></button>
                      <span className="nx-num" style={{ width: 74, textAlign: "center", fontSize: 16, fontWeight: 700 }}>{e.rest}</span>
                      <button style={step} onClick={() => b.update(e.id, "rest", nxRestStep(e.rest, 1))} aria-label="Отдых дольше"><NxIcon name="plus" size={20} /></button>
                    </div>
                    <div style={{ display: "flex", gap: 18, marginTop: 8 }}>
                      {i > 0 && <button className="nx-link" onClick={() => b.move(i, -1)}><NxIcon name="up" size={18} />Выше</button>}
                      {i < b.list.length - 1 && <button className="nx-link" onClick={() => b.move(i, 1)}><NxIcon name="down" size={18} />Ниже</button>}
                      <button className="nx-link" style={{ color: "var(--nx-bad)" }} onClick={() => { setOpen(null); b.toggle(e); }}><NxIcon name="trash" size={18} />Убрать</button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        <button className="nx-btn" style={{ marginTop: 10 }} onClick={() => setPick(true)}><NxIcon name="plus" size={20} />Добавить упражнения</button>
      </div>
      <div className="nx-foot">
        <button className={"nx-btn " + (can ? "nx-btn-main" : "nx-btn-off")} style={{ maxWidth: 520, margin: "0 auto" }} disabled={!can} onClick={() => b.save(b.id)}>{can ? "Сохранить тренировку" : b.list.length ? "Нужно название" : "Нужно хотя бы одно упражнение"}</button>
      </div>
      {pick && <NxPicker title="Упражнения" pool={x.pool()} many={true} count={b.list.length} stateOf={e => (nxSame(b.list, e) ? "on" : "")} onPick={e => b.toggle(nxSame(b.list, e) || e)} onClose={() => setPick(false)} />}
      {leave && (
        <NxSheet title="Закрыть без сохранения?" onClose={() => setLeave(false)}>
          <div className="nx-s" style={{ marginBottom: 14 }}>Изменения в этой тренировке пропадут.</div>
          <button className="nx-btn" onClick={() => setLeave(false)}>Остаться</button>
          <button className="nx-btn" style={{ marginTop: 8, background: "none", color: "var(--nx-bad)" }} onClick={b.close}>Закрыть</button>
        </NxSheet>
      )}
    </div>
  );
}

// То же упражнение в списке: по id или по названию (в пуле бывают копии под разными id)
function nxSame(list, e) { return list.filter(o => o.id === e.id || lvKeyOf(o.name) === lvKeyOf(e.name))[0] || null; }

// Окно выбора упражнений. stateOf(e): "on" - выбрано, "busy" - уже в тренировке (нажать нельзя), "" - свободно
function NxPicker(props) {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("");
  const [all, setAll] = useState(false);
  const pool = lvUnique(props.pool);
  const res = nxPickRows(pool, q, group);
  const rows = all ? res.rows : res.rows.slice(0, NX_PICK_MAX);
  return (
    <div className="nx nx-full" role="dialog" aria-modal="true" aria-label={props.title} style={{ zIndex: 220, paddingTop: "env(safe-area-inset-top)" }}>
      <div className="nx-full-in">
        <div className="nx-full-top">
          <NxBack title={props.title} onBack={props.onClose} />
          <input className="nx-input" type="search" value={q} onChange={e => { setQ(e.target.value); setAll(false); }} placeholder="Название или мышца" aria-label="Найти упражнение" />
          {!q.trim() && (
            <div className="nx-chips" style={{ marginTop: 10 }}>
              {[""].concat(res.groups).map(g => <button key={g || "all"} className="nx-chip" aria-pressed={group === g} onClick={() => { setGroup(g); setAll(false); }}>{g ? NX_GROUP_NAMES[g] || g : "Все"}</button>)}
            </div>
          )}
        </div>
        {rows.length === 0 && <div className="nx-s" style={{ padding: "28px 0", textAlign: "center" }}>Такого упражнения нет</div>}
        {rows.length > 0 && (
          <div className="nx-list">
            {rows.map(e => {
              const st = props.stateOf(e);
              return (
                <button key={e.id} className="nx-row" disabled={st === "busy"} aria-pressed={st === "on"} style={st === "busy" ? { opacity: 0.45 } : undefined} onClick={() => props.onPick(e)}>
                  <span className="nx-grow"><span style={{ display: "block" }}>{e.name}</span><span className="nx-xs">{st === "busy" ? "Уже в тренировке" : (NX_GROUP_NAMES[e._group] || e._group) + ", " + e.sets + " x " + e.reps}</span></span>
                  {st !== "busy" && <span className="nx-no" style={st === "on" ? { background: "var(--nx-t1)", color: "#000" } : undefined}><NxIcon name={st === "on" ? "check" : "plus"} size={18} w={st === "on" ? 3 : 2} /></span>}
                </button>
              );
            })}
          </div>
        )}
        {rows.length < res.rows.length && <button className="nx-btn" style={{ marginTop: 10 }} onClick={() => setAll(true)}>Показать все: {res.rows.length}</button>}
      </div>
      {props.many && <div className="nx-foot"><button className="nx-btn" style={{ maxWidth: 520, margin: "0 auto" }} onClick={props.onClose}>{props.count ? "Готово, выбрано " + props.count : "Готово"}</button></div>}
    </div>
  );
}
const NX_GROUP_NAMES = { "ЗПБ": "Бёдра сзади" };

// "Добавить упражнение" на экране тренировки
function NxAdd(props) {
  const x = props.x;
  const busy = lvBusy(x.data, x.sessionKey, x.baseOf(x.activeDay));
  return <NxPicker title="Добавить упражнение" pool={x.pool()} stateOf={e => (lvIsBusy(busy, e) ? "busy" : "")} onPick={e => { props.onPick(e); props.onClose(); }} onClose={props.onClose} />;
}

function NxSettings(props) {
  const x = props.x, data = x.data;
  const [sound, setSound] = useState(uxSoundOn);
  const file = useRef(null);
  const awake = typeof navigator !== "undefined" && !!navigator.wakeLock;
  const note = nxNotifyState(typeof window === "undefined" ? null : window);
  const mode = data.dbMode || "single";
  const age = data.lastBackup ? "Последняя копия " + nxAgo(data.lastBackup, todayKey()) : "Копии ещё нет";
  return (
    <div className="nx" style={{ paddingTop: 4 }}>
      <div className="nx-h2" style={{ marginTop: 6 }}>Во время тренировки</div>
      <div className="nx-list">
        {awake
          ? <NxSwitch title="Не гасить экран" sub="На тренировке и разминке. Заряд уходит быстрее" on={data.keepAwake !== false} onChange={v => x.setData(prev => Object.assign({}, prev, { keepAwake: v }))} />
          : <div className="nx-row"><span className="nx-grow">Не гасить экран<span className="nx-xs" style={{ display: "block", marginTop: 2 }}>Нужен iOS 16.4 или новее</span></span></div>}
        <NxSwitch title="Звук" sub="Конец отдыха и новый рекорд. Не слышен в беззвучном режиме" on={sound} onChange={v => { uxSoundSet(v); setSound(v); if (v) uxPlay("done", true); }} />
        {note === "ask"
          ? <button className="nx-row" onClick={x.askNotify}><span className="nx-grow">Уведомление о конце отдыха<span className="nx-xs" style={{ display: "block", marginTop: 2 }}>Телефон спросит разрешение</span></span><span className="nx-s" style={{ color: "var(--nx-t1)", fontWeight: 600 }}>Включить</span></button>
          : <div className="nx-row"><span className="nx-grow">Уведомление о конце отдыха<span className="nx-xs" style={{ display: "block", marginTop: 2 }}>{note === "on" ? "Приходит, пока приложение не уснуло: при заблокированном экране iPhone его останавливает" : note === "off" ? "Запрещено. Включается в настройках телефона, в разделе уведомлений" : "Доступно, если приложение открыто со значка на экране телефона"}</span></span>{note === "on" && <span className="nx-s">Включено</span>}</div>}
      </div>

      <div className="nx-h2">Вес гантелей</div>
      <div className="nx-seg">
        {[["single", "За одну"], ["total", "За пару"]].map(m => <button key={m[0]} aria-pressed={mode === m[0]} onClick={() => x.setData(prev => Object.assign({}, prev, { dbMode: m[0] }))}>{m[1]}</button>)}
      </div>
      <div className="nx-xs" style={{ marginTop: 8 }}>Меняется подпись у веса: {mode === "single" ? "кг/шт" : "кг общ"}. Числа остаются такими, как записаны.</div>

      <div className="nx-h2">Резервная копия</div>
      <div className="nx-box">
        <div style={{ fontWeight: 600 }}>{age}</div>
        <div className="nx-s" style={{ marginTop: 3 }}>История хранится только на этом телефоне. Загрузка копии добавляет недостающие тренировки и ничего не стирает.</div>
        <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
          <button className="nx-btn" onClick={x.exportBackup}>Сохранить</button>
          <button className="nx-btn" onClick={() => file.current && file.current.click()}>Загрузить</button>
        </div>
        <input ref={file} type="file" accept="application/json,.json" style={{ display: "none" }} onChange={e => { x.importBackup(e.target.files && e.target.files[0]); e.target.value = ""; }} />
      </div>
      <div className="nx-xs" style={{ marginTop: 24, textAlign: "center" }}>Тестовая версия всегда тёмная{typeof window !== "undefined" && window.APP_BUILD ? ". Сборка " + window.APP_BUILD : ""}</div>
    </div>
  );
}

function NxWarmup(props) {
  const x = props.x;
  const days = Object.keys(WARMUP).filter(k => PROGRAM[k]);
  const [day, setDay] = useState(days.indexOf(x.activeDay) >= 0 ? x.activeDay : days[0]);
  const [open, setOpen] = useState("");
  const [did, setDid] = useState({});
  const wu = WARMUP[day];
  let n = 0, total = 0;
  wu.blocks.forEach((b, bi) => b.items.forEach((_, i) => { total++; if (did[day + bi + "_" + i]) n++; }));
  return (
    <div className="nx" style={{ "--c": x.colorOf(day), paddingTop: 4 }}>
      <div className="nx-chips">{days.map(k => <button key={k} className="nx-chip" aria-pressed={k === day} onClick={() => { setDay(k); setOpen(""); }}>{x.nameOf(k)}</button>)}</div>
      <div className="nx-s" style={{ marginTop: 14 }}>{wu.duration}. {wu.why}</div>
      {wu.blocks.map((b, bi) => (
        <div key={day + bi}>
          <div className="nx-h2" style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}><span>{b.title}</span><span className="nx-xs" style={{ fontWeight: 400, whiteSpace: "nowrap", letterSpacing: 0 }}>{b.time}</span></div>
          <div className="nx-list">
            {b.items.map((it, i) => {
              const id = day + bi + "_" + i, on = !!did[id], full = open === id;
              return (
                <div key={id} className="nx-group">
                  <div style={{ display: "flex", alignItems: "flex-start" }}>
                    <button className="nx-ic" style={{ margin: "7px 0 0 6px" }} aria-pressed={on} aria-label={(on ? "Снять отметку: " : "Сделано: ") + it.name} onClick={() => setDid(p => Object.assign({}, p, { [id]: !on }))}>
                      <span className={"nx-no" + (on ? " nx-no-done" : "")} style={{ width: 26, height: 26 }}>{on && <NxIcon name="check" size={16} w={3} />}</span>
                    </button>
                    <button className="nx-row nx-grow" style={{ paddingLeft: 4 }} aria-expanded={full} onClick={() => setOpen(full ? "" : id)}>
                      <span className="nx-grow" style={{ color: on ? "var(--nx-t3)" : undefined }}><span style={{ display: "block" }}>{it.name}</span><span className="nx-xs">{it.sets}{it.tip && !full ? ". " + it.tip : ""}</span></span>
                      <span className="nx-xs" style={{ display: "flex" }}><NxIcon name={full ? "up" : "down"} size={18} /></span>
                    </button>
                  </div>
                  {full && (
                    <div style={{ padding: "0 14px 14px 54px" }}>
                      {it.tip && <div className="nx-s" style={{ marginBottom: 8 }}>{it.tip}</div>}
                      <ol style={{ margin: 0, padding: "0 0 0 20px" }}>{(it.steps || []).map((s, si) => <li key={si} style={{ fontSize: 15, lineHeight: 1.45, marginBottom: 6 }}>{s}</li>)}</ol>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
      {(wu.avoid || []).length > 0 && (
        <>
          <div className="nx-h2">Чего избегать</div>
          <ul style={{ margin: 0, padding: "0 0 0 20px" }}>{wu.avoid.map((a, i) => <li key={i} className="nx-s" style={{ marginBottom: 6 }}>{a}</li>)}</ul>
        </>
      )}
      <button className={"nx-btn" + (n === total ? " nx-btn-main" : "")} style={{ marginTop: 24 }} onClick={() => x.go("workout")}>{n === total ? "Разминка сделана, к тренировке" : "К тренировке"}</button>
    </div>
  );
}
