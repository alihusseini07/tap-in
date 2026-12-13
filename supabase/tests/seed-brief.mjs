// Seeds a fake session with a decision brief on the local stack and prints its
// links (#9, #50). For checking the live page and its decision panel by hand,
// showing a mock brief (#12), and warming up before a demo. All data is fake.
//
// Run from the repo root, with the local stack up (`supabase start`):
//
//   node supabase/tests/seed-brief.mjs           # every brief field filled
//   node supabase/tests/seed-brief.mjs minimal   # a question and two options only
//   node supabase/tests/seed-brief.mjs plain     # approve or reject; Claude is waiting
//   node supabase/tests/seed-brief.mjs step      # posts a live step to the newest seeded session
//   node supabase/tests/seed-brief.mjs steer "…" # a viewer's note to the newest live session, seeded or real (#14)
//   node supabase/tests/seed-brief.mjs demo      # `full`, plus permission prompts where a real session hits them, ending on a waiting `git push` (#16)
//   node supabase/tests/seed-brief.mjs approvals # a session with a waiting permission prompt and one of each closed kind (#16)
//   node supabase/tests/seed-brief.mjs approve   # answers the newest live session's waiting prompt as Noor, seeded or real (#16)
//   node supabase/tests/seed-brief.mjs reject "…" # the same, denying it, with an optional note
//   node supabase/tests/seed-brief.mjs questions # a session with Claude's questions: two waiting, and one of each closed kind (#17)
//   node supabase/tests/seed-brief.mjs answer "…" … # answers the newest live session's waiting questions as Noor, seeded or real (#17): each with the labels given that are its options, or its first option
//   node supabase/tests/seed-brief.mjs approve-device # approves the newest pending /tap-in:connect link as the fake account "Ali (fake)" (#59)
//   node supabase/tests/seed-brief.mjs team      # puts "Ali (fake)" and "Noor (fake)" (fake-noor@example.com) on the fake team "Design (fake)" and prints its invite link (#84)
//   node supabase/tests/seed-brief.mjs sent      # sends the newest live session and its decisions to "Noor (fake)" as "Ali (fake)", for her "Sent to you" at / (#84; runs `team` first)
//   node supabase/tests/seed-brief.mjs dashboard # "Noor (fake)"'s dashboard at / (#60): a session of Ali's she joined with an open brief, one sent to her team with a brief sent to her, and her own (runs `team` first)
//   node supabase/tests/seed-brief.mjs watch [project] # two fake viewers and Ali (fake) watch the newest seeded session with an /s/ link (or that project's) for 10 minutes, for the dashboard's avatars (#60); Ctrl+C ends it
//   node supabase/tests/seed-brief.mjs invite    # "Ali (fake)" invites "Noor (fake)" to the fake team "Research (fake)", a new invite each run, for her desktop notification and dashboard (#121)
//   node supabase/tests/seed-brief.mjs limit [prompts] [questions] [notes] # turns those viewer actions off on the newest live session, and the rest on; none named: all on (#71)
//   node supabase/tests/seed-brief.mjs settings [files-off] [wake-off] [ask-always] [list] ["cmd, cmd"] # sets "Ali (fake)"'s Claude Code settings, as the Settings page does; those named on, the rest off; other words are extra commands that always ask (#117)
//   node supabase/tests/seed-brief.mjs stop      # stops sharing the newest live session, seeded or real, as /tap-in:stop-sharing does (#79)
//   node supabase/tests/seed-brief.mjs clean     # deletes every session this script made, the fake accounts and their teams
//
// Every seeded session's Write and Edit rows also carry their file change
// (#100): the diff and the whole file, for the file panel, including a file
// edited twice and one too big to show whole.
//
// Each run makes a new fake session with a lively timeline, one decision (three
// to flip through in `full`) and its /d/ link, written with the local secret
// key as the Edge Function would.
// Links use TAP_IN_WEB_URL (default http://localhost:5173), as the Edge
// Function does.

import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { localKeys, must } from "./local.mjs";

/** Every session this script makes has a Claude session id starting with this. */
const PREFIX = "fake-seed-brief-";

const inHours = (hours) => new Date(Date.now() + hours * 3600_000).toISOString();

/** The decisions, by variant. Fake people, fake project. */
const DECISIONS = {
  full: {
    // Sent by the host with /ask-teammate, so it carries their note (#11).
    source: "host",
    role: "data model owner",
    assignee: "Maya",
    question: "Store sign-up profiles in the `users` table, or a separate `profiles` table?",
    options: [
      { label: "Add columns to users", tradeoff: "Simplest: no join. But profile fields sit next to auth data, so every profile read can see auth columns." },
      { label: "Separate profiles table", tradeoff: "Keeps auth data apart and lockable on its own. One extra join on each profile read (about 1 ms)." },
    ],
    recommendation: "Separate profiles table",
    recommendation_reason:
      "Auth columns stay out of the API's reach, and it matches how the auth library stores users. The extra join is cheap at our size.",
    brief: {
      why_you: "You own the data model, and this sets the shape of every user record.",
      affects: ["supabase/migrations/", "api/users.ts", "src/signup/SignupForm.tsx"],
      undo: "hard",
      context: {
        goal: "Add email sign-up to the fake demo app, with a display name and avatar.",
        decisions_so_far: [
          { what: "Email and password only, no social login for now", by: "Sam" },
          { what: "Display name is required, avatar is optional", by: "Jordan" },
        ],
        constraints: ["Ship by Friday", "No new services or paid plans"],
      },
      host_note: "data model owner: users or profiles? Maya, Jordan wants avatars soon, so think about where those go too.",
      evidence: [
        {
          title: "Proposed profiles table",
          body: [
            "create table profiles (",
            "  user_id uuid primary key references users (id) on delete cascade,",
            "  display_name text not null check (char_length(display_name) <= 60),",
            "  avatar_url text,",
            "  created_at timestamptz not null default now()",
            ");",
          ].join("\n"),
        },
        {
          title: "Where profiles are read today",
          body: "api/users.ts: getUser(), listTeam()\nsrc/signup/SignupForm.tsx: after sign-up, to greet the user",
        },
      ],
    },
    blocking: false,
    deadline: inHours(2),
  },
  minimal: {
    role: "designer",
    question: "One-step or two-step sign-up form?",
    options: [{ label: "One step" }, { label: "Two steps" }],
    recommendation: "Two steps",
    brief: {},
    blocking: false,
  },
  plain: {
    role: "team lead",
    assignee: "Jordan",
    question: "Run the fake database migration on the shared staging database now?",
    options: [],
    recommendation: "approve",
    recommendation_reason: "It only adds a table; nothing existing changes.",
    brief: {
      why_you: "You approve changes to shared staging.",
      affects: ["staging database"],
      context: {
        goal: "Add email sign-up to the fake demo app, with a display name and avatar.",
        constraints: ["Staging is shared with the fake QA team"],
      },
      undo: "hard",
      // #100, Stage 7: an approve-or-reject brief's "What it does".
      does: "Adds the fake profiles table to the shared staging database; dropping the table undoes it, but anyone using staging sees it at once.",
    },
    blocking: true,
  },
};

// ---------------------------------------------------------------------------
// #100: fake files and their changes, for the file panel
// ---------------------------------------------------------------------------

const lines = (text) => (text === "" ? [] : text.replace(/\n$/, "").split("\n"));

/**
 * The hunks between two texts, as Claude Code's structuredPatch has them
 * (3 lines of context), from a plain longest-common-subsequence diff: fine
 * for the seed's small files.
 */
function hunksFor(oldText, newText) {
  const a = lines(oldText);
  const b = lines(newText);
  const lcs = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) ops.push({ mark: " ", text: a[i++], o: i, n: ++j });
    else if (j < b.length && (i === a.length || lcs[i][j + 1] >= lcs[i + 1][j])) ops.push({ mark: "+", text: b[j++] });
    else ops.push({ mark: "-", text: a[i++] });
  }
  // Number every op by its place in each file.
  let o = 0;
  let n = 0;
  for (const op of ops) {
    op.o = op.mark === "+" ? o : ++o;
    op.n = op.mark === "-" ? n : ++n;
  }
  const changed = ops.map((op, k) => (op.mark === " " ? -1 : k)).filter((k) => k >= 0);
  const hunks = [];
  for (const k of changed) {
    const from = Math.max(0, k - 3);
    const to = Math.min(ops.length - 1, k + 3);
    const last = hunks.at(-1);
    if (last && from <= last.to + 1) last.to = to;
    else hunks.push({ from, to });
  }
  return hunks.map(({ from, to }) => {
    const part = ops.slice(from, to + 1);
    const olds = part.filter((op) => op.mark !== "+");
    const news = part.filter((op) => op.mark !== "-");
    return {
      oldStart: olds.length ? olds[0].o : part[0].o,
      oldLines: olds.length,
      newStart: news.length ? news[0].n : part[0].n,
      newLines: news.length,
      lines: part.map((op) => op.mark + op.text),
    };
  });
}

