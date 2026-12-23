// ==== ВИД ТЕСТОВОЙ ВЕРСИИ ====
// Общие стили и детали новых экранов: "Сегодня" (home.jsx), "Тренировка" (session.jsx), "Журнал" (log.jsx),
// "Прогресс" (stats.jsx), "Ещё" (more.jsx). Основная версия этих файлов не получает и выглядит по-прежнему.
//
// Правила вида:
//   - шрифт системный, основной текст 16, пояснения 14 и 13, мельче 12 нет ничего; обычный регистр вместо
//     заглавных с разрядкой;
//   - фон чёрный (на OLED он не светится), карточки серые без рамок; цвет один - цвет дня тренировки;
//   - главный рисунок - штанга: блин - упражнение, его высота - число подходов, закрашенная часть - сделанные.
// Новые экраны задают размеры классами .nx-*, а не в style: старые экраны (план, настройки, окна) увеличивает
// NX_CSS через селекторы по style, и классы под это увеличение не попадают.
// Тексты без "ты" и "вы". Всё, что тесты исполняют, лежит выше разделителя "Интерфейс" (его строка ниже).

const NX_DAY_MS = 86400000;
const NX_WEEKDAYS = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];
const NX_WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const NX_MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
const NX_MONTHS_OF = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

// Название тренировки обычным регистром: "ТЯГОВЫЙ" -> "Тяговый", "ФУЛЛ БАДИ A" -> "Фулл бади A"
function nxName(s) {
  const t = String(s || "").trim();
  if (!t || t !== t.toUpperCase()) return t;
  const low = t.toLowerCase().replace(/(^|\s)([a-zа-яё])(?=$|\s)/g, function (m, sp, c) { return sp + c.toUpperCase(); });
  return low.charAt(0).toUpperCase() + low.slice(1);
}

function nxPlural(n, one, few, many) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b > 1 && b < 5) return few;
  return many;
}
function nxCount(n, one, few, many) { return n + " " + nxPlural(n, one, few, many); }
function nxSets(n) { return nxCount(n, "подход", "подхода", "подходов"); }

// Число для показа: 62.5 -> "62,5"
function nxNum(x) { return String(Math.round(x * 100) / 100).replace(".", ","); }

// ---- Даты: ключ "2026-12-23" -> номер дня и обратно, без часовых поясов ----
function nxDn(key) {
  const p = String(key).split("-");
  return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / NX_DAY_MS);
}
function nxKey(dn) { return new Date(dn * NX_DAY_MS).toISOString().slice(0, 10); }
function nxDow(dn) { return (dn + 3) % 7; }            // 0 - понедельник
function nxMonday(dn) { return dn - nxDow(dn); }
function nxDate(key) {
  const p = String(key).split("-");
  return +p[2] + " " + NX_MONTHS_OF[+p[1] - 1];
}
function nxDateWd(key) { return NX_WD[nxDow(nxDn(key))] + ", " + nxDate(key); }
// "сегодня", "вчера", "5 дней назад", а давно - дата
function nxAgo(key, today) {
  const d = nxDn(today) - nxDn(key);
  if (d === 0) return "сегодня";
  if (d === 1) return "вчера";
  if (d > 1 && d < 15) return nxCount(d, "день", "дня", "дней") + " назад";
  return nxDate(key);
}

// Записи журнала одним списком, новые первыми
function nxEntries(history) {
  const out = [];
  Object.keys(history || {}).forEach(function (k) { (history[k] || []).forEach(function (e) { if (e && e.date) out.push(e); }); });
  return out.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (b.ts || 0) - (a.ts || 0); });
}

// Размеры блинов: высота по числу подходов, доля закраски по сделанным. items: [{ n, done }]
function nxPlates(items, h) {
  let max = 4;
  (items || []).forEach(function (it) { if (it.n > max) max = it.n; });
  return (items || []).map(function (it) {
    const n = Math.max(1, it.n);
    return { h: Math.round(h * (0.4 + 0.6 * n / max)), fill: Math.max(0, Math.min(1, (it.done || 0) / n)), n: n };
  });
}

