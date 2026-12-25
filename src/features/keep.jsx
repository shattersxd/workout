// ==== СОХРАННОСТЬ ЗАПИСЕЙ (обе версии) ====
// Три случая, когда журнал терял сделанное:
//   1. "Дополнить" собирало список упражнений заново по нынешнему плану дня: у записи с заменой, лишним подходом или
//      старым составом программы подходы, которым не нашлось места, при сохранении пропадали. Теперь на время правки
//      тренировка состоит ровно из того, что было в записи (resuming.list);
//   2. вторая такая же тренировка за день (и автосохранение при сворачивании) записывалась ПОВЕРХ первой. Теперь
//      заменяется только автосохранённая запись, а сохранённая вручную остаётся, новая встаёт рядом;
//   3. правка записи "протекала" на другой день: начали дополнять тягу, перешли на ноги, завершили - и ноги
//      ложились в запись тяги. Теперь правка действует только для своей тренировки (kpRes).
// Отмена возвращает и запись (автосохранение могло её уже изменить), и сегодняшнюю тренировку, если она шла.
// Интерфейса здесь нет; функции lv* - src/features/liveedit.jsx. App вызывает kp* напрямую, без typeof: запасного пути
// нет, старый путь и терял подходы. Данные: resuming = { ts, date, workout, name, key,
// snap (снимок тренировки до правки), began (когда начата сегодняшняя тренировка этого дня), orig (запись до правки), list (упражнения записи), own }.
// own - продолжалась сегодняшняя автосохранённая тренировка (прежние версии; теперь она просто открывается, kpToday).

