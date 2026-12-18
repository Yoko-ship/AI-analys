import test from "node:test";
import assert from "node:assert/strict";

import { reportFormLabel } from "../frontend/src/lib/reportPresentation.js";

test("standalone audit opinions are never labeled IFRS", () => {
  assert.equal(reportFormLabel("Audition", "ru"), "Аудиторское заключение");
  assert.doesNotMatch(reportFormLabel("Audition", "ru"), /МСФО/);
  assert.equal(reportFormLabel("Audition", "uz"), "Auditor xulosasi");
  assert.equal(reportFormLabel("MSFO", "en"), "IFRS");
  assert.equal(reportFormLabel("XYZ", "ru"), "XYZ");
});
