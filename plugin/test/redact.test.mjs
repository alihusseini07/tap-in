// @ts-check
// The redactor (#6): secrets are replaced with [REDACTED] on the host's
// laptop before anything is sent. Plan: docs/plans/2026-12-08-6-redact-secrets.md.
//
// Every fake key is built at runtime, never written as one literal: CI's
// secret scan has no allowlist (CLAUDE.md, Rules). All data is fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REDACTED, head, knownValues, redact } from "../scripts/redact.mjs";

const x = (/** @type {number} */ n) => "x".repeat(n);
const mixed = (/** @type {number} */ n) => "aB3dE6gH9k".repeat(Math.ceil(n / 10)).slice(0, n);

/** Fake keys in each provider's shape. */
const FAKE = {
  anthropic: "sk-ant-api03-" + x(93) + "AA",
  openai: "sk-proj-" + mixed(48),
  githubClassic: "ghp_" + mixed(36),
  githubFine: "github_pat_" + mixed(22) + "_" + mixed(59),
  slack: "xoxb-" + "1234567890-" + mixed(24),
  aws: "AKIA" + "ABCDEFGH" + "23456789",
  google: "AIza" + mixed(35),
  stripe: "sk_" + "live_" + mixed(24),
  supabase: "sb_" + "secret_" + mixed(32),
  npm: "npm_" + mixed(36),
  gitlab: "glpat-" + mixed(20),
  huggingface: "hf_" + mixed(34),
  jwt: "eyJ" + mixed(20) + ".eyJ" + mixed(40) + "." + mixed(43),
};

test("each known key shape is redacted, wherever it sits in the text", () => {
  for (const [name, key] of Object.entries(FAKE)) {
    const out = redact(`before ${key} after`);
    assert.equal(out, `before ${REDACTED} after`, name);
    assert.ok(!out.includes(key), name);
    // Inside quotes and at the very start or end.
    assert.equal(redact(`"${key}"`), `"${REDACTED}"`, name);
    assert.equal(redact(key), REDACTED, name);
  }
});

test("private key blocks, with and without their END line", () => {
  const body = Array.from({ length: 5 }, () => mixed(64)).join("\n");
  const block = `-----BEGIN ${"RSA PRIVATE"} KEY-----\n${body}\n-----END ${"RSA PRIVATE"} KEY-----`;
  const out = redact(`key:\n${block}\nafter`);
  assert.equal(out, `key:\n${REDACTED}\nafter`);

  const openssh = `-----BEGIN ${"OPENSSH PRIVATE"} KEY-----\n${body}`; // cut off, no END
  assert.equal(redact(`start\n${openssh}`), `start\n${REDACTED}`);

  const pgp = `-----BEGIN PGP ${"PRIVATE"} KEY BLOCK-----\n\n${body}\n-----END PGP ${"PRIVATE"} KEY BLOCK-----`;
  assert.equal(redact(pgp), REDACTED);

  // A public key or certificate isn't a secret.
  const cert = `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----`;
  assert.equal(redact(cert), cert);
});

test("Bearer tokens and Authorization headers keep their label", () => {
  const token = mixed(40);
  assert.equal(redact(`curl -H "Authorization: Bearer ${token}" https://api.example.com`), `curl -H "Authorization: ${REDACTED}" https://api.example.com`);
  assert.equal(redact(`Authorization: Basic ${mixed(24)}=`), `Authorization: ${REDACTED}`);
  assert.equal(redact(`token was Bearer ${token}.`), `token was Bearer ${REDACTED}.`);
  assert.equal(redact(`bearer ${token}`), `bearer ${REDACTED}`);
  // Prose stays.
  assert.equal(redact("the bearer instruments were sold"), "the bearer instruments were sold");
  // A bare Basic credential (#6, audit).
  assert.equal(redact(`send Basic ${mixed(20)}== to it`), `send Basic ${REDACTED} to it`);
  assert.equal(redact("Basic understanding of the code"), "Basic understanding of the code");
});