/** "+N −M" from hunks, as the plugin counts it (#57). */
function countsOf(hunks) {
  const all = hunks.flatMap((h) => h.lines);
  return `+${all.filter((l) => l[0] === "+").length} −${all.filter((l) => l[0] === "-").length}`;
}

const FORM_BEFORE = [
  'import { useState } from "react";',
  'import { Button } from "../ui/Button";',
  'import { TextField } from "../ui/TextField";',
  'import { signUp } from "../../api/users";',
  "",
  "export function SignupForm() {",
  '  const [email, setEmail] = useState("");',
  '  const [password, setPassword] = useState("");',
  "  const [error, setError] = useState<string | null>(null);",
  "",
  "  async function submit(event: React.FormEvent) {",
  "    event.preventDefault();",
  "    const result = await signUp({ email, password });",
  "    if (!result.ok) setError(result.message);",
  "  }",
  "",
  "  return (",
  "    <form onSubmit={submit} className=\"signup-form\">",
  '      <TextField label="Email" type="email" value={email} onChange={setEmail} />',
  '      <TextField label="Password" type="password" value={password} onChange={setPassword} />',
  '      {error && <p role="alert">{error}</p>}',
  '      <Button type="submit">Create account</Button>',
  "    </form>",
  "  );",
  "}",
  "",
].join("\n");

const FORM_AFTER = FORM_BEFORE.replace(
  'import { signUp } from "../../api/users";',
  'import { signUp } from "../../api/users";\nimport { AvatarField } from "./AvatarField";\nimport { validate } from "./validate";',
)
  .replace(
    '  const [password, setPassword] = useState("");',
    '  const [password, setPassword] = useState("");\n  const [displayName, setDisplayName] = useState("");\n  const [avatar, setAvatar] = useState<string | null>(null);',
  )
  .replace(
    "    const result = await signUp({ email, password });\n    if (!result.ok) setError(result.message);",
    "    const problem = validate({ email, password, displayName });\n    if (problem) return setError(problem);\n    const result = await signUp({ email, password, display_name: displayName.trim(), avatar });\n    if (!result.ok) setError(result.message);",
  )
  .replace(
    '      <TextField label="Password" type="password" value={password} onChange={setPassword} />',
    '      <TextField label="Password" type="password" value={password} onChange={setPassword} />\n      <TextField label="Display name" value={displayName} onChange={setDisplayName} maxLength={60} />\n      <AvatarField value={avatar} onChange={setAvatar} />',
  );

const FORM_LOADING = FORM_AFTER.replace(
  "  const [error, setError] = useState<string | null>(null);",
  "  const [error, setError] = useState<string | null>(null);\n  const [saving, setSaving] = useState(false);",
)
  .replace(
    "    const result = await signUp({ email, password, display_name: displayName.trim(), avatar });",
    "    setSaving(true);\n    const result = await signUp({ email, password, display_name: displayName.trim(), avatar });\n    setSaving(false);",
  )
  .replace('      <Button type="submit">Create account</Button>', '      <Button type="submit" loading={saving}>\n        Create account\n      </Button>');

const AVATAR = [
  'import { useId } from "react";',
  "",
  "/** An optional avatar, as a picture URL for now (the upload comes later). */",
  "export function AvatarField({ value, onChange }: { value: string | null; onChange: (url: string | null) => void }) {",
  "  const id = useId();",
  "  return (",
  '    <div className="field">',
  "      <label htmlFor={id}>Avatar (optional)</label>",
  "      <input",
  "        id={id}",
  '        type="url"',
  '        placeholder="https://…"',
  '        value={value ?? ""}',
  "        onChange={(event) => onChange(event.target.value.trim() || null)}",
  "      />",
  "      {value && <img src={value} alt=\"\" width={40} height={40} />}",
  "    </div>",
  "  );",
  "}",
  "",
].join("\n");

const VALIDATE_BEFORE = [
  "export function validate({ email, password }: { email: string; password: string; displayName?: string }) {",
  '  if (!email.includes("@")) return "Enter a valid email";',
  '  if (password.length < 8) return "Use at least 8 characters";',
  "  return null;",
  "}",
  "",
].join("\n");
const VALIDATE_AFTER = VALIDATE_BEFORE.replace(
  '  if (password.length < 8) return "Use at least 8 characters";',
  '  if (password.length < 8) return "Use at least 8 characters";\n  if (!displayName?.trim()) return "Display name is required";',
).replace("{ email, password }: {", "{ email, password, displayName }: {");

// A generated file over the plugin's 5,000-line cap: its change is sent, the whole file isn't.
const SCHEMA_LINES = Array.from({ length: 6000 }, (_, i) => `  field_${i + 1}: string;`);
const SCHEMA_BEFORE = ["export interface Schema {", ...SCHEMA_LINES, "}", ""].join("\n");
const SCHEMA_AFTER = SCHEMA_BEFORE.replace("  field_3001: string;", "  field_3001: string;\n  display_name: string;\n  avatar_url: string | null;");

/** The file changes for a seeded session's Write and Edit steps, keyed by step. */
const FILE_CHANGES = {
  formFields: { path: "src/signup/SignupForm.tsx", before: FORM_BEFORE, after: FORM_AFTER },
  avatar: { path: "src/signup/AvatarField.tsx", before: null, after: AVATAR },
  validate: { path: "src/signup/validate.ts", before: VALIDATE_BEFORE, after: VALIDATE_AFTER },
  schema: { path: "src/generated/schema.ts", before: SCHEMA_BEFORE, after: SCHEMA_AFTER, tooBig: true },
  formLoading: { path: "src/signup/SignupForm.tsx", before: FORM_AFTER, after: FORM_LOADING },
};

/** #100, Stage 4: the files the full decision's brief attached, as they were when it was asked. */
const BRIEF_FILES = [
  { path: "api/users.ts", text: ['import { db } from "./db";', "", "export async function signUp(input: { email: string; password: string }) {", "  const user = await db.auth.signUp(input);", "  return user.error ? { ok: false, message: user.error.message } : { ok: true };", "}", ""].join("\n") },
  { path: "src/signup/SignupForm.tsx", text: FORM_BEFORE },
];

/** A step's result for a seeded change: "+N" for a new file, else "+N −M". */
const changeCounts = (change) => (change.before === null ? `+${lines(change.after).length}` : countsOf(hunksFor(change.before, change.after)));

/** Stores the seeded steps' file changes, as record_file would. */
async function addFiles(server, sessionId, steps) {
  const files = must(
    await server
      .from("files")
      .insert(steps.map(({ id, change }) => ({ session_id: sessionId, step_id: id, path: change.path, created: change.before === null, too_big: change.tooBig === true })))
      .select("id, step_id"),
    "insert files",
  );
  const byStep = new Map(steps.map((s) => [s.id, s.change]));
  must(
    await server.from("file_texts").insert(
      files.map((f) => {
        const change = byStep.get(f.step_id);
        return {
          file_id: f.id,
          session_id: sessionId,
          hunks: change.before === null ? null : hunksFor(change.before, change.after),
          text: change.tooBig ? null : change.after,
        };
      }),
    ),
    "insert file texts",
  );
}

async function clean(server) {
  const gone = must(
    await server.from("sessions").delete().like("claude_session_id", `${PREFIX}%`).select("id"),
    "delete sessions",
  );
  console.log(`Deleted ${gone.length} seeded session(s), with their steps, decisions and links.`);
  for (const [email, make] of [[FAKE_HOST_EMAIL, fakeHost], [FAKE_NOOR_EMAIL, fakeNoor], [FAKE_SAM_EMAIL, fakeSam]]) {
    const user = await make(server, false);
    if (!user) continue;
    // #84: a team's owner can't be deleted while it owns one; the fake teams go first.
    must(await server.from("teams").delete().eq("owner_id", user), "delete the fake teams");
    must(await server.auth.admin.deleteUser(user), "delete a fake account");
    console.log(`Deleted the fake account ${email}, with its teams and linked Claude Code.`);
  }
}

