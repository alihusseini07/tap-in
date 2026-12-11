// Inviting someone to a team by email (#84, Stage 7, Ali, Dec 11). Plan:
// docs/plans/2026-12-11-84-teams.md, "After Ali tried it".
//
// The team page POSTs {team_id, email, role?} with the signed-in user's
// JWT. The invite itself is made as that user (invite_to_team, which checks
// they're an account on the team). Then an address with no account also
// gets Supabase's own invite email ("Invite user" template, through the
// project's SMTP), whose link signs them in and lands on the home page,
// where the invite waits. An address that already has an account gets no
// email: its home page shows the invite. The reply is the same either way,
// so it never says whether an address has an account.
import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";

/** Where the email's link lands (#32 sets the deployed web app's URL). */
const WEB_URL = (Deno.env.get("TAP_IN_WEB_URL") ?? "http://localhost:5173").replace(/\/+$/, "");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** invite_to_team's errors, as statuses and reasons the page can say. */
const FAILURES: Record<string, [number, string]> = {
  "28000": [401, "not an account"],
  P0002: [404, "no such team"],
  "22023": [400, "bad email"],
  "23505": [409, "already on the team"],
  "23514": [400, "bad role"],
};

const fail = (status: number, error: string) => Response.json({ error }, { status });

export default {
  fetch: withSupabase({ auth: "user" }, async (req, ctx) => {
    if (req.method !== "POST") return fail(405, "method not allowed");
    let body: Record<string, unknown>;
    try {
      const parsed = await req.json();
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return fail(400, "bad request");
      body = parsed as Record<string, unknown>;
    } catch {
      return fail(400, "bad request");
    }
    const teamId = body.team_id;
    const email = body.email;
    const role = body.role ?? null;
    if (typeof teamId !== "string" || !UUID.test(teamId)) return fail(400, "bad request");
    if (typeof email !== "string" || email.length > 320) return fail(400, "bad email");
    if (role !== null && (typeof role !== "string" || role.length > 200)) return fail(400, "bad role");

    // As the user: the database checks they're an account on the team.
    const { data: invitationId, error } = await ctx.supabase.rpc("invite_to_team", {
      p_team_id: teamId,
      p_email: email,
      p_role: role ?? undefined,
    });
    if (error) {
      const [status, reason] = FAILURES[error.code ?? ""] ?? [500, "server error"];
      if (status === 500) console.error(JSON.stringify({ where: "invite", code: error.code ?? "unknown" }));
      return fail(status, reason);
    }

    // For the email's words: the team's name and who invited (names only).
    const [team, inviter] = await Promise.all([
      ctx.supabaseAdmin.from("teams").select("name").eq("id", teamId).maybeSingle(),
      // `auth: "user"` runs this only with a valid user JWT, so userClaims is set.
      ctx.supabaseAdmin.from("profiles").select("display_name").eq("user_id", ctx.userClaims!.id).maybeSingle(),
    ]);
    // An address with an account already gets no email (Supabase refuses it,
    // email_exists): its home page shows the invite. Not told to the caller.
    const sent = await ctx.supabaseAdmin.auth.admin.inviteUserByEmail(email.trim().toLowerCase(), {
      redirectTo: `${WEB_URL}/sign-in?next=/`,
      data: { tap_in_team: team.data?.name ?? "a team", tap_in_invited_by: inviter.data?.display_name ?? "A teammate" },
    });
    // Ids and outcomes only, never the address.
    console.log(JSON.stringify({ action: "invite", invitation: invitationId, emailed: !sent.error, code: sent.error?.code ?? null }));
    return Response.json({ invitation_id: invitationId });
  }),
};
