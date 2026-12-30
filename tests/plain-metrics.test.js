import test from "node:test";
import assert from "node:assert/strict";
import { plainMetric, plainPar } from "../frontend/src/lib/plainMetrics.js";

const ru = (field, value) => plainMetric(field, value, "ru")?.replace(/\s/g, " ") ?? null;

test("a multiple is told in everyday words", () => {
  assert.equal(ru("pe", 10.57), "цена равна прибыли за 10,6 года");
  assert.equal(ru("pe", 5), "цена равна прибыли за 5 лет");
  assert.equal(ru("pe", 21), "цена равна прибыли за 21 год");
  assert.equal(ru("pb", 4.02), "цена в 4 раза больше собственного капитала");
  assert.equal(ru("pb", 0.63), "цена равна 63% собственного капитала");
  assert.equal(ru("ps", 1.52), "цена равна выручке за 1,5 года");
  assert.equal(ru("ps", 0.4), "цена равна 40% годовой выручки");
  assert.equal(ru("roe", 12.34), "12,3 сум прибыли на 100 сум капитала");
  assert.equal(ru("roe", -5), "убыток 5 сум на 100 сум капитала");
});

test("nothing is said where the figure means nothing", () => {
  assert.equal(ru("pe", -3), null);
  assert.equal(ru("pe", 240), null);          // shown as «>100×»
  assert.equal(ru("pb", -1), null);
  assert.equal(ru("pe", null), null);
  assert.equal(plainPar(0, "ru"), null);
});

test("the par is compared with the price either way", () => {
  assert.equal(plainPar(18.1, "ru"), "цена выше в 18,1 раза");
  assert.equal(plainPar(0.5, "ru"), "цена ниже в 2 раза");
  assert.equal(plainPar(1.01, "ru"), "цена равна номиналу");
  assert.ok(plainPar(3, "uz") && plainPar(3, "en"));
});