// Всплывающие подсказки основного кода - без "ты" и отсылок к вкладкам, которых здесь нет. Остальное: точка вместо тире.
const NX_SAY = {
  "Впиши вес перед отметкой": "Сначала нужен вес: в этом упражнении его ещё не было",
  "Выполни хотя бы 3 упражнения": "Для сохранения нужно 3 упражнения",
  "Выполни оба упражнения": "Для сохранения нужны оба упражнения",
  "Выполни упражнение полностью": "Для сохранения нужно выполнить упражнение полностью",
  "Удалено  -  можно вернуть из корзины": "Удалено. Вернуть можно внизу журнала",
  "Тренировка восстановлена": "Тренировка снова в журнале",
  "Корзина очищена": "Удалено навсегда",
};
function nxSay(msg) {
  const s = String(msg || "");
  if (NX_SAY[s]) return NX_SAY[s];
  const ach = s.match(/^Новых ачивок: \d+/);
  if (ach) return ach[0];
  return s.replace(/ {2}- {2}([а-яё])/g, function (m, c) { return ". " + c.toUpperCase(); });
}

// Условия ачивок написаны на "ты"; в тестовой версии - нейтрально: "Заверши 5 тренировок." -> "Завершить 5 тренировок."
const NX_ACH_VERBS = { "Заверши": "Завершить", "Набери": "Набрать", "Побей": "Побить", "Поставь": "Поставить", "Выполни": "Выполнить", "Создай": "Создать", "Сохрани": "Сохранить", "Проведи": "Провести", "Потренируйся": "Потренироваться", "Вернись": "Вернуться" };
function nxAchDesc(desc) {
  const s = String(desc || "").replace(", и ты не пропадал надолго", " без долгих перерывов");
  const w = s.split(" ")[0];
  return NX_ACH_VERBS[w] ? NX_ACH_VERBS[w] + s.slice(w.length).replace("свой максимум", "личный максимум").replace("свою тренировку", "собственную тренировку") : s;
}

