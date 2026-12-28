// Movements measured alike on an idle computer and on one that draws a few frames a second.

/** A busy computer: every frame of the page takes `ms` to make. */
export const slowFrames = (page, ms) => page.addInitScript(ms => {
  const work = () => { for (const from = performance.now(); performance.now() - from < ms;); requestAnimationFrame(work); };
  requestAnimationFrame(work);
}, ms);

const settle = () => document.getAnimations().filter(move => Number.isFinite(move.effect.getComputedTiming().endTime)).forEach(move => move.finish());

/** Slows the page's CSS movements to a hundredth, so that none is over before it is
 * measured, however long a frame takes. Those under way end now: a click waits for them. */
export async function slowMotion(page) {
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Animation.enable');
  await devtools.send('Animation.setPlaybackRate', { playbackRate: .01 });
  await page.evaluate(settle);
}

/**
 * Where `property` of `selector` stands at every tenth of the movement now
 * under way, which is then brought to its end; [] when nothing moves. Taken
 * three frames after the change, when whatever could cut it short has: counting
 * the places seen on the screen would measure the computer's speed instead.
 * Needs `slowMotion`.
 */
export async function stepsOf(page, selector, property) {
  const places = await page.evaluate(async ([selector, property]) => {
    for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
    const element = document.querySelector(selector);
    const moves = element.getAnimations().filter(move => move.transitionProperty === property);
    const places = [];
    for (const move of moves) {
      move.pause();
      for (let step = 0; step <= 10; step++) {
        move.currentTime = move.effect.getComputedTiming().endTime * Math.min(step / 10, .999);
        places.push(parseFloat(getComputedStyle(element)[property]));
      }
    }
    return places;
  }, [selector, property]);
  await page.evaluate(settle);
  return places;
}
