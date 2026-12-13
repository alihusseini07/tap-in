// Receives Tap In requests from the plugin's hook script (#4, #5, #6) and its
// MCP server (#8). Plans: docs/plans/2026-12-08-4-collaborate.md,
// docs/plans/2026-12-08-5-log-steps.md, docs/plans/2026-12-08-6-redact-secrets.md,
// docs/plans/2026-12-09-8-ask-teammate.md, docs/plans/2026-12-09-10-one-tap-answer.md,
// docs/plans/2026-12-09-14-steer-box.md, docs/plans/2026-12-09-16-approval-gate.md,
// docs/plans/2026-12-10-17-answer-questions.md,
// docs/plans/2026-12-10-78-wake-claude.md, docs/plans/2026-12-11-100-file-panel.md.
//
// One JSON body, POST only:
//   {"action": "start", "session_id": "<uuid>", "project": "<folder name>",
//    "skills"?: [{"name", "description"}]}   (#78: the project's skills a
//    viewer may pick, redacted on the laptop; a list the database refuses is
//    dropped, and sharing starts without it)
//     -> {"url": "<web>/s/<token>", "reused": bool}
//     With "device_key" (#59: the plugin's key, once its Claude Code is
//     linked to an account): the session records its host, and the reply
//     adds "host_name" (the account's name, or null) and "linked": true.
//     #71: with "open": true (`/tap-in:collaborate anyone`), the /s/ link
//     opens to anyone with it until sharing stops. The reply adds
//     "limited_to": [{"kind": "team" | "person", "name"}], who may open the
//     link once it was sent to a team or a person (empty: anyone with it),
//     and "viewers": {"prompts", "questions", "notes"}, what viewers may do
//     (the host's account switches, copied onto the session).
//     #117: a linked host's reply also adds "settings": {"files_off",
//     "wake_off", "ask_every_brief", "gated_default", "gated_extra"}, the
//     plugin settings set on the Settings page (all off and empty with none),
//     which only ever make the plugin stricter. Read before sharing starts:
//     if the read fails, sharing doesn't start.
//   {"action": "link_start", "device_key": "<43 base64url chars>",
//    "platform"?: "macos" | "linux" | "windows" | "other"}
//     -> {"url": "<web>/connect/<token>", "code": "XXXX-XXXX", "expires_at"}
//        (#59: /tap-in:connect. Stores only the key's SHA-256 hash, as a link
//        the host approves on the page within 10 minutes. No session id.)
//   {"action": "link_claim", "code": "XXXX-XXXX", "device_key": "<43 chars>",
//    "platform"?: …}
//     -> {"linked": true, "host_name": "<name>" | null, "email": "<email>"}
//        (#59: /tap-in:connect <code>, a code from the signed-in web page.
//        Binds the key's hash to the code's account and spends the code.)
//        404 {"error": "unknown code"} when it's unknown, used or expired.
//   {"action": "stop", "session_id": "<uuid>"}
//     -> {"links_revoked": n}
//   {"action": "event", "session_id": "<uuid>", "hook_event_name": "...",
//    "tool_use_id"?, "tool_name"?, "kind"?, "summary"?, "result"?,
//    "content"?, "agent_id"?, "prompt_id"?, "duration_ms"?, "deliver"?}
//     -> {}   (records a step through record_step)
//     -> {"live": false} when the session isn't live: never shared, stopped,
//        or ended by the server after 60 idle minutes (#43). The plugin then
//        drops its share.
//     With "deliver": true on UserPromptSubmit, PostToolUse,
//     PostToolUseFailure or Stop, without agent_id (#10, #14): also leases
//     the session's pending answers (claim_answers) and viewers' steers
//     (claim_steers), under one claim id, and returns them; #107: the step
//     and both claims in one database call (record_and_claim):
//     -> {"claim_id": "<uuid>", "answers": [{"decision_id", "question",
//         "answer", "note", "answered_by", "recommendation", "options",
//         "repeat"}], "steers": [{"steer_id", "body", "author_name",
//         "created_at", "repeat", "skill"}]}   or {} when there are none
//        (#78: `skill` is a project skill the viewer asked Claude to run).
//   {"action": "file", "session_id": "<uuid>", "tool_use_id", "path",
//    "created", "too_big", "hunks", "text"}
//     -> {"file": <id> | null}   (#100: a Write's or Edit's redacted diff and
//        whole file, sent beside its PostToolUse step, through record_file.
//        null when the session isn't live or has no step for the call.)
//   {"action": "listen", "session_id": "<uuid>", "wait_s"?}
//     -> the same as an event's deliver reply (#78): the plugin's idle
//        listener leases pending answers and steers while Claude is idle,
//        then wakes it with them. It records no step, so it never counts as
//        the host being there (#43). With `wait_s` (0–20, default 0) it
//        looks again every second until something comes or the time is up.
//        {"live": false} when the session isn't live.
//   {"action": "ack", "session_id": "<uuid>", "claim_id": "<uuid>"}
//     -> {"delivered": n, "steers_delivered": n}   (#10, #14: the hook
//        printed that claim's answers and steers; ack_answers and
//        ack_steers mark them delivered. One never acked is claimed again
//        after 60 s, with "repeat": true.)
//   {"action": "ask", "session_id": "<uuid>", "tool_use_id"?, "source"?,
//    "role"?, "assignee"?, "question", "options"?, "recommendation"?,
//    "recommendation_reason"?, "brief"?, "blocking"?, "files"?}
//     (#100: "files", up to 5 {path, text}, the project files the brief
//     affects, redacted on the laptop, stored with the decision)
//     -> {"url": "<web>/d/<token>", "decision_id": "<uuid>", "reused": bool}
//        409 {"error": "not live"} when the session isn't shared (#8: the
//        plugin starts sharing first). Redacted on the laptop like events.
//   {"action": "gate", "session_id": "<uuid>", "tool_use_id", "question",
//    "brief"?, "wait_s"?}
//     -> {"decision_id": "<uuid>", "reused": bool}   (#16: a permission
//        prompt shown on the page as an approval, through create_approval)
//        or {"live": false} when the session isn't live.
//   {"action": "gate_result", "session_id": "<uuid>", "tool_use_id",
//    "close"?: "timeout" | "ran" | "stopped", "duration_ms"?}
//     -> {"status", "answer", "note", "answered_by", "closed_reason"}
//        (#16: the hook polls the approval, or closes it, through
//        approval_result), {"live": false} when the session isn't live, or
//        404 for an unknown call.
//   {"action": "question", "session_id": "<uuid>", "tool_use_id", "questions",
//    "wait_s"?}
//     -> {"decisions": [{"decision_id", "part", "reused"}]}   (#17: an
//        AskUserQuestion call shown on the page, one decision per question,
//        through create_questions; `questions` is 1–4
//        {question, options: [{label, tradeoff?}], multi_select?, brief?})
//        or {"live": false} when the session isn't live.
//   {"action": "question_result", "session_id": "<uuid>", "tool_use_id",
//    "close"?: "timeout" | "terminal" | "stopped", "picks"?}
//     -> {"parts": [{"decision_id", "part", "status", "answer", "picks",
//         "note", "answered_by", "closed_reason"}]}   (#17: the hook polls
//        the call's questions, or closes them, through question_result;
//        `picks` with `terminal` is the host's labels per part),
//        {"live": false} when the session isn't live, or 404 for an
//        unknown call.
//   `kind` is "prompt" or "notice" on UserPromptSubmit, and "reply" on Stop
//   (Claude's final reply for the turn, #6).
//   The plugin builds every field on the laptop and redacts secrets in it
//   before sending (#6). `content` is the prompt's text, a command's output,
//   a failed tool's error text, or the reply.
//
// Auth: none (Ali, Dec 8). Claude's session id is the proof: it's random,
// only the host's plugin has it, and browsers can never read it. Anyone who
// finds this URL can create junk sessions, but can't reach anyone's session.
//
// Logs hold ids and event names only: never the link token, Claude's session
// id, a device key or code, or any content.
//
// Types for the Supabase edge runtime (Deno).
import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";

