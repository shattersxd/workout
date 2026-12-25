// ==== ПЛЕЙЛИСТ К ТРЕНИРОВКЕ (тестовая версия) ====
// Ссылка на плейлист Spotify для каждой тренировки или одна на все. Музыкой управляет само приложение Spotify: здесь
// только открывается нужный плейлист, поэтому не нужны ни вход, ни Premium, ни сеть. Пульт - отдельно (spotify.jsx).
//   - нота в шапке тренировки (цветная, когда плейлист есть) открывает окно: включить, поменять, убрать;
//   - пока не отмечен ни один подход, плейлист стоит строкой рядом с разминкой и включается одним нажатием.
// Данные: data.music = { ключ тренировки | "all": ссылка }. Своя ссылка тренировки важнее общей.
// Ссылка всегда собирается заново из вида и номера (msLink), и при показе тоже: в файле копии может лежать что угодно,
// а в href должно попадать только открытие Spotify.
// Тексты без "ты" и "вы". Всё, что тесты исполняют, лежит выше разделителя "Интерфейс" (его строка ниже).

// Плейлисты - часть плана, как заметки и запомненные замены: идут в загрузку резервной копии
if (BACKUP_BUCKETS.indexOf("music") < 0) BACKUP_BUCKETS.push("music");

const MS_ALL = "all";
const MS_KINDS = { playlist: "Плейлист", album: "Альбом", track: "Трек", artist: "Исполнитель", show: "Подкаст", episode: "Выпуск" };

// Текст, который вставили -> { kind, id, url, app } или null. url - страница в браузере, app - открытие в приложении Spotify.
// Понимает ссылку целиком, ссылку внутри текста, spotify:playlist:..., старый вид user/имя/playlist и короткую spotify.link
function msLink(text) {
  const s = String(text || "").trim();
  const m = s.match(/(?:^|[\s/])open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?(?:user\/[^\s/]+\/)?(playlist|album|track|artist|show|episode)\/([A-Za-z0-9]{22})(?![A-Za-z0-9])/)
    || s.match(/(?:^|\s)spotify:(?:user:[^\s:]+:)?(playlist|album|track|artist|show|episode):([A-Za-z0-9]{22})(?![A-Za-z0-9])/);
  if (m) return { kind: m[1], id: m[2], url: "https://open.spotify.com/" + m[1] + "/" + m[2], app: "spotify:" + m[1] + ":" + m[2] };
  const short = s.match(/(?:^|[\s/])spotify\.link\/([A-Za-z0-9]{4,40})(?![A-Za-z0-9])/);
  if (!short) return null;
  const url = "https://spotify.link/" + short[1];
  return { kind: "short", id: short[1], url: url, app: url };
}

// Ссылка, записанная ровно для этого ключа (тренировка или MS_ALL)
function msAt(data, key) {
  const all = data && data.music;
  return all && typeof all[key] === "string" ? msLink(all[key]) : null;
}

// Что играет на этой тренировке: { link, all } или null. all - ссылка общая, а не своя
function msOf(data, key) {
  const own = msAt(data, key);
  if (own) return { link: own, all: false };
  const common = msAt(data, MS_ALL);
  return common ? { link: common, all: true } : null;
}

// Записать ссылку (text) или убрать (null). Не ссылка Spotify - данные не меняются
function msSet(data, key, text) {
  const link = text === null ? null : msLink(text);
  if (text !== null && !link) return data;
  const next = Object.assign({}, data.music);
  if (link) next[key] = link.url; else delete next[key];
  return Object.assign({}, data, { music: next });
}

function msName(link) { return MS_KINDS[link.kind] || "Плейлист"; }

// ---- Интерфейс ----
// Нота в шапке тренировки
function MsButton(props) {
  const has = msOf(props.data, props.day);
  return (
    <button className="nx-ic" style={{ background: "var(--nx-1)", color: has ? props.color : undefined }} onClick={props.onClick}
      aria-label={has ? "Плейлист к тренировке" : "Выбрать плейлист к тренировке"}><NxIcon name="music" /></button>
  );
}

