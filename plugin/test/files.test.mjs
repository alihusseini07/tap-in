// @ts-check
// A shared session's file changes (#100): the redacted diff and whole file a
// Write or Edit sends, and every case that sends nothing. The responses are
// shaped like the ones a real run recorded (docs/claude-code-integration.md,
// #57 and #100 Stage 1). Files live in a temporary project folder, since a
// change is sent only for a real file inside the project. All data is fake.
// Plan: docs/plans/2026-12-11-100-file-panel.md.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, afterEach, before, test } from "node:test";
import { MAX_DIFF, MAX_LINES, MAX_LOOK, MAX_TEXT, affectsPath, applyHunks, briefFiles, fileChangeFor, gitIgnored, secretFile } from "../scripts/files.mjs";
import { fileCleaner } from "../scripts/steps.mjs";

const SESSION = "00000000-0000-4000-8000-000000000001";
/** Fake keys, built at runtime (CLAUDE.md, Rules). */
const fakeKey = () => "sk-ant-api03-" + "f".repeat(93) + "AA";
/** A fake private key block, its markers built at runtime so CI's secret scan doesn't match a literal (CLAUDE.md, Rules). */
const PRIVATE_BLOCK = [`-----BEGIN ${"RSA PRIVATE"} KEY-----`, "Zm9vYmFyZmFrZWtleWJvZHkx", "Zm9vYmFyZmFrZWtleWJvZHky", `-----END ${"RSA PRIVATE"} KEY-----`];

let root = "";
let project = "";
let tapInHome = "";
const savedEnv = { TAP_IN_HOME: process.env.TAP_IN_HOME, PATH: process.env.PATH };

before(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "tap-in-files-")));
  tapInHome = join(root, "tap-in-home");
  mkdirSync(tapInHome);
  process.env.TAP_IN_HOME = tapInHome;
});
after(() => {
  process.env.TAP_IN_HOME = savedEnv.TAP_IN_HOME;
  if (savedEnv.TAP_IN_HOME === undefined) delete process.env.TAP_IN_HOME;
  rmSync(root, { recursive: true, force: true });
});
afterEach(() => {
  process.env.PATH = savedEnv.PATH;
});

/** A fresh project folder, a git repository unless `git` is false. */
function freshProject({ git = true } = {}) {
  project = mkdtempSync(join(root, "demo-app-"));
  if (git) spawnSync("git", ["init", "-q", "."], { cwd: project });
  return project;
}

