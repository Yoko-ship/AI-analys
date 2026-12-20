import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// A stylesheet that @imports another site holds the first paint until that site
// answers. The fonts ship with the app instead.
const root = path.resolve('frontend/src');
const stylesheets = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith('.css')) stylesheets.push(full);
  }
})(root);

test('no stylesheet loads fonts or styles from another site', () => {
  for (const file of stylesheets) {
    const css = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(css, /@import\s+(url\()?\s*["']?https?:/i, file);
    assert.doesNotMatch(css, /fonts\.(googleapis|gstatic)\.com/i, file);
  }
});

test('every self-hosted font face points at a file that ships with the app', () => {
  const file = path.join(root, 'styles/google-fonts.css');
  const css = fs.readFileSync(file, 'utf8');
  const urls = [...css.matchAll(/url\(([^)]+)\)/g)].map(match => match[1].replace(/["']/g, ''));
  assert.ok(urls.length > 0);
  for (const url of urls) assert.ok(fs.existsSync(path.resolve(path.dirname(file), url)), url);
  // Each family in every script its designers publish (Space Grotesk has no
  // Cyrillic; Playfair has no extended Cyrillic): latin, cyrillic, cyrillic-ext.
  const published = {
    'Inter': ['U+0000-00FF', 'U+0400-045F', 'U+0460-052F'],
    'Space Grotesk': ['U+0000-00FF'],
    'IBM Plex Mono': ['U+0000-00FF', 'U+0400-045F', 'U+0460-052F'],
    'Playfair Display': ['U+0000-00FF', 'U+0400-045F'],
    'Source Serif 4': ['U+0000-00FF', 'U+0400-045F', 'U+0460-052F'],
  };
  for (const [family, subsets] of Object.entries(published)) {
    for (const subset of subsets) {
      assert.ok(css.split('@font-face').some(face => face.includes(`'${family}'`) && face.includes(subset)), `${family} ${subset}`);
    }
  }
});
