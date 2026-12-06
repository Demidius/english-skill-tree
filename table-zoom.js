// Масштаб таблицы-дерева («Правила» и «Лексика»): кнопки над таблицей, «Вся таблица»
// и Ctrl + колёсико (или щипок на тачпаде; в Safari — жест щипка). Работает, пока таблица показана сеткой
// (компьютер, планшет); на телефоне видна одна ветка — там масштаб не нужен.
// Масштаб хранится в браузере отдельно для каждой таблицы (ef_zoom_mode-g / ef_zoom_mode-w).
// Меньше «Вся таблица» не уменьшается: самый мелкий масштаб — когда ширина таблицы равна экрану.
//
// Как устроено (почему плавно):
// - таблица один раз раскладывается в натуральном размере и дальше только масштабируется через
//   transform: scale(k) — это делает видеокарта, страница не перестраивается, текст не переносится заново;
// - вокруг таблицы — обёртка .tz-sizer размером «натуральный размер × k»: по ней браузер считает
//   прокрутку вбок и высоту страницы, а изменение её размера ничего внутри таблицы не трогает;
// - в каждом кадре масштаб, прокрутка таблицы и прокрутка страницы меняются вместе, поэтому точка под
//   курсором стоит на месте и страница не прыгает;
// - колонка уровней «прилипает» к левому краю через scroll-timeline (на видеокарте, без задержки),
//   а в браузерах без scroll-timeline — через обработчик прокрутки.
// Пока таблица на экране, Ctrl + колёсико на всей странице масштабирует таблицу, а не браузер;
// когда таблица прокручена за край экрана — снова работает обычный масштаб браузера.
(function () {
  const MIN = 0.2, MAX = 1.5;
  const STEPS = [0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5];
  // постоянная времени сглаживания: кнопки и щелчки колёсика — мягко, щипок тачпада — почти сразу
  const TAU_STEP = 70, TAU_PINCH = 28;
  const done = new WeakSet(), controllers = [];
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const clampZ = k => Number.isFinite(k) ? clamp(Math.round(k * 1000) / 1000, MIN, MAX) : 1;
  const load = key => { try { return parseFloat(localStorage.getItem(key)); } catch (e) { return NaN; } };
  const store = (key, v) => { try { localStorage.setItem(key, v); } catch (e) {} };
  // «уменьшить движение» в системе: масштаб меняется сразу, без анимации
  const RM = matchMedia('(prefers-reduced-motion: reduce)');
  const closeTip = () => { if (typeof unpin === 'function') unpin(); };
  const NATIVE_STICK = typeof CSS !== 'undefined' && CSS.supports && CSS.supports('animation-timeline', 'scroll()');
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  function setup(mode) {
    const scroller = mode.querySelector('.tree-scroll'), tree = scroller && scroller.querySelector('.tree');
    if (!tree || done.has(tree)) return;
    done.add(tree);
    const KEY = 'ef_zoom_' + mode.id;
    let k = clampZ(load(KEY) || 1), on = false, saveT = 0, W = 0, H = 0;
    // анимация: цель, точка экрана, которая стоит на месте, и кадр
    let tk = k, anchor = null, tau = TAU_STEP, raf = 0, lastT = 0;

    const sizer = document.createElement('div');
    sizer.className = 'tz-sizer';
    tree.before(sizer); sizer.appendChild(tree);

    const bar = document.createElement('div');
    bar.className = 'tree-zoom'; bar.hidden = true;
    bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Масштаб таблицы');
    bar.innerHTML = '<span class="ctl-label">Масштаб</span>' +
      '<button type="button" class="chip" data-z="out" aria-label="Уменьшить таблицу">−</button>' +
      '<button type="button" class="chip tz-val" data-z="reset" title="Вернуть 100%">100%</button>' +
      '<button type="button" class="chip" data-z="in" aria-label="Увеличить таблицу">+</button>' +
      '<button type="button" class="chip" data-z="fit" title="Уменьшить так, чтобы все ветки поместились по ширине">Вся таблица</button>' +
      '<span class="tz-hint">Ctrl + колёсико — тоже масштаб</span>';
    const field = mode.querySelector('.study-search-field');
    if (field) {
      const row = document.createElement('div');
      row.className = 'study-search-row';
      field.closest('.study-search').classList.add('study-search-with-zoom');
      field.before(row);
      row.append(field, bar);
    } else {
      scroller.before(bar);
    }
    const val = bar.querySelector('.tz-val');

    const isGrid = () => !mode.hidden && getComputedStyle(tree).display === 'grid';
    // натуральный размер таблицы (layout-размер, transform на него не влияет)
    function measure() {
      const w = tree.offsetWidth, h = tree.offsetHeight;
      if (w > 0 && h > 0) { W = w; H = h; }
    }
    // самый мелкий масштаб: таблица ровно во всю ширину области прокрутки
    function minK() {
      const available = scroller.clientWidth;
      if (!(W > 0 && available > 0)) return MIN;
      return Math.min(1, Math.max(MIN, Math.floor(available / W * 1000) / 1000));
    }
    const limit = v => clamp(clampZ(v), minK(), MAX);
    function show(v) {
      val.textContent = Math.round(v * 100) + '%';
      bar.querySelector('[data-z="out"]').disabled = !on || v <= minK() + 0.001;
      bar.querySelector('[data-z="in"]').disabled = v >= MAX - 0.001;
    }
    function save() { clearTimeout(saveT); saveT = setTimeout(() => store(KEY, String(clampZ(k))), 250); }

    // колонка уровней у левого края (запасной вариант без scroll-timeline)
    function stick() {
      if (NATIVE_STICK || !on) return;
      const x = scroller.scrollLeft / k;
      tree.querySelectorAll(':scope > .lvl-label, :scope > .corner').forEach(el => {
        el.style.transform = x > 0.5 ? 'translateX(' + x + 'px)' : '';
      });
    }
    // размеры для масштаба v; прокрутку не трогает
    function size(v) {
      tree.style.transform = v === 1 ? '' : 'scale(' + v + ')';
      sizer.style.width = W * v + 'px';
      sizer.style.height = H * v + 'px';
      // насколько (в px таблицы) колонка уровней сдвигается при полной прокрутке вправо
      tree.style.setProperty('--tz-max', Math.max(0, W - scroller.clientWidth / v) + 'px');
    }
    // главный шаг: масштаб nv, точка экрана (ax, ay) остаётся на месте
    function apply(nv, ax, ay) {
      if (!(W > 0)) { k = nv; return; }
      const s = sizer.getBoundingClientRect(), sr = scroller.getBoundingClientRect();
      if (ax == null) ax = (Math.max(sr.left, 0) + Math.min(sr.right, innerWidth)) / 2;
      if (ay == null) ay = (Math.max(s.top, 0) + Math.min(s.bottom, innerHeight)) / 2;
      // точка — внутри видимой части таблицы
      ax = clamp(ax, Math.max(s.left, sr.left), Math.min(s.right, sr.right));
      ay = clamp(ay, Math.max(s.top, 0), Math.min(s.bottom, innerHeight));
      const cx = (ax - s.left) / k, cy = (ay - s.top) / k;
      const docTop = s.top + scrollY, off = s.left - sr.left + scroller.scrollLeft;
      k = nv; size(k);
      const sl = clamp(off + cx * k - (ax - sr.left), 0, Math.max(0, W * k - scroller.clientWidth));
      if (scroller.scrollLeft !== sl) scroller.scrollLeft = sl;
      const wy = docTop + cy * k - ay;
      if (scrollY !== wy) window.scrollTo(scrollX, Math.max(0, wy));
      stick(); show(k);
    }

    function frame(t) {
      raf = 0;
      const dt = Math.min(64, Math.max(1, t - (lastT || t - 16)));
      lastT = t;
      const f = 1 - Math.exp(-dt / tau);
      const lk = Math.log(k), lt = Math.log(tk);
      let nv = Math.exp(lk + (lt - lk) * f);
      if (Math.abs(lt - Math.log(nv)) < 0.002) nv = tk;
      apply(nv, anchor && anchor.x, anchor && anchor.y);
      if (nv !== tk) raf = requestAnimationFrame(frame);
      else { anchor = null; save(); }
    }
    // nv — новая цель; (ax, ay) — точка экрана, которая стоит на месте; opt.tau — мягкость
    function zoomTo(nv, ax, ay, opt) {
      if (!on) return;
      opt = opt || {};
      tk = limit(nv);
      anchor = ax == null && ay == null ? null : { x: ax, y: ay };
      closeTip();
      if (opt.toLeft) { scroller.scrollLeft = 0; anchor = { x: scroller.getBoundingClientRect().left, y: ay }; }
      if (RM.matches || opt.instant) {
        if (raf) { cancelAnimationFrame(raf); raf = 0; }
        apply(tk, ax, ay); anchor = null; save(); return;
      }
      tau = opt.tau || TAU_STEP;
      if (!raf) { lastT = 0; raf = requestAnimationFrame(frame); }
      show(tk);
    }
    // остановить анимацию там, где она сейчас (пользователь начал прокручивать или нажал что-то)
    function stop() {
      if (!raf) return;
      cancelAnimationFrame(raf); raf = 0; tk = k; anchor = null; save();
    }

    function enable() {
      on = true;
      measure();
      scroller.classList.add('tz-on'); sizer.classList.add('on');
      tk = k = limit(k);
      size(k); stick();
    }
    function disable() {
      stop(); on = false;
      scroller.classList.remove('tz-on'); sizer.classList.remove('on');
      tree.style.transform = ''; tree.style.removeProperty('--tz-max');
      sizer.style.width = sizer.style.height = '';
      tree.querySelectorAll(':scope > .lvl-label, :scope > .corner').forEach(el => { el.style.transform = ''; });
    }
    function sync() {
      const now = isGrid();
      if (now && !on) enable(); else if (!now && on) disable();
      bar.hidden = !on;
      if (on) {
        measure();
        const m = minK();
        if (k < m - 0.001) { tk = k = m; save(); }
        size(k); stick();
      }
      show(on ? tk : k);
    }

    bar.addEventListener('click', ev => {
      const b = ev.target.closest('[data-z]'); if (!b || b.disabled || !on) return;
      // следующий шаг кнопки считаем от цели текущей анимации, а не от промежуточного кадра
      const z = b.dataset.z, cur = tk;
      if (z === 'fit') return zoomTo(minK(), null, null, { toLeft: true });
      if (z === 'reset') return zoomTo(1);
      zoomTo(z === 'in' ? (STEPS.find(x => x > cur + 0.001) || MAX)
                        : ([...STEPS].reverse().find(x => x < cur - 0.001) || MIN));
    });

    // Полоса веток: переход к ветке с учётом масштаба (ветка встаёт сразу за колонкой уровней).
    const jn = mode.querySelector('.jumpnav');
    if (jn) jn.addEventListener('click', ev => {
      const bt = ev.target.closest('button[data-key]');
      if (!bt || !on) return;
      const h = tree.querySelector('.bhead[data-branch="' + bt.dataset.key + '"]'); if (!h) return;
      ev.stopPropagation(); stop();
      const lab = tree.querySelector('.lvl-label'), lw = lab ? lab.offsetWidth + 8 : 140;
      scroller.scrollTo({ left: Math.max(0, (h.offsetLeft - lw) * k), behavior: RM.matches ? 'auto' : 'smooth' });
    }, true);

    addEventListener('resize', sync);
    scroller.addEventListener('scroll', stick, { passive: true });
    // содержимое таблицы меняется (поиск, фильтры, прогресс) — пересчитываем натуральный размер
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { if (on) sync(); }).observe(tree);
    // режим (Правила/Лексика), вид таблицы слов, оформление и шрифт переключаются атрибутами
    new MutationObserver(sync).observe(mode, { attributes: true, attributeFilter: ['hidden'] });
    new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ['data-wview', 'data-skin', 'data-fs'] });
    sync();

    // таблица хотя бы частично видна: иначе Ctrl + колёсико остаётся обычным масштабом браузера
    const visible = () => { const r = scroller.getBoundingClientRect(); return r.bottom > 40 && r.top < innerHeight - 40; };
    let gk = 1;
    controllers.push({
      active: () => on && (!!raf || visible()),
      // Safari на Mac: щипок тачпада приходит жестом, а не Ctrl + колёсико
      gesture(ev, phase) {
        if (phase === 'start') { gk = tk; return; }
        zoomTo(gk * ev.scale, ev.clientX, ev.clientY, { tau: TAU_PINCH });
      },
      stop,
      wheel(ev) {
        // колёсико мыши: щелчок ~100 → шаг ~18%, мягко; щипок тачпада: много мелких шагов, почти сразу
        let d = ev.deltaMode === 1 ? ev.deltaY * 33 : ev.deltaMode === 2 ? ev.deltaY * 400 : ev.deltaY;
        d = clamp(d, -150, 150);
        const notch = Math.abs(d) >= 40;
        zoomTo(tk * Math.exp(-d * 0.002), ev.clientX, ev.clientY, { tau: notch ? TAU_STEP : TAU_PINCH });
      },
    });
  }

  let lastGesture = 0;
  // Одна точка входа для Ctrl + колёсико на всей странице: пока видна таблица, браузерный
  // масштаб не срабатывает (он остаётся на Ctrl + «+» / «−» и Ctrl + 0).
  document.addEventListener('wheel', ev => {
    const c = controllers.find(x => x.active());
    if (!c) return;
    if (!(ev.ctrlKey || ev.metaKey)) { c.stop(); return; }
    if (ev.target instanceof Element && ev.target.closest('.modal-back, #tip')) return;
    ev.preventDefault();
    if (now() - lastGesture < 300) return; // тот же щипок уже пришёл жестом (Safari)
    c.wheel(ev);
  }, { passive: false });
  ['gesturestart', 'gesturechange'].forEach(type => document.addEventListener(type, ev => {
    const c = controllers.find(x => x.active());
    if (!c || (ev.target instanceof Element && ev.target.closest('.modal-back, #tip'))) return;
    ev.preventDefault();
    lastGesture = now();
    c.gesture(ev, type === 'gesturestart' ? 'start' : 'change');
  }, { passive: false }));
  // перетаскивание таблицы или клавиши во время анимации — анимация останавливается
  document.addEventListener('pointerdown', ev => {
    if (ev.target instanceof Element && ev.target.closest('.tree-zoom')) return;
    controllers.forEach(c => c.stop());
  }, true);
  document.addEventListener('keydown', ev => {
    if (['Control', 'Meta', 'Shift', 'Alt'].includes(ev.key)) return;
    controllers.forEach(c => c.stop());
  }, true);

  function scan() { document.querySelectorAll('.mode').forEach(setup); }
  scan();
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
})();
