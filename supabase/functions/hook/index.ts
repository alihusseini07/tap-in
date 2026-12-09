// Receives Tap In requests from the plugin's hook script (#4, #5, #6).
// Plans: docs/plans/2026-12-08-4-collaborate.md, docs/plans/2026-12-08-5-log-steps.md,
// docs/plans/2026-12-08-6-redact-secrets.md.
//
// One JSON body, POST only:
//   {"action": "start", "session_id": "<uuid>", "project": "<folder name>"}
//     -> {"url": "<web>/s/<token>", "reused": bool}
//   {"action": "stop", "session_id": "<uuid>"}
//     -> {"links_revoked": n}
//   {"action": "event", "session_id": "<uuid>", "hook_event_name": "...",
//    "tool_use_id"?, "tool_name"?, "kind"?, "summary"?, "result"?,
//    "content"?, "agent_id"?, "prompt_id"?, "duration_ms"?}
//     -> {}   (records a step through record_step; returning answers and
//              steers is #10 and #14)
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
// id, or any content.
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

const badRequest = () => Response.json({ error: "bad request" }, { status: 400 });

function serverError(where: string, error: { code?: string } | null) {
  // The error code only: messages can echo input values.
  console.error(JSON.stringify({ where, code: error?.code ?? "unknown" }));
  return Response.json({ error: "server error" }, { status: 500 });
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

    const sessionId = shortString(body, "session_id");
    if (!sessionId || !UUID.test(sessionId)) return badRequest();
    const db = ctx.supabaseAdmin;

    switch (body.action) {
      case "start": {
        // The folder name only, never a path (it can hold the host's username).
        const project = shortString(body, "project", 1000)?.split(/[\\/]/).pop()?.slice(0, 200) || null;
        const { data, error } = await db
          .rpc("start_sharing", { p_claude_session_id: sessionId, p_project: project ?? undefined })
          .single<{ session_id: string; token: string; reused: boolean }>();
        if (error || !data) return serverError("start", error);
        console.log(JSON.stringify({ action: "start", session: data.session_id, reused: data.reused }));
        return Response.json({ url: `${WEB_URL}/s/${data.token}`, reused: data.reused });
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
        const kind = shortString(body, "kind");
        if (kind !== undefined && !(event === "Stop" ? kind === "reply" : kind === "prompt" || kind === "notice")) {
          return badRequest();
        }
        const { data, error } = await db.rpc("record_step", {
          p_claude_session_id: sessionId,
          p_event: event,
          p_kind: kind,
          p_summary: shortString(body, "summary", 500),
          p_detail: shortString(body, "result", 500),
          p_tool_use_id: shortString(body, "tool_use_id"),
          p_tool_name: shortString(body, "tool_name"),
          p_agent_id: shortString(body, "agent_id", 100),
          p_prompt_id: shortString(body, "prompt_id", 100),
          p_duration_ms: durationMs(body),
          p_content: shortString(body, "content", 10000),
        });
        // 22023: the event is missing what its step needs.
        if (error?.code === "22023") return badRequest();
        if (error) return serverError("event", error);
        // data is null when the session isn't live (never shared, or stopped).
        console.log(JSON.stringify({ action: "event", event, step: data }));
        return Response.json({});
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
