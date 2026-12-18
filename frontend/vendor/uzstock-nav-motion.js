/*!
 * UZStock — шапка, вариант «Нить»: плавное переключение разделов (Главная, Рынок, Каталог, Новости, Обратная связь, Профиль).
 * Подключить один раз: <script src="/uzstock-nav-motion.js" defer><\/script>
 *
 * Что делает:
 *  - под активным разделом светящаяся нить в цветах «Ткани рынка» (бирюзовый → фиолетовый);
 *    при смене раздела ведущий край нити убегает к новому пункту, хвост догоняет;
 *  - при наведении на неактивный пункт под ним проступает серая черта;
 *  - выпадающие меню «Рынок» и «Новости» появляются за 0,18 с, стрелка ▾ поворачивается;
 *  - новая страница раскрывается сверху вниз;
 *  - при «уменьшить движение» в системе всё без анимации.
 * Опирается на классы .topbar-nav, .topbar-nav-btn(.active), .nav-dd-wrap, .nav-dd-caret, .nav-dd-panel,
 * .app-shell-wrap (класс view-* меняется при смене раздела), main.content и html[data-theme="dark"].
 */
(function () {
  'use strict';
  var EASE = 'cubic-bezier(.22,1,.36,1)';
  var PAD = 10;   // отступ нити от краёв пункта = горизонтальный padding кнопки
  var CSS = [
    '.topbar-nav{position:relative;isolation:isolate;--uzn-a:#2fb3a3;--uzn-b:#7a6cf0}',
    '[data-theme="dark"] .topbar-nav{--uzn-a:#3cc2b2;--uzn-b:#8b7cff}',
    '.uzn-thread{position:absolute;bottom:4px;left:0;right:100%;height:2px;border-radius:2px;pointer-events:none;z-index:2;background:linear-gradient(90deg,var(--uzn-a),var(--uzn-b))}',
    '.uzn-thread::before{content:"";position:absolute;inset:-3px 0;border-radius:4px;background:inherit;filter:blur(5px);opacity:.55}',
    '.topbar-nav>.topbar-nav-btn,.topbar-nav>.nav-dd-wrap>.topbar-nav-btn:first-child{position:relative}',
    '.topbar-nav>.topbar-nav-btn::after,.topbar-nav>.nav-dd-wrap>.topbar-nav-btn:first-child::after{content:"";position:absolute;left:' + PAD + 'px;right:' + PAD + 'px;bottom:4px;height:2px;border-radius:2px;background:currentColor;opacity:.4;transform:scaleX(0);transition:transform .22s ' + EASE + ';pointer-events:none}',
    '.topbar-nav>.topbar-nav-btn:not(.active):hover::after,.topbar-nav>.nav-dd-wrap:hover>.topbar-nav-btn:first-child:not(.active)::after{transform:scaleX(1)}',
    '.nav-dd-caret{display:inline-block;transition:transform .22s ' + EASE + '}',
    '.nav-dd-wrap:hover .nav-dd-caret,.nav-dd-wrap:focus-within .nav-dd-caret{transform:rotate(180deg)}',
    '.nav-dd-panel{animation:uzn-dd .18s ' + EASE + ' both}',
    '@keyframes uzn-dd{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}',
    'main.content.uzn-enter{animation:uzn-wipe .4s ' + EASE + ' both}',
    '@keyframes uzn-wipe{from{clip-path:inset(0 0 100% 0);transform:translateY(-6px)}to{clip-path:inset(0 0 0 0);transform:none}}',
    '@media (prefers-reduced-motion:reduce){.uzn-thread,.topbar-nav-btn::after,.nav-dd-caret{transition:none!important}.nav-dd-panel,main.content.uzn-enter{animation:none!important}}'
  ].join('\n');

  function init() {
    var nav = document.querySelector('.topbar-nav');
    if (!nav) return setTimeout(init, 200);
    if (nav.querySelector('.uzn-thread')) return;

    var st = document.createElement('style'); st.id = 'uzn-css'; st.textContent = CSS; document.head.appendChild(st);
    var thread = document.createElement('span'); thread.className = 'uzn-thread'; thread.setAttribute('aria-hidden', 'true');
    nav.appendChild(thread);

    function items() {
      return Array.prototype.slice.call(nav.querySelectorAll(':scope>.topbar-nav-btn, :scope>.nav-dd-wrap>.topbar-nav-btn:first-child'));
    }
    var cur = null;
    function move(animate) {
      var list = items(), a = list.filter(function (b) { return b.classList.contains('active'); })[0];
      if (!a || !a.offsetWidth) { thread.style.opacity = '0'; cur = null; return; }
      thread.style.opacity = '1';
      var n = nav.getBoundingClientRect(), r = a.getBoundingClientRect();
      var L = r.left - n.left + PAD, R = n.right - r.right + PAD;
      if (!animate || !cur || cur === a) {
        thread.style.transition = 'none';
      } else {
        var right = list.indexOf(a) > list.indexOf(cur);
        // ведущий край тянется первым, хвост догоняет с небольшим нахлёстом
        thread.style.transition = right
          ? 'right .24s ' + EASE + ', left .3s ' + EASE + ' .14s'
          : 'left .24s ' + EASE + ', right .3s ' + EASE + ' .14s';
      }
      thread.style.left = L + 'px'; thread.style.right = R + 'px';
      cur = a;
    }

    // смена активного пункта
    new MutationObserver(function (ms) {
      if (ms.some(function (m) { return m.target.classList && m.target.classList.contains('topbar-nav-btn'); })) move(true);
    }).observe(nav, {attributes: true, attributeFilter: ['class'], subtree: true});

    // раскрытие новой страницы
    var shell = document.querySelector('.app-shell-wrap'), lastView = shell && shell.className;
    if (shell) new MutationObserver(function () {
      if (shell.className === lastView) return; lastView = shell.className;
      var m = document.querySelector('main.content'); if (!m) return;
      m.classList.remove('uzn-enter'); void m.offsetWidth; m.classList.add('uzn-enter');
    }).observe(shell, {attributes: true, attributeFilter: ['class']});

    window.addEventListener('resize', function () { move(false); });
    if (document.fonts) document.fonts.ready.then(function () { move(false); });
    move(false);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
