import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const git = (...args) => execFileSync("git", args, { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const inRepository = () => { try { return git("rev-parse", "--is-inside-work-tree").trim() === "true"; } catch { return false; } };

test("no source file of the site is hidden from git", { skip: !inRepository() && "not a git repository" }, () => {
  const hidden = git("ls-files", "-oi", "--exclude-standard", "--", "frontend/src").split("\n").filter((path) => path && !path.endsWith(".DS_Store"));
  assert.deepEqual(hidden, [], "these build here and are missing from every other checkout: see .gitignore");
});
