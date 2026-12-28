import { test, expect } from '@playwright/test';
import { selectLanguage, toggleTheme } from './language-control.js';
import { landingStocks, setupLanding, setupLandingMember } from './landing-fixtures.js';
import { landingSummary, setupGuestLanding } from './landing-summary.js';

const NIGHT = 'rgb(12, 10, 19)';
const DAY = 'rgb(255, 255, 255)';
// The page follows the theme: a night scene in the dark one, a day scene in the light one.
const SCENE = {
  dark: { page: NIGHT, ink: 'rgb(236, 232, 243)', photo: 'night' },
  light: { page: DAY, ink: 'rgb(28, 24, 48)', photo: 'day' },
};
// Both photos stay on the page: the night lies over the day under a mask that the
// theme lowers (night) or lifts (day).
const shownPhoto = page => page.locator('.lp-layer-night').evaluate(el => ({ '0px 0px': 'night', '0px 100%': 'day' })[getComputedStyle(el).maskPosition] || 'moving');
const photoOf = (page, theme) => page.locator(theme === 'light' ? '.landing-photo .lp-day' : '.landing-photo .lp-night');
const TITLES = { ru: 'Большая картина. За каждой компанией.', uz: 'Katta manzara. Har bir kompaniya ortida.', en: 'The bigger picture. Behind every company.' };
const rows = page => page.locator('.landing-market .landing-tile[data-ticker]');
const panels = page => page.locator('.landing-panel').evaluateAll(all => all.map(el => Number(getComputedStyle(el).opacity)));
const fits = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

async function scrollStory(page, progress) {
  await page.evaluate(p => {
    const story = document.querySelector('.landing-story'), stage = document.querySelector('.landing-stage');
    window.scrollTo(0, (story.offsetHeight - stage.offsetHeight) * p);
  }, progress);
}

for (const sample of [
  { width: 1440, height: 900, theme: 'dark', language: 'ru' },
  { width: 1440, height: 900, theme: 'light', language: 'en' },
  { width: 768, height: 1024, theme: 'light', language: 'uz' },
  { width: 390, height: 844, theme: 'light', language: 'ru' },
  { width: 390, height: 844, theme: 'dark', language: 'uz' },
  { width: 320, height: 568, theme: 'dark', language: 'en' },
  { width: 320, height: 568, theme: 'light', language: 'ru' },
]) {
  test(`the page is the ${sample.theme} scene at ${sample.width}px, ${sample.language}`, async ({ page }, testInfo) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await setupGuestLanding(page, { ...sample, motion: 'reduce' });
    await page.goto(sample.language === 'uz' ? '/uz' : '/');
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toHaveText(TITLES[sample.language]);
    expect(await heading.evaluate(el => getComputedStyle(el).fontFamily)).toMatch(/^Unbounded/);
    const scene = SCENE[sample.theme];
    await expect(page.locator('body')).toHaveCSS('background-color', scene.page);
    await expect(heading).toHaveCSS('color', scene.ink);
    await expect(page.locator('.topbar .brand-title')).toHaveCSS('color', scene.ink);
    await expect.poll(() => shownPhoto(page)).toBe(scene.photo);
    await expect(rows(page)).toHaveCount(8);
    await expect(page.locator('.landing-steps > li')).toHaveCount(4);
    await expect(page.locator('.landing-news-row')).toHaveCount(3);
    await expect(page.locator('.landing-company-example')).toHaveCount(2);
    expect(await fits(page)).toBe(true);
    // Nothing is cut inside its own box: a word too long for a small phone.
    expect(await page.locator('.landing-view :is(h1, h2, h3, dd, .landing-button, .landing-tile-price)').evaluateAll(all =>
      all.filter(el => el.getBoundingClientRect().right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 2).map(el => el.textContent))).toEqual([]);
    // The title's lines rise out of a clip, which must not cut the tails of letters.
    expect(await heading.locator('.landing-line').evaluateAll(all => all.filter(line => {
      const text = line.firstElementChild, size = parseFloat(getComputedStyle(text).fontSize);
      return line.getBoundingClientRect().bottom - text.getBoundingClientRect().bottom < size * .2;
    }).length)).toBe(0);
    if (sample.width < 700) {
      const small = await page.locator('.landing-view :is(.landing-button, .landing-tile-head button, .landing-leaders a)').evaluateAll(all =>
        all.filter(el => el.getBoundingClientRect().height < 44).map(el => el.textContent));
      expect(small).toEqual([]);
    }
    await page.screenshot({ path: testInfo.outputPath('home.png') });
    expect(errors).toEqual([]);
  });
}

for (const width of [1440, 390]) {
  test(`one text is always on screen while the opening scrolls at ${width}px`, async ({ page }) => {
    await setupGuestLanding(page, { width, height: width === 390 ? 844 : 900 });
    await page.goto('/');
    await expect(rows(page)).toHaveCount(8);
    await unpainted(page);
    for (let p = 0; p <= 1.001; p += 0.05) {
      await scrollStory(page, p);
      await expect.poll(() => panels(page), { message: `at ${p.toFixed(2)}`, timeout: 3000 }).toEqual(
        p < 0.135 ? [1, 0, 0] : p < 0.535 ? [0, 1, 0] : [0, 0, 1]);
    }
  });
}

for (const [language, hint] of [['ru', 'Листайте, чтобы увидеть всю площадь'], ['uz', 'Butun maydonni ko‘rish uchun pastga suring'], ['en', 'Scroll to see the whole square']]) {
  test(`the hint tells what scrolling does, ${language}`, async ({ page }) => {
    await setupGuestLanding(page, { language });
    await page.goto('/');
    await expect(page.locator('.landing-story').getByText(hint)).toBeVisible();
  });
}

