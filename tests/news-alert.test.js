import test from "node:test";
import assert from "node:assert/strict";

import { newsAlertText } from "../frontend/src/lib/newsAlert.js";
import { notificationPath } from "../frontend/src/lib/notificationTarget.js";
import { issueText, nextAction } from "../frontend/src/admin/collection-messages.js";

const alert = kind => ({ ticker: "ADMIN", kind, href: "/admin/streams", detected_at: "2026-12-05T20:26:02+00:00" });
const languages = ["ru", "uz", "en"];

test("an administrator reads what happened, what to do and since when", () => {
  assert.deepEqual(newsAlertText(alert("news_signed_out"), "ru"), {
    title: "Новости перестали обновляться",
    body: "Вход в сервис, который готовит новости, больше не действует. Нужно войти заново. Последнее обновление: 06.12.2026.",
  });
  assert.equal(notificationPath(alert("news_signed_out")), "/admin/streams");
});

test("no alert uses a technical word, in any language", () => {
  const technical = /gateway|claude|codex|docker|token|api|http|error|login|server|шлюз|токен|сервер|ошибк|xato/i;
  const said = languages.flatMap((language, i) => {
    const t = (...copy) => copy[i], run = { status: "failed", diagnosis: { issues: [{ code: "signed_out" }] } };
    return [issueText({ code: "signed_out" }, t), nextAction(run, t),
      ...["news_signed_out", "news_stopped"].flatMap(kind => Object.values(newsAlertText(alert(kind), language)))];
  });
  assert.equal(said.length, 18);
  for (const text of said) assert.doesNotMatch(text, technical);
});

test("an alert without a date ends cleanly and other notifications are left alone", () => {
  assert.doesNotMatch(newsAlertText({ ...alert("news_stopped"), detected_at: null }, "en").body, /Last update/);
  assert.equal(newsAlertText({ kind: "feedback" }, "ru"), null);
});