// Правка, которая относится к тренировке с этим ключом, или null
function kpRes(data, key) {
  return data.resuming && data.resuming.key === key ? data.resuming : null;
}
// Правится запись другого дня: та тренировка давно кончилась, отдых и цели на подход ей не нужны. Сегодняшнюю дополняют
// прямо в зале, там всё как обычно
function kpPast(data, key) { const r = kpRes(data, key); return !!r && r.date !== String(key).slice(0, 10); }
// Правка, начатая сегодня: вчерашняя брошенная уже ни к чему не относится (её убирает kpDrop)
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
// правка подписала бы её "Не закончена"), единица гантелей - та, с которой запись сделана, и сколько шла тренировка
function kpMark(old, entry) {
  const out = { src: old.src || "manual", dbMode: old.dbMode || entry.dbMode };
  if (old.dur) out.dur = old.dur;
  return out;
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

// Подход записи -> подход на экране (с повторами - rxRestore, src/features/reps.jsx)
function kpSet(s) {
  return typeof rxRestore === "function" ? rxRestore(s) : { weight: (s && s.w) || "", done: !!(s && s.done) };
}

// Номер последнего сделанного подхода упражнения; 0 - ни одного
function kpLastDone(sets) {
  let n = 0;
  Object.keys(sets || {}).forEach(function (i) { if (sets[i] && sets[i].done) n = Math.max(n, Number(i) + 1); });
  return n;
}

// Старая запись без подробностей: её подходы лежат только в сессии того дня. Список - нынешний план, а сделанное тогда и
// выпавшее из плана с тех пор добавляется: после сохранения сессия удаляется, и всё должно быть уже в записи
function kpBare(base, entry, key) {
  const old = lvGet(base, "sessions", entry.date + "_" + entry.workout, null) || {}, sets = {}, swaps = {}, added = [];
  const plan = (PROGRAM[entry.workout] || lvGet(base, "customWorkouts", entry.workout, null) || {}).exercises || [];
  plan.forEach(function (e) { swaps[e.id] = e.id; });
  Object.keys(old).forEach(function (id) {
    const n = kpLastDone(old[id]), slot = plan.filter(function (e) { return e.id === id; })[0];
    if (!n) return;
    if (slot) { if (slot.sets < n) sets[id] = n; return; }
    sets[id] = n;
    added.push(Object.assign({ name: "Упражнение", reps: "8-12", rest: "2 мин", steps: [], warn: false, danger: "" }, lvFind(id), { id: id, sets: n, _added: true }));
  });
  let out = lvPut(base, "sessions", key, lvClone(old));
  [["customSets", sets], ["swaps", swaps], ["skipped", null], ["started", null], ["order", null], ["addedEx", added.length ? added : null]].forEach(function (p) { out = lvPut(out, p[0], key, p[1]); });
  return out;
}

// Автозапись тренировки, которая идёт сейчас: её не правят, а продолжают
function kpToday(data, entry, today) {
  const key = today + "_" + entry.workout, r = kpRes(data, key);
  return entry.date === today && entry.src === "auto" && !(r && !r.own) && kpHasDone(lvGet(data, "sessions", key, null)) &&
    !!(PROGRAM[entry.workout] || lvGet(data, "customWorkouts", entry.workout, null));
}

// Начать правку записи
function kpResume(data, entry, today) {
  const base = kpLive(data, today) ? kpCancel(data) : kpDrop(data, today);
  const key = today + "_" + entry.workout;
  const mark = { ts: entry.ts, date: entry.date, workout: entry.workout, name: entry.name, key: key, snap: lvSnapshot(base, key), began: lvGet(base, "started", key, null), orig: lvClone(entry) };
  if (kpToday(base, entry, today)) {
    return Object.assign({}, base, { resuming: null });      // это сегодняшняя тренировка: она просто продолжается
  }
  if (!(entry.detail || []).length) {
    let out = kpBare(base, entry, key);
    // самой тренировки уже нет: список - только то, что было сделано, а не чужой план (dayBase)
    if (!PROGRAM[entry.workout] && !lvGet(base, "customWorkouts", entry.workout, null)) {
      mark.list = lvGet(out, "addedEx", key, []).map(function (e) { return Object.assign({}, e, { _added: false }); });
      out = lvPut(out, "addedEx", key, null);
    }
    return Object.assign({}, out, { resuming: mark });
  }
  const list = kpList(entry);
  const sess = {}, sets = {}, swaps = {};
  (entry.detail || []).forEach(function (d) {
    if (!d || !d.id || sess[d.id]) return;
    sess[d.id] = {};
    (d.sets || []).forEach(function (s, i) { sess[d.id][i] = kpSet(s); });
    sets[d.id] = Math.max(1, (d.sets || []).length);
    if (!d.added) swaps[d.id] = d.id;          // "сегодня исходное": запомненная замена дня к старой записи не относится
  });
  let out = lvPut(base, "sessions", key, sess);
  out = lvPut(out, "customSets", key, sets);
  out = lvPut(out, "swaps", key, swaps);
  // добавленные на лету остаются добавленными: их можно убрать; order держит порядок записи
  const added = list.filter(function (e) { return e._added; });
  out = lvPut(out, "skipped", key, null);
  out = lvPut(out, "started", key, null);      // время правки - не время тренировки; прежнее начало - в began
  out = lvPut(out, "addedEx", key, added.length ? added : null);
  out = lvPut(out, "order", key, added.length ? list.map(function (e) { return e.id; }) : null);
  return Object.assign({}, out, { resuming: Object.assign(mark, { list: list.filter(function (e) { return !e._added; }) }) });
}

// Правка, брошенная в прошлый день (приложение закрыли, не завершив и не отменив): запись остаётся такой, какой её
// сохранило автосохранение, а отложенная тренировка того дня возвращается на место. Иначе копия старой записи
// осталась бы в сессиях под вчерашней датой и попала бы в "прошлые веса"
function kpDrop(data, today) {
  const r = data.resuming;
  if (!r || kpLive(data, today)) return data;
  if (r.own) return Object.assign({}, data, { resuming: null });
  const plan = lvGet(data, "planSwaps", r.workout, null);
  return kpCancel(Object.assign({}, data, { resuming: Object.assign({}, r, { orig: null, snap: r.snap ? Object.assign({}, r.snap, { plan: plan }) : null }) }));
}

// Приложение упало посреди тренировки и открыто уже на другой день: сворачивания не было, автосохранения тоже, и сделанное
// осталось только в сессии. То же в тот же день, если вместо неё откроется начатая правка другой записи.
// last - последнее действие ({ day, workout, at }, sila_last): досохраняется только эта тренировка. Удалённую не возвращаем, запись, где сделано не меньше, не трогаем
function kpMissed(data, last, today) {
  if (!last || !last.day || !last.workout || last.day > today || (last.day === today && !data.resuming)) return data;
  const day = last.workout, key = last.day + "_" + day, own = PROGRAM[day] || lvGet(data, "customWorkouts", day, null);
  if (!own || !kpHasDone(lvGet(data, "sessions", key, null)) || (data.resuming && data.resuming.key === key)) return data;
  if ((data.trash || []).some(function (e) { return e && e.date === last.day && e.workout === day; })) return data;
  const list = lvGet(data, "history", day, []), at = kpIndex(list, last.day), base = own.exercises || [];
  const sess = lvGet(data, "sessions", key, {});
  if (at < 0 && list.some(function (e) { return e && e.date === last.day && kpSessIn(sess, e); })) return data;      // уже в журнале; иначе это вторая за день
  let done = 0, total = 0;
  const detail = lvList(data, key, base).map(function (e) { return lvSlot(data, key, base, e.id); }).filter(function (s) { return !s.skipped; }).map(function (s) {
    const own = sess[s.ex.id] || {}, sets = [];
    for (let i = 0; i < s.n; i++) { const d = own[i] || { weight: "", done: false }; sets.push(rxDetail(d)); total++; if (d.done) done++; }
    return { id: s.ex.id, name: s.ex.name, reps: s.ex.reps, sets: sets, added: s.added };
  });
  if (!done || (at >= 0 && (list[at].done || 0) >= done)) return data;
  const entry = { date: last.day, workout: day, name: own.name || day, done: done, total: total, ts: at >= 0 ? list[at].ts : last.at, detail: detail, src: "auto", dbMode: data.dbMode || "single" };
  const next = at >= 0 ? list.map(function (e, i) { return i === at ? entry : e; }) : [entry].concat(list).sort(function (a, b) { return b.ts - a.ts; }).slice(0, HISTORY_LIMIT);
  return lvPut(data, "history", day, next);
}

// Сегодняшнюю по плану тренировку подправили накануне (замена, добавленное, вписанный вес), но не начали: правки
// переезжают на сегодня. Если она стояла и во вчерашнем плане или вчера сделана, правки были для вчера
function kpCarry(data, today) {
  const noon = new Date(today + "T12:00:00"), at = (noon.getDay() + 6) % 7, plan = data.schedule || ["push", null, "pull", null, "legs", null, null], day = plan[at];
  if (!day || plan[(at + 6) % 7] === day) return data;
  noon.setDate(noon.getDate() - 1);
  const p = function (n) { return (n < 10 ? "0" : "") + n; }, was = noon.getFullYear() + "-" + p(noon.getMonth() + 1) + "-" + p(noon.getDate());
  const from = was + "_" + day, to = today + "_" + day;
  const has = function (key) { return LV_PARTS.some(function (b) { const v = lvGet(data, b, key, null); return !!v && Object.keys(v).length > 0; }); };
  if (!has(from) || has(to) || kpHasDone(lvGet(data, "sessions", from, null)) || lvGet(data, "history", day, []).some(function (e) { return e && (e.date === was || e.date === today); })) return data;
  return LV_PARTS.reduce(function (d, b) { return lvPut(lvPut(d, b, to, lvGet(d, b, from, null)), b, from, null); }, data);
}

// Начало сегодняшней тренировки, отложенной на время правки, - на место (began нет у правок, начатых в прежней версии)
function kpBegan(data, r) { return r.own || r.began === undefined ? data : lvPut(data, "started", r.key, r.began); }

// Сегодняшняя неоконченная тренировка: день, где есть сделанные подходы; null - такой нет. Правка старой записи кончилась -
// экран возвращается к ней, а не к пустому дню. Начатая и удалённая своя тренировка не в счёт
function kpGoing(data, today) {
  const keys = Object.keys(data.sessions || {}).filter(function (k) {
    return k.slice(0, 10) === today && kpHasDone(data.sessions[k]) && !!(PROGRAM[k.slice(11)] || lvGet(data, "customWorkouts", k.slice(11), null));
  });
  return keys.length ? keys[keys.length - 1].slice(11) : null;
}

// В какой единице сейчас вес гантелей: у правимой записи - в той, с которой она сделана, иначе из настроек
function kpMode(data, key) {
  const r = kpRes(data, key);
  return (r && !r.own && r.orig && r.orig.dbMode) || data.dbMode || "single";
}

// Сегодняшняя автозапись, которую сделала именно эта тренировка: каждый её сделанный подход на экране трогали. Чужую
// (загружена из копии, вернули из корзины) неполная тренировка заменить не должна
function kpAuto(data, key) {
  const list = lvGet(data, "history", key.slice(11), []), at = kpIndex(list, key.slice(0, 10)), sess = lvGet(data, "sessions", key, null);
  const res = kpRes(data, key);
  if (at < 0 || !sess || (res && !res.own)) return null;      // own - продолжается она же
  const same = (list[at].detail || []).every(function (d) { return (d.sets || []).every(function (s, i) { return !s.done || !!(sess[d.id] && sess[d.id][i]); }); });
  return same ? list[at] : null;
}

// План дня изменили в конструкторе посреди тренировки (was -> now): сделанное не пропадает. Начатое упражнение, которого в
// плане больше нет, остаётся на сегодня добавленным, а подходов не меньше, чем уже отмечено. Одно упражнение - один раз:
// добавленное на сегодня или стоявшее заменой, а теперь вписанное в план, вторую карточку не даёт
function kpReplan(data, key, was, now) {
  const day = key.slice(11), inPlan = function (id) { return now.some(function (x) { return x.id === id; }); };
  const plan = Object.assign({}, lvGet(data, "planSwaps", day, {}));
  const dup = Object.keys(plan).filter(function (slot) { return plan[slot] !== slot && inPlan(plan[slot]); });
  dup.forEach(function (slot) { delete plan[slot]; });
  if (dup.length) data = lvPut(data, "planSwaps", day, Object.keys(plan).length ? plan : null);
  const res = kpRes(data, key);
  if (res && !res.own) {      // на экране старая запись; тренировка отложена в snap, под новый план подгоняется она
    if (!res.snap) return data;
    const held = kpReplan(Object.assign({}, lvRestore(data, res.snap), { resuming: null }), key, was, now);
    return Object.assign({}, data, { resuming: Object.assign({}, res, { snap: lvSnapshot(held, key) }) });
  }
  const swaps = Object.assign({}, lvGet(data, "swaps", key, {})), twice = Object.keys(swaps).filter(function (slot) { return swaps[slot] !== slot && inPlan(swaps[slot]); });
  twice.forEach(function (slot) { delete swaps[slot]; });
  if (twice.length) data = lvPut(data, "swaps", key, Object.keys(swaps).length ? swaps : null);
  const had = lvGet(data, "addedEx", key, []), added = had.filter(function (x) { return !inPlan(x.id); });
  if (added.length !== had.length) data = lvPut(data, "addedEx", key, added.length ? added : null);
  const sess = lvGet(data, "sessions", key, null);
  if (!kpHasDone(sess)) return data;
  const sets = Object.assign({}, lvGet(data, "customSets", key, {})), skip = lvGet(data, "skipped", key, []);
  (was || []).forEach(function (e) {
    const id = lvSwapOf(data, key, e.id, e) || e.id;      // в слоте могла стоять замена
    const n = kpLastDone(sess[id]);
    if (!n || skip.indexOf(e.id) >= 0) return;
    if (!inPlan(e.id) && !inPlan(id) && !added.some(function (x) { return x.id === id; })) {
      added.push(Object.assign({}, id === e.id ? e : lvFind(id) || e, { id: id, sets: n, _added: true }));
      sets[id] = n;
    }
  });
  now.forEach(function (x) {
    const n = kpLastDone(sess[lvSwapOf(data, key, x.id, x) || x.id]);
    if ((sets[x.id] !== undefined ? sets[x.id] : x.sets) < n) sets[x.id] = n;
  });
  return lvPut(lvPut(data, "customSets", key, sets), "addedEx", key, added.length ? added : null);
}

// Есть ли в записи b все сделанные подходы: detail - упражнения другой записи; sess - сессия
function kpHolds(detail, b) {
  return (detail || []).every(function (d) {
    const same = (b.detail || []).filter(function (x) { return x.id === d.id; })[0];
    return (d.sets || []).every(function (s, i) { const t = same && (same.sets || [])[i]; return !s || !s.done || !!(t && t.done && String(t.w || "") === String(s.w || "")); });
  });
}
function kpSessIn(sess, b) {
  return kpHolds(Object.keys(sess || {}).map(function (id) {
    const sets = [];
    Object.keys(sess[id] || {}).forEach(function (i) { const s = sess[id][i]; if (s) sets[Number(i)] = { w: s.weight, done: !!s.done }; });
    return { id: id, sets: sets };
  }), b);
}
// Автозапись (a) и завершённая позже (b) с теми же подходами - одна тренировка
function kpInside(a, b) { return b.src !== "auto" && b.date === a.date && b.ts > a.ts && kpHolds(a.detail, b); }

// Загрузка копии: запись e из файла - более полное сохранение тренировки, которая здесь осталась незаконченной. Тогда её
// автозапись и подходы заменяются (out меняется на месте). Есть здесь хоть один подход, которого в e нет, - ничего не трогаем.
// null - такой тренировки здесь нет, true - заменена, false - здешняя полнее
function kpTake(out, have, day, e, inc) {
  const key = e.date + "_" + day, at = kpIndex(have, e.date), sess = lvGet(out, "sessions", key, null), auto = e.src === "auto";
  if (out.resuming && out.resuming.key === key) return at >= 0 && auto ? false : null;
  if (at < 0 && (!sess || auto)) return null;
  const free = !sess || (kpSessIn(sess, e) && (!auto || !!lvGet(inc, "sessions", key, null)));
  if (auto && !(free && (e.done || 0) > (have[at].done || 0))) return false;
  if (!auto && !(free && (e.detail || []).length && (at < 0 || kpInside(have[at], e)))) return null;
  if (at >= 0) have.splice(at, 1);
  LV_PARTS.concat(["started"]).forEach(function (b) { if (out[b] && out[b][key] !== undefined) delete out[b][key]; });
  return true;
}

// Отменить правку: запись и сегодняшняя тренировка - как были. own - это сама сегодняшняя тренировка, отменять в ней
// нечего: сделанные после "Дополнить" подходы остаются
function kpCancel(data) {
  const r = data.resuming;
  if (!r) return data;
  if (r.own) return Object.assign({}, data, { resuming: null });
  let out = data;
  if (r.snap) out = lvRestore(out, r.snap);
  else if (r.key) out = lvPut(lvPut(out, "sessions", r.key, r.snapSession || null), "addedEx", r.key, r.snapAdded || null);   // правка начата в прежней версии
  if (r.orig) {
    const list = lvGet(out, "history", r.workout, []);
    if (list.some(function (e) { return e.ts === r.ts; })) out = lvPut(out, "history", r.workout, list.map(function (e) { return e.ts === r.ts ? lvClone(r.orig) : e; }));
  }
  return Object.assign({}, kpBegan(out, r), { resuming: null });
}

// После сохранения (next - данные с готовым журналом и без сессии key): вернуть сегодняшнюю тренировку, отложенную на
// время правки; правку другой тренировки не трогать
function kpClose(prev, next, key) {
  const r = kpRes(prev, key);
  if (!r) return Object.assign({}, next, { resuming: prev.resuming || null });
  if (r.own || !r.snap) return Object.assign({}, next, { resuming: null });
  const plan = lvGet(next, "planSwaps", r.workout, null);
  return Object.assign({}, kpBegan(lvRestore(next, Object.assign({}, r.snap, { plan: plan })), r), { resuming: null });
}

// ---- Интерфейс ----
// нет: кнопки "Дополнить" и "Отменить" стоят в журнале и на экране тренировки (в тестовой версии - log.jsx и session.jsx)