/** #59: the fake account approve-device links Claude Code to. */
const FAKE_HOST_EMAIL = "fake-host@example.com";

/** #84: the fake teammate `team` puts on the fake team. */
const FAKE_NOOR_EMAIL = "fake-noor@example.com";

/** #60: a third fake teammate, for the dashboard's Teammates panel. */
const FAKE_SAM_EMAIL = "fake-sam@example.com";

/** A fake account's user id, made (with `name`) when `create` and it's missing; else null. */
async function fakeAccount(server, email, name, create) {
  const { users } = must(await server.auth.admin.listUsers({ perPage: 1000 }), "list users");
  const found = users.find((u) => u.email === email);
  if (found || !create) return found?.id ?? null;
  const made = must(await server.auth.admin.createUser({ email, email_confirm: true }), "make a fake account");
  must(await server.from("profiles").insert({ user_id: made.user.id, display_name: name }), "name the fake account");
  return made.user.id;
}

/** The fake account's user id, made (named "Ali (fake)") when `create` and it's missing; else null. */
const fakeHost = (server, create) => fakeAccount(server, FAKE_HOST_EMAIL, "Ali (fake)", create);
/** #84: the fake teammate's user id, made (named "Noor (fake)") when `create` and it's missing; else null. */
const fakeNoor = (server, create) => fakeAccount(server, FAKE_NOOR_EMAIL, "Noor (fake)", create);
/** #60: the third fake teammate's user id, made (named "Sam (fake)") when `create` and it's missing; else null. */
const fakeSam = (server, create) => fakeAccount(server, FAKE_SAM_EMAIL, "Sam (fake)", create);

/**
 * #84: "Ali (fake)" and "Noor (fake)" on the fake team "Design (fake)",
 * made once, so `/tap-in:collaborate Noor` works from a Claude Code linked
 * with approve-device. Prints the team's invite link; sign in as either
 * account on the page with its email (the code is in the local inbox).
 */
async function seedTeam(server) {
  const host = await fakeHost(server, true);
  const noor = await fakeNoor(server, true);
  let [team] = must(await server.from("teams").select("id").eq("owner_id", host).eq("name", "Design (fake)").limit(1), "find the fake team");
  if (!team) team = must(await server.from("teams").insert({ name: "Design (fake)", owner_id: host }).select("id").single(), "make the fake team");
  must(
    await server.from("team_members").upsert([{ team_id: team.id, user_id: host }, { team_id: team.id, user_id: noor }], { ignoreDuplicates: true }),
    "add the fake members",
  );
  let [invite] = must(await server.from("team_invites").select("token").eq("team_id", team.id).is("revoked_at", null).limit(1), "find the invite");
  if (!invite) invite = must(await server.from("team_invites").insert({ team_id: team.id, created_by: host }).select("token").single(), "make the invite");
  const token = invite.token;
  console.log(`"Design (fake)": Ali (fake) (${FAKE_HOST_EMAIL}) and Noor (fake) (${FAKE_NOOR_EMAIL}).`);
  console.log(`Invite link: ${webUrl(`/join/${token}`)}`);
  console.log(`From a Claude Code linked with approve-device: /tap-in:collaborate Noor`);
}

/**
 * #84: sends the newest live session's /s/ link and each of its decisions'
 * /d/ links to "Noor (fake)" from "Ali (fake)", through send_to_teammate, as
 * the Edge Function would. Sign in as fake-noor@example.com to see them at /.
 */
async function sendToNoor(server) {
  await seedTeam(server);
  const host = await fakeHost(server, false);
  const noor = await fakeNoor(server, false);
  const [team] = must(await server.from("teams").select("id").eq("owner_id", host).eq("name", "Design (fake)").limit(1), "find the fake team");
  const latest = await newestLiveSession(server, "this script without arguments");
  const live = () =>
    server.from("links").select("token, decision_id").eq("session_id", latest.id).is("revoked_at", null).order("created_at");
  let links = must(await live(), "find the session's links");
  // Seeded sessions have only /d/ links; a real share always has an /s/ one.
  if (!links.some((l) => l.decision_id === null)) {
    must(await server.from("links").insert({ session_id: latest.id }), "make the session's /s/ link");
    links = must(await live(), "find the session's links");
  }
  let sent = 0;
  for (const link of links) {
    const id = must(
      await server.rpc("send_to_teammate", { p_sender: host, p_recipient: noor, p_team_id: team.id, p_link_token: link.token }),
      "send a link",
    );
    if (id) sent += 1;
  }
  console.log(`Sent ${sent} link(s) from "${latest.project ?? "(no project)"}" to Noor (fake). Sign in at ${webUrl("/sign-in")} as ${FAKE_NOOR_EMAIL} (the code is in the local inbox) and open ${webUrl("/")}.`);
}

/**
 * #121: "Ali (fake)" invites "Noor (fake)" to a second fake team, "Research
 * (fake)", by email. Each run cancels the pending one and makes a new invite,
 * as the team page would, so her open Tap In tab notifies again.
 */
async function inviteNoor(server) {
  const host = await fakeHost(server, true);
  await fakeNoor(server, true);
  let [team] = must(await server.from("teams").select("id").eq("owner_id", host).eq("name", "Research (fake)").limit(1), "find the second fake team");
  if (!team) team = must(await server.from("teams").insert({ name: "Research (fake)", owner_id: host }).select("id").single(), "make the second fake team");
  must(await server.from("team_members").upsert([{ team_id: team.id, user_id: host }], { ignoreDuplicates: true }), "add Ali");
  must(
    await server
      .from("team_invitations")
      .update({ revoked_at: new Date().toISOString() })
      .eq("team_id", team.id)
      .eq("email", FAKE_NOOR_EMAIL)
      .is("accepted_at", null)
      .is("declined_at", null)
      .is("revoked_at", null),
    "cancel the pending invite",
  );
  must(
    await server.from("team_invitations").insert({ team_id: team.id, email: FAKE_NOOR_EMAIL, role: "Designer", invited_by: host }),
    "invite Noor",
  );
  console.log(`Ali (fake) invited Noor (fake) (${FAKE_NOOR_EMAIL}) to "Research (fake)". Signed in as her, ${webUrl("/")} shows it.`);
}

/**
 * #60: "Noor (fake)"'s dashboard. Three live sessions, made with
 * start_sharing and create_decision as the Edge Function would:
 * - fake-checkout, Ali's: Noor joined it; an open brief (Needs you, through
 *   her /s/ link) and an answered one (not);
 * - fake-billing-api, Ali's: not joined; sent to the team "Design (fake)",
 *   and one brief sent to Noor by name (Needs you, through its /d/ link);
 * - fake-docs-site, Noor's own: an open brief that doesn't need her.
 * Sign in as fake-noor@example.com and open /.
 */