test('the photo draws back from 1.14 to 1 as the reader scrolls', async ({ page }) => {
  await setupGuestLanding(page);
  await page.goto('/');
  const photo = page.locator('.landing-photo .lp-night');
  const scale = () => photo.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a);
  await expect.poll(scale, { timeout: 8000 }).toBe(1.14);
  await scrollStory(page, .5);
  await expect.poll(scale).toBeCloseTo(1.07, 1);
  await scrollStory(page, 1);
  await expect.poll(scale).toBe(1);
  // The day photo under it moves the same way.
  const [day, night] = await page.locator('.landing-photo img').evaluateAll(all => ['lp-day', 'lp-night'].map(name => all.find(img => img.classList.contains(name)).style.transform));
  expect(day).toBe(night);
});

for (const [width, height] of [[1440, 900], [1280, 640], [1024, 768], [768, 1024], [390, 844], [320, 568]]) {
  test(`the photos cover the window all the way down at ${width}x${height}`, async ({ page }) => {
    await setupGuestLanding(page, { width, height });
    await page.goto('/');
    await unpainted(page);
    // The mouse lifts the photo a little too: the worst case is its highest place.
    await page.mouse.move(width / 2, 1);
    for (const part of [0, .1, .2, .3, .5, 1]) {
      await page.evaluate(part => scrollTo({ top: (document.documentElement.scrollHeight - innerHeight) * part, behavior: 'instant' }), part);
      await settled(page);
      for (const [name, box] of Object.entries(await drawnPhotos(page))) {
        expect(box.top, `${name} at ${part}`).toBeLessThanOrEqual(0.5);
        expect(box.left, `${name} at ${part}`).toBeLessThanOrEqual(0.5);
        expect(box.top + box.height, `${name} at ${part}`).toBeGreaterThanOrEqual(box.frame.height - 0.5);
        expect(box.left + box.width, `${name} at ${part}`).toBeGreaterThanOrEqual(box.frame.width - 0.5);
      }
    }
  });
}

// Changing the theme swaps the photos in place: Registan must neither grow, shrink nor move.
// Where a photo's whole picture lies in the window, also when its box shows only a part of it.
const drawnPhotos = page => page.locator('.landing-photo img').evaluateAll(all => Object.fromEntries(all.map(img => {
  const box = img.getBoundingClientRect(), frame = img.parentElement.getBoundingClientRect(), style = getComputedStyle(img);
  const ratio = 2560 / 1615;
  const [px, py] = style.objectPosition.split(' ').map(part => parseFloat(part) / 100);
  const w = Math.max(box.width, box.height * ratio), h = w / ratio;
  return [img.className, {
    left: box.left + (box.width - w) * px - frame.left, top: box.top + (box.height - h) * py - frame.top, width: w, height: h,
    frame: { width: frame.width, height: frame.height },
  }];
})));
// The scene trails the wheel and the mouse; measurements wait until it rests.
const settled = page => page.evaluate(() => new Promise(resolve => {
  const image = document.querySelector('.lp-night');
  let last = '', same = 0;
  const look = () => { same = image.style.transform === last ? same + 1 : 0; last = image.style.transform; if (same > 8) resolve(); else requestAnimationFrame(look); };
  look();
}));
// Where the photos lie and which text is lit does not depend on painting them, and painting a wide window on a
// busy computer takes most of a test's time.
const unpainted = page => page.addStyleTag({ content: '.landing-view, .landing-view * { visibility: hidden !important; }' });
const photoBoxes = page => page.locator('.landing-photo img').evaluateAll(all => Object.fromEntries(all.map(img => {
  const box = img.getBoundingClientRect(), style = getComputedStyle(img);
  return [img.className, { box: [box.left, box.top, box.width, box.height].map(Math.round), position: style.objectPosition, sizes: img.sizes }];
})));

for (const [width, height] of [[390, 844], [768, 1024], [1280, 800], [1920, 1080]]) {
  test(`the photo keeps its size and place when the theme changes at ${width}px`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await setupLanding(page, { theme: 'dark' });
    await setupLandingMember(page);
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect.poll(() => shownPhoto(page)).toBe('night');
    const before = await photoBoxes(page);
    expect(before['lp-day'].sizes).toBe(before['lp-night'].sizes);
    for (const [theme, photo] of [['light', 'day'], ['dark', 'night']]) {
      await toggleTheme(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect.poll(() => shownPhoto(page)).toBe(photo);
      expect(await photoBoxes(page)).toEqual(before);
      expect(await fits(page)).toBe(true);
    }
    expect(errors).toEqual([]);
  });
}

