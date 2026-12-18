/*!
 * UZStock — плавные вкладки и переключатели по всему сайту (в пару к шапке «Нить»).
 * Подключить один раз: <script src="/uzstock-tabs-motion.js" defer><\/script>
 *
 * 1. Выделение активной вкладки переезжает к новой, а не перескакивает: передний край убегает,
 *    задний догоняет (как нить в шапке). Вид выделения у каждой группы свой и не меняется —
 *    скрипт копирует фон, рамку, тень и скругление активной кнопки.
 *    Работает для любой группы кнопок, где активна ровно одна (класс active/selected
 *    или aria-selected/aria-pressed="true"): Карта / Динамика / Таблица, Акции / Облигации / Вне листинга,
 *    Все / Обыкн. / Прив., Сессия / 1Н / … / YTD, вкладки компании в Каталоге, Годовые / Кварталы,
 *    Таблица / График, С 2020 / С 2015 и любые новые.
 * 2. Содержимое под вкладкой меняется плавно:
 *    — смена вида (Карта ↔ Таблица, вкладки компании, разделы отчётности): новое въезжает на 14 px
 *      с той стороны, куда переключили, за 0,26 с;
 *    — смена фильтра или периода: таблица мягко «моргает» (прозрачность 0,55 → 1 за 0,22 с), без сдвига.
 * 3. При «уменьшить движение» в системе всё без анимации.
 */