async function seedDashboard(server) {
  await seedTeam(server);
  const host = await fakeHost(server, false);
  const noor = await fakeNoor(server, false);
  const [team] = must(await server.from("teams").select("id").eq("owner_id", host).eq("name", "Design (fake)").limit(1), "find the fake team");
  // A third teammate, and roles, for the Teammates panel.
  const sam = await fakeSam(server, true);
  must(await server.from("team_members").upsert([{ team_id: team.id, user_id: sam }], { ignoreDuplicates: true }), "add Sam");
  for (const [user, role] of [[host, "Lead dev"], [noor, "Designer"], [sam, "Backend"]]) {
    must(await server.from("team_members").update({ role }).eq("team_id", team.id).eq("user_id", user), "set a role");
  }
  const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

  const share = async (project, hostUser, startedMinutesAgo) => {
    const id = `${PREFIX}${randomUUID()}`;
    const [started] = must(await server.rpc("start_sharing", { p_claude_session_id: id, p_project: project, p_host_user: hostUser }), "start sharing");
    must(await server.from("sessions").update({ created_at: ago(startedMinutesAgo) }).eq("id", started.session_id), "age the session");
    must(await server.from("steps").update({ started_at: ago(startedMinutesAgo) }).eq("session_id", started.session_id), "age its start step");
    // "Last active" counts links too (session_last_seen).
    must(await server.from("links").update({ created_at: ago(startedMinutesAgo) }).eq("token", started.token), "age its link");
    return { claudeId: id, sessionId: started.session_id, token: started.token };
  };
  const step = (sessionId, minutesAgo, tool_name, summary, detail) => ({
    session_id: sessionId,
    kind: "tool",
    tool_use_id: `toolu_fake_seed_${randomUUID()}`,
    tool_name,
    summary,
    detail,
    status: "done",
    started_at: ago(minutesAgo),
    finished_at: ago(minutesAgo),
  });
  const ask = async (session, question, minutesAgo, options) => {
    const [made] = must(
      await server.rpc("create_decision", {
        p_claude_session_id: session.claudeId,
        p_question: question,
        p_tool_use_id: `toolu_fake_seed_${randomUUID()}`,
        p_options: options.map((label) => ({ label })),
        p_recommendation: options[0],
        p_recommendation_reason: "Fake: the simpler option for now.",
        p_brief: { why_you: "Fake: you own this part of the product." },
      }),
      "create a decision",
    );
    must(await server.from("decisions").update({ created_at: ago(minutesAgo) }).eq("id", made.decision_id), "age the decision");
    must(await server.from("links").update({ created_at: ago(minutesAgo) }).eq("decision_id", made.decision_id), "age its link");
    return made;
  };

  // fake-checkout: Noor joined it through its /s/ link.
  const checkout = await share("fake-checkout", host, 40);
  must(
    await server.from("viewers").insert({ session_id: checkout.sessionId, user_id: noor, link_token: checkout.token, display_name: "Noor (fake)" }),
    "Noor joins fake-checkout",
  );
  must(
    await server.from("steps").insert([
      step(checkout.sessionId, 30, "Read", "Reading `src/checkout/Cart.tsx`", "120 lines"),
      step(checkout.sessionId, 12, "Edit", "Editing `src/checkout/Steps.tsx`", "+24 −6"),
      step(checkout.sessionId, 2, "Bash", "Running `npm test -- checkout`", "12 passed"),
    ]),
    "steps in fake-checkout",
  );
  await ask(checkout, "Fake: one-page checkout, or a three-step wizard?", 9, ["One page", "Three-step wizard"]);
  const answered = await ask(checkout, "Fake: keep guest checkout?", 25, ["Keep it", "Drop it"]);
  must(await server.from("decisions").update({ status: "answered", answer: "Keep it", answered_by: "Ali (fake)" }).eq("id", answered.decision_id), "answer one");

  // fake-billing-api: sent to the team, and a brief sent to Noor by name.
  const billing = await share("fake-billing-api", host, 20);
  must(await server.from("steps").insert([step(billing.sessionId, 6, "Grep", "Searching the code for `invoice`", "9 matches")]), "steps in fake-billing-api");
  const invoices = await ask(billing, "Fake: store invoice PDFs in Postgres or in object storage?", 4, ["Object storage", "Postgres"]);
  must(await server.rpc("send_to_team", { p_sender: host, p_team_id: team.id, p_link_token: billing.token }), "send fake-billing-api to the team");
  must(await server.rpc("send_to_teammate", { p_sender: host, p_recipient: noor, p_team_id: team.id, p_link_token: invoices.token }), "send the brief to Noor");

  // fake-docs-site: Noor's own; its brief doesn't need her.
  const docs = await share("fake-docs-site", noor, 8);
  must(await server.from("steps").insert([step(docs.sessionId, 1, "Write", "Writing `docs/getting-started.md`", "+48 −0")]), "steps in fake-docs-site");
  await ask(docs, "Fake: a sidebar or tabs for the docs?", 3, ["Sidebar", "Tabs"]);

  console.log(`Noor (fake)'s dashboard: 3 live sessions, 2 briefs that need her.`);
  console.log(`Sign in at ${webUrl("/sign-in")} as ${FAKE_NOOR_EMAIL} (the code is in the local inbox) and open ${webUrl("/")}.`);
  console.log(`For avatars: node supabase/tests/seed-brief.mjs watch fake-checkout`);
}

/**
 * #60: two fake viewers (anonymous browsers) watch the newest seeded live
 * session with an /s/ link (or the one named `project`), and Ali (fake) signed in, tracking presence as the live page does, for 10
 * minutes or until Ctrl+C, then sign out and are deleted. Uses 2 anonymous
 * sign-ins.
 */
async function watch(server, keys, project) {
  let query = server
    .from("sessions")
    .select("id, project, links!links_session_id_fkey!inner(token, decision_id, revoked_at)")
    .like("claude_session_id", `${PREFIX}%`)
    .eq("status", "live")
    .is("links.decision_id", null)
    .is("links.revoked_at", null);
  if (project) query = query.eq("project", project);
  const [session] = must(await query.order("created_at", { ascending: false }).limit(1), "find a seeded session");
  if (!session) throw new Error("No seeded live session with an /s/ link. Run this script with `dashboard` first.");
  const token = session.links[0].token;
  const viewers = [];
  const leave = async () => {
    for (const v of viewers) {
      await v.client.removeAllChannels();
      // The anonymous viewers are deleted; Ali (fake) stays (`clean` deletes him).
      if (v.userId) await server.auth.admin.deleteUser(v.userId);
    }
  };
  process.once("SIGINT", () => void leave().then(() => process.exit(0)));
  try {
    for (const name of ["Priya (fake)", "Omar (fake)"]) {
      const client = createClient(keys.url, keys.publishable, { auth: { persistSession: false, autoRefreshToken: false } });
      const { session: auth, user } = must(await client.auth.signInAnonymously(), `${name}: sign in`);
      viewers.push({ client, userId: user.id });
      await client.realtime.setAuth(auth.access_token);
      must(await client.rpc("join_session", { p_token: token, p_display_name: name }), `${name}: join`);
      const channel = client.channel(`presence:${session.id}`, { config: { private: true, presence: { key: user.id } } });
      channel.on("presence", { event: "sync" }, () => {});
      await new Promise((resolve, reject) => {
        channel.subscribe((status) => {
          if (status === "SUBSCRIBED") resolve(undefined);
          else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") reject(new Error(`${name}: ${status}`));
        });
      });
      await channel.track({ name });
    }
    // #60: Ali (fake) too, signed in, so the dashboard's Teammates panel
    // shows a teammate watching. A one-time code from the admin API (no email).
    const host = await fakeHost(server, false);
    if (host) {
      const link = must(await server.auth.admin.generateLink({ type: "magiclink", email: FAKE_HOST_EMAIL }), "Ali (fake): a code");
      const client = createClient(keys.url, keys.publishable, { auth: { persistSession: false, autoRefreshToken: false } });
      const { session: auth } = must(
        await client.auth.verifyOtp({ email: FAKE_HOST_EMAIL, token: link.properties.email_otp, type: "email" }),
        "Ali (fake): sign in",
      );
      viewers.push({ client, userId: null });
      await client.realtime.setAuth(auth.access_token);
      must(await client.rpc("join_session", { p_token: token, p_display_name: "Ali (fake)" }), "Ali (fake): join");
      const channel = client.channel(`presence:${session.id}`, { config: { private: true, presence: { key: host } } });
      channel.on("presence", { event: "sync" }, () => {});
      await new Promise((resolve, reject) => {
        channel.subscribe((status) => {
          if (status === "SUBSCRIBED") resolve(undefined);
          else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") reject(new Error(`Ali (fake): ${status}`));
        });
      });
      await channel.track({ name: "Ali (fake)" });
    }
    console.log(`Priya (fake), Omar (fake) and Ali (fake) are watching "${session.project}" for 10 minutes (Ctrl+C to stop).`);
    await new Promise((resolve) => setTimeout(resolve, 10 * 60_000));
  } finally {
    await leave();
  }
}

/**
 * #59: approves the newest pending /tap-in:connect link as the fake account,
 * as the approve page would, so a linked host can be tried before the page
 * exists. Sign in as the account on the page with its email (the code is in
 * the local inbox).
 */