// The two files are framed differently, so equal boxes are not enough: the middle building
// must stand at the same spot of the window. Both pictures are laid over each other as the
// page draws them, and the best match of their outlines must be where they already are,
// for the left and the right part of the building alike (a wrong size pulls them apart).
for (const [width, height] of [[390, 844], [768, 1024], [1280, 800], [1920, 1080]]) {
  test(`the day and the night photo show the middle building at the same spot at ${width}px`, async ({ page }) => {
    await setupGuestLanding(page, { width, height });
    await page.goto('/');
    await expect(rows(page)).toHaveCount(8);
    await unpainted(page);
    for (const place of [0, 1, 'end']) {
      if (place === 'end') await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      else await scrollStory(page, place);
      await settled(page);
      const drawn = await drawnPhotos(page);
      // Every file size at the first place; where the page then moves, the smallest is enough.
      for (const file of place === 0 ? ['1440', '2560', '3840'] : ['1440']) {
        const shifts = await page.evaluate(async ({ file, day, night }) => {
          const W = 480, H = 303, unit = W / night.width;
          const outlines = async (selector, x, y, w, h) => {
            const image = new Image();
            image.src = document.querySelector(selector).srcset.split(',').map(part => part.trim().split(' ')).find(([, size]) => size === `${file}w`)[0];
            await image.decode();
            const canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
            const context = canvas.getContext('2d', { willReadFrequently: true });
            context.imageSmoothingQuality = 'high';
            context.drawImage(image, x, y, w, h);
            const { data } = context.getImageData(0, 0, W, H);
            const light = Float32Array.from({ length: W * H }, (_, i) => Math.log1p(data[i * 4] * .3 + data[i * 4 + 1] * .59 + data[i * 4 + 2] * .11));
            // How sharply the light changes, capped so that lamps do not outweigh the walls.
            return light.map((_, i) => Math.min(.5, Math.abs((light[i + 1] || 0) - (light[i - 1] || 0)) + Math.abs((light[i + W] || 0) - (light[i - W] || 0))));
          };
          const under = await outlines('.lp-night', 0, 0, W, H);
          const over = await outlines('.lp-day', (day.left - night.left) * unit, (day.top - night.top) * unit, day.width * unit, day.height * unit);
          const sums = (left, right, dx, dy) => {
            let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
            for (let y = Math.round(.47 * H); y < .78 * H; y++) for (let x = Math.round(left * W); x < right * W; x++) {
              const u = under[y * W + x], v = over[(y - dy) * W + x - dx] || 0;
              n++; a += u; b += v; aa += u * u; bb += v * v; ab += u * v;
            }
            return [n, a, b, aa, bb, ab];
          };
          const alike = ([n, a, b, aa, bb, ab]) => (n * ab - a * b) / Math.sqrt((n * aa - a * a) * (n * bb - b * b));
          const found = {};
          for (let dy = -32; dy <= 32; dy++) for (let dx = -14; dx <= 14; dx++) {
            const left = sums(.22, .475, dx, dy), right = sums(.475, .73, dx, dy);
            for (const [part, values] of Object.entries({ left, right, whole: left.map((value, i) => value + right[i]) })) {
              const score = alike(values);
              if (!(found[part]?.score >= score)) found[part] = { score, x: dx / W, y: dy / H };
            }
          }
          return found;
        }, { file, day: drawn['lp-day'], night: drawn['lp-night'] });
        const seen = `${file} at ${place}: ${JSON.stringify(shifts)}`;
        expect(Math.abs(shifts.whole.x), seen).toBeLessThanOrEqual(.005);
        expect(Math.abs(shifts.whole.y), seen).toBeLessThanOrEqual(.007);
        expect(Math.abs(shifts.left.x - shifts.right.x), seen).toBeLessThanOrEqual(.0065);
      }
    }
  });
}

// The photo drifts with the scroll and the mouse; its edge must never come into the frame.
for (const [width, height] of [[390, 844], [768, 1024], [1024, 600], [1280, 800], [1920, 1080], [2560, 1080]]) for (const [part, places] of [['opening', [0, .5]], ['end', [1, 'end']]]) {
  test(`neither photo shows its edge as the page moves at its ${part}, ${width}x${height}`, async ({ page }) => {
    await setupGuestLanding(page, { width, height });
    await page.goto('/');
    await expect(rows(page)).toHaveCount(8);
    await unpainted(page);
    for (const place of places) {
      if (place === 'end') await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      else await scrollStory(page, place);
      for (const [x, y] of [[1, 1], [width - 2, height - 2]]) {
        await page.mouse.move(x, y);
        await settled(page);
        const drawn = await drawnPhotos(page);
        // A phone's photo ends in a solid fade to the page's colour. At the foot of the page,
        // with the page's own shade over it too, nothing of its last twentieth can be seen.
        const dim = await page.locator('.landing-dim').evaluate(el => Number(getComputedStyle(el).opacity));
        for (const [name, photo] of Object.entries(drawn)) {
          const hidden = width <= 640 && dim > .75 ? photo.frame.height / 20 : 0;
          const gaps = { left: photo.left, top: photo.top, right: photo.frame.width - photo.left - photo.width, bottom: photo.frame.height - photo.top - photo.height - hidden };
          expect(Object.entries(gaps).filter(([, gap]) => gap > .5), `${name} at ${place}, mouse ${x},${y}`).toEqual([]);
        }
      }
    }
  });
}

test('a reader who asked for less motion gets no opening, parallax or drifting stamp', async ({ page }) => {
  await setupGuestLanding(page, { motion: 'reduce' });
  await page.goto('/');
  const transform = selector => page.locator(selector).evaluate(el => getComputedStyle(el).transform);
  await expect(page.locator('.landing-photo .lp-night')).toHaveCSS('transform', /matrix\(1, 0, 0, 1,/);
  await expect(page.locator('.landing-hint')).toBeHidden();
  const photo = await transform('.landing-photo .lp-night');
  await page.mouse.move(40, 40);
  await page.mouse.move(1300, 800, { steps: 4 });
  expect(await transform('.landing-photo .lp-night')).toBe(photo);
  await scrollStory(page, .5);
  await page.waitForTimeout(300);
  expect(await transform('.landing-photo .lp-night')).toBe(photo);
  const stamp = await transform('.landing-khwarizmi figure');
  await page.locator('.landing-khwarizmi').scrollIntoViewIfNeeded();
  expect(await transform('.landing-khwarizmi figure')).toBe(stamp);
});

test('the keyboard brings up the text its focus goes to', async ({ page }) => {
  await setupGuestLanding(page);
  await page.goto('/');
  await expect(rows(page)).toHaveCount(8);
  const focusable = page.locator('.landing-story a');
  await focusable.first().focus();
  for (let i = 0; i < await focusable.count(); i++) {
    await expect(focusable.nth(i)).toBeFocused();
    await expect(focusable.nth(i)).toBeInViewport();
    await expect.poll(() => focusable.nth(i).evaluate(el => getComputedStyle(el.closest('.landing-panel')).opacity)).toBe('1');
    await page.keyboard.press('Tab');
  }
});

for (const role of ['reader', 'admin']) {
  test(`the scene still follows the scroll once a ${role} is recognised`, async ({ page }) => {
    let recognise;
    await setupLanding(page);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.addInitScript(() => sessionStorage.setItem('uz_stock_analyzer_token', 'landing-reader'));
    await page.route('**/api/auth/me', route => new Promise(resolve => {
      recognise = () => resolve(route.fulfill({ json: { user: { id: 7, email: 'reader@example.test', is_admin: role === 'admin' } } }));
    }));
    await page.goto('/');
    await expect(page.locator('.lv-h1')).toBeVisible();
    await expect.poll(() => typeof recognise).toBe('function');
    recognise();
    await expect(page.getByRole('button', { name: /reader@example\.test/ })).toBeVisible();
    await expect.poll(() => panels(page)).toEqual([1, 0, 0]);
    await scrollStory(page, 0.8);
    await expect.poll(() => panels(page)).toEqual([0, 0, 1]);
    await expect.poll(() => page.locator('.landing-photo .lp-night').evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)).toBeLessThan(1.04);
  });
}

