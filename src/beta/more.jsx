// ==== ЕЩЁ (тестовая версия) ====
// Всё, что нужно не каждую тренировку. Раньше тренер, профиль, вес тела, соревнования и музыка лежали одной длинной
// лентой на вкладке "Бета", разминка и ачивки занимали место внизу, а план и настройки - меню в шапке.
// Вложенный экран - это обычная вкладка App (activeTab), просто не на нижней панели: nxParent говорит, какая кнопка
// панели при этом подсвечена и куда ведёт стрелка назад.
// Тексты без "ты" и "вы". Всё, что тесты исполняют, лежит выше разделителя "Интерфейс" (его строка ниже).

const NX_TABS = [["home", "Сегодня"], ["workout", "Тренировка"], ["journal", "Журнал"], ["stats", "Прогресс"], ["more", "Ещё"]];
// вложенные экраны: id -> [заголовок, вкладка-родитель]
const NX_SCREENS = {
  warmup: ["Разминка", "workout"],
  achievements: ["Ачивки", "stats"],
  coach: ["Тренер", "more"],
  profile: ["Профиль и программа", "more"],
  body: ["Вес тела", "more"],
  social: ["Соревнования", "more"],
  music: ["Музыка", "more"],
  data: ["Перенос истории", "more"],
  plan: ["Мой план", "more"],
  settings: ["Настройки", "more"],
};
function nxParent(tab) { return NX_SCREENS[tab] ? NX_SCREENS[tab][1] : tab; }
function nxScreenTitle(tab) { return NX_SCREENS[tab] ? NX_SCREENS[tab][0] : ""; }

// ---- Интерфейс ----
function NxMore(props) {
  const x = props.x, data = x.data, today = todayKey();
  const weight = typeof bodyLatest === "function" ? bodyLatest(data.bodyLog, data.profile && data.profile.weight) : null;
  const tips = coachVisible(coachAnalyze(data, today).advice, data.coachDismissed, today).length;
  const age = data.lastBackup ? "Копия " + nxAgo(data.lastBackup, today) : "Копии ещё нет";
  const groups = [
    [["plan", "Мой план", "", () => x.openPlan("list")], ["flame", "Разминка", "", () => x.go("warmup")]],
    [["coach", "Тренер", tips ? nxCount(tips, "совет", "совета", "советов") : "", () => x.go("coach")],
      ["scale", "Вес тела", weight ? nxNum(weight) + " кг" : "", () => x.go("body")],
      ["user", "Профиль и программа", "", () => x.go("profile")],
      ["trophy", "Ачивки", achUnlocked(achStats(data, today)).length + " из " + ACHIEVEMENTS.length, () => x.go("achievements")]],
    [["people", "Соревнования", "", () => x.go("social")], ["music", "Музыка", "", () => x.go("music")]],
    [["gear", "Настройки", age, () => x.openPlan("settings")], ["file", "Перенос истории", "", () => x.go("data")]],
  ];
  return (
    <div className="nx">
      <div className="nx-h1" style={{ marginBottom: 16 }}>Ещё</div>
      {groups.map((g, i) => (
        <div key={i} className="nx-list" style={{ marginBottom: 16 }}>
          {g.map(r => (
            <button key={r[1]} className="nx-row" onClick={r[3]}>
              <span style={{ color: "var(--nx-t2)", display: "flex" }}><NxIcon name={r[0]} /></span>
              <span className="nx-grow">{r[1]}</span>
              {r[2] && <span className="nx-s">{r[2]}</span>}
              <span className="nx-xs" style={{ display: "flex" }}><NxIcon name="right" size={18} /></span>
            </button>
          ))}
        </div>
      ))}
      <div className="nx-xs" style={{ textAlign: "center" }}>Тестовая версия. Её данные хранятся отдельно от основной.</div>
    </div>
  );
}