test("a /tap-in:connect link's token is redacted, so a viewer can't get it via pbpaste (#59, audit)", () => {
  const token = "Ab3_-" + "x".repeat(17);
  assert.equal(token.length, 22);
  assert.equal(
    redact(`$ pbpaste\nhttp://localhost:5173/connect/${token}`),
    `$ pbpaste\nhttp://localhost:5173/connect/${REDACTED}`,
  );
  assert.equal(redact(`see /connect/${token}.`), `see /connect/${REDACTED}.`);
  // Not a connect token: other lengths and other paths stay.
  assert.equal(redact(`/connect/${token}x and /s/${token}`), `/connect/${token}x and /s/${token}`);
});

test("passwords in curl -u and mysql -p (#6, audit)", () => {
  const pw = mixed(14);
  assert.equal(redact(`curl -u admin:${pw} https://api.example.com`), `curl -u admin:${REDACTED} https://api.example.com`);
  assert.equal(redact(`curl --user admin:${pw} -s x`), `curl --user admin:${REDACTED} -s x`);
  assert.equal(redact(`mysql -uroot -p${pw} app_db`), `mysql -uroot -p${REDACTED} app_db`);
  assert.equal(redact(`mysqldump -h db -p${pw} app_db > out.sql`), `mysqldump -h db -p${REDACTED} app_db > out.sql`);
  // A bare -p elsewhere (mkdir -p, -p 8080) isn't a password.
  for (const keep of ["mkdir -p src/lib", "docker run -p 8080:80 img", "curl -u admin https://x", "mysql -p app_db"]) {
    assert.equal(redact(keep), keep, keep);
  }
});

test("secret-named assignments: .env, export, YAML, JSON, headers and flags", () => {
  const v = mixed(24);
  const cases = [
    [`OPENAI_API_KEY=${v}`, `OPENAI_API_KEY=${REDACTED}`],
    [`export GITHUB_TOKEN=${v}`, `export GITHUB_TOKEN=${REDACTED}`],
    [`DB_PASSWORD="${v}"`, `DB_PASSWORD="${REDACTED}"`],
    [`client_secret='${v}'`, `client_secret='${REDACTED}'`],
    [`  password: ${v}`, `  password: ${REDACTED}`],
    [`{"api_key": "${v}", "model": "fake"}`, `{"api_key": "${REDACTED}", "model": "fake"}`],
    [`{"accessToken":"${v}"}`, `{"accessToken":"${REDACTED}"}`],
    [`-H "X-Api-Key: ${v}"`, `-H "X-Api-Key: ${REDACTED}"`],
    [`--password ${v} --verbose`, `--password ${REDACTED} --verbose`],
    [`--token=${v}`, `--token=${REDACTED}`],
    [`https://api.example.com/v1?user=demo&access_token=${v}&page=2`, `https://api.example.com/v1?user=demo&access_token=${REDACTED}&page=2`],
    [`https://bucket.example.com/f?X-Amz-Signature=${v}`, `https://bucket.example.com/f?X-Amz-Signature=${REDACTED}`],
    [`Cookie: ${v}`, `Cookie: ${REDACTED}`],
  ];
  for (const [input, expected] of cases) assert.equal(redact(input), expected, input);
});

test("credentials in a URL", () => {
  const pass = mixed(16);
  assert.equal(
    redact(`DATABASE_URL=postgres://app:${pass}@db.example.com:5432/app`),
    `DATABASE_URL=postgres://${REDACTED}@db.example.com:5432/app`,
  );
  assert.equal(redact(`git clone https://demo:${pass}@git.example.com/r.git`), `git clone https://${REDACTED}@git.example.com/r.git`);
  // No password, nothing to hide.
  assert.equal(redact("ssh://git@github.com/org/repo"), "ssh://git@github.com/org/repo");
});

