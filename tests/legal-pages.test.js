import test from "node:test";
import assert from "node:assert/strict";
import { OPERATOR } from "../frontend/src/features/legal/operator.js";
import { LEGAL } from "../frontend/src/features/legal/copy.js";
import { guestView, openView } from "../frontend/src/lib/guestAccess.js";

const LANGUAGES = ["ru", "uz", "en"];

// Their addresses are checked in e2e/legal-pages.spec.js.
test("the legal pages open without an account and take no guest pass", () => {
  for (const view of ["privacy", "accountDeletion"]) {
    assert.equal(openView(view), true);
    assert.equal(guestView(view), false);
  }
  assert.equal(openView("profile"), false);
});

test("the legal texts have the same sections in every language", () => {
  for (const page of ["privacy", "accountDeletion"]) {
    const shape = (language) => LEGAL[page][language].sections.map((section) => [section.id, (section.items || []).length]);
    for (const language of LANGUAGES) assert.deepEqual(shape(language), shape("ru"), `${page} ${language}`);
  }
});

// A privacy policy must say who answers for the data. The release branch refuses
// to go live without it; other branches may still be waiting for the owner.
test("the operator is named before the pages go live", {
  skip: process.env.GITHUB_REF !== "refs/heads/API" && "checked on the release branch",
}, () => {
  assert.ok(OPERATOR.name, "operator.js: the company or person who runs UZStock");
  assert.match(OPERATOR.email, /^[^@\s]+@[^@\s]+\.[a-z]+$/, "operator.js: an email for privacy questions");
});
