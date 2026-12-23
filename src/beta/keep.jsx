// ==== СОХРАННОСТЬ ЗАПИСЕЙ (тестовая версия) ====
// Три случая, когда журнал терял сделанное:
//   1. "Дополнить" собирало список упражнений заново по нынешнему плану дня: у записи с заменой, лишним подходом или
//      старым составом программы подходы, которым не нашлось места, при сохранении пропадали. Теперь на время правки
//      тренировка состоит ровно из того, что было в записи (resuming.list);
//   2. вторая такая же тренировка за день (и автосохранение при сворачивании) записывалась ПОВЕРХ первой. Теперь
//      заменяется только автосохранённая запись, а сохранённая вручную остаётся, новая встаёт рядом;
//   3. правка записи "протекала" на другой день: начали дополнять тягу, перешли на ноги, завершили - и ноги
//      ложились в запись тяги. Теперь правка действует только для своей тренировки (kpRes).
// Отмена возвращает и запись (автосохранение могло её уже изменить), и сегодняшнюю тренировку, если она шла.
// Интерфейса здесь нет; функции lv* - src/features/liveedit.jsx. Данные: resuming = { ts, date, workout, name, key,
// snap (снимок тренировки до правки), orig (запись до правки), list (упражнения записи), own }.
// own - продолжается сегодняшняя автосохранённая тренировка: её подходы и так на экране, список не подменяется.

// Правка, которая относится к тренировке с этим ключом, или null
function kpRes(data, key) {
  return data.resuming && data.resuming.key === key ? data.resuming : null;
}
// Правка, начатая сегодня: вчерашняя брошенная уже ни к чему не относится
function kpLive(data, today) {
  return data.resuming && String(data.resuming.key || "").slice(0, 10) === today ? data.resuming : null;
}

// Какую запись дня заменить при сохранении: только сегодняшнюю автосохранённую; -1 - добавить новую
function kpIndex(list, today) {
  let at = -1;
  (list || []).forEach(function (e, i) { if (at < 0 && e && e.date === today && e.src === "auto") at = i; });
  return at;
}

// Что автосохранение во время правки не меняет: завершённая вручную запись остаётся завершённой (иначе брошенная
// правка подписала бы её "Не закончена"), единица гантелей - та, с которой запись сделана
function kpMark(old, entry) {
  return { src: old.src || "manual", dbMode: old.dbMode || entry.dbMode };
}

// Упражнения записи списком для экрана тренировки
function kpList(entry) {
  const seen = {};
  return (entry.detail || []).filter(function (d) { if (!d || !d.id || seen[d.id]) return false; seen[d.id] = true; return true; }).map(function (d) {
    const p = lvFind(d.id) || {};
    return { id: d.id, name: d.name || p.name || "Упражнение", sets: Math.max(1, (d.sets || []).length), reps: d.reps || p.reps || "8-12", rest: p.rest || "2 мин",
      steps: p.steps || [], warn: !!p.warn, danger: p.danger || "", _added: !!d.added };
  });
}

function kpHasDone(sess) {
  return Object.keys(sess || {}).some(function (ex) { return Object.keys(sess[ex] || {}).some(function (i) { return sess[ex][i] && sess[ex][i].done; }); });
}

// Начать правку записи
function kpResume(data, entry, today) {
  const base = data.resuming ? (kpLive(data, today) ? kpCancel(data) : Object.assign({}, data, { resuming: null })) : data;
  const key = today + "_" + entry.workout;
  const mark = { ts: entry.ts, date: entry.date, workout: entry.workout, name: entry.name, key: key, snap: lvSnapshot(base, key), orig: lvClone(entry) };
  if (entry.date === today && entry.src === "auto" && kpHasDone(lvGet(base, "sessions", key, null))) {
    return Object.assign({}, base, { resuming: Object.assign(mark, { own: true }) });
  }
  const list = kpList(entry);
  const sess = {}, sets = {}, swaps = {};
  (entry.detail || []).forEach(function (d) {
    if (!d || !d.id || sess[d.id]) return;
    sess[d.id] = {};
    (d.sets || []).forEach(function (s, i) { sess[d.id][i] = rxRestore(s); });
    sets[d.id] = Math.max(1, (d.sets || []).length);
    if (!d.added) swaps[d.id] = d.id;          // "сегодня исходное": запомненная замена дня к старой записи не относится
  });
  let out = lvPut(base, "sessions", key, sess);
  out = lvPut(out, "customSets", key, sets);
  out = lvPut(out, "swaps", key, swaps);
  ["skipped", "addedEx", "order"].forEach(function (b) { out = lvPut(out, b, key, null); });
  return Object.assign({}, out, { resuming: Object.assign(mark, { list: list }) });
}

// Отменить правку: запись и сегодняшняя тренировка - как были
function kpCancel(data) {
  const r = data.resuming;
  if (!r) return data;
  let out = data;
  if (r.snap) out = lvRestore(out, r.snap);
  else if (r.key) out = lvPut(lvPut(out, "sessions", r.key, r.snapSession || null), "addedEx", r.key, r.snapAdded || null);   // правка начата в прежней версии
  if (r.orig && !r.own) {
    const list = lvGet(out, "history", r.workout, []);
    if (list.some(function (e) { return e.ts === r.ts; })) out = lvPut(out, "history", r.workout, list.map(function (e) { return e.ts === r.ts ? lvClone(r.orig) : e; }));
  }
  return Object.assign({}, out, { resuming: null });
}

// После сохранения (next - данные с готовым журналом и без сессии key): вернуть сегодняшнюю тренировку, отложенную на
// время правки; правку другой тренировки не трогать
function kpClose(prev, next, key) {
  const r = kpRes(prev, key);
  if (!r) return Object.assign({}, next, { resuming: prev.resuming || null });
  if (r.own || !r.snap) return Object.assign({}, next, { resuming: null });
  const plan = lvGet(next, "planSwaps", r.workout, null);
  return Object.assign({}, lvRestore(next, Object.assign({}, r.snap, { plan: plan })), { resuming: null });
}

// ---- Интерфейс ----
// нет: кнопки "Дополнить" и "Отменить" стоят на экранах session.jsx и log.jsx