/** Writes a project file (the state after the change) and returns its absolute path. */
function put(/** @type {string} */ rel, /** @type {string} */ text) {
  const full = join(project, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
  return full;
}

/** No redaction, for tests about what's sent at all. */
const asIs = (/** @type {string} */ text) => text;

/** A PostToolUse event for `tool`, in the project. */
function event(/** @type {string} */ tool, /** @type {Record<string, unknown>} */ response, extra = {}) {
  return {
    session_id: SESSION,
    cwd: project,
    hook_event_name: "PostToolUse",
    tool_name: tool,
    tool_input: { file_path: response.filePath },
    tool_response: response,
    tool_use_id: "toolu_fake_100",
    ...extra,
  };
}

const lines = (/** @type {number} */ n, prefix = "line") => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`).join("\n") + "\n";

/** An Edit replacing line 5 of a 10-line file with two lines, as Claude Code sends it. */
function editLine5(rel = "src/app.ts", old = lines(10)) {
  const now = old.replace("line 5\n", "line 5 beta\nline 5 gamma\n");
  const filePath = put(rel, now);
  const patch = [{ oldStart: 2, oldLines: 7, newStart: 2, newLines: 8, lines: [" line 2", " line 3", " line 4", "-line 5", "+line 5 beta", "+line 5 gamma", " line 6", " line 7", " line 8"] }];
  return { response: { filePath, oldString: "line 5", newString: "line 5 beta\nline 5 gamma", originalFile: old, structuredPatch: patch, userModified: false, replaceAll: false }, now };
}

// ---------------------------------------------------------------------------
// What's sent
// ---------------------------------------------------------------------------

test("Edit: the path, the patch's hunks and the whole file after the change", () => {
  freshProject();
  const { response, now } = editLine5();
  const body = fileChangeFor(SESSION, event("Edit", response), asIs);
  assert.deepEqual(body, {
    action: "file",
    session_id: SESSION,
    tool_use_id: "toolu_fake_100",
    path: "src/app.ts",
    created: false,
    hunks: response.structuredPatch,
    text: now,
    too_big: false,
  });
});

test("Edit: replace_all, several hunks", () => {
  freshProject();
  const old = "a colour\nb\nc\nd\ne\nf\ng\nh\ni\nj colour\n";
  const now = old.replaceAll("colour", "COLOR");
  const filePath = put("notes.txt", now);
  const patch = [
    { oldStart: 1, oldLines: 4, newStart: 1, newLines: 4, lines: ["-a colour", "+a COLOR", " b", " c", " d"] },
    { oldStart: 7, oldLines: 4, newStart: 7, newLines: 4, lines: [" g", " h", " i", "-j colour", "+j COLOR"] },
  ];
  const body = fileChangeFor(SESSION, event("Edit", { filePath, originalFile: old, structuredPatch: patch, newString: "COLOR", replaceAll: true }), asIs);
  assert.equal(body?.text, now);
  assert.deepEqual(body?.hunks, patch);
});

test("Edit: a file with no final newline", () => {
  freshProject();
  const old = "first\nsecond\nlast line here";
  const now = "first\nsecond\nthe final line";
  const filePath = put("nonl.txt", now);
  const patch = [{ oldStart: 1, oldLines: 3, newStart: 1, newLines: 3, lines: [" first", " second", "-last line here", "\\ No newline at end of file", "+the final line", "\\ No newline at end of file"] }];
  const body = fileChangeFor(SESSION, event("Edit", { filePath, originalFile: old, structuredPatch: patch, newString: "the final line" }), asIs);
  assert.equal(body?.text, now);
  assert.deepEqual(body?.hunks, patch);
});

test("Edit: a line only inserted (an empty old side starts after its line)", () => {
  freshProject();
  const old = "one\ntwo\n";
  const now = "one\ninserted\ntwo\n";
  const filePath = put("ins.txt", now);
  const patch = [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 3, lines: [" one", "+inserted", " two"] }];
  assert.equal(fileChangeFor(SESSION, event("Edit", { filePath, originalFile: old, structuredPatch: patch, newString: "inserted" }), asIs)?.text, now);
  assert.equal(applyHunks("one\ntwo\n", [{ oldStart: 1, oldLines: 0, newStart: 2, newLines: 1, lines: ["+between"] }]), "one\nbetween\ntwo\n");
});

test("Write, new file: its whole text, no hunks, created", () => {
  freshProject();
  const content = "n1\nn2\nn3\nn4\n";
  const filePath = put("new.txt", content);
  const body = fileChangeFor(SESSION, event("Write", { type: "create", filePath, content, structuredPatch: [], originalFile: null }), asIs);
  assert.deepEqual(body && { created: body.created, hunks: body.hunks, text: body.text, too_big: body.too_big }, { created: true, hunks: null, text: content, too_big: false });
});

test("Write over a file: hunks when the patch turns the old text into the new, else the text alone", () => {
  freshProject();
  const old = "old 1\nold 2\n";
  const content = "new 1\n";
  const filePath = put("w.txt", content);
  const patch = [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 1, lines: ["-old 1", "-old 2", "+new 1"] }];
  const good = fileChangeFor(SESSION, event("Write", { type: "update", filePath, content, structuredPatch: patch, originalFile: old }), asIs);
  assert.deepEqual(good?.hunks, patch);
  const wrong = [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-not there", "+new 1"] }];
  const bad = fileChangeFor(SESSION, event("Write", { type: "update", filePath, content, structuredPatch: wrong, originalFile: old }), asIs);
  assert.equal(bad?.hunks, null);
  assert.equal(bad?.text, content);
  const empty = fileChangeFor(SESSION, event("Write", { type: "update", filePath, content, structuredPatch: [], originalFile: old }), asIs);
  assert.equal(empty?.hunks, null);
});

test("MultiEdit is handled as Edit", () => {
  freshProject();
  const { response, now } = editLine5();
  assert.equal(fileChangeFor(SESSION, event("MultiEdit", response), asIs)?.text, now);
});

// ---------------------------------------------------------------------------
// Redaction: secrets become [REDACTED], and every line stays where it was
// ---------------------------------------------------------------------------

test("a planted key arrives as [REDACTED], in the hunks and the whole file", () => {
  freshProject();
  const old = lines(10).replace("line 4\n", `const KEY = "${fakeKey()}"\n`);
  const now = old.replace("line 5\n", "line 5 beta\nline 5 gamma\n");
  const filePath = put("src/app.ts", now);
  const patch = [{ oldStart: 2, oldLines: 7, newStart: 2, newLines: 8, lines: [" line 2", " line 3", ` const KEY = "${fakeKey()}"`, "-line 5", "+line 5 beta", "+line 5 gamma", " line 6", " line 7", " line 8"] }];
  const body = fileChangeFor(SESSION, event("Edit", { filePath, originalFile: old, structuredPatch: patch, newString: "line 5 beta" }), fileCleaner(project));
  const sent = JSON.stringify(body);
  assert.equal(sent.includes(fakeKey()), false);
  assert.match(String(body?.text), /const KEY = "\[REDACTED\]"/);
  assert.equal(/** @type {any} */ (body).hunks[0].lines[2], ' const KEY = "[REDACTED]"');
});

test("a private key block keeps its lines, so the diff's line numbers still point at the right lines", () => {
  freshProject();
  const old = ["top", ...PRIVATE_BLOCK, "a", "b", "c", "d", ""].join("\n");
  const now = old.replace("c\n", "C\n");
  const filePath = put("keys.txt", now);
  // The context runs into the key block's last lines.
  const patch = [{ oldStart: 4, oldLines: 6, newStart: 4, newLines: 6, lines: [` ${PRIVATE_BLOCK[2]}`, ` ${PRIVATE_BLOCK[3]}`, " a", " b", "-c", "+C", " d"] }];
  const body = fileChangeFor(SESSION, event("Edit", { filePath, originalFile: old, structuredPatch: patch, newString: "C" }), fileCleaner(project));
  const text = String(body?.text);
  assert.equal(text.split("\n").length, now.split("\n").length);
  assert.equal(text.split("\n")[1], "[REDACTED]");
  assert.equal(JSON.stringify(body).includes("Zm9vYmFy"), false);
  // Line 8 (a "c" line made "C") is still line 8.
  assert.equal(text.split("\n")[7], "C");
  assert.deepEqual(/** @type {any} */ (body).hunks[0].lines, [" ", " ", " a", " b", "-c", "+C", " d"]);
});

test("a redactor that throws, or can't keep the lines, sends nothing", () => {
  freshProject();
  const { response } = editLine5();
  assert.equal(fileChangeFor(SESSION, event("Edit", response), () => { throw new Error("boom"); }), null);
  assert.equal(fileChangeFor(SESSION, event("Edit", response), () => null), null);
});

// ---------------------------------------------------------------------------
// Never sent
// ---------------------------------------------------------------------------

test("secret-named files and folders", () => {
  for (const name of [
    ".env", ".env.local", ".env.example", "prod.env", "server.pem", "tls.key", "cert.p12", "cert.pfx", "release.jks", "app.keystore",
    "backup.gpg", "vault.kdbx", "putty.ppk", "id_rsa", "id_ed25519.pub", ".npmrc", ".pypirc", ".netrc", ".pgpass", ".git-credentials",
    ".htpasswd", ".dockercfg", "credentials", "credentials.json", "secrets.yaml", "secret.txt", "app.secrets", "config/.aws/config",
    "home/.ssh/known_hosts", "x/.kube/config", "x/.docker/config.json", "x/.gnupg/pubring.kbx",
  ]) {
    assert.equal(secretFile(name), true, name);
  }
  for (const name of ["src/app.ts", "id_utils.ts", "keyboard.ts", "monkey.ts", "secretary.md", "environment.ts", "api/keys.ts", "README.md", "envelope.txt"]) {
    assert.equal(secretFile(name), false, name);
  }
});

test("a .env change sends nothing", () => {
  freshProject();
  const old = "NAME=one\n";
  const filePath = put(".env", "NAME=two\n");
  const patch = [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-NAME=one", "+NAME=two"] }];
  assert.equal(fileChangeFor(SESSION, event("Edit", { filePath, originalFile: old, structuredPatch: patch, newString: "NAME=two" }), asIs), null);
});

test("a gitignored file sends nothing; a folder that isn't a repository ignores nothing; no git sends nothing", () => {
  freshProject();
  put(".gitignore", "build/\n");
  const { response } = editLine5("build/out.js");
  assert.equal(gitIgnored(project, "build/out.js"), true);
  assert.equal(fileChangeFor(SESSION, event("Edit", response), asIs), null);
  assert.notEqual(fileChangeFor(SESSION, event("Edit", editLine5("src/app.ts").response), asIs), null);

  freshProject({ git: false });
  const plain = editLine5();
  assert.equal(gitIgnored(project, "src/app.ts"), false);
  assert.notEqual(fileChangeFor(SESSION, event("Edit", plain.response), asIs), null);

  process.env.PATH = "";
  assert.equal(gitIgnored(project, "src/app.ts"), null);
  assert.equal(fileChangeFor(SESSION, event("Edit", plain.response), asIs), null);
});

test("a file outside the project, or reached through a symlink out of it, sends nothing", () => {
  freshProject();
  const outside = join(root, "outside.txt");
  writeFileSync(outside, lines(10));
  const { response } = editLine5();
  assert.equal(fileChangeFor(SESSION, event("Edit", { ...response, filePath: outside }), asIs), null);
  symlinkSync(outside, join(project, "link.txt"));
  assert.equal(fileChangeFor(SESSION, event("Edit", { ...response, filePath: join(project, "link.txt") }), asIs), null);
});

test("#100, audit: a plainly named symlink to a secret-named or gitignored file sends nothing", () => {
  freshProject();
  put(".gitignore", "secret.txt\n");
  put(".env", "NAME=fake-env-value\n");
  put("secret.txt", "fake private line\n");
  put("src/plain.ts", "export const a = 1\n");
  symlinkSync(join(project, ".env"), join(project, "src", "alias.ts"));
  symlinkSync(join(project, "secret.txt"), join(project, "src", "ign.ts"));
  assert.deepEqual(briefFiles(["src/alias.ts", "src/ign.ts", "src/plain.ts"], project, asIs), [{ path: "src/plain.ts", text: "export const a = 1\n" }]);
  for (const link of ["src/alias.ts", "src/ign.ts"]) {
    const filePath = join(project, link);
    assert.equal(fileChangeFor(SESSION, event("Write", { type: "create", filePath, content: "x\n", structuredPatch: [], originalFile: null }), asIs), null, link);
  }
});

test("anything under Tap In's own folder sends nothing, even inside the project", () => {
  freshProject();
  const { response } = editLine5("tap-in-home/sharing/x.json");
  process.env.TAP_IN_HOME = join(project, "tap-in-home");
  try {
    assert.equal(fileChangeFor(SESSION, event("Edit", response), asIs), null);
  } finally {
    process.env.TAP_IN_HOME = tapInHome;
  }
});

test("a staged change, a binary file, NotebookEdit, a patch that doesn't apply and an empty Edit patch send nothing", () => {
  freshProject();
  const { response } = editLine5();
  assert.equal(fileChangeFor(SESSION, event("Edit", { ...response, staged: true }), asIs), null);
  assert.equal(fileChangeFor(SESSION, event("Edit", { ...response, originalFile: `${response.originalFile}\0` }), asIs), null);
  assert.equal(fileChangeFor(SESSION, event("NotebookEdit", response), asIs), null);
  assert.equal(fileChangeFor(SESSION, event("Edit", { ...response, originalFile: lines(10, "other") }), asIs), null);
  assert.equal(fileChangeFor(SESSION, event("Edit", { ...response, structuredPatch: [] }), asIs), null);
  assert.equal(fileChangeFor(SESSION, event("Edit", { ...response, newString: "not in the result" }), asIs), null);
});

// ---------------------------------------------------------------------------
// Caps
// ---------------------------------------------------------------------------

test("a file over the whole-file caps sends its diff only; a new one sends nothing", () => {
  freshProject();
  const long = lines(MAX_LINES + 10);
  const { response } = editLine5("src/long.ts", long);
  const body = fileChangeFor(SESSION, event("Edit", response), asIs);
  assert.equal(body?.too_big, true);
  assert.equal(body?.text, null);
  assert.ok(Array.isArray(body?.hunks));
  const wide = `${"x".repeat(MAX_TEXT)}\n`;
  const filePath = put("wide.txt", wide);
  assert.equal(fileChangeFor(SESSION, event("Write", { type: "create", filePath, content: wide, structuredPatch: [], originalFile: null }), asIs), null);
});

test("a diff over its cap, or a file over the look cap, sends nothing", () => {
  freshProject();
  const old = "a\n";
  const now = `${"y".repeat(MAX_DIFF)}\n`;
  const filePath = put("big-diff.txt", now);
  const patch = [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-a", `+${"y".repeat(MAX_DIFF)}`] }];
  assert.equal(fileChangeFor(SESSION, event("Edit", { filePath, originalFile: old, structuredPatch: patch }), asIs), null);
  const huge = `${"z".repeat(MAX_LOOK + 1)}\n`;
  const hugePath = put("huge.txt", huge);
  assert.equal(fileChangeFor(SESSION, event("Write", { type: "update", filePath: hugePath, content: huge, structuredPatch: [], originalFile: "z\n" }), asIs), null);
});

// ---------------------------------------------------------------------------
// A brief's files (Stage 4)
// ---------------------------------------------------------------------------

test("a brief's files: each affects item that is a project text file, with its current text", () => {
  freshProject();
  put("src/api/users.ts", "export const users = [];\r\n");
  put("README.md", "# Demo\n");
  mkdirSync(join(project, "src/folder"));
  const files = briefFiles(["src/api/users.ts", "`README.md`", "./src/api/users.ts", "src/folder", "src/missing.ts", "the sign-up flow", 42], project, asIs);
  assert.deepEqual(files, [
    { path: "src/api/users.ts", text: "export const users = [];\n" },
    { path: "README.md", text: "# Demo\n" },
  ]);
  assert.deepEqual(briefFiles(undefined, project, asIs), []);
  assert.deepEqual(briefFiles("src/api/users.ts", project, asIs), []);
});

test("a brief's files: never outside the project, through a symlink out, secret-named, gitignored, binary or too big", () => {
  freshProject();
  const outside = join(root, "outside-brief.txt");
  writeFileSync(outside, "outside\n");
  symlinkSync(outside, join(project, "out-link.txt"));
  put(".env", "NAME=value\n");
  put(".gitignore", "dist/\n");
  put("dist/bundle.js", "bundle\n");
  put("logo.bin", "a\0b");
  put("long.txt", lines(MAX_LINES + 1));
  const items = ["../outside-brief.txt", outside, "out-link.txt", ".env", "dist/bundle.js", "logo.bin", "long.txt"];
  assert.deepEqual(briefFiles(items, project, asIs), []);
});

test("a brief's files: at most 5, redacted, and a redactor that fails leaves that file out", () => {
  freshProject();
  for (let i = 1; i <= 7; i++) put(`f${i}.ts`, `export const n = ${i};\n`);
  assert.equal(briefFiles(["f1.ts", "f2.ts", "f3.ts", "f4.ts", "f5.ts", "f6.ts", "f7.ts"], project, asIs).length, 5);
  put("key.ts", `const KEY = "${fakeKey()}";\n`);
  const [file] = briefFiles(["key.ts"], project, fileCleaner(project));
  assert.equal(file?.text, 'const KEY = "[REDACTED]";\n');
  assert.deepEqual(briefFiles(["key.ts"], project, () => { throw new Error("boom"); }), []);
  assert.deepEqual(briefFiles(["key.ts"], project, () => null), []);
});

test("affectsPath: trimmed, without wrapping backticks or quotes or a leading ./", () => {
  assert.equal(affectsPath("  `src/a.ts`  "), "src/a.ts");
  assert.equal(affectsPath('"./src/a.ts"'), "src/a.ts");
  assert.equal(affectsPath("supabase/migrations/"), "supabase/migrations/");
  assert.equal(affectsPath("`a.ts"), "`a.ts");
});