// Whether the texts fit depends on the language, the data and the fonts, not
// only on the window. None may start under the header, in either arrangement.
for (const [width, height] of [[844, 390], [320, 568], [320, 640], [375, 580], [390, 580], [1280, 562], [1280, 600], [1366, 625], [1366, 657]]) {
  for (const language of ['ru', 'uz', 'en']) {
    test(`no opening text hides under the header at ${width}x${height} in ${language}`, async ({ page }) => {
      await setupGuestLanding(page, { width, height, language, motion: 'reduce' });
      await page.goto(language === 'uz' ? '/uz' : '/');
      await expect(rows(page)).toHaveCount(8);
      await page.evaluate(() => document.fonts.ready);
      for (const [panel, text] of [['.landing-hero', 'h1'], ['.landing-leader', 'h2'], ['.landing-sectors', 'h2']]) {
        await expect.poll(() => page.evaluate(([panel, text]) => {
          const header = document.querySelector('.topbar').getBoundingClientRect().bottom;
          const story = document.querySelector('.landing-story'), stage = document.querySelector('.landing-stage');
          const box = document.querySelector(panel);
          if (story.hasAttribute('data-flow')) window.scrollTo(0, box.getBoundingClientRect().top + window.scrollY);
          else window.scrollTo(0, (story.offsetHeight - stage.offsetHeight) * { '.landing-hero': 0, '.landing-leader': 0.32, '.landing-sectors': 0.78 }[panel]);
          return getComputedStyle(box).opacity === '1' && box.querySelector(text).getBoundingClientRect().top >= header;
        }, [panel, text]), { message: panel }).toBe(true);
      }
    });
  }
}

test('a window too low for the scene shows its texts one after another', async ({ page }) => {
  await setupGuestLanding(page, { width: 844, height: 390 });
  await page.goto('/');
  await expect(rows(page)).toHaveCount(8);
  await expect.poll(() => panels(page)).toEqual([1, 1, 1]);
  // Turning the phone upright brings the scene back, and back again.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => panels(page)).toEqual([1, 0, 0]);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect.poll(() => panels(page)).toEqual([1, 1, 1]);
});

test('the session leaders are eight cards with a price, a change, a line and a star', async ({ page }) => {
  await setupGuestLanding(page);
  await page.goto('/');
  await expect(page.locator('#landing-market-title')).toHaveText('Лидеры сессии');
  await expect(rows(page).locator('b')).toHaveText(landingSummary.market.stocks.map(s => s.ticker));
  await expect(page.locator('.landing-market')).toContainText('Восемь акций с наибольшим оборотом.');
  for (const card of await rows(page).all()) {
    await expect(card.locator('.landing-tile-price strong')).toHaveText(/\d/);
    await expect(card.locator('.landing-tile-change')).toHaveText(/%$/);
    await expect(card.locator('svg.spk path')).toHaveAttribute('d', /^M.*L/);
    await expect(card.getByRole('button', { name: /в избранное$/ })).toHaveAttribute('aria-pressed', 'false');
  }
  // They rise one after another, and each line is drawn from the left.
  await page.evaluate(() => document.querySelector('#landing-market').scrollIntoView({ behavior: 'instant' }));
  await expect.poll(() => rows(page).evaluateAll(all => all.map(el => el.getAnimations().find(run => run.animationName === 'rise-card')?.effect.getTiming().delay))).toEqual([0, 80, 160, 240, 320, 400, 480, 560]);
  expect(await rows(page).first().locator('.spk').evaluate(el => el.getAnimations().map(run => [run.animationName, run.effect.getTiming().duration, run.effect.getTiming().delay]))).toEqual([['draw-line', 900, 250]]);
  // A guest's star asks to sign in.
  await rows(page).first().getByRole('button').click();
  await expect(page.locator('input[type="password"]').first()).toBeVisible();
});

