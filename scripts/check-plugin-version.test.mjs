// Tests for check-plugin-version.mjs (#127). Run with:
// node --test scripts/check-plugin-version.test.mjs (CI's plugin-validate job does)

import { test } from "node:test";
import assert from "node:assert/strict";

import { compareVersions, versionProblem } from "./check-plugin-version.mjs";

test("compares as numbers, not text", () => {
  assert.ok(compareVersions("0.10.0", "0.9.0") > 0);
  assert.ok(compareVersions("1.0.0", "0.99.99") > 0);
  assert.ok(compareVersions("0.2.0", "0.2.1") < 0);
  assert.equal(compareVersions("0.2.0", "0.2.0"), 0);
  for (const bad of ["0.2", "v0.2.0", "0.2.0-beta", "", undefined, 2]) assert.equal(compareVersions(bad, "0.1.0"), null, String(bad));
});

test("no change to plugin/: passes, whatever the version", () => {
  assert.equal(versionProblem({ changed: [], base: "0.2.0", head: "0.2.0" }), null);
  assert.equal(versionProblem({ changed: [], base: "0.2.0", head: undefined }), null);
});

test("a change to plugin/ needs a higher version", () => {
  const changed = ["plugin/scripts/hook.mjs"];
  assert.equal(versionProblem({ changed, base: "0.1.0", head: "0.2.0" }), null);
  assert.equal(versionProblem({ changed, base: "0.9.0", head: "0.10.0" }), null);
  assert.match(versionProblem({ changed, base: "0.2.0", head: "0.2.0" }) ?? "", /not higher than main's 0\.2\.0[\s\S]*Raise "version"/);
  assert.match(versionProblem({ changed, base: "0.3.0", head: "0.2.0" }) ?? "", /not higher/);
});

test("a removed or malformed version fails, naming both", () => {
  const changed = ["plugin/.claude-plugin/plugin.json"];
  assert.match(versionProblem({ changed, base: "0.2.0", head: undefined }) ?? "", /MAJOR\.MINOR\.PATCH.*undefined.*"0\.2\.0"/);
  assert.match(versionProblem({ changed, base: "0.2.0", head: "0.3" }) ?? "", /MAJOR\.MINOR\.PATCH/);
});
