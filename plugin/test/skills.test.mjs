// @ts-check
// The project's skills a viewer may pick on the live page (#78, Stage 5):
// only the project's .claude/skills/, only those Claude may invoke, names
// shaped like Claude Code's, descriptions redacted and cut; a viewer's skill
// request reaches Claude only for such a skill, as the skills are now, and
// is worded as that viewer's request; /tap-in:collaborate sends the list.
// All data is fake; keys are built at runtime (CLAUDE.md, Rules).
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { allowedSkill, frontmatter, projectSkills } from "../scripts/skills.mjs";
import { deliveryOutput } from "../scripts/answers.mjs";

// Host lines as plain text; the colour codes have their own test below.
process.env.NO_COLOR = "1";

const fakeKey = () => "sk-ant-api03-" + "q".repeat(93) + "AA";
const CLAIM = "00000000-0000-4000-8000-0000000000c2";

/** @type {string[]} */
const made = [];
afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A fake project with these skills: folder -> SKILL.md text. */
function project(/** @type {Record<string, string>} */ skills) {
  const dir = mkdtempSync(join(tmpdir(), "tap-in-skills-"));
  made.push(dir);
  for (const [folder, text] of Object.entries(skills)) {
    mkdirSync(join(dir, ".claude", "skills", folder), { recursive: true });
    writeFileSync(join(dir, ".claude", "skills", folder, "SKILL.md"), text);
  }
  return dir;
}

const skill = (/** @type {string} */ fm) => `---\n${fm}\n---\n\n# Body\n\nFake instructions.\n`;

test("frontmatter: name, description (plain, quoted, folded) and disable-model-invocation", () => {
  assert.deepEqual(frontmatter(skill('name: pre-pr-audit\ndescription: "Run the audit: checks, tests"')), {
    name: "pre-pr-audit",
    description: "Run the audit: checks, tests",
    disableModelInvocation: false,
  });
  assert.deepEqual(frontmatter(skill("name: x\ndescription: >\n  Folded line one\n  and two\ndisable-model-invocation: true")), {
    name: "x",
    description: "Folded line one and two",
    disableModelInvocation: true,
  });
  assert.equal(frontmatter("# No frontmatter"), null);
  assert.equal(frontmatter("---\nname: x\n"), null, "unterminated");
});

test("projectSkills: only model-invocable project skills, by name, flagged ones left out", () => {
  const dir = project({
    "pre-pr-audit": skill("name: pre-pr-audit\ndescription: Fake audit before a PR."),
    "pr-architecture-review": skill("name: pr-architecture-review\ndescription: Fake review.\ndisable-model-invocation: true"),
    "clean-ui": skill("description: Fake UI pass."),
    "Bad Name": skill("description: No name, and the folder isn't a skill name."),
    "no-frontmatter": "# Just text",
  });
  mkdirSync(join(dir, ".claude", "skills", "empty-folder"));
  assert.deepEqual(projectSkills(dir), [
    { name: "clean-ui", description: "Fake UI pass." },
    { name: "pre-pr-audit", description: "Fake audit before a PR." },
  ]);
});

test("projectSkills: descriptions are redacted, then cut to 300; no project, no skills", () => {
  const dir = project({
    leaky: skill(`name: leaky\ndescription: Uses ${fakeKey()} to deploy`),
    long: skill(`name: long\ndescription: ${"word ".repeat(100)}`),
  });
  const [leaky, long] = [...projectSkills(dir)].sort((a, b) => (a.name === "leaky" ? -1 : b.name === "leaky" ? 1 : 0));
  assert.equal(leaky.description, "Uses [REDACTED] to deploy");
  assert.ok(!JSON.stringify(projectSkills(dir)).includes("sk-ant-"));
  assert.ok((long.description ?? "").length <= 300);
  assert.deepEqual(projectSkills(undefined), []);
  assert.deepEqual(projectSkills(join(tmpdir(), "tap-in-no-such-project")), []);
});

test("projectSkills: at most 30, each name once", () => {
  /** @type {Record<string, string>} */
  const many = {};
  for (let i = 0; i < 35; i++) many[`s${String(i).padStart(2, "0")}`] = skill(`description: Fake ${i}`);
  many["dup-a"] = skill("name: s00\ndescription: Same name as another");
  const skills = projectSkills(project(many));
  assert.equal(skills.length, 30);
  assert.equal(new Set(skills.map((s) => s.name)).size, 30);
});

test("allowedSkill: the project's model-invocable skills as they are now", () => {
  const dir = project({
    "pre-pr-audit": skill("name: pre-pr-audit"),
    flagged: skill("name: flagged\ndisable-model-invocation: true"),
  });
  assert.equal(allowedSkill(dir, "pre-pr-audit"), true);
  assert.equal(allowedSkill(dir, "flagged"), false);
  assert.equal(allowedSkill(dir, "tap-in:collaborate"), false);
  assert.equal(allowedSkill(dir, "clear"), false);
  assert.equal(allowedSkill(dir, "../etc"), false);
  rmSync(join(dir, ".claude", "skills", "pre-pr-audit"), { recursive: true });
  assert.equal(allowedSkill(dir, "pre-pr-audit"), false, "removed since sharing started");
});