test('the cards stand at once for a reader who asked for less motion', async ({ page }) => {
  await setupGuestLanding(page, { motion: 'reduce' });
  await page.goto('/#landing-market');
  await expect(rows(page)).toHaveCount(8);
  expect(await page.locator('.landing-tiles').evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
});

test('the steps pile up under the header, each over the one before it', async ({ page }) => {
  await setupGuestLanding(page);
  await page.goto('/');
  const steps = page.locator('.landing-steps > li');
  const last = await steps.last().evaluate(el => el.getBoundingClientRect().top + scrollY);
  await page.evaluate(y => scrollTo({ top: y, behavior: 'instant' }), last);
  const pile = () => steps.evaluateAll(all => all.map(el => { const box = el.getBoundingClientRect(); return [Math.round(box.top), +(Number(getComputedStyle(el).scale) || 1).toFixed(2)]; }));
  await expect.poll(async () => (await pile()).map(([, scale]) => scale)).toEqual([.94, .94, .94, 1]);
  const tops = (await pile()).map(([top]) => top), header = await page.locator('.topbar').evaluate(el => el.getBoundingClientRect().bottom);
  expect(tops[0]).toBeGreaterThanOrEqual(header);
  for (const i of [1, 2, 3]) expect(tops[i] - tops[i - 1]).toBe(12);
  // On a phone they stay a plain list.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(steps.first()).toHaveCSS('position', 'relative');
  await expect.poll(async () => (await pile()).map(([, scale]) => scale)).toEqual([1, 1, 1, 1]);
});

test('a session of fewer shares than the summary holds is not called a selection', async ({ page }) => {
  const market = { ...landingSummary.market, stocks: landingSummary.market.stocks.slice(0, 4) };
  await setupGuestLanding(page, { summary: { ...landingSummary, market } });
  await page.goto('/');
  await expect(rows(page)).toHaveCount(4);
  await expect(page.locator('.landing-market')).not.toContainText('осемь');
});

test('the figures are the session’s own', async ({ page }) => {
  await setupGuestLanding(page);
  await page.goto('/');
  await expect(page.locator('.landing-live')).toHaveText('Торги 15 декабря 2026 года. На платформе 84 эмитента.');
  await expect(page.locator('.landing-leader')).toContainText('На торгах 15 декабря самый большой оборот был у акций UZNF.');
  const card = page.locator('.landing-leader .landing-card');
  await expect(card.locator('dd')).toHaveText(['6,44 сум', '−0,16%', '359,59 млн сум']);
  for (const [i, name] of ['UZNF финансы', 'UZMK производство', 'UZTL телеком'].entries()) await expect(page.locator('.landing-leaders a').nth(i)).toHaveAccessibleName(name);
  const hamkor = rows(page).filter({ hasText: 'HMKB' });
  await expect(hamkor).toContainText('0,00%');
  await expect(hamkor.locator('.is-down')).toHaveCount(0);
  await expect(page.locator('.landing-start .landing-card')).toContainText('UZMK');
  await expect(page.locator('.landing-source')).toContainText('по торгам 15.12.2026');
});

test('every link leads where it says', async ({ page }) => {
  await setupLanding(page);
  await setupLandingMember(page);
  await page.goto('/');
  for (const [open, url] of [
    [page.locator('.landing-hero-primary'), /\/issuers$/],
    [page.locator('.landing-market').getByRole('link', { name: /GRBK/ }), /\/company\/GRBK$/],
    [page.locator('.landing-market .landing-more'), /\/market$/],
    [page.locator('.landing-news .landing-more'), /\/news$/],
    [page.locator('.landing-start .landing-card a'), /\/company\/GRBK$/],
    [page.locator('.landing-start header a'), /\/issuers$/],
  ]) {
    await open.click();
    await expect(page).toHaveURL(url);
    await page.goBack();
    await expect(page.locator('.lv-h1')).toBeAttached();
  }
  await page.locator('.landing-hero-secondary').click();
  const title = page.locator('#landing-market-title');
  await expect(title).toBeInViewport();
  const header = await page.locator('.topbar').boundingBox();
  expect((await title.boundingBox()).y).toBeGreaterThan(header.y + header.height);
});

test('the header turns solid over the page, and is itself again elsewhere', async ({ page }) => {
  await setupLanding(page, { theme: 'light' });
  await setupLandingMember(page);
  await page.goto('/');
  const shade = () => page.locator('.topbar').evaluate(el => getComputedStyle(el, '::before').opacity);
  await expect.poll(shade).toBe('0');
  await page.evaluate(() => window.scrollTo(0, 600));
  await expect.poll(shade).toBe('1');
  await page.locator('.topbar-nav').getByRole('button', { name: 'Рынок', exact: true }).click();
  await expect(page.locator('.view-market')).toBeVisible();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('.topbar')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  expect(await page.locator('html').getAttribute('data-landing-scrolled')).toBe(null);
  await page.goBack();
  await expect(page.locator('body')).toHaveCSS('background-color', DAY);
  await toggleTheme(page);
  await expect(page.locator('body')).toHaveCSS('background-color', NIGHT);
});

// The switch in the account menu repaints the page under it, not only the menu.
test('the theme switch turns the whole home page between night and day', async ({ page }) => {
  await setupLanding(page, { theme: 'dark' });
  await setupLandingMember(page);
  await page.goto('/');
  const look = () => page.evaluate(() => {
    const css = el => getComputedStyle(document.querySelector(el));
    return {
      page: css('body').backgroundColor, ink: css('.lv-h1').color, footer: css('.landing-footer').backgroundColor,
      // What the photo fades into: a tint left here shows as a cream veil over a white page.
      ground: css('.lp-layer-day').backgroundColor, fade: `rgb(${css('.lp-layer-day').getPropertyValue('--ln-shade').trim()})`,
      step: css('.landing-step-number').backgroundColor, row: css('.landing-tile-head b').color,
    };
  });
  await expect.poll(() => shownPhoto(page)).toBe(SCENE.dark.photo);
  const night = await look();
  expect(night).toMatchObject({ page: NIGHT, ink: SCENE.dark.ink });
  await toggleTheme(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect.poll(() => shownPhoto(page)).toBe(SCENE.light.photo);
  const day = await look();
  expect(day).toMatchObject({ page: DAY, ink: SCENE.light.ink, footer: DAY, ground: DAY, fade: DAY, row: SCENE.light.ink });
  for (const part of ['footer', 'step', 'row']) expect(day[part], part).not.toBe(night[part]);
  await expect.poll(() => photoOf(page, 'light').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  await toggleTheme(page);
  await expect.poll(async () => (await look()).page).toBe(NIGHT);
});

// The opening's grey texts sit straight on the day photo. Measured against the
// photo's own pixels behind them (text hidden), at widths from tablet to wide
// desktop, so the shade is judged where the text really ends at every size.
async function photoContrast(page, selector) {
  const boxes = await page.locator(selector).evaluateAll(all => all.filter(el => el.getClientRects().length && getComputedStyle(el).opacity === '1')
    .map(el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, color: getComputedStyle(el).color }; }));
  await page.addStyleTag({ content: '.landing-story * { color: transparent !important; text-shadow: none !important; }' });
  const shot = (await page.screenshot()).toString('base64');
  await page.evaluate(() => document.querySelector('style:last-of-type').remove());
  return page.evaluate(async ({ shot, boxes }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${shot}`;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const scale = image.width / innerWidth;
    const lum = rgb => rgb.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
    return boxes.map(box => {
      const data = context.getImageData(box.x * scale, box.y * scale, box.width * scale, box.height * scale).data;
      const ground = [];
      for (let i = 0; i < data.length; i += 4) ground.push(lum([data[i], data[i + 1], data[i + 2]]));
      ground.sort((a, b) => a - b);
      const ink = lum(box.color.match(/[\d.]+/g).slice(0, 3).map(Number));
      const darkest = ground[Math.floor(ground.length * .02)];
      return Math.round((Math.max(ink, darkest) + .05) / (Math.min(ink, darkest) + .05) * 100) / 100;
    });
  }, { shot, boxes });
}

for (const width of [768, 1024, 1200, 1280, 1366, 1440, 1920]) test(`the day photo leaves the opening's grey text readable at ${width}px`, async ({ page }) => {
  await setupLanding(page, { theme: 'light', width });
  await setupLandingMember(page);
  await page.setViewportSize({ width, height: 800 });
  await page.goto('/');
  await expect.poll(() => photoOf(page, 'light').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  await page.evaluate(() => document.fonts.ready);
  const panels = [[0, '.landing-hero :is(.landing-hero-description, .landing-live span)'], [.32, '.landing-leader :is(h2 + p)'], [.78, '.landing-sectors :is(h2 + p, .landing-leaders-title)']];
  for (const [progress, selector] of panels) {
    await scrollStory(page, progress);
    await page.waitForTimeout(700);
    const ratios = await photoContrast(page, selector);
    expect(ratios.length, selector).toBeGreaterThan(0);
    for (const ratio of ratios) expect(ratio, `${selector} at ${width}px`).toBeGreaterThanOrEqual(4.5);
  }
});

// The photos are drawn larger than the window (120%). The file the browser picks must hold
// as many pixels as the screen draws, or it is stretched and looks soft: a retina
// laptop and wide monitors, in both themes.
for (const theme of ['light', 'dark']) for (const [width, height, scale] of [[1440, 900, 2], [2560, 1440, 1], [1920, 1080, 1.5], [1920, 1080, 1], [1060, 700, 2], [390, 844, 3]]) {
  test(`the ${theme} photo is sharp at ${width}x${height}@${scale}x`, async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
    await setupLanding(page, { theme, width });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.setViewportSize({ width, height });
    await page.goto('/');
    const image = photoOf(page, theme);
    await expect.poll(() => image.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
    // The scene opens at its closest and draws back from there.
    await expect.poll(() => image.evaluate(img => Number(new DOMMatrix(getComputedStyle(img).transform).a.toFixed(4))), { timeout: 8000 }).toBe(1.14);
    const stretch = await image.evaluate(async img => {
      const file = new Image();
      file.src = img.currentSrc;
      await file.decode();
      const box = img.getBoundingClientRect();
      const drawn = Math.max(box.width, box.height * file.naturalWidth / file.naturalHeight) * devicePixelRatio;
      return drawn / file.naturalWidth;
    });
    expect(stretch).toBeLessThanOrEqual(1.05);
    await page.close();
  });
}

// On a slow line the night must not stay under the day colours: it lifts away over
// the plain day ground, and the day photo shows when it arrives.
test('after a switch the old photo does not show under the new colours', async ({ page }) => {
  await setupLanding(page, { theme: 'dark' });
  await setupLandingMember(page);
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/*registan-day*.webp', async route => { await held; await route.continue(); });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => photoOf(page, 'dark').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  await toggleTheme(page);
  await expect(page.locator('body')).toHaveCSS('background-color', DAY);
  await expect.poll(() => shownPhoto(page), { timeout: 3000 }).toBe('day');
  release();
  await expect.poll(() => photoOf(page, 'light').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
});

// Every text of the day scene stays readable where it sits on a plain surface.
test('the day scene keeps its texts readable', async ({ page }) => {
  await setupLanding(page, { theme: 'light' });
  await setupLandingMember(page);
  await page.goto('/');
  await expect(rows(page)).toHaveCount(5);
  const weak = await page.evaluate(() => {
    const numbers = color => color.match(/[\d.]+/g).map(Number);
    const lum = ([r, g, b]) => [r, g, b].map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
      .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
    // Measured against the nearest surface that is painted, the element's own included.
    const surface = el => {
      // A pressed button's fill may be the gliding highlight drawn under it.
      const glide = el.matches('.uzt-on') && el.parentElement.querySelector(':scope > .uzt-glide');
      if (glide) return lum(numbers(getComputedStyle(glide).backgroundColor));
      for (let node = el; node; node = node.parentElement) {
        const color = numbers(getComputedStyle(node).backgroundColor);
        if (color.length < 4 || color[3] > .9) return lum(color);
      }
      return lum(numbers(getComputedStyle(document.body).backgroundColor));
    };
    const selectors = '.landing-after :is(h2, h3, p, dt, dd, small, .landing-tile-head :is(b, span), .landing-tile-price, .landing-tile-change, .landing-more), .landing-footer :is(p, strong, a, small)';
    return [...document.querySelectorAll(selectors)].filter(el => el.textContent.trim()).map(el => {
      const ink = lum(numbers(getComputedStyle(el).color)), page = surface(el);
      return { text: el.textContent.trim().slice(0, 30), ratio: (Math.max(ink, page) + .05) / (Math.min(ink, page) + .05) };
    }).filter(item => item.ratio < 4.5);
  });
  expect(weak).toEqual([]);
});

test('the phone menu opens over the page, also after scrolling', async ({ page }) => {
  await setupGuestLanding(page, { width: 390, height: 844 });
  await page.goto('/');
  await page.evaluate(() => window.scrollTo(0, 2600));
  await page.locator('.topbar-burger').click();
  const nav = page.locator('.topbar-nav');
  await expect(nav).toBeInViewport();
  expect((await nav.boundingBox()).height).toBeGreaterThan(400);
  await page.keyboard.press('Escape');
  await expect(page.locator('.topbar-burger')).toHaveAttribute('aria-expanded', 'false');
});

test('the language control translates the whole page', async ({ page }) => {
  await setupLanding(page);
  await setupLandingMember(page);
  await page.goto('/');
  for (const [language, leaders] of [['en', 'Session leaders'], ['uz', 'Sessiya yetakchilari']]) {
    await selectLanguage(page, language);
    await expect(page.locator('.lv-h1')).toHaveText(TITLES[language]);
    await expect(page.locator('#landing-market-title')).toHaveText(leaders);
  }
  await expect(page).toHaveURL(/\/uz\/?$/);
});

test('without trading data the page says so, invents nothing and can retry', async ({ page }) => {
  let broken = true;
  await setupGuestLanding(page, { summary: route => broken ? route.fulfill({ status: 503, json: { ok: false } }) : route.fulfill({ json: landingSummary }) });
  await page.goto('/');
  const market = page.locator('.landing-market');
  await expect(market.getByRole('alert')).toContainText('Данные торгов сейчас недоступны. Откройте каталог компаний.');
  await expect(page.locator('.landing-news').getByRole('alert')).toContainText('Не удалось загрузить новости');
  await expect(page.locator('.landing-live')).toHaveText('');
  await expect(page.locator('.landing-company-example, .landing-leaders, .landing-tile')).toHaveCount(0);
  broken = false;
  await market.getByRole('button', { name: 'Повторить' }).click();
  await expect(rows(page)).toHaveCount(8);
  await expect(page.locator('.landing-news-row')).toHaveCount(3);
});

test('half a summary shows the half there is', async ({ page }) => {
  await setupGuestLanding(page, { summary: { ...landingSummary, market: null } });
  await page.goto('/');
  await expect(page.locator('.landing-news-row')).toHaveCount(3);
  await expect(page.locator('.landing-market').getByRole('alert')).toBeVisible();
  // Asking again shows that it is asking.
  let answer;
  await page.route('**/api/landing', route => new Promise(resolve => { answer = () => resolve(route.fulfill({ json: landingSummary })); }));
  const retry = page.locator('.landing-market .landing-unavailable button');
  await retry.click();
  await expect(retry).toHaveText('Загрузка котировок…');
  await expect.poll(() => typeof answer).toBe('function');
  answer();
  await expect(rows(page)).toHaveCount(8);
});

for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]]) test(`a slow answer does not move the page under the reader at ${width}px`, async ({ page }) => {
  let answer;
  await setupGuestLanding(page, { width, height, summary: route => new Promise(resolve => { answer = () => resolve(route.fulfill({ json: landingSummary })); }) });
  await page.goto('/');
  await expect(page.locator('.landing-tile--empty')).toHaveCount(8);
  await page.evaluate(() => document.fonts.ready);
  const tops = () => page.locator('.landing-news, .landing-start').evaluateAll(all => all.map(el => el.getBoundingClientRect().top + window.scrollY));
  const before = await tops();
  await expect.poll(() => typeof answer).toBe('function');
  answer();
  await expect(rows(page)).toHaveCount(8);
  for (const [i, top] of (await tops()).entries()) expect(Math.abs(top - before[i])).toBeLessThan(90);
});