test("near misses are left alone", () => {
  const keep = [
    `{"input_tokens": 12, "output_tokens": 340}`,
    "max_tokens: 4000",
    `author=fake-author-name`,
    "tokenizer=cl100k",
    "keyboard: qwerty",
    "commit 3f2a9c1e8b7d6a5f4e3d2c1b0a9f8e7d6c5b4a39",
    "session 00000000-0000-4000-8000-000000000001",
    "toolu_01ABCDEFGHJKLMNPQRSTUVWX",
    "PASSWORD=$DB_PASSWORD",
    "token=${TOKEN}",
    'echo "debug: true"',
    "secret: null",
    "if token == expected:",
    "Read the task-list and the risk-assessment",
    "sk-short",
  ];
  for (const text of keep) assert.equal(redact(text), text, text);
});

test("redacting twice changes nothing", () => {
  const text = [
    `OPENAI_API_KEY=${FAKE.openai}`,
    `Authorization: Bearer ${mixed(40)}`,
    `postgres://u:${mixed(12)}@h/db`,
    `{"password": "${mixed(12)}"}`,
    `-----BEGIN ${"EC PRIVATE"} KEY-----\n${mixed(64)}\n-----END ${"EC PRIVATE"} KEY-----`,
    FAKE.jwt,
  ].join("\n");
  const once = redact(text);
  assert.equal(redact(once), once);
  for (const key of Object.values(FAKE)) assert.ok(!once.includes(key));
});

test("known values are redacted wherever they appear, longest first", () => {
  const long = "fake-value-" + mixed(20);
  const inner = long.slice(0, 14);
  const out = redact(`a ${long} b ${inner} c`, [long, inner]);
  assert.equal(out, `a ${REDACTED} b ${REDACTED} c`);
});