// ---- Интерфейс ----
const NX_CSS = [
  ":root{--nx-bg:#000;--nx-1:#19191b;--nx-2:#29292c;--nx-3:#3a3a3e;--nx-line:#2c2c30;--nx-t1:#fff;--nx-t2:#b9b9bf;--nx-t3:#929299;--nx-good:#4cc38a;--nx-warn:#f7a844;--nx-bad:#ff7b7b;",
  "--bg-0a0a0c:#111113;--bg-0c0c0f:#000;--bg-0f0f12:#19191b;--bg-111:#19191b;--bg-1a1a22:#29292c;--bg-1e1e28:#29292c;--bg-2a2a3a:#3a3a3e;",
  "--bd-111:#232326;--bd-161620:#232326;--bd-1a1a22:#29292c;--bd-1e1e28:#2c2c30;--bd-222:#2c2c30;--bd-252530:#3a3a3e;--bd-2a2a2a:#3a3a3e;--bd-2a2a35:#3a3a3e;--bd-333:#45454a;",
  "--tx-999:#b9b9bf;--tx-888:#b0b0b6;--tx-777:#a5a5ab;--tx-666:#9b9ba1;--tx-555:#929299;--tx-444:#8a8a91;--tx-3a3a3a:#8a8a91;--tx-333:#7c7c83;--tx-2a2a2a:#7c7c83;",
  "--tx-8a7550:#c2a56e;--tx-6a4444:#d99090;--tx-6a2a2a:#e58585;--tx-5a3a3a:#cda0a0;--tx-883333:#e58585;--tx-4a9a6a:#5fbd86;--tx-5a9a5a:#6fbf6f;--tx-6a8aaa:#8fb0d0}",
  "body,[style*='DM Mono']{font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,sans-serif!important}",
  "[style*='font-size: 8px'],[style*='font-size: 9px'],[style*='font-size: 9.5px']{font-size:12px!important}",
  "[style*='font-size: 10px'],[style*='font-size: 11px']{font-size:13px!important}",
  "[style*='font-size: 12px'],[style*='font-size: 13px']{font-size:15px!important}",
  "[style*='font-size: 14px']{font-size:16px!important}",
  "[style*='letter-spacing: 1px'],[style*='letter-spacing: 2px'],[style*='letter-spacing: 3px'],[style*='letter-spacing: 4px']{letter-spacing:.3px!important}",
  ".nx{color:var(--nx-t1);font-size:16px;line-height:1.4;padding-top:18px}",
  ".nx-h1{font-size:30px;line-height:1.15;font-weight:700;letter-spacing:-.5px}",
  ".nx-h2{font-size:19px;line-height:1.3;font-weight:700;letter-spacing:-.2px;margin:30px 0 10px}",
  ".nx-s{font-size:14px;line-height:1.45;color:var(--nx-t2)}",
  ".nx-xs{font-size:13px;line-height:1.4;color:var(--nx-t3)}",
  ".nx-num{font-family:ui-rounded,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-variant-numeric:tabular-nums}",
  ".nx-cut{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
  ".nx button{font-family:inherit;cursor:pointer}",
  ".nx button:focus-visible,.nx input:focus-visible{outline:2px solid var(--nx-t1);outline-offset:2px}",
  ".nx-btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:52px;padding:0 18px;border:0;border-radius:14px;background:var(--nx-2);color:var(--nx-t1);font-size:16px;font-weight:600}",
  ".nx-btn:active{opacity:.75}",
  ".nx-btn-main{background:var(--c);color:#000;font-size:17px;font-weight:700}",
  ".nx-btn-off{background:var(--nx-1);color:var(--nx-t3);cursor:default}",
  ".nx-link{min-height:44px;padding:0;border:0;background:none;color:var(--nx-t2);font-size:15px;font-weight:600;display:inline-flex;align-items:center;gap:6px}",
  ".nx-ic{width:44px;height:44px;flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:12px;background:none;color:var(--nx-t2);padding:0}",
  ".nx-list{background:var(--nx-1);border-radius:16px;overflow:hidden}",
  ".nx-row{display:flex;align-items:center;gap:12px;width:100%;min-height:58px;padding:10px 14px;border:0;background:none;color:var(--nx-t1);text-align:left;font-size:16px;line-height:1.35}",
  ".nx-row+.nx-row,.nx-row+.nx-open,.nx-open+.nx-row,.nx-group+.nx-group{border-top:1px solid var(--nx-line)}",
  ".nx-solo{background:var(--nx-1);border-radius:16px}",
  "button.nx-row:active{background:var(--nx-2)}",
  ".nx-grow{flex:1;min-width:0}",
  ".nx-box{background:var(--nx-1);border-radius:16px;padding:16px}",
  ".nx-chips{display:flex;gap:8px;overflow-x:auto;margin:0 -20px;padding:0 20px}",
  ".nx-chip{flex-shrink:0;min-height:44px;padding:0 15px;border:0;border-radius:22px;background:var(--nx-1);color:var(--nx-t2);font-size:15px;font-weight:600;white-space:nowrap}",
  ".nx-chip[aria-pressed=true],.nx-chip[aria-expanded=true]{background:var(--nx-t1);color:#000}",
  ".nx-seg{display:flex;background:var(--nx-1);border-radius:12px;padding:3px}",
  ".nx-seg button{flex:1;min-height:44px;border:0;border-radius:10px;background:none;color:var(--nx-t2);font-size:15px;font-weight:600}",
  ".nx-seg button[aria-pressed=true]{background:var(--nx-3);color:var(--nx-t1)}",
  ".nx-input{width:100%;min-height:46px;border:0;border-radius:12px;background:var(--nx-1);color:var(--nx-t1);font-size:16px;font-family:inherit;padding:0 14px;outline-offset:-2px}",
  ".nx-input::placeholder{color:var(--nx-t3)}",
  // штанга
  ".nx-bb{position:relative;display:flex;align-items:center;width:100%}",
  ".nx-bb-rod{position:absolute;left:0;right:0;top:50%;border-radius:3px;background:var(--nx-3)}",
  ".nx-bb-stop{position:relative;flex-shrink:0;background:#77777e}",
  ".nx-plate{position:relative;flex:1 1 0;min-width:0;overflow:hidden;background:var(--nx-3)}",
  ".nx-plate i{position:absolute;left:0;right:0;bottom:0;background:var(--c);transition:height .45s cubic-bezier(.2,.8,.2,1)}",
  ".nx-plate b{position:absolute;left:0;right:0;height:2px;background:var(--nx-1)}",
  // неделя
  ".nx-week{position:relative;display:grid;grid-template-columns:repeat(7,1fr);text-align:center}",
  ".nx-day{position:relative;border:0;background:none;padding:0;min-height:86px;color:var(--nx-t3);font-size:13px;line-height:1.3;font-weight:600;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;gap:6px}",
  ".nx-day-now{color:var(--nx-t1)}",
  ".nx-day-slot{position:relative;width:100%;height:46px;display:flex;align-items:center;justify-content:center}",
  ".nx-day-slot:before{content:'';position:absolute;left:0;right:0;top:50%;height:4px;margin-top:-2px;background:var(--nx-2)}",
  ".nx-day:first-child .nx-day-slot:before{border-radius:2px 0 0 2px}.nx-day:last-child .nx-day-slot:before{border-radius:0 2px 2px 0}",
  ".nx-day-p{position:relative;width:20px;height:46px;border-radius:6px;box-sizing:border-box}",
  // тренировка
  ".nx-top{position:sticky;top:env(safe-area-inset-top);z-index:80;margin:0 -20px;padding:8px 20px 12px;background:var(--nx-bg)}",
  ".nx-panel{scroll-margin-top:calc(180px + env(safe-area-inset-top));scroll-margin-bottom:calc(76px + env(safe-area-inset-bottom))}",
  ".nx-ex{scroll-margin-top:calc(122px + env(safe-area-inset-top));background:var(--nx-1);border-radius:16px;margin-bottom:8px;overflow:hidden}",
  ".nx-no{width:30px;height:30px;border-radius:50%;flex-shrink:0;display:flex;align-items:center;justify-content:center;background:var(--nx-2);color:var(--nx-t2);font-size:14px;font-weight:700}",
  ".nx-no-done{background:var(--c);color:#000}",
  ".nx-grid{display:grid;grid-template-columns:22px minmax(0,1fr) 78px 58px 48px;column-gap:8px;align-items:center}",
  ".nx-set{min-height:54px;padding:0 10px 0 14px}",
  ".nx-set-done{background:color-mix(in srgb,var(--c) 13%,transparent)}",
  ".nx-cell{width:100%;height:44px;border:0;border-radius:10px;background:var(--nx-2);color:var(--nx-t1);font-size:18px;font-weight:700;text-align:center;padding:0 4px;outline-offset:-2px}",
  ".nx-cell::placeholder{color:var(--nx-t3);opacity:1;font-weight:600}",
  ".nx-set-done .nx-cell{background:none}",
  ".nx-cell-s{font-size:15px;font-weight:600;color:var(--nx-t2)}",
  ".nx-tick{width:48px;height:44px;border:2px solid var(--nx-3);border-radius:12px;background:none;color:transparent;display:flex;align-items:center;justify-content:center;padding:0}",
  ".nx-tick-next{border-color:var(--c)}",
  ".nx-tick-on{border-color:var(--c);background:var(--c);color:#000}",
  "@media (prefers-reduced-motion:reduce){.nx-plate i{transition:none}}",
  // окно снизу
  "@keyframes nxFade{from{opacity:0}to{opacity:1}}",
  "@keyframes nxUp{from{transform:translateY(40px);opacity:0}to{transform:none;opacity:1}}",
  ".nx-scrim{position:fixed;top:0;left:0;right:0;bottom:0;z-index:640;background:rgba(0,0,0,.72);display:flex;align-items:flex-end;justify-content:center;animation:nxFade .18s ease-out}",
  ".nx-sheet{width:100%;max-width:560px;max-height:86vh;overflow-y:auto;overscroll-behavior:contain;background:#1f1f22;border-radius:22px 22px 0 0;padding:20px 20px calc(20px + env(safe-area-inset-bottom));animation:nxUp .24s cubic-bezier(.2,.9,.3,1)}",
  // выключатель
  ".nx-sw{position:relative;width:52px;height:32px;border-radius:16px;background:var(--nx-3);flex-shrink:0;transition:background .18s}",
  ".nx-sw:after{content:'';position:absolute;top:3px;left:3px;width:26px;height:26px;border-radius:50%;background:#fff;transition:transform .18s}",
  "[aria-checked=true]>.nx-sw{background:var(--nx-good)}[aria-checked=true]>.nx-sw:after{transform:translateX(20px)}",
  "@media (prefers-reduced-motion:reduce){.nx-sw,.nx-sw:after{transition:none}}",
  // экран поверх вкладок (конструктор, выбор упражнений)
  ".nx-full{position:fixed;top:0;left:0;right:0;bottom:0;z-index:200;background:var(--nx-bg);overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding-top:env(safe-area-inset-top)}",
  ".nx-full-in{max-width:560px;margin:0 auto;padding:0 20px calc(110px + env(safe-area-inset-bottom))}",
  ".nx-full-top{position:sticky;top:0;z-index:5;background:var(--nx-bg);margin:0 -20px;padding:8px 20px 10px}",
  ".nx-foot{position:fixed;left:0;right:0;bottom:0;z-index:6;background:var(--nx-bg);border-top:1px solid var(--nx-line);padding:10px 20px calc(10px + env(safe-area-inset-bottom))}",
  // графики
  ".nx-bars{display:flex;align-items:flex-end;gap:2px;height:96px}",
  ".nx-bars button{flex:1;height:100%;min-width:0;border:0;padding:0 2px;background:none;display:flex;align-items:flex-end;justify-content:center}",
  ".nx-bars i{display:block;width:100%;max-width:24px;border-radius:4px 4px 0 0;background:var(--nx-3)}",
  ".nx-bars button[aria-pressed=true] i{background:var(--c)}",
  ".nx-mus{display:grid;grid-template-columns:112px minmax(0,1fr) 30px;gap:10px;align-items:center;min-height:36px}",
  ".nx-mus-t{position:relative;height:10px;border-radius:5px;background:var(--nx-2);overflow:hidden}",
  ".nx-mus-z{position:absolute;top:0;bottom:0;background:var(--nx-3)}",
  ".nx-mus-f{position:absolute;top:0;bottom:0;left:0;border-radius:0 4px 4px 0;background:var(--c)}",
].join("\n");