test('a member whose own market data is late or fails is not asked to sign in', async ({ page }) => {
  await setupLanding(page);
  await setupLandingMember(page);
  await page.route('**/api/market/stocks?*', route => route.fulfill({ status: 503, json: { detail: 'down' } }));
  await page.goto('/');
  await expect(rows(page)).toHaveCount(5);
  await expect(page.locator('.account-button')).toBeVisible();
  await expect(page.locator('.landing-market .landing-more')).toHaveText('Все акции');
});

for (const theme of ['light', 'dark']) test(`a member's letter and notifications are readable over the photo in ${theme}`, async ({ page }, testInfo) => {
  await setupLanding(page, { theme });
  await setupLandingMember(page);
  await page.route('**/api/notifications**', route => route.fulfill({ json: { ok: true, notifications: [
    { id: 1, ticker: 'HMKB', report_form: 'NSBU', year: 2026, quarter: 3, detected_at: '2026-12-15T08:00:00Z' }] } }));
  await page.goto('/');
  await page.locator('.notif-bell').click();
  const panel = page.locator('.notif-panel');
  await expect(panel).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('notifications.png') });
  const contrasts = await page.evaluate(() => {
    const numbers = color => color.match(/[\d.]+/g).map(Number);
    const light = ([r, g, b]) => [r, g, b].map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
      .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
    const ratio = (text, surface) => {
      const a = light(numbers(getComputedStyle(text).color)), b = light(numbers(getComputedStyle(surface).backgroundColor));
      return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    };
    const avatar = document.querySelector('.topbar .account-avatar'), panel = document.querySelector('.notif-panel');
    return [ratio(avatar, avatar), ...[...panel.querySelectorAll('.panel-label, .notif-item-title, .notif-item-sub, .notif-empty, .notif-panel-actions button')].map(el => ratio(el, panel))];
  });
  expect(contrasts.length).toBeGreaterThan(2);
  for (const contrast of contrasts) expect(contrast).toBeGreaterThanOrEqual(3.9);
});

