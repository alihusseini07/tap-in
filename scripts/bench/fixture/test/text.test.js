import assert from "node:assert/strict";
import { test } from "node:test";
import { titleCase, truncate } from "../src/text.js";

test("titleCase capitalises each word", () => {
  assert.equal(titleCase("hello WORLD"), "Hello World");
});

test("truncate leaves short text alone and cuts long text", () => {
  assert.equal(truncate("short", 10), "short");
  assert.equal(truncate("a longer sentence", 8), "a longe…");
});