function NxStyle() { return <style>{NX_CSS}</style>; }

const NX_ICONS = {
  right: ["M9 5l7 7-7 7"], left: ["M15 5l-7 7 7 7"], down: ["M6 9l6 6 6-6"], up: ["M6 15l6-6 6 6"],
  check: ["M5 12.5l4.5 4.5L19 7.5"], plus: ["M12 5v14", "M5 12h14"], minus: ["M5 12h14"], close: ["M6 6l12 12", "M18 6L6 18"],
  dots: ["M5 12h.01", "M12 12h.01", "M19 12h.01"], list: ["M9 6h12", "M9 12h12", "M9 18h12", "M4 6h.01", "M4 12h.01", "M4 18h.01"],
  flame: ["M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 .3 1.6 1 2.5 2 3 .2-3-.3-5.5 1-8.5z"],
  trophy: ["M8 4h8v5a4 4 0 0 1-8 0z", "M8 6H5a3 3 0 0 0 3 3", "M16 6h3a3 3 0 0 1-3 3", "M12 13v4", "M8.5 20h7"],
  plan: ["M4 6h16v14H4z", "M4 10h16", "M8 3v4", "M16 3v4"], user: ["M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8z", "M4.5 20c1-4 4-5.5 7.5-5.5s6.5 1.5 7.5 5.5"],
  scale: ["M5 4h14v16H5z", "M8.5 9a5 5 0 0 1 7 0l-2 2h-3z"], coach: ["M4 5h16v11H11l-4 4v-4H4z", "M8 9h8", "M8 12h5"],
  people: ["M9 5a3.2 3.2 0 1 0 0 6.4A3.2 3.2 0 0 0 9 5z", "M3 19c.6-3.6 3-5 6-5s5.400 1.400 6 5", "M16 5.500a3 3 0 0 1 0 5.500", "M18 14.500c1.700.7 2.700 2.200 3 4.500"],
  music: ["M9 18V6l10-2v12", "M9 18a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0z", "M19 16a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0z"],
  gear: ["M4 7h10", "M18 7h2", "M4 17h2", "M10 17h10", "M16 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M8 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"],
  file: ["M6 3h8l4 4v14H6z", "M14 3v4h4", "M12 11v6", "M9.500 14.500L12 17l2.500-2.500"],
  trash: ["M4 7h16", "M9 7V4h6v3", "M6 7l1 13h10l1-13"], pen: ["M4 20h4L19 9l-4-4L4 16z", "M13.500 6.500l4 4"],
};