test("a viewer's skill request reaches Claude as theirs; one not allowed doesn't, and the host is told", () => {
  const dir = project({ "pre-pr-audit": skill("name: pre-pr-audit") });
  const out = deliveryOutput(
    {
      claim_id: CLAIM,
      answers: [],
      steers: [
        { steer_id: 1, body: "", author_name: "Noor", repeat: false, skill: "pre-pr-audit" },
        { steer_id: 2, body: "Fake: and check the form", author_name: "Noor", repeat: false, skill: "pre-pr-audit" },
        { steer_id: 3, body: "", author_name: "Rami", repeat: false, skill: "pr-architecture-review" },
      ],
    },
    { cwd: dir },
  );
  assert.ok(out?.context);
  assert.match(out.context, /A request from viewer "Noor" \(the name they gave on Tap In's page\), not from the host, to run this project's skill "pre-pr-audit" with your Skill tool\./);
  assert.match(out.context, /Their note with it: "Fake: and check the form"/);
  assert.match(out.context, /don't do that part yet: stop before it and ask the host/);
  assert.doesNotMatch(out.context, /pr-architecture-review|Rami/);
  assert.match(out.hostMessage, /^▌ Noor · asked Claude to run a project skill\n▌ \/pre-pr-audit$/m);
  assert.match(out.hostMessage, /^▌ \/pre-pr-audit — Fake: and check the form$/m);
  assert.match(out.hostMessage, /Tap In: Rami asked Claude to run the skill "pr-architecture-review", which isn't one of this project's skills Claude may run, so Claude wasn't told\./);
});

test("only refused skill requests: nothing for Claude, a line for the host, still acked", () => {
  const out = deliveryOutput(
    { claim_id: CLAIM, answers: [], steers: [{ steer_id: 1, body: "", author_name: "Rami", repeat: false, skill: "clear" }] },
    { cwd: project({}) },
  );
  assert.equal(out?.context, null);
  assert.equal(out?.claimId, CLAIM);
  assert.match(out?.hostMessage ?? "", /Rami asked Claude to run the skill "clear"/);
});

test("a skill name that isn't shaped like one is dropped like an empty steer", () => {
  const out = deliveryOutput(
    { claim_id: CLAIM, answers: [], steers: [{ steer_id: 1, body: "", author_name: "Rami", repeat: false, skill: "../../x" }] },
    { cwd: project({}) },
  );
  assert.equal(out, null);
});

test("#78, Stage 7: a viewer's line stands out in the host's terminal (cyan bar and name, bold words); NO_COLOR leaves the codes out", () => {
  const reply = { claim_id: CLAIM, answers: [], steers: [{ steer_id: 1, body: "Fake note", author_name: "Noor", repeat: false }] };
  delete process.env.NO_COLOR;
  try {
    const styled = deliveryOutput(reply)?.hostMessage ?? "";
    assert.equal(styled, "\n\u001b[1;96m▌\u001b[0m \u001b[1;96mNoor\u001b[0m · note to Claude from Tap In's live page\n\u001b[1;96m▌\u001b[0m \u001b[1;97mFake note\u001b[0m");
  } finally {
    process.env.NO_COLOR = "1";
  }
  assert.equal(deliveryOutput(reply)?.hostMessage, "\n▌ Noor · note to Claude from Tap In's live page\n▌ Fake note");
});

test("#78, Stage 7: a viewer's own escape codes never reach the host's terminal", () => {
  delete process.env.NO_COLOR;
  try {
    const out = deliveryOutput({ claim_id: CLAIM, answers: [], steers: [{ steer_id: 1, body: "\u001b[2JFake \u001b[31mred", author_name: "No\u001b[5mor", repeat: false }] });
    // Only Tap In's own codes (bold cyan, bold white, reset) are left.
    const codes = (out?.hostMessage ?? "").match(/\u001b\[[0-9;]*m/g) ?? [];
    assert.ok(codes.every((c) => ["\u001b[1;96m", "\u001b[1;97m", "\u001b[0m"].includes(c)), JSON.stringify(codes));
    assert.ok(!(out?.hostMessage ?? "").includes("\u001b[2J"));
  } finally {
    process.env.NO_COLOR = "1";
  }
});

test("#78, Stage 7: a teammate's answer is a decision block in its own colour, with the note", () => {
  const reply = {
    claim_id: CLAIM,
    answers: [{ decision_id: "d1", question: "Fake: one step or two?", answer: "Two steps", note: "Fake: keep the email check", answered_by: "Maya", recommendation: null, options: [], repeat: false }],
    steers: [],
  };
  assert.equal(
    deliveryOutput(reply)?.hostMessage,
    "\n▌ Decision answered · Maya, on Tap In's live page\n▌ Q: Fake: one step or two?\n▌ A: Two steps\n▌ Note: \"Fake: keep the email check\"",
  );
  delete process.env.NO_COLOR;
  try {
    const styled = deliveryOutput(reply)?.hostMessage ?? "";
    // Magenta, not the notes' cyan, so the two never look alike.
    assert.ok(styled.includes("\u001b[1;38;5;213m▌\u001b[0m \u001b[1;38;5;213mDecision answered\u001b[0m"));
    assert.ok(!styled.includes("\u001b[1;96m"));
    // The labels: bold, bright magenta.
    for (const l of ["Q:", "A:", "Note:"]) assert.ok(styled.includes(`\u001b[1;95m${l}\u001b[0m`), l);
  } finally {
    process.env.NO_COLOR = "1";
  }
});
