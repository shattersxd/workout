// ==== ЗВУК (только тестовая версия) ====
// Сигнал в конце отдыха и при рекорде. Вибрация из Safari на iPhone не работает, поэтому слышимый сигнал -
// единственный, который доходит. В основную версию не переносить без проверки на телефоне: Web Audio ронял там
// приложение с экрана "Домой" при отметке подхода. Вызывается из основного файла и src/features/ux.jsx под typeof.

const UX_SOUND_KEY = APP_VARIANT === "beta" ? "sila_sound_beta" : "sila_sound";   // как и тема: у беты свой ключ

// ---- Звук ----
// Нота: частота (Гц), начало (с), длина (с), громкость. Сигналы короткие и негромкие: в зале рядом люди.
function uxTones(kind) {
  const note = function (f, at, len, vol) { return { f: f, at: at, len: len, vol: vol }; };
  if (kind === "record") return [note(1047, 0, 0.14, 0.2), note(1319, 0.11, 0.14, 0.2), note(1568, 0.22, 0.14, 0.2), note(2093, 0.33, 0.45, 0.22)];
  if (kind === "done") return [note(880, 0, 0.16, 0.22), note(1175, 0.2, 0.38, 0.22)];
  return [];
}

// Включён ли звук: выбор хранится отдельным ключом (не в data, иначе поедет в файл резервной копии)
function uxSoundOn() {
  try { return localStorage.getItem(UX_SOUND_KEY) !== "off"; } catch (e) { return true; }
}
function uxSoundSet(on) {
  try { localStorage.setItem(UX_SOUND_KEY, on ? "on" : "off"); } catch (e) {}
}

let uxCtx = null;
// Создаёт или будит аудио-контекст. На iPhone звук разрешён только после нажатия, поэтому вызывается
// из обработчика касания; потом контекст живёт, пока приложение на экране.
function uxContext() {
  try {
    if (!uxCtx) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return null;
      uxCtx = new C();
      // тихий отрывок в момент касания "открывает" звук на iOS надёжнее, чем один resume()
      if (uxCtx.createBuffer && uxCtx.createBufferSource) {
        const s = uxCtx.createBufferSource();
        s.buffer = uxCtx.createBuffer(1, 1, 22050);
        s.connect(uxCtx.destination);
        s.start(0);
      }
    }
    if (uxCtx.state !== "running" && uxCtx.resume) {
      const p = uxCtx.resume();
      if (p && p.catch) p.catch(function () {});
    }
    return uxCtx;
  } catch (e) { return null; }
}
function uxAudioUnlock() { return uxSoundOn() ? uxContext() : null; }

// force - сыграть, даже если звук выключен (кнопка "проверить" в настройках)
function uxPlay(kind, force) {
  try {
    if (!force && !uxSoundOn()) return false;
    const ctx = uxContext();
    if (!ctx) return false;
    const t0 = ctx.currentTime + 0.02;
    uxTones(kind).forEach(function (n) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = n.f;
      g.gain.setValueAtTime(0.0001, t0 + n.at);
      g.gain.exponentialRampToValueAtTime(n.vol, t0 + n.at + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + n.len);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0 + n.at);
      osc.stop(t0 + n.at + n.len + 0.05);
    });
    return true;
  } catch (e) { return false; }
}

// Отдых закончился (вызывается из тика таймера)
function uxRestDone() { uxPlay("done"); }

// ---- Интерфейс ----
// Блок настроек: звук. Стоит среди остальных настроек (Меню -> Настройки).
function UxSettings() {
  const [on, setOn] = useState(uxSoundOn);
  const pick = v => { uxSoundSet(v); setOn(v); if (v) uxPlay("done", true); };
  return (
    <>
      <div style={{ fontSize: 11, letterSpacing: 1, color: "var(--tx-888)", marginBottom: 10 }}>Звук</div>
      <div style={{ background: "var(--bg-0f0f12)", border: "1px solid var(--bd-1a1a22)", borderRadius: 10, padding: "14px 14px", marginBottom: 24 }}>
        <div style={{ fontSize: 11, color: "var(--tx-888)", lineHeight: 1.6, marginBottom: 12 }}>
          Короткий сигнал, когда отдых закончился, и при новом рекорде. Звучит, пока приложение открыто. Если звука нет, возможно, включён беззвучный режим (переключатель на боковой грани iPhone).
        </div>
        <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
          {[[true, "Включён"], [false, "Выключен"]].map(m => {
            const sel = on === m[0];
            return (
              <button key={m[1]} onClick={() => pick(m[0])}
                style={{ flex: 1, padding: "12px 8px", borderRadius: 9, border: `1px solid ${sel ? "#f7a84460" : "var(--bd-2a2a2a)"}`, background: sel ? "#f7a84412" : "var(--bg-0c0c0f)", color: sel ? "var(--tx-f7a844)" : "var(--tx-999)", fontSize: 11, letterSpacing: 1, fontWeight: sel ? 700 : 400, cursor: "pointer", fontFamily: "inherit", minHeight: 48 }}>
                {m[1]}
              </button>
            );
          })}
        </div>
        <button onClick={() => uxPlay("record", true)}
          style={{ width: "100%", padding: "12px 8px", borderRadius: 9, border: "1px solid var(--bd-2a2a2a)", background: "var(--bg-0c0c0f)", color: "var(--tx-999)", fontSize: 11, letterSpacing: 1, cursor: "pointer", fontFamily: "inherit", minHeight: 48 }}>
          Проверить звук
        </button>
      </div>
    </>
  );
}
