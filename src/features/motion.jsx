// Плавность основной версии (обе сборки): раскрытие и закрытие блоков по высоте, толчок числа. Ключевые кадры - в
// src/shell/head.html, выключаются вместе со всеми (app-anim, .mainui *). Правило: движется только то, на что нажали;
// на открытии страницы и при смене вкладки ничего само не разъезжается.

const MV_OPEN_MS = 240;

// Блок, который раскрывается и закрывается плавно. open - открыт ли; пока закрывается, показывает то, что в нём было.
// rise - без роста высоты при открытии: для поля ввода, иначе iOS прокручивает страницу к полю, которое ещё не выросло.
function MvOpen(props) {
  const open = !!props.open;
  const kept = useRef(null), still = useRef(open);   // still: открыт с самого начала - появляется сразу
  const [left, setLeft] = useState(open);
  if (open) kept.current = props.children;
  useEffect(function () {
    if (open) { setLeft(true); return; }
    still.current = false;
    const t = setTimeout(function () { kept.current = null; setLeft(false); }, MV_OPEN_MS);
    return function () { clearTimeout(t); };
  }, [open]);
  if (!open && !left) return null;
  return (
    <div className="app-anim" aria-hidden={!open} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr)", gridTemplateRows: open ? "1fr" : "0fr", opacity: open ? 1 : 0, pointerEvents: open ? "auto" : "none",
      transition: "grid-template-rows 0.24s ease, opacity 0.2s ease", animation: still.current ? undefined : (props.rise ? "achIn" : "mvOpen") + " 0.24s ease-out" }}>
      <div style={{ minHeight: 0, overflow: "hidden" }}>{kept.current}</div>
    </div>
  );
}

// Число сменилось кнопкой: коротко выезжает снизу (прибавили) или сверху (убавили). Класс ставится заново на каждое нажатие
function mvBump(el, up) {
  if (!el) return;
  el.classList.remove("app-anim", "mv-up", "mv-down");
  void el.offsetWidth;
  el.classList.add("app-anim", up ? "mv-up" : "mv-down");
}