function NxIcon(props) {
  const size = props.size || 22;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={props.name === "dots" ? 3.2 : props.w || 2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
      {(NX_ICONS[props.name] || NX_ICONS.right).map((d, i) => <path key={i} d={d} />)}
    </svg>
  );
}

// Штанга: items - упражнения [{ n - подходов, done - сделано }]. big - крупная (на экране "Сегодня"), иначе полоска
function NxBarbell(props) {
  const h = props.big ? 104 : 30;
  const r = props.big ? 8 : 4;
  const list = nxPlates(props.items, h);
  return (
    <div className="nx-bb" aria-hidden="true" style={{ "--c": props.color, height: h, gap: props.big ? 4 : 3 }}>
      <div className="nx-bb-rod" style={{ height: props.big ? 12 : 4, marginTop: props.big ? -6 : -2 }} />
      <div className="nx-bb-stop" style={{ width: props.big ? 10 : 4, height: props.big ? 36 : 14, marginLeft: props.big ? 22 : 8, borderRadius: props.big ? 4 : 2 }} />
      {list.map((p, i) => (
        <div key={i} className="nx-plate" style={{ height: p.h, borderRadius: r, maxWidth: props.big ? 40 : 56 }}>
          <i style={{ height: p.fill * 100 + "%" }} />
          {props.big && Array.from({ length: p.n - 1 }, (_, k) => <b key={k} style={{ bottom: "calc(" + (k + 1) / p.n * 100 + "% - 1px)" }} />)}
        </div>
      ))}
      <div className="nx-bb-stop" style={{ width: props.big ? 12 : 5, height: props.big ? 24 : 10, borderRadius: props.big ? 4 : 2 }} />
      <div style={{ flexShrink: 0, width: props.big ? 18 : 6 }} />
    </div>
  );
}