// Строка перед началом тренировки: одно нажатие - и играет
function MsRow(props) {
  const has = msOf(props.data, props.day);
  if (!has) return null;
  return (
    <a className="nx-row nx-solo" href={has.link.app} style={{ marginBottom: 8, textDecoration: "none", boxSizing: "border-box" }}>
      <span className="nx-no" style={{ color: props.color }}><NxIcon name="music" size={18} /></span>
      <span className="nx-grow"><span style={{ display: "block" }}>Включить музыку</span><span className="nx-xs">{msName(has.link)} в Spotify</span></span>
      <span className="nx-xs"><NxIcon name="right" size={18} /></span>
    </a>
  );
}

// Окно: включить, поменять, убрать
function MsSheet(props) {
  const day = props.day, data = props.data;
  const has = msOf(data, day);
  const [all, setAll] = useState(!!has && has.all);
  const at = all ? MS_ALL : day;
  const saved = msAt(data, at);
  const [text, setText] = useState(saved ? saved.url : "");
  const link = msLink(text);
  const fresh = !!link && !(saved && saved.url === link.url);
  const wrong = text.trim() !== "" && !link;
  const pick = to => {
    if (to === all) return;
    const was = msAt(data, to ? MS_ALL : day);
    // вставленная, но ещё не сохранённая ссылка остаётся в поле: меняется только то, для чего она
    if (!fresh && !wrong) setText(was ? was.url : "");
    setAll(to);
  };
  const save = e => {
    if (e) e.preventDefault();
    if (!fresh) return;
    props.setData(prev => msSet(prev, at, text));
    props.toast("Плейлист сохранён");
    props.onClose();
  };
  const drop = () => {
    props.setData(prev => msSet(prev, at, null));
    setText("");
    props.toast("Плейлист убран");
  };
  const paste = async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (t && t.trim()) setText(t.trim()); else props.toast("Ссылка ещё не скопирована");
    } catch (e) { props.toast("Вставить не вышло. Можно долгим нажатием на поле"); }
  };
  const canPaste = typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.readText;
  return (
    <NxSheet title="Музыка к тренировке" onClose={props.onClose}>
      {has && (
        <div style={{ marginBottom: 20 }}>
          <a className="nx-btn nx-btn-main" href={has.link.app} style={{ "--c": props.color, textDecoration: "none", boxSizing: "border-box" }}><NxIcon name="music" size={20} />Открыть в Spotify</a>
          {has.link.app !== has.link.url && (
            <div style={{ textAlign: "center" }}><a className="nx-link" href={has.link.url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }}>Не открылось? Через сайт</a></div>
          )}
        </div>
      )}
      <div className="nx-seg" style={{ marginBottom: 12 }}>
        <button aria-pressed={!all} onClick={() => pick(false)}>Эта тренировка</button>
        <button aria-pressed={all} onClick={() => pick(true)}>Все тренировки</button>
      </div>
      <form onSubmit={save}>
        <div style={{ display: "flex", gap: 8 }}>
          <input className="nx-input nx-grow" style={{ background: "var(--nx-2)", width: "auto" }} type="text" inputMode="url" enterKeyHint="done" autoCapitalize="off" autoCorrect="off" spellCheck={false}
            value={text} placeholder="Ссылка на плейлист" aria-label="Ссылка на плейлист Spotify" onChange={e => setText(e.target.value)} />
          {canPaste && <button type="button" className="nx-chip" style={{ background: "var(--nx-3)", color: "var(--nx-t1)", borderRadius: 12 }} onClick={paste}>Вставить</button>}
        </div>
        <div className="nx-s" role="status" style={{ margin: "8px 2px 0", minHeight: 40, color: wrong ? "var(--nx-warn)" : undefined }}>
          {wrong ? "Это не ссылка Spotify. Нужна такая: open.spotify.com/playlist/..."
            : fresh ? msName(link) + (all ? " для всех тренировок, у которых нет своего" : " только для этой тренировки")
            : saved ? (all && has && !has.all ? "Общий плейлист. У этой тренировки свой, он важнее" : "Сохранено")
            : (!all && has ? "Сейчас здесь общий плейлист. Можно задать свой" : "В Spotify: плейлист, Поделиться, Скопировать ссылку")}
        </div>
        {!(saved && text === saved.url) && <button type="submit" className={"nx-btn" + (fresh ? (has ? "" : " nx-btn-main") : " nx-btn-off")} style={{ "--c": props.color, marginTop: 8 }} disabled={!fresh}>Сохранить</button>}
      </form>
      {saved && <button className="nx-btn" style={{ background: "none", color: "var(--nx-t2)" }} onClick={drop}>Убрать плейлист</button>}
    </NxSheet>
  );
}
