// Receives Tap In requests from the plugin's hook script (#4).
// Plan: docs/plans/2026-12-08-4-collaborate.md.
//
// One JSON body, POST only:
//   {"action": "start", "session_id": "<uuid>", "project": "<folder name>"}
//     -> {"url": "<web>/s/<token>", "reused": bool}
//   {"action": "stop", "session_id": "<uuid>"}
//     -> {"links_revoked": n}
//   {"action": "event", "session_id": "<uuid>", "hook_event_name": "...",
//    "tool_use_id"?: "...", "tool_name"?: "..."}
//     -> {}   (writing steps is #5)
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
const EVENTS = new Set(["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"]);

type Body = Record<string, unknown>;

/** A short string field, or undefined if missing, the wrong type or too long. */
function shortString(body: Body, key: string, max = 200): string | undefined {
  const v = body[key];
  return typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined;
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
        const { data, error } = await db
          .from("sessions")
          .select("id")
          .eq("claude_session_id", sessionId)
          .eq("status", "live")
          .maybeSingle();
        if (error) return serverError("event", error);
        // Not sharing (never started, or stopped): ignore the event.
        if (!data) return Response.json({});
        console.log(JSON.stringify({ action: "event", event, session: data.id }));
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
