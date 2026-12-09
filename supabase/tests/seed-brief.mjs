// Seeds a fake decision brief on the local stack and prints its link (#9).
// For checking the brief page by hand, showing a mock brief (#12), and
// warming up before a demo. All data is fake.
//
// Run from the repo root, with the local stack up (`supabase start`):
//
//   node supabase/tests/seed-brief.mjs           # every brief field filled
//   node supabase/tests/seed-brief.mjs minimal   # a question and two options only
//   node supabase/tests/seed-brief.mjs plain     # approve or reject; Claude is waiting
//   node supabase/tests/seed-brief.mjs clean     # deletes every session this script made
//
// Each run makes a new fake session with a few steps, one decision and its
// /d/ link, written with the local secret key as the Edge Function would.
// Links use TAP_IN_WEB_URL (default http://localhost:5173), as the Edge
// Function does.

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

/** Every session this script makes has a Claude session id starting with this. */
const PREFIX = "fake-seed-brief-";

function localKeys() {
  const status = JSON.parse(
    execFileSync("supabase", ["status", "-o", "json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }),
  );
  const url = status.API_URL;
  // This script writes and deletes rows: refuse anything but the local stack.
  if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(url)) {
    throw new Error(`refusing to run against ${url}: local stack only`);
  }
  return { url, secret: status.SECRET_KEY };
}

/** @param {{ error: unknown, data?: any }} result */
function must(result, what) {
  if (result.error) throw new Error(`${what}: ${JSON.stringify(result.error)}`);
  return result.data;
}

const inHours = (hours) => new Date(Date.now() + hours * 3600_000).toISOString();

/** The decisions, by variant. Fake people, fake project. */
const DECISIONS = {
  full: {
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
    brief: { why_you: "You approve changes to shared staging.", affects: ["staging database"], undo: "hard" },
    blocking: true,
  },
};

async function clean(server) {
  const gone = must(
    await server.from("sessions").delete().like("claude_session_id", `${PREFIX}%`).select("id"),
    "delete sessions",
  );
  console.log(`Deleted ${gone.length} seeded session(s), with their steps, decisions and links.`);
}

async function seed(server, variant) {
  const session = must(
    await server
      .from("sessions")
      .insert({ claude_session_id: `${PREFIX}${randomUUID()}`, project: "fake-demo-app", host_name: "Sam" })
      .select("id")
      .single(),
    "insert session",
  );

  // A few steps, so "Open the live session" has something to show.
  must(
    await server.from("steps").insert([
      { session_id: session.id, kind: "prompt", summary: "Add email sign-up with a display name and avatar" },
      { session_id: session.id, kind: "tool", tool_use_id: "toolu_fake_seed_1", tool_name: "Read", summary: "Reading `api/users.ts`", status: "done", detail: "84 lines" },
      { session_id: session.id, kind: "tool", tool_use_id: "toolu_fake_seed_2", tool_name: "Grep", summary: "Searching the code for `profile`", status: "done", detail: "6 matches" },
    ]),
    "insert steps",
  );

  const decision = must(
    await server
      .from("decisions")
      .insert({ session_id: session.id, source: "claude", tool_use_id: `toolu_fake_seed_${randomUUID()}`, ...DECISIONS[variant] })
      .select("id")
      .single(),
    "insert decision",
  );
  const link = must(
    await server.from("links").insert({ session_id: session.id, decision_id: decision.id }).select("token").single(),
    "insert link",
  );

  const web = (process.env.TAP_IN_WEB_URL || "http://localhost:5173").replace(/\/+$/, "");
  console.log(`Seeded a "${variant}" brief (decision ${decision.id}).`);
  console.log(`Brief:        ${web}/d/${link.token}`);
  console.log(`Live session: ${web}/s/${link.token}`);
}

async function main() {
  const arg = process.argv[2] ?? "full";
  if (arg !== "clean" && !(arg in DECISIONS)) {
    console.error(`Unknown option "${arg}". Use one of: ${Object.keys(DECISIONS).join(", ")}, clean.`);
    process.exit(2);
  }
  const keys = localKeys();
  const server = createClient(keys.url, keys.secret, { auth: { persistSession: false, autoRefreshToken: false } });
  if (arg === "clean") await clean(server);
  else await seed(server, arg);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
