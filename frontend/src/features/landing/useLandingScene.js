import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { PANEL_SPOT, approach, fits, introAt, panelAt, photoTransform, sceneAt, stampTransform } from './landingScene.js';

const now = () => globalThis.performance?.now() ?? 0;

/** Moves the photos, the shade, the stamp and the opening texts with the scroll.
 *  It draws only while something is still moving, and measures only on resize. */
export function useLandingScene() {
  const story = useRef(null), stage = useRef(null), after = useRef(null);
  const ruler = useRef(null), photo = useRef(null), dim = useRef(null), stamp = useRef(null), stampBlock = useRef(null);
  const reveal = useRef(() => {});
  // The prepared HTML may already have started the opening; carry on from there.
  const [[introStarted, introDelay]] = useState(() => {
    const root = globalThis.document?.documentElement;
    const at = Number(root?.dataset.landingAt) || now();
    if (root) root.dataset.landingAt = String(at);
    return [at, `${(at - now()).toFixed(0)}ms`];
  });

  useLayoutEffect(() => {
    const root = document.documentElement;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const touch = matchMedia('(pointer: coarse)').matches;
    const seconds = touch ? 0.6 : 1;
    const shown = { p: 0, q: 0, stamp: 0, x: 0, y: 0 }, mouse = { x: 0, y: 0 };
    const written = {};
    let metrics = null, frame = 0, last = 0;

    const write = (key, element, property, value) => {
      if (!element || written[key] === value) return;
      written[key] = value;
      element.style[property] = value;
    };
    const panels = [...stage.current.children].filter(element => element.matches('.landing-panel'));
    const measure = () => {
      // The smallest height a phone's own bars leave, whatever they do now.
      const view = ruler.current.offsetHeight;
      story.current.toggleAttribute('data-flow', !fits({
        view, header: document.querySelector('.topbar')?.offsetHeight || 0,
        texts: panels.map(panel => ({ height: panel.firstElementChild.offsetHeight, below: parseFloat(getComputedStyle(panel).paddingBottom) })),
      }));
      const top = element => element.getBoundingClientRect().top + window.scrollY;
      metrics = {
        view,
        storyTop: top(story.current), storyHeight: story.current.offsetHeight, stageHeight: stage.current.offsetHeight,
        afterTop: top(after.current), afterHeight: after.current.offsetHeight,
        stampTop: top(stampBlock.current), stampHeight: stampBlock.current.offsetHeight,
      };
    };
    const draw = time => {
      frame = 0;
      const elapsed = last ? Math.min(time - last, 100) : 16;
      last = time;
      const target = sceneAt(window.scrollY, metrics);
      const panel = panelAt(target.p);
      if (written.panel !== panel) { written.panel = panel; stage.current.dataset.panel = panel; }
      const scrolled = window.scrollY > 40;
      if (written.scrolled !== scrolled) { written.scrolled = scrolled; root.toggleAttribute('data-landing-scrolled', scrolled); }
      const goal = { p: target.p, q: target.q, stamp: target.stamp, x: mouse.x, y: mouse.y };
      for (const key of Object.keys(goal)) shown[key] = still ? goal[key] : approach(shown[key], goal[key], elapsed, seconds);
      const intro = still ? 1 : introAt(now() - introStarted);
      // The day and the night photo move as one.
      // With less motion asked for, the photo stands where the drawing back ends.
      const moved = photoTransform(still ? { p: 1, q: 0 } : { ...shown, intro });
      if (photo.current && written.photo !== moved) {
        written.photo = moved;
        for (const image of photo.current.querySelectorAll('img')) image.style.transform = moved;
      }
      write('dim', dim.current, 'opacity', target.dim.toFixed(3));
      if (!still) write('stamp', stamp.current, 'transform', stampTransform(shown.stamp));
      if (intro < 1 || Object.keys(goal).some(key => shown[key] !== goal[key])) schedule();
      else last = 0;
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(draw); };
    const remeasure = () => { measure(); schedule(); };
    const point = event => {
      if (event.pointerType !== 'mouse') return;
      mouse.x = event.clientX / window.innerWidth - 0.5;
      mouse.y = event.clientY / window.innerHeight - 0.5;
      schedule();
    };

    measure();
    // Arriving in the middle of the page starts there, without a ride through it.
    Object.assign(shown, sceneAt(window.scrollY, metrics));
    schedule();
    const sizes = new ResizeObserver(remeasure);
    for (const element of [ruler.current, story.current, after.current, ...panels.map(panel => panel.firstElementChild)]) sizes.observe(element);
    window.addEventListener('scroll', schedule, { passive: true });
    if (!still) window.addEventListener('pointermove', point, { passive: true });
    reveal.current = panel => {
      if (stage.current.dataset.panel === panel) return;
      const run = metrics.storyHeight - metrics.stageHeight;
      if (run > 0) window.scrollTo({ top: metrics.storyTop + run * PANEL_SPOT[panel], behavior: 'instant' });
    };
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('pointermove', point);
      root.removeAttribute('data-landing-scrolled');
      reveal.current = () => {};
    };
  }, [introStarted]);

  return {
    refs: { story, stage, after, ruler, photo, dim, stamp, stampBlock },
    // Zero or negative: how long ago the opening began.
    introDelay,
    showPanel: useCallback(panel => reveal.current(panel), []),
  };
}
