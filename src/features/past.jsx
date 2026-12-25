// ==== ПРОШЛЫЕ ВЕСА ИЗ ДРУГОЙ ТРЕНИРОВКИ (обе версии) ====
// Упражнение поставили заменой, добавили на лету или собрали из него свою тренировку: в этом дне его ещё не было,
// а в другом было. Раньше в таком случае вес приходилось вписывать заново. Теперь он берётся из последней записи
// журнала, где это упражнение есть. Вызывают getPastExSets (App) и reps.jsx.
// Прошлый раз в ЭТОМ дне всегда важнее, даже если в другом дне упражнение делали позже.
// Интерфейса здесь нет; lvFind и lvKeyOf - src/features/liveedit.jsx.

// Последнее по дате выполнение упражнения среди записей: { date, sets: [{ w, r }] } (только отмеченные подходы с весом
// или, если отягощения нет (rxNoWeight), с повторами; w "" - свой вес, r есть не всегда), mode - единица веса гантелей в записи } или null. skipDate - сегодня, skipTs - запись, которую сейчас дополняют
function pwLast(entries, exId, skipDate, skipTs) {
  let best = null;
  (entries || []).forEach(function (e) {
    if (!e || e.date === skipDate || (skipTs && e.ts === skipTs)) return;
    let d = null;
    (e.detail || []).forEach(function (x) { if (x && x.id === exId) d = x; });
    if (!d) return;
    const sets = (d.sets || []).filter(function (s) { return s && s.done && (s.w || (s.r && rxNoWeight(d.name))); }).map(function (s) { return { w: s.w ? String(s.w) : "", r: s.r }; });
    if (!sets.length) return;
    if (!best || String(e.date) > String(best.date)) best = { date: e.date, sets: sets, mode: /гантел/i.test(String(d.name || "")) ? e.dbMode : "" };
  });
  return best;
}

// То же по журналу ВСЕХ тренировок: { date, sets, workout } или null. Сравнивается id, а затем название: у фулбади
// свои id тех же упражнений. Ответ помнится, пока журнал тот же объект (App меняет его только копией): экран спрашивает
// вес на каждый подход при каждом нажатии, а журнал - это сотни записей
let pwMemo = { history: null, found: {} };
function pwOther(history, exId, skipDate, skipTs) {
  if (pwMemo.history !== history) pwMemo = { history: history, found: {} };
  const key = exId + "|" + skipDate + "|" + (skipTs || "");
  if (pwMemo.found[key] === undefined) pwMemo.found[key] = pwSearch(history, exId, skipDate, skipTs);
  return pwMemo.found[key];
}
function pwSearch(history, exId, skipDate, skipTs) {
  const rec = lvFind(exId);
  const name = rec ? lvKeyOf(rec.name) : "";
  let best = null;
  Object.keys(history || {}).forEach(function (day) {
    (history[day] || []).forEach(function (e) {
      (e && e.detail || []).forEach(function (d) {
        if (!d || (d.id !== exId && !(name && lvKeyOf(d.name) === name))) return;
        const p = pwLast([e], d.id, skipDate, skipTs);
        if (p && (!best || String(p.date) > String(best.date))) best = { date: p.date, sets: p.sets, workout: day, mode: p.mode };
      });
    });
  });
  return best;
}
