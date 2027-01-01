import test from "node:test";
import assert from "node:assert/strict";
import { copyText } from "../frontend/src/shared/copyText.js";

/** A page with one focused button, whose clipboard and old copy command answer as told. */
function browser(t, { writeText, command = () => true }) {
  const log = { copied: [], left: 0, focused: "button" };
  const button = { focus: () => { log.focused = "button"; } };
  const host = { appendChild: () => { log.left += 1; } };
  const textarea = () => ({
    style: {}, setAttribute() {}, focus() { log.focused = "textarea"; }, select() { log.selected = this.value; }, remove() { log.left -= 1; },
  });
  const put = (name, value) => {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { if (before) Object.defineProperty(globalThis, name, before); else delete globalThis[name]; });
  };
  put("navigator", writeText ? { clipboard: { writeText } } : {});
  put("document", { activeElement: button, body: host, createElement: textarea, execCommand: (name) => { log.copied.push([name, log.selected]); return command(); } });
  return log;
}

test("the clipboard's own yes is enough", async (t) => {
  const given = [];
  const log = browser(t, { writeText: async (value) => { given.push(value); } });
  assert.equal(await copyText("link"), true);
  assert.deepEqual(given, ["link"]);
  assert.deepEqual(log.copied, []);
});

for (const [name, writeText] of [["refuses", async () => { throw new Error("NotAllowedError"); }], ["throws at once", () => { throw new Error("SecurityError"); }], ["is missing", null]]) {
  test(`a clipboard that ${name} leaves it to the old command, whose answer is told`, async (t) => {
    const log = browser(t, { writeText });
    assert.equal(await copyText("link"), true);
    assert.deepEqual(log.copied, [["copy", "link"]]);
    assert.equal(log.left, 0, "nothing stays on the page");
    assert.equal(log.focused, "button", "the focus is given back");
  });
}

test("a clipboard that never answers is waited for 400 ms and no longer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const log = browser(t, { writeText: () => new Promise(() => {}) });
  const copying = copyText("link");
  const turn = () => new Promise((resolve) => { setImmediate(resolve); });
  t.mock.timers.tick(399);
  await turn();
  assert.deepEqual(log.copied, []);
  t.mock.timers.tick(1);
  assert.equal(await copying, true);
  assert.deepEqual(log.copied, [["copy", "link"]]);
});

for (const [name, command] of [["says no", () => false], ["throws", () => { throw new Error("no"); }]]) {
  test(`when the old command ${name} too, that is said and nothing stays behind`, async (t) => {
    const log = browser(t, { command });
    assert.equal(await copyText("link"), false);
    assert.equal(log.left, 0);
    assert.equal(log.focused, "button");
  });
}