test("knownValues: .env files in the project folder and secret-named env vars", () => {
  const dir = mkdtempSync(join(tmpdir(), "tap-in-redact-"));
  try {
    const dbPass = "fake-db-" + mixed(16);
    const custom = "q9" + mixed(30); // unknown format, unremarkable name
    const quoted = "fake quoted value " + mixed(8);
    writeFileSync(
      join(dir, ".env"),
      [
        "# comment",
        `DB_PASS=${dbPass}`,
        `WEBHOOK_ID=${custom}`,
        `export QUOTED="${quoted}"`,
        "PORT=3000",
        "DEBUG=true",
        "NODE_ENV=development",
        "SITE_URL=http://localhost:5173",
        "SHORT=abc123",
      ].join("\n"),
    );
    const local = "fake-local-" + mixed(16);
    writeFileSync(join(dir, ".env.local"), `OTHER=${local}\n`);
    const example = "fake-example-" + mixed(16);
    writeFileSync(join(dir, ".env.example"), `DB_PASS=${example}\n`);
    writeFileSync(join(dir, "notes.env.txt"), `X=${"fake-not-env-" + mixed(16)}\n`);

    const envToken = "fake-env-" + mixed(24);
    const values = knownValues(dir, {
      GITHUB_TOKEN: envToken,
      HOME: "/Users/fake-user",
      PATH: "/usr/bin:/bin",
      SHORT_TOKEN: "abc",
    });

    for (const v of [dbPass, custom, quoted, local, envToken]) assert.ok(values.includes(v), v);
    for (const v of [example, "3000", "true", "development", "http://localhost:5173", "abc123", "/Users/fake-user", "/usr/bin:/bin", "abc"]) {
      assert.ok(!values.includes(v), v);
    }
    // Longest first.
    assert.deepEqual(values, [...values].sort((a, b) => b.length - a.length));
    assert.equal(redact(`cat .env shows ${custom}`, values), `cat .env shows ${REDACTED}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#118: knownValues never hides the working folder (PWD, OLDPWD), but keeps PWD-named secrets", () => {
  const folder = "/tmp/tap-in-test/fake-user/demo-app";
  const dbPwd = "fake-db-pwd-" + mixed(16);
  const mysqlPwd = "fake-mysql-pwd-" + mixed(16);
  const values = knownValues(null, { PWD: folder, OLDPWD: `${folder}/src`, DB_PWD: dbPwd, MYSQL_PWD: mysqlPwd });
  assert.deepEqual(values, [mysqlPwd, dbPwd].sort((a, b) => b.length - a.length));
  assert.equal(redact(`rm -rf ${folder}/tmp`, values), `rm -rf ${folder}/tmp`, "the project's path stays readable");
  assert.equal(redact(`mysql -u app ${mysqlPwd}`, values), `mysql -u app ${REDACTED}`);
});

test("#118: the text rules still hide pwd-named values, PWD=… included", () => {
  const v = mixed(16);
  for (const text of [`DB_PWD=${v}`, `PWD=${v}`, `--pwd ${v}`, `"pwd": "${v}"`]) {
    assert.ok(!redact(text).includes(v), text);
  }
});

test("knownValues: no folder, a missing folder or an unreadable file still works", () => {
  assert.deepEqual(knownValues(null, {}), []);
  assert.deepEqual(knownValues("/tmp/tap-in-test/does-not-exist", {}), []);
  const dir = mkdtempSync(join(tmpdir(), "tap-in-redact-"));
  try {
    writeFileSync(join(dir, ".env"), "A=" + "x".repeat(70 * 1024)); // over 64 KB: skipped
    assert.deepEqual(knownValues(dir, {}), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("which names count as secret, as NAME=value", () => {
  const v = mixed(16);
  for (const name of ["API_KEY", "apiKey", "x-api-key", "GITHUB_TOKEN", "db_pass", "PASSWORD", "clientSecret", "SENTRY_DSN", "X-Amz-Signature", "Cookie", "Authorization"]) {
    assert.equal(redact(`${name}=${v}`), `${name}=${REDACTED}`, name);
  }
  for (const name of ["author", "tokenizer", "keyboard", "HOME", "PATH", "SSH_AUTH_SOCK", "GIT_ASKPASS", "NODE_ENV"]) {
    assert.equal(redact(`${name}=${v}`), `${name}=${v}`, name);
  }
});

test("head: caps long text at a line break, so no secret is split", () => {
  const line = "line " + mixed(40);
  const text = Array.from({ length: 1000 }, () => line).join("\n");
  const capped = head(text, 1000);
  assert.ok(capped.length <= 1000);
  assert.ok(capped.endsWith(line), "ends on a whole line");
  assert.equal(head("short", 1000), "short");
  // One long line: cut back to the last space.
  const one = Array.from({ length: 100 }, () => mixed(30)).join(" ");
  const cut = head(one, 100);
  assert.ok(one.startsWith(cut) && cut.length <= 100 && !cut.endsWith(" "));
  // A key straddling the cap is dropped whole, never sent in part.
  const straddle = "a".repeat(90) + " " + FAKE.anthropic;
  assert.equal(head(straddle, 120), "a".repeat(90));
});

test("fast on adversarial input: every pattern over 16 KB in well under 100 ms", () => {
  const n = 16_000;
  const inputs = [
    "a".repeat(n),
    "a=".repeat(n / 2),
    "token=".repeat(n / 6),
    '"password":"'.repeat(n / 12),
    "-----BEGIN RSA PRIVATE KEY-----".repeat(n / 31),
    "eyJ".repeat(n / 3),
    "eyJaaaaaaaaaa.".repeat(n / 14),
    "sk-".repeat(n / 3),
    "https://a:".repeat(n / 10),
    "Bearer ".repeat(n / 7),
    "--token ".repeat(n / 8),
    "mysql -p".repeat(n / 8),
    "curl -u a:".repeat(n / 10),
    "Basic ".repeat(n / 6),
    "a.".repeat(n / 2),
    "a-".repeat(n / 2),
    "x-api-key: ".repeat(n / 11),
    mixed(n),
  ];
  const known = Array.from({ length: 50 }, (_, i) => `fake-known-${i}-` + mixed(20));
  for (const input of inputs) {
    const start = performance.now();
    redact(input, known);
    const ms = performance.now() - start;
    assert.ok(ms < 100, `${input.slice(0, 20)}… took ${ms.toFixed(1)} ms`);
  }
});