async function approveDevice(server) {
  const [link] = must(
    await server
      .from("device_links")
      .select("token, code, key_hash, platform")
      .is("used_at", null)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(1),
    "find a pending link",
  );
  if (!link) throw new Error("No pending link. Run /tap-in:connect in Claude Code first (with the plugin on the local stack).");
  const userId = await fakeHost(server, true);
  must(await server.from("device_links").update({ used_at: new Date().toISOString() }).eq("token", link.token), "use the link");
  must(await server.from("devices").insert({ user_id: userId, key_hash: link.key_hash, platform: link.platform }), "link the device");
  console.log(`Approved ${link.code} as Ali (fake) (${FAKE_HOST_EMAIL}). Share with /tap-in:collaborate: it says "as Ali (fake)".`);
}

/**
 * A new fake session, made by this script (so `clean` deletes it), opening
 * with a start step just before `start` (ms), the timeline's first moment, as
 * start_sharing writes it (#79). The session's own `created_at` stays now, so
 * the commands that act on the newest session find this one.
 */
async function newSession(server, start) {
  const startedAt = new Date(start - 5000).toISOString();
  const session = must(
    await server
      .from("sessions")
      .insert({ claude_session_id: `${PREFIX}${randomUUID()}`, project: "fake-demo-app", host_name: "Sam" })
      .select("id")
      .single(),
    "insert session",
  );
  must(
    await server.from("steps").insert({ session_id: session.id, kind: "sharing", summary: "The host started sharing", started_at: startedAt }),
    "insert start step",
  );
  return session;
}

/** The newest live session, seeded or a real one shared on the local stack, or an error saying what to run. */
async function newestLiveSession(server, hint) {
  const [latest] = must(
    await server.from("sessions").select("id, project").eq("status", "live").order("created_at", { ascending: false }).limit(1),
    "find session",
  );
  if (!latest) throw new Error(`No live session. Share one with /tap-in:collaborate, or run ${hint}.`);
  return latest;
}

/** The web app's address for a link, as the Edge Function builds it. */
function webUrl(path) {
  return `${(process.env.TAP_IN_WEB_URL || "http://localhost:5173").replace(/\/+$/, "")}${path}`;
}

/**
 * Why the host is asked, for an approval on Tap In's hard-to-undo list, with
 * the command, what it does in Claude's words (#80) and why Claude runs it
 * (#105) when given.
 */
const listed = (command, match, does, why) => ({
  why_you: `It’s on Tap In’s list (matched \`${match}\`), so the host is asked even in auto mode.`,
  undo: "hard",
  ...(why ? { why } : {}),
  ...(does ? { does } : {}),
  evidence: [{ title: "Command", body: command }],
});
/** Why the host is asked, for a prompt from their own settings (#112: the mode, or a rule). */
const asked = { why_you: "Claude Code asks the host before anything they haven’t allowed (its default mode)." };
const askedByRule = { why_you: "A rule in the host’s Claude Code settings asks before this runs." };

/**
 * A row the host's Claude Code waits on (#16, #17): created at `created`,
 * open for the plugin's wait (`waitMs`) unless `fields` say how it went.
 * Every column set, since one insert of rows with different columns sends nulls.
 */
function waitedRow(sessionId, kind, waitMs, created, question, fields) {
  return {
    session_id: sessionId,
    kind,
    source: "claude",
    question,
    blocking: true,
    created_at: created,
    deadline: new Date(Date.parse(created) + waitMs).toISOString(),
    status: "open",
    answer: null,
    note: null,
    answered_by: null,
    answered_at: null,
    closed_reason: null,
    ...fields,
  };
}

/** A permission prompt shown on the page (#16), open for the plugin's 3 minutes. */
function approvalRow(sessionId, created, question, brief, extra = {}) {
  return waitedRow(sessionId, "approval", 180_000, created, question, { tool_use_id: `toolu_fake_seed_${randomUUID()}`, brief, ...extra });
}