for (const [width, height] of [[1440, 900], [390, 844], [320, 568]]) test(`the address of the table opens at the table at ${width}x${height}`, async ({ page }) => {
  // A late answer makes the opening above the table taller on a small phone.
  await setupGuestLanding(page, { width, height, language: 'uz', summary: async route => { await new Promise(resolve => setTimeout(resolve, 700)); return route.fulfill({ json: landingSummary }); } });
  await page.goto('/uz#landing-market');
  await expect(rows(page)).toHaveCount(8);
  const top = () => page.locator('#landing-market').evaluate(el => Math.abs(el.getBoundingClientRect().top));
  await expect.poll(top).toBeLessThan(2);
  // From the first touch on, the page is the reader's.
  await page.mouse.move(width / 2, height / 2);
  await page.mouse.wheel(0, 300);
  await expect.poll(top).toBeGreaterThan(200);
  await page.setViewportSize({ width: width - 10, height });
  await page.waitForTimeout(300);
  expect(await top()).toBeGreaterThan(150);
});

for (const height of [740, 765, 780, 800]) test(`an Uzbek laptop window ${height}px high keeps the scene`, async ({ page }) => {
  await setupGuestLanding(page, { width: 1440, height, language: 'uz' });
  await page.goto('/uz');
  await expect(rows(page)).toHaveCount(8);
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => panels(page)).toEqual([1, 0, 0]);
});