// Окно снизу
function NxSheet(props) {
  return (
    <div className="nx-scrim app-anim" role="dialog" aria-modal="true" aria-label={props.title} onClick={props.onClose}>
      <div className="nx nx-sheet app-anim" onClick={e => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", margin: "-6px -10px 8px 0" }}>
          <div className="nx-h2" style={{ margin: 0 }}>{props.title}</div>
          <button className="nx-ic" onClick={props.onClose} aria-label="Закрыть"><NxIcon name="close" /></button>
        </div>
        {props.children}
      </div>
    </div>
  );
}

// Строка с выключателем
function NxSwitch(props) {
  return (
    <button className="nx-row" role="switch" aria-checked={!!props.on} onClick={() => props.onChange(!props.on)}>
      <span className="nx-grow"><span style={{ display: "block" }}>{props.title}</span>{props.sub && <span className="nx-xs" style={{ display: "block", marginTop: 2 }}>{props.sub}</span>}</span>
      <span className="nx-sw" aria-hidden="true" />
    </button>
  );
}

// Всплывающая подсказка. lift - высота всего, что прижато к низу
function NxToast(props) {
  return (
    <div role="status" style={{ position: "fixed", left: 16, right: 16, bottom: `calc(${props.lift}px + env(safe-area-inset-bottom))`, zIndex: 999, display: "flex", justifyContent: "center", pointerEvents: "none" }}>
      <div className="nx" style={{ background: "#f2f2f4", color: "#111", borderRadius: 14, padding: "12px 16px", fontSize: 15, lineHeight: 1.35, fontWeight: 600, textAlign: "center", boxShadow: "var(--shadow-pop)" }}>{props.text}</div>
    </div>
  );
}

// Заголовок вложенного экрана со стрелкой назад
function NxBack(props) {
  return (
    <div className="nx" style={{ display: "flex", alignItems: "center", gap: 4, margin: "0 0 8px -12px", paddingTop: 8 }}>
      <button className="nx-ic" onClick={props.onBack} aria-label="Назад"><NxIcon name="left" /></button>
      <div className="nx-h2" style={{ margin: 0, fontSize: 21 }}>{props.title}</div>
    </div>
  );
}