(function () {
  'use strict';
  var EASE = 'cubic-bezier(.22,1,.36,1)';
  var SKIP = '.topbar, .topbar-nav, table, .catalog-company-list, .market-session-weave, .market-th-inner, .market-ticker-cell-inner, .uzh, [data-uzt-skip]';
  var MAX_ITEMS = 12;

  // где лежит содержимое, которое меняет группа: view — смена вида, data — обновление данных
  var CONTENT = [
    {sel: '.market-view-toggle', kind: 'view', find: function (g) { return after(g.closest('.market-board-head')).filter(function (el) { return !el.matches('.market-filterbar'); }); }},
    {sel: '.terminal-tabs', kind: 'view', find: function (g) { return after(g.closest('.terminal-tabs-row')); }},
    {sel: '.fc-subnav > *', kind: 'view', find: function (g) { return after(g.closest('.fc-subnav')); }},
    {sel: '.market-type-control, .market-subtype-control, .market-period-control', kind: 'data', find: function () { return all('.market-table-wrap'); }},
    {sel: '.fc-segment', kind: 'data', find: function (g) { var s = g.closest('.financial-columns'); return s ? all('.fc-scroll', s) : []; }},
    {sel: '.fin-freq', kind: 'data', find: function () { return all('.terminal-analytics'); }}
  ];

  var CSS = [
    '.uzt-g{position:relative;isolation:isolate}',
    '.uzt-g>.uzt-b{position:relative;z-index:1;background-color:transparent!important;background-image:none!important;box-shadow:none!important;border-color:transparent!important}',
    '.uzt-g>.uzt-b:not(.uzt-on):hover{background-color:color-mix(in srgb,currentColor 7%,transparent)!important}',
    '.uzt-read>.uzt-b{transition:none!important}',
    '.uzt-glide{position:absolute;z-index:0;pointer-events:none;box-sizing:border-box}',
    '.uzt-view{animation:uzt-view .26s ' + EASE + ' both}',
    '@keyframes uzt-view{from{opacity:0;transform:translateX(calc(var(--uzt-dir,1) * 14px))}to{opacity:1;transform:none}}',
    '.uzt-data{animation:uzt-data .22s ease-out both}',
    '@keyframes uzt-data{from{opacity:.55}to{opacity:1}}',
    '@media (prefers-reduced-motion:reduce){.uzt-glide{transition:none!important}.uzt-view,.uzt-data{animation:none!important}}'
  ].join('\n');

  function all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function after(el) { var out = []; if (!el) return out; for (var n = el.nextElementSibling; n; n = n.nextElementSibling) out.push(n); return out; }
  function isOn(b) {
    return /(^|\s)(active|selected|is-active|current)(\s|$)/.test(b.className) ||
      b.getAttribute('aria-selected') === 'true' || b.getAttribute('aria-pressed') === 'true';
  }
  function buttons(g) { return Array.prototype.filter.call(g.children, function (c) { return c.tagName === 'BUTTON' && !c.classList.contains('uzt-glide'); }); }
  function replay(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }

  var groups = new Map();   // group -> state

  function look(g, a) {     // стиль активной кнопки, как его задал сайт
    g.classList.add('uzt-read'); g.classList.remove('uzt-g');
    var c = getComputedStyle(a);
    var s = {bg: c.backgroundColor, img: c.backgroundImage, sh: c.boxShadow, rad: c.borderRadius,
             bw: c.borderTopWidth + ' ' + c.borderRightWidth + ' ' + c.borderBottomWidth + ' ' + c.borderLeftWidth,
             bc: c.borderTopColor + ' ' + c.borderRightColor + ' ' + c.borderBottomColor + ' ' + c.borderLeftColor, bs: c.borderTopStyle};
    g.classList.add('uzt-g'); g.classList.remove('uzt-read');
    return s;
  }

  function place(st, a, animate) {
    var g = st.g, glide = st.glide;
    var gr = g.getBoundingClientRect(), r = a.getBoundingClientRect();
    var bl = g.clientLeft, bt = g.clientTop;
    var L = r.left - gr.left - bl, T = r.top - gr.top - bt;
    var R = g.clientWidth - (L + r.width), B = g.clientHeight - (T + r.height);
    if (!animate || !st.cur) {
      glide.style.transition = 'none';
    } else if (st.cur === a) {
      // UZStock: sync() marking the buttons wakes the observer once more in the same
      // moment; keep the glide that has just started instead of cutting it short.
    } else {
      var list = buttons(g), right = list.indexOf(a) > list.indexOf(st.cur);
      var sameRow = Math.abs(st.top - T) < 2;
      var fast = '.22s ' + EASE, slow = '.34s ' + EASE + ' .06s';
      st.until = performance.now() + 450;   // UZStock: see the ResizeObserver below
      glide.style.transition = !sameRow
        ? 'left .3s ' + EASE + ', right .3s ' + EASE + ', top .3s ' + EASE + ', bottom .3s ' + EASE
        : right ? 'right ' + fast + ', left ' + slow + ', top 0s, bottom 0s'
                : 'left ' + fast + ', right ' + slow + ', top 0s, bottom 0s';
    }
    glide.style.left = L + 'px'; glide.style.right = R + 'px'; glide.style.top = T + 'px'; glide.style.bottom = B + 'px';
    st.top = T;
  }

  function paint(st) {
    var s = st.look, gl = st.glide.style;
    gl.backgroundColor = s.bg; gl.backgroundImage = s.img; gl.boxShadow = s.sh; gl.borderRadius = s.rad;
    gl.borderWidth = s.bw; gl.borderStyle = s.bs; gl.borderColor = s.bc;
  }

  function sync(st, animate) {
    var list = buttons(st.g), a = list.filter(isOn)[0];
    // классы меняем только если надо: любая запись в class вызывает наблюдатель снова
    list.forEach(function (b) {
      if (!b.classList.contains('uzt-b')) b.classList.add('uzt-b');
      if (b.classList.contains('uzt-on') !== (b === a)) b.classList.toggle('uzt-on', b === a);
    });
    if (!a || !a.offsetWidth) { st.glide.style.opacity = '0'; st.cur = null; return; }
    st.glide.style.opacity = '1';
    var prev = st.cur;
    place(st, a, animate);
    st.cur = a;
    if (animate && prev && prev !== a && prev.isConnected) content(st.g, list.indexOf(a) - list.indexOf(prev));
  }

  function content(g, delta) {
    for (var i = 0; i < CONTENT.length; i++) {
      var c = CONTENT[i];
      if (!g.matches(c.sel)) continue;
      requestAnimationFrame(function () {   // дождаться, пока сайт отрисует новое содержимое
        c.find(g).forEach(function (el) {
          if (c.kind === 'view') { el.style.setProperty('--uzt-dir', delta < 0 ? -1 : 1); replay(el, 'uzt-view'); }
          else replay(el, 'uzt-data');
        });
      });
      return;
    }
  }

  function adopt(g) {
    if (groups.has(g) || g.closest(SKIP)) return;
    var list = buttons(g);
    if (list.length < 2 || list.length > MAX_ITEMS) return;
    // только «чистые» группы: внутри одни кнопки (так отсекаются строки таблиц, карточки и т.п.)
    if (g.children.length !== list.length) return;
    var on = list.filter(isOn);
    if (on.length !== 1) return;
    if (getComputedStyle(g).flexDirection.indexOf('column') === 0) return;
    if (getComputedStyle(g).position === 'static') g.style.position = 'relative';
    var glide = document.createElement('span'); glide.className = 'uzt-glide'; glide.setAttribute('aria-hidden', 'true');
    var st = {g: g, glide: glide, cur: null, top: 0, look: null};
    list.forEach(function (b) { b.classList.add('uzt-b'); });
    st.look = look(g, on[0]);
    g.insertBefore(glide, g.firstChild);
    paint(st); sync(st, false);
    groups.set(g, st);
    st.mo = new MutationObserver(function (ms) {
      var relevant = ms.some(function (m) { return m.target !== glide; });
      if (relevant) sync(st, true);
    });
    st.mo.observe(g, {attributes: true, attributeFilter: ['class', 'aria-selected', 'aria-pressed'], subtree: true, childList: true});
    // UZStock: a choice can change the group's own size (Акции → Облигации leaves the
    // filter bar with fewer controls); while the glide is under way it follows on.
    if (window.ResizeObserver) { st.ro = new ResizeObserver(function () { if (st.cur) place(st, st.cur, performance.now() < (st.until || 0)); }); st.ro.observe(g); }
  }

  function scan() {
    groups.forEach(function (st, g) { if (!g.isConnected) { st.mo.disconnect(); if (st.ro) st.ro.disconnect(); groups.delete(g); } });
    var seen = new Set();
    all('button').forEach(function (b) { var p = b.parentElement; if (p && !seen.has(p)) { seen.add(p); adopt(p); } });
  }

  function retheme() {   // тема сменилась — перечитать вид выделения
    setTimeout(function () {
      groups.forEach(function (st) { if (!st.cur) return; st.look = look(st.g, st.cur); paint(st); });
    }, 260);
  }

  function init() {
    var css = document.createElement('style'); css.id = 'uzt-css'; css.textContent = CSS; document.head.appendChild(css);
    scan();
    var pending = false;
    // новые группы появляются при смене страницы; проверяем не чаще раза в 300 мс
    new MutationObserver(function (ms) {
      if (pending) return;
      var added = ms.some(function (m) { return m.addedNodes.length && Array.prototype.some.call(m.addedNodes, function (n) { return n.nodeType === 1 && (n.tagName === 'BUTTON' || n.querySelector && n.querySelector('button')); }); });
      if (!added) return;
      pending = true;
      setTimeout(function () { pending = false; scan(); }, 300);
    }).observe(document.body, {childList: true, subtree: true});
    new MutationObserver(retheme).observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme', 'class']});
    if (document.fonts) document.fonts.ready.then(function () { groups.forEach(function (st) { if (st.cur) place(st, st.cur, false); }); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