async function seed(server, variant) {
  // `demo` is `full`'s story plus the permission prompts (#16).
  const demo = variant === "demo";
  const base = demo ? "full" : variant;
  // A lively fake session (#50): prompts, replies, every kind of action
  // (a run of reads and searches that the page groups, a failed command and
  // one that didn't finish), a steer, and the decision partway through.
  const start = Date.now() - 12 * 60_000;
  const session = await newSession(server, start);
  const at = (seconds) => new Date(start + seconds * 1000).toISOString();
  // #100: the steps whose file changes are seeded.
  const fileIds = Object.fromEntries(Object.keys(FILE_CHANGES).map((key) => [key, `toolu_fake_seed_${key}_${randomUUID()}`]));
  const tool = (n, tool_name, summary, extra = {}) => ({
    session_id: session.id,
    kind: "tool",
    tool_use_id: `toolu_fake_seed_${randomUUID()}`,
    tool_name,
    summary,
    status: "done",
    started_at: at(n),
    finished_at: at(n + 1),
    ...extra,
  });
  const inserted = must(
    await server.from("steps").insert([
      { session_id: session.id, kind: "prompt", summary: "Add email sign-up with a display name and avatar", content: "Add email sign-up with a display name and avatar. Keep it to the existing auth library, and match the current form styles.", started_at: at(0) },
      tool(10, "TodoWrite", "Updating the to-do list", { duration_ms: 40 }),
      tool(20, "Read", "Reading `api/users.ts`", { detail: "84 lines", duration_ms: 120 }),
      tool(30, "Read", "Reading `src/signup/SignupForm.tsx`", { detail: "132 lines", duration_ms: 90 }),
      tool(40, "Grep", "Searching the code for `profile`", { detail: "6 matches", duration_ms: 310 }),
      tool(50, "Glob", "Finding files matching `src/**/*.test.tsx`", { detail: "14 files", duration_ms: 60 }),
      tool(60, "Read", "Reading `supabase/migrations/0001_users.sql`", { detail: "41 lines", duration_ms: 80 }),
      tool(56, "mcp__plugin_tap-in_tapin__ask_teammate", "Writing a decision brief", { duration_ms: 300 }),
      tool(70, "WebSearch", 'Searching the web for "supabase auth profiles table pattern"', { detail: "10 results", duration_ms: 2400 }),
      tool(90, "mcp__plugin_tap-in_tapin__ask_teammate", "Writing a decision brief", { duration_ms: 350 }),
      tool(110, "Task", "Starting a subagent: review the form's validation", { duration_ms: 18400, detail: "Finished" }),
      tool(115, "Read", "Reading `src/signup/validate.ts`", { agent_id: "agent_fake_seed", detail: "57 lines", duration_ms: 70 }),
      tool(140, "Edit", "Editing `src/signup/SignupForm.tsx`", { tool_use_id: fileIds.formFields, detail: changeCounts(FILE_CHANGES.formFields), duration_ms: 150 }),
      tool(150, "Write", "Writing `src/signup/AvatarField.tsx`", { tool_use_id: fileIds.avatar, detail: changeCounts(FILE_CHANGES.avatar), duration_ms: 110 }),
      tool(170, "Bash", "Running `npm test -- signup`", { status: "failed", detail: "Failed (exit 1)", duration_ms: 6200, content: "FAIL src/signup/SignupForm.test.tsx\n  ✕ requires a display name (14 ms)\n\n  Expected: \"Display name is required\"\n  Received: undefined\n\nTests: 1 failed, 11 passed, 12 total" }),
      tool(190, "Edit", "Editing `src/signup/validate.ts`", { tool_use_id: fileIds.validate, detail: changeCounts(FILE_CHANGES.validate), duration_ms: 90 }),
      tool(195, "Edit", "Editing `src/generated/schema.ts`", { tool_use_id: fileIds.schema, detail: changeCounts(FILE_CHANGES.schema), duration_ms: 70 }),
      tool(200, "Bash", "Running `npm test -- signup`", { detail: "12 passed", duration_ms: 5900, content: "PASS src/signup/SignupForm.test.tsx\nTests: 12 passed, 12 total" }),
      tool(220, "Bash", "Running `npm run db:migrate`", { status: "failed", detail: "Didn't finish" }),
      tool(226, "mcp__plugin_tap-in_tapin__ask_teammate", "Writing a decision brief", { duration_ms: 280 }),
      { session_id: session.id, kind: "reply", summary: "Sign-up now asks for a display name and an optional avatar.", content: [
        // #80: Markdown, as Claude writes it, so the page's renderer can be checked.
        // A single line break: shown as one, as in the terminal (#80).
        "Sign-up now asks for a **display name** and an *optional* avatar.\n`npm test` passes: 12 tests, all green.",
        "",
        "## What changed",
        "",
        "- `src/signup/SignupForm.tsx`: two new fields, with the error text under each",
        "- `api/users.ts`: accepts `display_name`, trimmed and up to 60 characters",
        "  - the avatar stays a URL for now",
        "",
        "| File | Lines |",
        "| --- | --- |",
        "| `SignupForm.tsx` | +24 −6 |",
        "| `users.ts` | +9 −2 |",
        "",
        "To try it:",
        "",
        "```sh",
        "npm run dev",
        "open http://localhost:5173/sign-up",
        "```",
        "",
        "I haven't changed the database yet: where profiles live is Maya's call, and I've asked her (see the [design notes](https://example.com/fake-design-notes)). I'll add the migration once she answers.",
      ].join("\n"), started_at: at(240) },
      { session_id: session.id, kind: "notice", summary: "A background task finished", started_at: at(250) },
      { session_id: session.id, kind: "prompt", summary: "While we wait, add a loading state to the submit button", started_at: at(300) },
      tool(310, "Read", "Reading `src/ui/Button.tsx`", { detail: "45 lines", duration_ms: 60 }),
      tool(320, "Edit", "Editing `src/signup/SignupForm.tsx`", { tool_use_id: fileIds.formLoading, detail: changeCounts(FILE_CHANGES.formLoading), duration_ms: 80 }),
      tool(330, "Edit", "Editing `src/ui/Button.tsx`", { status: "running", finished_at: null, started_at: new Date(Date.now() - 4000).toISOString() }),
    ]).select("id, tool_use_id"),
    "insert steps",
  );
  // #100: the Write and Edit rows' file changes.
  const stepIds = new Map(inserted.map((row) => [row.tool_use_id, row.id]));
  await addFiles(server, session.id, Object.entries(fileIds).map(([key, id]) => ({ id: stepIds.get(id), change: FILE_CHANGES[key] })));
  must(
    await server.from("steers").insert({ session_id: session.id, author_name: "Priya (fake)", body: "Use the existing Button's loading prop instead of a new spinner.", created_at: at(305), delivered_at: at(312) }),
    "insert steer",
  );

  const decision = must(
    await server
      .from("decisions")
      .insert({ session_id: session.id, source: "claude", tool_use_id: `toolu_fake_seed_${randomUUID()}`, created_at: at(95), ...DECISIONS[base] })
      .select("id")
      .single(),
    "insert decision",
  );
  // #100, Stage 4: the brief's attached files, as record_brief_files stores them.
  if (base === "full") {
    const briefFiles = must(
      await server.from("files").insert(BRIEF_FILES.map((f) => ({ session_id: session.id, decision_id: decision.id, path: f.path, created_at: at(95) }))).select("id, path"),
      "insert brief files",
    );
    must(
      await server.from("file_texts").insert(briefFiles.map((f) => ({ file_id: f.id, session_id: session.id, text: BRIEF_FILES.find((b) => b.path === f.path).text }))),
      "insert brief file texts",
    );
  }
  // The full demo has two more decisions to flip through in the panel (#50):
  // one already answered, and an approve-or-reject still open.
  if (base === "full") {
    must(
      await server.from("decisions").insert([
        {
          session_id: session.id,
          source: "claude",
          tool_use_id: `toolu_fake_seed_${randomUUID()}`,
          created_at: at(55),
          role: "designer",
          assignee: "Jordan",
          question: "One-step or two-step sign-up form?",
          options: [
            { label: "One step", tradeoff: "Fastest to finish, but a long form on phones." },
            { label: "Two steps", tradeoff: "Email and password first, then name and avatar." },
          ],
          recommendation: "Two steps",
          recommendation_reason: "The avatar upload is slow; splitting it keeps the first step quick.",
          brief: { why_you: "You own the sign-up flow's design.", affects: ["src/signup/SignupForm.tsx"], undo: "easy" },
          blocking: false,
          status: "answered",
          answer: "Two steps",
          answered_by: "Jordan (fake)",
          answered_at: at(80),
          note: "Matches the mockups.",
        },
        {
          session_id: session.id,
          source: "claude",
          tool_use_id: `toolu_fake_seed_${randomUUID()}`,
          created_at: at(225),
          ...DECISIONS.plain,
          // One insert of rows with different columns sends nulls for the
          // missing ones, not the defaults.
          status: "open",
        },
      ]),
      "insert more decisions",
    );
  }

  if (demo) await addPrompts(server, session.id, at);

  const link = must(
    await server.from("links").insert({ session_id: session.id, decision_id: decision.id }).select("token").single(),
    "insert link",
  );

  console.log(`Seeded a "${variant}" brief (decision ${decision.id}).`);
  console.log(`Brief:        ${webUrl(`/d/${link.token}`)}`);
  console.log(`Live session: ${webUrl(`/s/${link.token}`)}`);
}

/** Posts a running step to the newest seeded session, then finishes it, to watch rows arrive live. */
async function liveStep(server) {
  const [latest] = must(
    await server.from("sessions").select("id").like("claude_session_id", `${PREFIX}%`).order("created_at", { ascending: false }).limit(1),
    "find session",
  );
  if (!latest) throw new Error("No seeded session yet. Run this script without arguments first.");
  const row = must(
    await server
      .from("steps")
      .insert({ session_id: latest.id, kind: "tool", tool_use_id: `toolu_fake_seed_${randomUUID()}`, tool_name: "Bash", summary: "Running `npm run lint`", status: "running" })
      .select("id")
      .single(),
    "insert step",
  );
  console.log("Posted a running step. Finishing it in 4 s…");
  await new Promise((resolve) => setTimeout(resolve, 4000));
  must(
    await server.from("steps").update({ status: "done", detail: "No problems", duration_ms: 4000, finished_at: new Date().toISOString() }).eq("id", row.id).select("id"),
    "finish step",
  );
  console.log("Done.");
}

/**
 * Sends a viewer's note to the newest live session, as the fake viewer Noor
 * (#14). Any live session, not only seeded ones, so a real Claude Code
 * session shared with /tap-in:collaborate on the local stack can be steered
 * before the note bar exists. Written as the server, as send_steer would.
 */
async function steer(server, body) {
  const latest = await newestLiveSession(server, "this script without arguments");
  const row = must(
    await server.from("steers").insert({ session_id: latest.id, body, author_name: "Noor" }).select("id").single(),
    "insert steer",
  );
  console.log(`Sent steer ${row.id} to the live session for "${latest.project ?? "(no project)"}". It reaches Claude at its next step.`);
}

/**
 * `demo` (#16): the permission prompts a real session would hit along `full`'s
 * story. Priya approves the form edit and denies wiping the build cache; the
 * host stops the migration in their terminal (its step didn't finish); then
 * the host asks to push, and that prompt is waiting (30 minutes, so there's
 * time to look at it).
 */
async function addPrompts(server, sessionId, at) {
  // The loading-state edit finished; then the host asks to ship it.
  must(
    await server
      .from("steps")
      .update({ status: "done", detail: "+4 −2", duration_ms: 140, started_at: at(320), finished_at: at(330) })
      .eq("session_id", sessionId)
      .eq("status", "running")
      .select("id"),
    "finish edit",
  );
  const pushId = `toolu_fake_seed_${randomUUID()}`;
  must(
    await server.from("steps").insert([
      { session_id: sessionId, kind: "reply", summary: "The submit button now shows the Button's loading state while it sends.", content: "The submit button now shows the Button's loading state while it sends, as Priya suggested. Tests still pass.", started_at: at(340) },
      { session_id: sessionId, kind: "prompt", summary: "Commit this and push it to main", content: "Commit this and push it to main", started_at: at(360) },
      { session_id: sessionId, kind: "tool", tool_use_id: `toolu_fake_seed_${randomUUID()}`, tool_name: "Bash", summary: "Running `git commit -m \"Add sign-up with display name and avatar\"`", detail: "1 commit", status: "done", duration_ms: 210, started_at: at(370), finished_at: at(371) },
      { session_id: sessionId, kind: "tool", tool_use_id: pushId, tool_name: "Bash", summary: "Running `git push origin main`", status: "running", started_at: new Date().toISOString() },
    ]),
    "insert push steps",
  );
  must(
    await server.from("decisions").insert([
      approvalRow(sessionId, at(139), "Edit `src/signup/SignupForm.tsx`?", asked, { status: "answered", answer: "approve", answered_by: "Priya", answered_at: at(139.5) }),
      approvalRow(sessionId, at(165), "Run `rm -rf node_modules/.cache`?", listed("rm -rf node_modules/.cache", "rm -rf", "Delete the build cache in node_modules/.cache; the next build makes it again, only slower", "The dev server keeps serving the old sign-up page from a stale cache."), {
        status: "answered",
        answer: "reject",
        note: "Leave the cache: a cold build takes ages here.",
        answered_by: "Priya",
        answered_at: at(168),
      }),
      approvalRow(sessionId, at(219), "Run `npm run db:migrate`?", listed("npm run db:migrate", "db:migrate", "Apply the new sign-up migration to the local database (adds a `users` table; a rollback undoes it)", "The sign-up API's tests need the `users` table locally."), { status: "cancelled", closed_reason: "terminal" }),
      {
        ...approvalRow(sessionId, new Date().toISOString(), "Run `git push origin main`?", listed("git push origin main", "git push", "Push the 3 new sign-up commits on main to origin (others can pull them; undoing means a revert or a force-push)", "The sign-up feature is done and its tests pass; the preview deploy builds from main.")),
        tool_use_id: pushId,
        deadline: new Date(Date.now() + 30 * 60_000).toISOString(),
      },
    ]),
    "insert approvals",
  );
}