test('a wide logo is shown whole', async ({ page }) => {
  const market = structuredClone(landingSummary.market);
  market.securities.UZNF.logo_url = '/logos/UZNF.svg';
  await setupGuestLanding(page, { summary: { ...landingSummary, market } });
  await page.goto('/');
  const logo = page.locator('.landing-leader .chip-logo');
  await expect(logo).toHaveCSS('object-fit', 'contain');
  expect((await logo.boundingBox()).width).toBeGreaterThan(60);
});

test('a member sees the leaders of the whole market', async ({ page }) => {
  await setupLanding(page);
  await setupLandingMember(page);
  const extra = Array.from({ length: 7 }, (_, i) => ({ ...landingStocks[0], ticker: `FIN${i}`, name: `Банк ${i}`, volume: 10000 - i }));
  await page.route('**/api/market/stocks?*', route => route.fulfill({ json: { ok: true, stocks: [...landingStocks, ...extra] } }));
  await page.route('**/api/companies', route => route.fulfill({ json: { companies: [...landingStocks, ...extra].map(s => ({ ...s, company_name: s.name })) } }));
  await page.goto('/');
  await expect(page.locator('.landing-market .landing-more')).toHaveText('Все акции');
  await expect(rows(page)).toHaveCount(8);
  await expect(rows(page).locator('b').first()).toHaveText('HMKB');
  const logo = page.locator('.landing-leader .chip-logo');
  await expect(logo).toHaveAttribute('src', '/logos/HMKB_MARK.png');
  await expect(logo).toHaveCSS('object-fit', 'contain');
});

test('each sector leader is shown with its company logo', async ({ page }) => {
  const market = structuredClone(landingSummary.market);
  market.securities.UZNF.logo_url = '/logos/UZNF.svg';
  market.securities.UZMK.logo_url = '/logos/UZMK.png';
  delete market.securities.UZTL.logo_url;
  for (const row of market.stocks) if (row.ticker === 'UZTL') delete row.logo_url;
  await setupGuestLanding(page, { summary: { ...landingSummary, market } });
  await page.route('**/logos/*', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#3cc2b2"/></svg>' }));
  await page.goto('/');
  const chips = page.locator('.landing-leaders a');
  for (const [i, name] of ['UZNF финансы', 'UZMK производство', 'UZTL телеком'].entries()) await expect(chips.nth(i)).toHaveAccessibleName(name);
  await expect(chips.nth(0).locator('img')).toHaveAttribute('src', '/logos/UZNF.svg');
  await expect(chips.nth(1).locator('img')).toHaveAttribute('src', '/logos/UZMK.png');
  // Without a logo the company keeps its letters, never an empty space.
  await expect(chips.nth(2).locator('.chip-logo-fallback')).toHaveText('UZ');
  for (const chip of await chips.all()) {
    const box = await chip.locator('.landing-leader-logo').boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(28);
    expect(box.width).toBeLessThanOrEqual(60);
    await expect(chip.locator('.landing-leader-logo')).toHaveAttribute('aria-hidden', 'true');
  }
  await expect(chips.nth(0).locator('img')).toHaveCSS('object-fit', 'contain');
});

test('on a phone the stacked sector leaders start their tickers at one line', async ({ page }) => {
  const market = structuredClone(landingSummary.market);
  market.securities.UZNF.logo_url = '/logos/UZNF.svg';
  market.securities.UZMK.logo_url = '/logos/UZMK.png';
  await setupGuestLanding(page, { width: 390, height: 844, summary: { ...landingSummary, market } });
  await page.goto('/');
  const starts = await page.locator('.landing-leaders a').evaluateAll(all => all.map(a => Math.round(a.querySelector('.landing-leader-logo').getBoundingClientRect().right)));
  expect(new Set(starts).size).toBe(1);
});

test('a logo that does not load leaves its letters', async ({ page }) => {
  await setupLanding(page);
  await setupLandingMember(page);
  await page.route('**/logos/**', route => route.fulfill({ status: 404, body: '' }));
  await page.goto('/');
  await expect(page.locator('.landing-leader .chip-logo-fallback')).toHaveText('HM');
});

test('the page remains usable if the photo fails', async ({ page }) => {
  await setupGuestLanding(page);
  await page.route('**/*registan*.webp', route => route.abort());
  await page.goto('/');
  await expect(page.locator('.lv-h1')).toBeVisible();
  await expect(rows(page)).toHaveCount(8);
});

test('the photo names its author and licence', async ({ page }) => {
  await setupGuestLanding(page);
  await page.goto('/');
  const credit = page.locator('.landing-footer small');
  await expect(credit).toContainText('Benjamin Goetzinger');
  await expect(credit.getByRole('link', { name: 'CC BY-SA 4.0' })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-sa/4.0/');
  await expect(credit).toContainText('кадрировано и затемнено');
  await expect(credit.getByText('Bernard Gagnon')).toBeHidden();
});

test('the day photo names its author too', async ({ page }) => {
  await setupGuestLanding(page, { theme: 'light' });
  await page.goto('/');
  const credit = page.locator('.landing-footer small');
  await expect(credit.getByText('Bernard Gagnon')).toBeVisible();
  await expect(credit.getByRole('link', { name: 'CC0' })).toHaveAttribute('href', 'https://creativecommons.org/publicdomain/zero/1.0/');
  await expect(credit.getByText('Benjamin Goetzinger')).toBeHidden();
});