/** Where share links point. #32 sets the deployed web app's URL. */
const WEB_URL = (Deno.env.get("TAP_IN_WEB_URL") ?? "http://localhost:5173").replace(/\/+$/, "");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENTS = new Set(["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "Stop"]);
/** Events that make or close a step. SessionStart only arrives as an envelope. */
const STEP_EVENTS = new Set(["UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "Stop"]);
/** Events whose additionalContext reaches Claude (#10, Stage 1), so answers can be handed out. */
const DELIVERY_EVENTS = new Set(["UserPromptSubmit", "PostToolUse", "PostToolUseFailure", "Stop"]);

type Body = Record<string, unknown>;

/** A short string field, or undefined if missing, the wrong type or too long. */
function shortString(body: Body, key: string, max = 200): string | undefined {
  const v = body[key];
  return typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined;
}

/** A whole number of milliseconds, or undefined. */
function durationMs(body: Body): number | undefined {
  const v = body.duration_ms;
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 2_147_483_647 ? v : undefined;
}

/**
 * #78: longest a `listen` may wait on the server, and how often it looks
 * again. Well inside the edge runtime's wall-clock limit (150 s on the free
 * plan), and short enough that the listener notices the host typing soon.
 */
const MAX_LISTEN_WAIT_S = 20;
const LISTEN_STEP_MS = 1000;

/** #78: longest skill list accepted, as JSON (30 skills of up to 64 + 300 characters fit). */
const MAX_SKILLS_JSON = 20_000;

/** Longest brief accepted, as JSON (the plugin caps each field well below this). */
const MAX_BRIEF_JSON = 40_000;
/** #100: a file change's whole text, and its hunks as JSON, at most (the plugin's caps). */
const MAX_FILE_TEXT = 200_000;
const MAX_FILE_HUNKS_JSON = 200_000;
/**
 * #100, Stage 7: a call's questions, as JSON, at most: each now carries the
 * context Claude keeps (up to about 8,000 characters), so four at their
 * limits pass the 40,000 a brief gets.
 */
const MAX_QUESTIONS_JSON = 80_000;
/** #100, Stage 4: a brief's files, at most. */
const MAX_BRIEF_FILES = 5;

/**
 * An optional string field: null when absent, the string when valid, or
 * undefined when present but empty, the wrong type or too long (a 400).
 */
function optionalString(body: Body, key: string, max: number): string | null | undefined {
  return body[key] === undefined || body[key] === null ? null : shortString(body, key, max);
}

/** A JSON object (not an array or null), or undefined. */
function plainObject(v: unknown): Record<string, unknown> | undefined {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

const badRequest = () => Response.json({ error: "bad request" }, { status: 400 });

/** #59: a device key is 32 random bytes, base64url (43 characters). */
const DEVICE_KEY = /^[A-Za-z0-9_-]{43}$/;
const PLATFORMS = new Set(["macos", "linux", "windows", "other"]);
/** #59: a connect code, XXXX-XXXX from 32 unambiguous characters. */
const CONNECT_CODE = /^[A-Z2-9]{4}-[A-Z2-9]{4}$/;

/** The SHA-256 of a device key, as hex: all the server ever stores. */
async function keyHash(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The device key's hash and the platform from a link request (`link_start`,
 * `link_claim`), or null when either is missing or malformed (a 400). The
 * platform defaults to "other".
 */
async function deviceKeyAndPlatform(body: Body): Promise<{ hash: string; platform: string } | null> {
  const key = shortString(body, "device_key");
  if (!key || !DEVICE_KEY.test(key)) return null;
  const platform = body.platform === undefined ? "other" : shortString(body, "platform");
  if (!platform || !PLATFORMS.has(platform)) return null;
  return { hash: await keyHash(key), platform };
}

function serverError(where: string, error: { code?: string } | null) {
  // The error code only: messages can echo input values.
  console.error(JSON.stringify({ where, code: error?.code ?? "unknown" }));
  return Response.json({ error: "server error" }, { status: 500 });
}

/**
 * #84: a send from `start` or `ask`: `team_id` (the team the plugin matched)
 * and `to` (a teammate's user id), or `team_id` alone for the whole team
 * (Stage 9b). UUIDs. Null when the body names nobody; undefined when it's
 * malformed (a 400).
 */
function recipient(body: Body): { to: string | null; team: string } | null | undefined {
  if (body.to === undefined && body.team_id === undefined) return null;
  const team = shortString(body, "team_id");
  if (!team || !UUID.test(team)) return undefined;
  if (body.to === undefined) return { to: null, team };
  const to = shortString(body, "to");
  return to && UUID.test(to) ? { to, team } : undefined;
}

export default {
  fetch: withSupabase({ auth: "none" }, async (req, ctx) => {
    if (req.method !== "POST") return Response.json({ error: "method not allowed" }, { status: 405 });

    let body: Body;
    try {
      const parsed = await req.json();
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return badRequest();
      body = parsed as Body;
    } catch {
      return badRequest();
    }

    const db = ctx.supabaseAdmin;

    // #59: linking Claude Code to an account needs no session.
    if (body.action === "link_start") {
      const device = await deviceKeyAndPlatform(body);
      if (!device) return badRequest();
      const { data, error } = await db
        .rpc("start_device_link", { p_key_hash: device.hash, p_platform: device.platform })
        .single<{ token: string; code: string; expires_at: string }>();
      if (error || !data) return serverError("link_start", error);
      console.log(JSON.stringify({ action: "link_start" }));
      return Response.json({ url: `${WEB_URL}/connect/${data.token}`, code: data.code, expires_at: data.expires_at });
    }

    if (body.action === "link_claim") {
      const device = await deviceKeyAndPlatform(body);
      const code = shortString(body, "code", 20);
      if (!device || !code || !CONNECT_CODE.test(code.trim().toUpperCase())) return badRequest();
      const { data, error } = await db
        .rpc("claim_device_code", { p_code: code, p_key_hash: device.hash, p_platform: device.platform })
        .maybeSingle<{ user_id: string; display_name: string | null; email: string | null }>();
      if (error) return serverError("link_claim", error);
      console.log(JSON.stringify({ action: "link_claim", linked: !!data }));
      if (!data) return Response.json({ error: "unknown code" }, { status: 404 });
      return Response.json({ linked: true, host_name: data.display_name, email: data.email });
    }

    /**
     * #59: the account behind a device key, when it's linked and not
     * disconnected; null for no key, a malformed one or an unknown one.
     */
    const deviceAccount = async (): Promise<{ data: { user_id: string; display_name: string | null } | null; error: { code?: string } | null }> => {
      const key = shortString(body, "device_key");
      if (!key || !DEVICE_KEY.test(key)) return { data: null, error: null };
      return await db.rpc("device_account", { p_key_hash: await keyHash(key) }).maybeSingle<{
        user_id: string;
        display_name: string | null;
      }>();
    };

    /**
     * #84: send a live link to a teammate (send_to_teammate checks they share
     * the team now). True only when the server made the send.
     */
    const sendTo = async (where: string, from: string | undefined, to: { to: string | null; team: string }, token: string) => {
      if (!from) return { sent: false };
      const { data, error } = to.to
        ? await db.rpc("send_to_teammate", { p_sender: from, p_recipient: to.to, p_team_id: to.team, p_link_token: token })
        : await db.rpc("send_to_team", { p_sender: from, p_team_id: to.team, p_link_token: token });
      if (error) {
        console.error(JSON.stringify({ where: `${where}:send`, code: error.code ?? "unknown" }));
        return { sent: false };
      }
      return { sent: data !== null };
    };

    // #84: the linked account's teammates, for the plugin to match a typed
    // name on the laptop. Needs no session; sends nothing typed.
    if (body.action === "teammates") {
      const key = shortString(body, "device_key");
      if (!key || !DEVICE_KEY.test(key)) return badRequest();
      const host = await deviceAccount();
      if (host.error) return serverError("teammates", host.error);
      if (!host.data) return Response.json({ linked: false, teammates: [] });
      const [{ data, error }, teamList] = await Promise.all([
        db.rpc("account_teammates", { p_user: host.data.user_id }),
        db.rpc("account_teams", { p_user: host.data.user_id }),
      ]);
      if (error) return serverError("teammates", error);
      if (teamList.error) return serverError("teammates:teams", teamList.error);
      const teams = (teamList.data ?? []) as { team_id: string; team_name: string; member_count: number }[];
      const rows = (data ?? []) as { user_id: string; display_name: string; role: string | null; team_id: string; team_name: string }[];
      console.log(JSON.stringify({ action: "teammates", count: rows.length }));
      return Response.json({
        linked: true,
        teammates: rows.map((r) => ({ user_id: r.user_id, name: r.display_name, role: r.role, team_id: r.team_id, team: r.team_name })),
        // Stage 9b: the account's teams, to send to one whole.
        teams: teams.map((t) => ({ team_id: t.team_id, name: t.team_name, members: t.member_count })),
      });
    }

    const sessionId = shortString(body, "session_id");
    if (!sessionId || !UUID.test(sessionId)) return badRequest();

    /**
     * The reply when the session isn't live (never shared, stopped, or ended
     * for being idle, #43): `{"live": false}`, so the plugin stops sharing too.
     * Null when it is live; a server error if the check fails.
     */
    const notLive = async (where: string) => {
      const live = await db.from("sessions").select("id").eq("claude_session_id", sessionId).eq("status", "live").maybeSingle();
      if (live.error) return serverError(where, live.error);
      return live.data ? null : Response.json({ live: false });
    };

    /**
     * #10, #14, #78: a lease of the session's pending answers and viewers'
     * steers under one claim id, as the database returns it (claim_delivery,
     * or record_and_claim with the step): the claim to send, or null when
     * nothing was claimed. #107: "one claim for both" lives in SQL only.
     */
    type Lease = { live?: boolean; step?: number | null; claim_id?: string; answers?: unknown[]; steers?: unknown[] };
    const claimOf = (where: string, lease: Lease) => {
      if (!lease.claim_id) return null;
      console.log(JSON.stringify({ action: "claim", from: where, claim: lease.claim_id, answers: lease.answers?.length ?? 0, steers: lease.steers?.length ?? 0 }));
      return { claim_id: lease.claim_id, answers: lease.answers ?? [], steers: lease.steers ?? [] };
    };

    switch (body.action) {
      case "start": {
        // The folder name only, never a path (it can hold the host's username).
        const project = shortString(body, "project", 1000)?.split(/[\\/]/).pop()?.slice(0, 200) || null;
        // #59: a linked Claude Code sends its device key, so the session
        // records its host. An unknown, pending or disconnected key, or a
        // malformed one, shares as before, with no host.
        const found = await deviceAccount();
        if (found.error) return serverError("start", found.error);
        const host = found.data;
        // #117: the host's plugin settings from the Settings page. They can
        // only make the plugin stricter, so if they can't be read, sharing
        // doesn't start: it never starts without them.
        let settings = {};
        if (host) {
          const row = await db
            .from("plugin_settings")
            .select("files_off, wake_off, ask_every_brief, gated_default, gated_extra")
            .eq("user_id", host.user_id)
            .maybeSingle<{ files_off: boolean; wake_off: boolean; ask_every_brief: boolean; gated_default: boolean; gated_extra: string[] }>();
          if (row.error) return serverError("start:settings", row.error);
          settings = {
            settings: row.data ?? { files_off: false, wake_off: false, ask_every_brief: false, gated_default: false, gated_extra: [] },
          };
        }
        // #84: `/tap-in:collaborate <name>` also sends the link to a teammate.
        const to = recipient(body);
        if (to === undefined) return badRequest();
        // #78: the project's skills viewers may pick, checked by valid_skills.
        // A list it refuses mustn't stop sharing: start without it.
        const skills = Array.isArray(body.skills) && JSON.stringify(body.skills).length <= MAX_SKILLS_JSON ? body.skills : undefined;
        const start = (withSkills: boolean) =>
          db
            .rpc("start_sharing", {
              p_claude_session_id: sessionId,
              p_project: project ?? undefined,
              p_skills: withSkills ? skills : undefined,
              p_host_user: host?.user_id ?? undefined,
            })
            .single<{ session_id: string; token: string; reused: boolean }>();
        let { data, error } = await start(skills !== undefined);
        if (error?.code === "22023" && skills !== undefined) ({ data, error } = await start(false));
        if (error || !data) return serverError("start", error);
        const sent = to ? await sendTo("start", host?.user_id, to, data.token) : {};
        // #71: `/tap-in:collaborate anyone` opens the link to anyone with it.
        if (body.open === true) {
          const opened = await db.rpc("open_link", { p_token: data.token });
          if (opened.error) return serverError("start", opened.error);
        }
        // #71: who the link is limited to, for the host's line. A failed read
        // mustn't stop sharing: the host's line then just doesn't say.
        const audience = await db.rpc("link_audience", { p_token: data.token });
        if (audience.error) console.error(JSON.stringify({ where: "start:audience", code: audience.error.code ?? "unknown" }));
        const limited = audience.error
          ? {}
          : { limited_to: ((audience.data ?? []) as { kind: string; name: string }[]).map((a) => ({ kind: a.kind, name: a.name })) };
        // #71: what viewers may do, so the host's line says only that. A failed
        // read leaves it out: the plugin then says what it always said.
        const switches = await db
          .from("sessions")
          .select("viewers_answer_prompts, viewers_answer_questions, viewers_send_notes")
          .eq("id", data.session_id)
          .maybeSingle<{ viewers_answer_prompts: boolean; viewers_answer_questions: boolean; viewers_send_notes: boolean }>();
        if (switches.error) console.error(JSON.stringify({ where: "start:viewers", code: switches.error.code ?? "unknown" }));
        const viewers = switches.data
          ? {
              viewers: {
                prompts: switches.data.viewers_answer_prompts,
                questions: switches.data.viewers_answer_questions,
                notes: switches.data.viewers_send_notes,
              },
            }
          : {};
        console.log(JSON.stringify({ action: "start", session: data.session_id, reused: data.reused, linked: !!host, ...sent, open: body.open === true }));
        return Response.json(
          host
            ? { url: `${WEB_URL}/s/${data.token}`, reused: data.reused, linked: true, host_name: host.display_name, ...sent, ...limited, ...viewers, ...settings }
            : { url: `${WEB_URL}/s/${data.token}`, reused: data.reused, ...sent, ...limited, ...viewers },
        );
      }

      case "stop": {
        const { data, error } = await db.rpc("stop_sharing", { p_claude_session_id: sessionId });
        if (error) return serverError("stop", error);
        console.log(JSON.stringify({ action: "stop", links_revoked: data }));
        return Response.json({ links_revoked: data });
      }

      case "event": {
        const event = shortString(body, "hook_event_name");
        if (!event || !EVENTS.has(event)) return badRequest();
        if (!STEP_EVENTS.has(event)) return Response.json({});
        // record_step decides which kind fits which event (22023 -> 400 below).
        const step = {
          p_claude_session_id: sessionId,
          p_event: event,
          p_kind: shortString(body, "kind"),
          p_summary: shortString(body, "summary", 500),
          p_detail: shortString(body, "result", 500),
          p_tool_use_id: shortString(body, "tool_use_id"),
          p_tool_name: shortString(body, "tool_name"),
          p_agent_id: shortString(body, "agent_id", 100),
          p_prompt_id: shortString(body, "prompt_id", 100),
          p_duration_ms: durationMs(body),
          p_content: shortString(body, "content", 10000),
        };

        // #10, #14: lease pending answers and steers, on events whose
        // context reaches the main agent (never a subagent's: its context
        // stays in the subagent). #107: in the same database call as the
        // step (record_and_claim), not three in a row.
        const deliver = body.deliver === true && DELIVERY_EVENTS.has(event) && (body.agent_id === undefined || body.agent_id === null);
        if (deliver) {
          const { data, error } = await db.rpc("record_and_claim", step);
          if (error?.code === "22023") return badRequest();
          if (error) return serverError("event", error);
          const lease = (data ?? {}) as Lease;
          console.log(JSON.stringify({ action: "event", event, step: lease.step ?? null }));
          if (lease.live === false) return Response.json({ live: false });
          return Response.json(claimOf("event", lease) ?? {});
        }

        const { data, error } = await db.rpc("record_step", step);
        // 22023: the event is missing what its step needs, or has the wrong kind.
        if (error?.code === "22023") return badRequest();
        if (error) return serverError("event", error);
        // data is null when the session isn't live (never shared, stopped, or
        // ended for being idle, #43), and for a Stop with no reply.
        console.log(JSON.stringify({ action: "event", event, step: data }));
        if (data === null) {
          const stopped = await notLive("event");
          if (stopped) return stopped;
        }
        return Response.json({});
      }

      case "file": {
        // #100: a Write's or Edit's file change, redacted on the laptop. The
        // database checks the hunks' shape and the lengths (22023 / 23514).
        const toolUseId = shortString(body, "tool_use_id", 100);
        const path = shortString(body, "path", 500);
        const hunks = body.hunks ?? null;
        const text = body.text ?? null;
        if (!toolUseId || !path || typeof body.created !== "boolean" || typeof body.too_big !== "boolean") return badRequest();
        if (hunks !== null && (!Array.isArray(hunks) || JSON.stringify(hunks).length > MAX_FILE_HUNKS_JSON)) return badRequest();
        if (text !== null && (typeof text !== "string" || text.length > MAX_FILE_TEXT)) return badRequest();
        const { data, error } = await db.rpc("record_file", {
          p_claude_session_id: sessionId,
          p_tool_use_id: toolUseId,
          p_path: path,
          p_created: body.created,
          p_too_big: body.too_big,
          // Sent as null when absent: record_file's own checks apply.
          p_hunks: hunks,
          p_text: text,
        });
        if (error?.code === "22023" || error?.code === "23514") return badRequest();
        if (error) return serverError("file", error);
        console.log(JSON.stringify({ action: "file", file: data }));
        return Response.json({ file: data });
      }

      case "listen": {
        // #78: the idle listener (a Stop hook with asyncRewake). The same
        // lease as an event's deliver, but no step: polling isn't the host
        // being there, so #43's idle end still fires.
        const waitS = body.wait_s ?? 0;
        if (typeof waitS !== "number" || !Number.isInteger(waitS) || waitS < 0 || waitS > MAX_LISTEN_WAIT_S) return badRequest();
        const stopped = await notLive("listen");
        if (stopped) return stopped;
        const until = Date.now() + waitS * 1000;
        for (;;) {
          // #107: one database call per look (claim_delivery), not two.
          const { data, error } = await db.rpc("claim_delivery", { p_claude_session_id: sessionId });
          if (error) return serverError("listen:claim", error);
          const claim = claimOf("listen", (data ?? {}) as Lease);
          if (claim) return Response.json(claim);
          const left = until - Date.now();
          if (left <= 0) return Response.json({});
          await new Promise((resolve) => setTimeout(resolve, Math.min(LISTEN_STEP_MS, left)));
        }
      }

      case "ack": {
        // #10, #14: the hook printed a claim's answers and steers; mark them delivered.
        const claimId = shortString(body, "claim_id");
        if (!claimId || !UUID.test(claimId)) return badRequest();
        const ids = { p_claude_session_id: sessionId, p_claim_id: claimId };
        const [answers, steers] = await Promise.all([db.rpc("ack_answers", ids), db.rpc("ack_steers", ids)]);
        if (answers.error) return serverError("ack", answers.error);
        if (steers.error) return serverError("ack_steers", steers.error);
        console.log(JSON.stringify({ action: "ack", claim: claimId, delivered: answers.data, steers_delivered: steers.data }));
        return Response.json({ delivered: answers.data, steers_delivered: steers.data });
      }

      case "ask": {
        const question = shortString(body, "question", 500);
        const fields = {
          p_tool_use_id: optionalString(body, "tool_use_id", 200),
          p_role: optionalString(body, "role", 100),
          p_assignee: optionalString(body, "assignee", 100),
          p_recommendation: optionalString(body, "recommendation", 200),
          p_recommendation_reason: optionalString(body, "recommendation_reason", 2000),
        };
        if (!question || Object.values(fields).includes(undefined)) return badRequest();
        const options = body.options ?? [];
        if (!Array.isArray(options) || !options.every((o) => plainObject(o))) return badRequest();
        const brief = body.brief ?? {};
        if (!plainObject(brief) || JSON.stringify(brief).length > MAX_BRIEF_JSON) return badRequest();
        if (body.blocking !== undefined && typeof body.blocking !== "boolean") return badRequest();
        const source = body.source ?? "claude";
        if (source !== "claude" && source !== "host") return badRequest();
        // #84: the host's `/tap-in:ask-teammate <name>` sends the brief to a
        // teammate; the plugin takes the name only from what the host typed.
        const to = recipient(body);
        if (to === undefined || (to && source !== "host")) return badRequest();
        // #100, Stage 4: the files the brief affects, redacted on the laptop.
        const files = body.files ?? [];
        const fileOk = (f: unknown) => {
          const o = plainObject(f);
          return !!o && typeof o.path === "string" && o.path.length > 0 && o.path.length <= 500 && typeof o.text === "string" && o.text.length <= MAX_FILE_TEXT;
        };
        if (!Array.isArray(files) || files.length > MAX_BRIEF_FILES || !files.every(fileOk)) return badRequest();
        // create_decision checks labels, lengths and the recommendation
        // (22023 / 23514 -> 400 below).
        const { data, error } = await db
          .rpc("create_decision", {
            p_claude_session_id: sessionId,
            p_question: question,
            p_source: source,
            // Absent fields are left out, so the function's defaults (null) apply.
            p_tool_use_id: fields.p_tool_use_id ?? undefined,
            p_role: fields.p_role ?? undefined,
            p_assignee: fields.p_assignee ?? undefined,
            p_recommendation: fields.p_recommendation ?? undefined,
            p_recommendation_reason: fields.p_recommendation_reason ?? undefined,
            p_options: options,
            p_brief: brief,
            p_blocking: body.blocking === true,
          })
          .maybeSingle<{ decision_id: string; token: string; reused: boolean }>();
        if (error?.code === "22023" || error?.code === "23514") return badRequest();
        if (error) return serverError("ask", error);
        if (!data) return Response.json({ error: "not live" }, { status: 409 });
        // A file that can't be stored never undoes the brief.
        if (files.length > 0) {
          const stored = await db.rpc("record_brief_files", { p_claude_session_id: sessionId, p_decision_id: data.decision_id, p_files: files });
          if (stored.error) console.error(JSON.stringify({ where: "ask:files", code: stored.error.code ?? "unknown" }));
        }
        let sent = {};
        if (to) {
          const host = await deviceAccount();
          if (host.error) console.error(JSON.stringify({ where: "ask:device", code: host.error.code ?? "unknown" }));
          sent = await sendTo("ask", host.data?.user_id, to, data.token);
        }
        console.log(JSON.stringify({ action: "ask", decision: data.decision_id, reused: data.reused, files: files.length, ...sent }));
        return Response.json({ url: `${WEB_URL}/d/${data.token}`, decision_id: data.decision_id, reused: data.reused, ...sent });
      }

      case "gate": {
        // #16: a permission prompt, shown on the page as an approval.
        const toolUseId = shortString(body, "tool_use_id");
        const question = shortString(body, "question", 500);
        const brief = body.brief ?? {};
        const waitS = body.wait_s ?? 180;
        if (!toolUseId || !question || !plainObject(brief) || JSON.stringify(brief).length > MAX_BRIEF_JSON) return badRequest();
        if (typeof waitS !== "number" || !Number.isInteger(waitS) || waitS < 10 || waitS > 600) return badRequest();
        const { data, error } = await db
          .rpc("create_approval", {
            p_claude_session_id: sessionId,
            p_tool_use_id: toolUseId,
            p_question: question,
            p_brief: brief,
            p_wait: `${waitS} seconds`,
          })
          .maybeSingle<{ decision_id: string; reused: boolean }>();
        if (error?.code === "22023" || error?.code === "23514") return badRequest();
        if (error) return serverError("gate", error);
        if (!data) return Response.json({ live: false });
        console.log(JSON.stringify({ action: "gate", decision: data.decision_id, reused: data.reused }));
        return Response.json({ decision_id: data.decision_id, reused: data.reused });
      }

      case "gate_result": {
        // #16: the waiting hook polls its approval, or closes it.
        const toolUseId = shortString(body, "tool_use_id");
        const close = body.close ?? null;
        if (!toolUseId || (close !== null && close !== "timeout" && close !== "ran" && close !== "stopped")) return badRequest();
        const { data, error } = await db
          .rpc("approval_result", {
            p_claude_session_id: sessionId,
            p_tool_use_id: toolUseId,
            p_close: close ?? undefined,
            // With `ran`: how long the call ran, so a viewer's answer given after it started gives way (#16, audit).
            p_duration_ms: close === "ran" ? durationMs(body) : undefined,
          })
          .maybeSingle<{ status: string; answer: string | null; note: string | null; answered_by: string | null; closed_reason: string | null }>();
        if (error) return serverError("gate_result", error);
        if (!data) return (await notLive("gate_result")) ?? Response.json({ error: "no such approval" }, { status: 404 });
        if (close) console.log(JSON.stringify({ action: "gate_result", close, status: data.status }));
        return Response.json(data);
      }

      case "question": {
        // #17: Claude's AskUserQuestion call, one decision per question.
        const toolUseId = shortString(body, "tool_use_id");
        const questions = body.questions;
        const waitS = body.wait_s ?? 300;
        if (!toolUseId || !Array.isArray(questions) || questions.length < 1 || questions.length > 4) return badRequest();
        if (!questions.every((q) => plainObject(q)) || JSON.stringify(questions).length > MAX_QUESTIONS_JSON) return badRequest();
        if (typeof waitS !== "number" || !Number.isInteger(waitS) || waitS < 10 || waitS > 600) return badRequest();
        const { data, error } = await db.rpc("create_questions", {
          p_claude_session_id: sessionId,
          p_call_id: toolUseId,
          p_questions: questions,
          p_wait: `${waitS} seconds`,
        });
        if (error?.code === "22023" || error?.code === "23514") return badRequest();
        if (error) return serverError("question", error);
        const rows = (data ?? []) as { decision_id: string; part: number; reused: boolean }[];
        if (!rows.length) return Response.json({ live: false });
        console.log(JSON.stringify({ action: "question", parts: rows.length, reused: rows[0].reused }));
        return Response.json({ decisions: rows });
      }

      case "question_result": {
        // #17: the waiting hook polls the call's questions, or closes them.
        const toolUseId = shortString(body, "tool_use_id");
        const close = body.close ?? null;
        const picks = body.picks ?? null;
        if (!toolUseId || (close !== null && close !== "timeout" && close !== "terminal" && close !== "stopped")) return badRequest();
        if (picks !== null && (!Array.isArray(picks) || JSON.stringify(picks).length > 10_000)) return badRequest();
        const { data, error } = await db.rpc("question_result", {
          p_claude_session_id: sessionId,
          p_call_id: toolUseId,
          p_close: close ?? undefined,
          p_picks: close === "terminal" && picks ? picks : undefined,
        });
        if (error) return serverError("question_result", error);
        const parts = (data ?? []) as Record<string, unknown>[];
        if (!parts.length) return (await notLive("question_result")) ?? Response.json({ error: "no such question" }, { status: 404 });
        if (close) console.log(JSON.stringify({ action: "question_result", close, parts: parts.length }));
        return Response.json({ parts });
      }

      default:
        return badRequest();
    }
  }),
};

/* To call it locally:

  1. `supabase start`, then `supabase functions serve`
  2. Then, with a made-up session id:

  curl -X POST http://127.0.0.1:54321/functions/v1/hook \
    --data '{"action":"start","session_id":"00000000-0000-4000-8000-000000000001","project":"demo"}'

*/