/**
 * A fake session with permission prompts on the page (#16): one waiting for
 * an answer (with its running step), and one of each way a prompt closes.
 * Written as the server, as create_approval and approval_result would.
 */
async function seedApprovals(server) {
  const start = Date.now() - 8 * 60_000;
  const session = await newSession(server, start);
  const at = (seconds) => new Date(start + seconds * 1000).toISOString();
  const approval = (n, question, brief, extra) => approvalRow(session.id, at(n), question, brief, extra);
  const waitingId = `toolu_fake_seed_${randomUUID()}`;
  must(
    await server.from("steps").insert([
      { session_id: session.id, kind: "prompt", summary: "Ship the sign-up form to staging", content: "Ship the sign-up form to staging", started_at: at(0) },
      { session_id: session.id, kind: "tool", tool_use_id: `toolu_fake_seed_${randomUUID()}`, tool_name: "Bash", summary: "Running `npm test`", detail: "Passed", status: "done", started_at: at(10), finished_at: at(40) },
      { session_id: session.id, kind: "tool", tool_use_id: waitingId, tool_name: "Bash", summary: "Running `git push origin main`", status: "running", started_at: new Date().toISOString() },
    ]),
    "insert steps",
  );
  must(
    await server.from("decisions").insert([
      approval(60, "Edit `src/signup/SignupForm.tsx`?", asked, { status: "answered", answer: "approve", note: "Fine, it only changes the form's copy.", answered_by: "Noor", answered_at: at(70) }),
      approval(90, "Run `rm -rf build`?", listed("rm -rf build", "rm -rf", "Delete the untracked build folder permanently (cannot be undone; it is not in git)", "The old build's files are being picked up by the new bundler config."), { status: "answered", answer: "reject", note: "We still need the old build to compare.", answered_by: "Noor", answered_at: at(100) }),
      approval(120, "Run `npm publish`?", listed("npm publish", "npm publish"), { status: "answered", answer: "approve", answered_at: at(130), closed_reason: "terminal" }),
      approval(150, "Run `supabase db push`?", listed("supabase db push", "supabase db push", "Apply pending migrations to the linked remote database (changes the shared schema; hard to undo)"), { status: "cancelled", closed_reason: "terminal" }),
      approval(180, "Fetch api.example.com?", askedByRule, { status: "cancelled", closed_reason: "timeout" }),
      approval(200, "Run `git reset --hard`?", listed("git reset --hard", "git reset --hard", "Throw away every uncommitted change in the working tree (lost for good; not in git)", "The last refactor broke the sign-up tests, and starting again from the last commit is quicker than untangling it."), { deadline: at(210) }),
      {
        ...approvalRow(session.id, new Date().toISOString(), "Run `git push origin main`?", listed("git push origin main", "git push", "Push the 3 new sign-up commits on main to origin (others can pull them; undoing means a revert or a force-push)", "The sign-up feature is done and its tests pass; the preview deploy builds from main.")),
        tool_use_id: waitingId,
        // 30 minutes, not the plugin's 3, so there's time to look at it.
        deadline: new Date(Date.now() + 30 * 60_000).toISOString(),
      },
    ]),
    "insert approvals",
  );
  const link = must(await server.from("links").insert({ session_id: session.id }).select("token").single(), "insert link");
  console.log("Seeded a session with permission prompts: one waiting (for 30 minutes), and one of each closed kind.");
  console.log(`Live session: ${webUrl(`/s/${link.token}`)}`);
}

/**
 * Answers the newest live session's waiting permission prompt as the fake
 * viewer Noor (#16), seeded or real, so the plugin can be tested from a
 * terminal. Written as the server, as answer_decision would.
 */
async function answerApproval(server, answer, note) {
  const latest = await newestLiveSession(server, "`approvals`");
  const [waiting] = must(
    await server
      .from("decisions")
      .select("id, question")
      .eq("session_id", latest.id)
      .eq("kind", "approval")
      .eq("status", "open")
      .gt("deadline", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(1),
    "find approval",
  );
  if (!waiting) throw new Error(`No waiting permission prompt in the live session for "${latest.project ?? "(no project)"}".`);
  must(
    await server
      .from("decisions")
      .update({ status: "answered", answer, note: note || null, answered_by: "Noor", answered_at: new Date().toISOString() })
      .eq("id", waiting.id)
      .eq("status", "open")
      .select("id"),
    "answer approval",
  );
  console.log(`${answer === "approve" ? "Approved" : "Denied"} "${waiting.question}" as Noor.`);
}

/** #100, Stage 7: the context set_context keeps, as Claude's questions carry it. Fake. */
const QUESTION_CONTEXT = {
  goal: "Add email sign-up to the fake demo app, with a display name and avatar.",
  decisions_so_far: [{ what: "Two-step form", by: "Jordan" }, { what: "Avatars as a URL for now", by: "Sam" }],
  constraints: ["Use the existing auth library", "Ship by Friday"],
};

/** One of Claude's questions on the page (#17), part `part` of the call `callId`, open for the plugin's 5 minutes. */
function questionRow(sessionId, callId, part, created, question, header, options, extra = {}) {
  return waitedRow(sessionId, "question", 300_000, created, question, {
    call_id: callId,
    part,
    options,
    multi_select: false,
    // #100, Stage 7: the context Claude keeps with set_context.
    brief: { header, context: QUESTION_CONTEXT },
    picks: null,
    ...extra,
  });
}

/** Picks as the server stores them: the labels, and `answer` them joined. */
const picked = (...labels) => ({ picks: labels, answer: labels.join(", ") });

/**
 * A session where Claude asked questions (#17): a waiting call of two (one
 * single-choice, one multi-select, for 30 minutes), and calls closed each way:
 * answered by Noor, by the host in the terminal, timed out, and Esc. Written
 * as the server, as create_questions and question_result would.
 */
async function seedQuestions(server) {
  const start = Date.now() - 10 * 60_000;
  const session = await newSession(server, start);
  const at = (seconds) => new Date(start + seconds * 1000).toISOString();
  const call = () => `toolu_fake_seed_${randomUUID()}`;
  const waiting = call();
  must(
    await server.from("steps").insert([
      { session_id: session.id, kind: "prompt", summary: "Add sign-up to the fake demo app", content: "Add sign-up to the fake demo app", started_at: at(0) },
      { session_id: session.id, kind: "tool", tool_use_id: `toolu_fake_seed_${randomUUID()}`, tool_name: "Read", summary: "Reading `src/signup/SignupForm.tsx`", detail: "120 lines", status: "done", started_at: at(10), finished_at: at(11) },
      { session_id: session.id, kind: "tool", tool_use_id: waiting, tool_name: "AskUserQuestion", summary: "Asking the host a question", status: "running", started_at: new Date().toISOString() },
    ]),
    "insert steps",
  );
  const theme = [{ label: "Light", tradeoff: "Matches the marketing site" }, { label: "Dark", tradeoff: "Matches the app" }];
  const copy = [{ label: "Friendly" }, { label: "Formal" }];
  const sameRow = [{ label: "One row", tradeoff: "Compact on desktop" }, { label: "Stacked", tradeoff: "Easier on phones" }];
  const pages = [{ label: "Pricing" }, { label: "Docs" }];
  const now = new Date().toISOString();
  const open30 = { deadline: new Date(Date.now() + 30 * 60_000).toISOString() };
  must(
    await server.from("decisions").insert([
      questionRow(session.id, call(), 0, at(60), "Which theme for the sign-up page?", "Theme", theme, {
        status: "answered", ...picked("Dark"), note: "The app's dark, so keep it consistent.", answered_by: "Noor", answered_at: at(80), delivered_at: at(81),
      }),
      questionRow(session.id, call(), 0, at(120), "What tone for the welcome email?", "Tone", copy, {
        status: "answered", ...picked("Friendly"), answered_at: at(130), closed_reason: "terminal",
      }),
      questionRow(session.id, call(), 0, at(180), "Name and email on one row?", "Layout", sameRow, { status: "cancelled", closed_reason: "timeout" }),
      questionRow(session.id, call(), 0, at(480), "Link to which page after sign-up?", "Next page", pages, { status: "cancelled", closed_reason: "terminal" }),
      questionRow(
        session.id, waiting, 0, now, "One-step or two-step sign-up?", "Sign-up",
        [{ label: "One-step", tradeoff: "Email and password on one screen" }, { label: "Two-step", tradeoff: "Email first, then the rest" }],
        open30,
      ),
      questionRow(
        session.id, waiting, 1, now, "Which fields do we ask for?", "Fields",
        [{ label: "Name" }, { label: "Phone", tradeoff: "Needed for text reminders" }, { label: "Company" }],
        { ...open30, multi_select: true },
      ),
    ]),
    "insert questions",
  );
  const link = must(await server.from("links").insert({ session_id: session.id }).select("token").single(), "insert link");
  console.log("Seeded a session where Claude asked questions: two waiting (for 30 minutes), and one of each closed kind.");
  console.log(`Live session: ${webUrl(`/s/${link.token}`)}`);
}

/**
 * Answers the newest live session's waiting questions as the fake viewer
 * Noor (#17), seeded or real, so the plugin can be tested from a terminal:
 * each with the labels given that are its options (all of them for a
 * multi-select, the first for single choice), or its first option. Written
 * as the server, as answer_question would.
 */
async function answerQuestions(server, labels) {
  const latest = await newestLiveSession(server, "`questions`");
  const waiting = must(
    await server
      .from("decisions")
      .select("id, question, options, multi_select, call_id, part")
      .eq("session_id", latest.id)
      .eq("kind", "question")
      .eq("status", "open")
      .gt("deadline", new Date().toISOString())
      .order("created_at", { ascending: false })
      .order("part"),
    "find questions",
  );
  if (!waiting.length) throw new Error(`No waiting question in the live session for "${latest.project ?? "(no project)"}".`);
  for (const q of waiting.filter((w) => w.call_id === waiting[0].call_id)) {
    const options = (q.options ?? []).map((o) => o.label);
    const given = labels.filter((l) => options.includes(l));
    const picks = given.length ? (q.multi_select ? given : given.slice(0, 1)) : options.slice(0, 1);
    must(
      await server
        .from("decisions")
        .update({ status: "answered", ...picked(...picks), answered_by: "Noor", answered_at: new Date().toISOString() })
        .eq("id", q.id)
        .eq("status", "open")
        .select("id"),
      "answer question",
    );
    console.log(`Answered "${q.question}" with "${picks.join(", ")}" as Noor.`);
  }
}

/**
 * #71: what viewers may do on the newest live session, set on the session
 * itself (the host's account page sets it for every session they share).
 * The actions named are turned off, the rest on; open pages update at once.
 */
async function limit(server, actions) {
  const known = ["prompts", "questions", "notes"];
  const unknown = actions.filter((a) => !known.includes(a));
  if (unknown.length) throw new Error(`Unknown action ${unknown.join(", ")}. Use any of: ${known.join(", ")}.`);
  const latest = await newestLiveSession(server, "this script without arguments");
  must(
    await server
      .from("sessions")
      .update({
        viewers_answer_prompts: !actions.includes("prompts"),
        viewers_answer_questions: !actions.includes("questions"),
        viewers_send_notes: !actions.includes("notes"),
      })
      .eq("id", latest.id),
    "set viewer permissions",
  );
  console.log(
    actions.length
      ? `Turned off ${actions.join(", ")} for viewers of "${latest.project ?? "(no project)"}"; the rest are on.`
      : `Every viewer action is on again for "${latest.project ?? "(no project)"}".`,
  );
}

/**
 * #117: "Ali (fake)"'s Claude Code settings, as the Settings page sets them
 * (set_plugin_settings): the flags named on, the rest off; any other words,
 * split at commas, are extra commands that always ask. They apply from the
 * next share of a Claude Code linked to that account (approve-device).
 */
async function pluginSettings(server, args) {
  const flags = { "files-off": "files_off", "wake-off": "wake_off", "ask-always": "ask_every_brief", list: "gated_default" };
  const on = args.filter((a) => a in flags);
  const extra = args
    .filter((a) => !(a in flags))
    .join(",")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  const userId = await fakeHost(server, true);
  const row = { user_id: userId, gated_extra: extra, updated_at: new Date().toISOString() };
  for (const [flag, column] of Object.entries(flags)) row[column] = on.includes(flag);
  must(await server.from("plugin_settings").upsert(row), "set plugin settings");
  console.log(
    `Ali (fake)'s Claude Code settings: ${on.length ? on.join(", ") : "nothing turned on"}${extra.length ? `; also ask before ${extra.join(", ")}` : ""}. They apply from the next share.`,
  );
}

/** Stops sharing the newest live session the way the plugin does (#79): links revoked, open pages told. */
async function stop(server) {
  const latest = await newestLiveSession(server, "this script without arguments");
  const [row] = must(await server.from("sessions").select("claude_session_id").eq("id", latest.id).limit(1), "find session id");
  const revoked = must(await server.rpc("stop_sharing", { p_claude_session_id: row.claude_session_id }), "stop sharing");
  console.log(`Stopped sharing "${latest.project ?? "(no project)"}": ${revoked} link(s) revoked. Open pages should end with "The host stopped sharing".`);
}

async function main() {
  const arg = process.argv[2] ?? "full";
  const extra = ["clean", "step", "steer", "approvals", "approve", "reject", "questions", "answer", "approve-device", "team", "sent", "dashboard", "watch", "limit", "settings", "stop", "invite"];
  if (!extra.includes(arg) && arg !== "demo" && !(arg in DECISIONS)) {
    console.error(`Unknown option "${arg}". Use one of: ${[...Object.keys(DECISIONS), "demo", ...extra].join(", ")}.`);
    process.exit(2);
  }
  const keys = localKeys();
  const server = createClient(keys.url, keys.secret, { auth: { persistSession: false, autoRefreshToken: false } });
  if (arg === "clean") await clean(server);
  else if (arg === "step") await liveStep(server);
  else if (arg === "steer") await steer(server, process.argv.slice(3).join(" ").trim() || "Fake steer: please use the existing button styles.");
  else if (arg === "approvals") await seedApprovals(server);
  else if (arg === "approve" || arg === "reject") await answerApproval(server, arg, process.argv.slice(3).join(" ").trim());
  else if (arg === "questions") await seedQuestions(server);
  else if (arg === "stop") await stop(server);
  else if (arg === "limit") await limit(server, process.argv.slice(3).map((a) => a.trim()).filter(Boolean));
  else if (arg === "settings") await pluginSettings(server, process.argv.slice(3).map((a) => a.trim()).filter(Boolean));
  else if (arg === "answer") await answerQuestions(server, process.argv.slice(3).map((l) => l.trim()).filter(Boolean));
  else if (arg === "approve-device") await approveDevice(server);
  else if (arg === "team") await seedTeam(server);
  else if (arg === "sent") await sendToNoor(server);
  else if (arg === "dashboard") await seedDashboard(server);
  else if (arg === "invite") await inviteNoor(server);
  else if (arg === "watch") await watch(server, keys, process.argv[3]?.trim());
  else await seed(server, arg);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
