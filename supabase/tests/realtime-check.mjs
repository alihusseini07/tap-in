// Realtime access check (#3): live updates reach only browsers that joined
// with a link, stopping sharing pushes `ended` to them (#13), and only they
// can join the session's private presence channel (#15). #100: a file
// change's `files` row reaches viewers too, without its text. #101: deleting
// an ended session sends other pages id-only deletes, none of their own rows.
// #60: a send hints the recipient's private `inbox:<id>` topic and nobody
// else's, and the dashboard's presence join listens without tracking. #71: a
// host's switch reaches an open page as an update to its session, and a
// session sent to someone stops reaching anyone else. #121: a new brief hints
// the accounts that joined its session (not its host), and a team invite
// hints the invitee, for desktop notifications. pgTAP
// (`supabase test db`) covers reads and writes; it can't open a Realtime
// subscription, so this script does, against the local stack.
//
// Run from the repo root, with the local stack up (`supabase start`):
//
//   node supabase/tests/realtime-check.mjs
//
// It creates two fake sessions, signs in four anonymous fake browsers, writes
// a few rows as the server, checks who received what, then deletes everything
// it created. Exit code 0 means every check passed.
//
// Note: each run uses 4 anonymous sign-ins, plus two fake accounts made with
// the admin API (no email sent), deleted at the end. Supabase limits those per IP
// address (`[auth.rate_limit] anonymous_users` in supabase/config.toml).

import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { localKeys, must } from "./local.mjs";

/** How long to wait for events after the writes (ms). */
const SETTLE_MS = 4000;

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false } };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Subscribes a channel, failing after 10 s. */
function subscribe(channel, name) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${name}: subscribe timed out`)), 10000);
    channel.subscribe((status, err) => {
      if (status === "SUBSCRIBED") {
        clearTimeout(timer);
        resolve(undefined);
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        clearTimeout(timer);
        reject(new Error(`${name}: ${status} ${err?.message ?? ""}`));
      }
    });
  });
}

/** Subscribes a channel and resolves with how it went (SUBSCRIBED, CHANNEL_ERROR, …), never rejecting. */
function trySubscribe(channel) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve("TIMED_OUT"), 10000);
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        clearTimeout(timer);
        resolve(status);
      }
    });
  });
}

/**
 * Joins the session's private presence channel `presence:<id>` as the live
 * page does (#15): keyed by the browser's user id, tracking `{ name }` once
 * subscribed. Resolves with the join's status and the channel; a refused join
 * is removed at once, so supabase-js doesn't keep retrying it.
 */
async function joinPresence(browser, sessionId, topic = `presence:${sessionId}`) {
  const channel = browser.client.channel(topic, { config: { private: true, presence: { key: browser.userId } } });
  // Without a presence listener, supabase-js joins with presence off, and
  // Realtime then checks only Broadcast policies, so the join is refused.
  channel.on("presence", { event: "sync" }, () => {});
  const status = await trySubscribe(channel);
  if (status !== "SUBSCRIBED") {
    await browser.client.removeChannel(channel);
    return { status, channel: null };
  }
  await channel.track({ name: browser.name });
  return { status, channel };
}

/** The presence keys (user ids) a joined channel currently sees. */
const presentKeys = (presence) => (presence.channel ? Object.keys(presence.channel.presenceState()) : []);

/**
 * A fake teammate's browser: signs in anonymously, optionally joins with a
 * link token, and records every Realtime change it receives. With a session
 * id, it also listens on that session's `session:<id>` Broadcast topic for
 * `ended`, as the live page does (#13). It's added to `browsers` as soon as
 * it signs in, so a failure later still cleans it up.
 */
async function openBrowser(name, keys, token, browsers, sessionId) {
  const client = createClient(keys.url, keys.publishable, NO_SESSION);
  const { session, user } = must(await client.auth.signInAnonymously(), `${name}: sign in`);
  /** @type {{ table: string, type: string, row: Record<string, unknown> }[]} */
  const events = [];
  /** DELETE events, kept apart (#101): `old` is all a delete carries. */
  /** @type {{ table: string, old: Record<string, unknown> }[]} */
  const deletes = [];
  const browser = { name, client, userId: user.id, events, deletes };
  browsers.push(browser);

  await client.realtime.setAuth(session.access_token);
  if (token) must(await client.rpc("join_session", { p_token: token, p_display_name: name }), `${name}: join`);

  const channel = client.channel(`check-${name}`);
  for (const table of ["sessions", "steps", "decisions", "steers", "files"]) {
    channel.on("postgres_changes", { event: "*", schema: "public", table }, (change) => {
      // Realtime sends every DELETE to every subscriber, RLS or not, with the
      // deleted row's id only (docs/data-model.md, "Realtime"), and the page
      // ignores deletes for ids it doesn't hold. Another script's cleanup just
      // before this one (account-check.mjs deletes its sessions) would
      // otherwise reach Eve too (#59, audit). #101 checks them on their own.
      if (change.eventType === "DELETE") return void deletes.push({ table, old: change.old });
      events.push({ table, type: change.eventType, row: change.new });
    });
  }
  await subscribe(channel, name);

  if (sessionId) {
    const topic = client.channel(`session:${sessionId}`);
    topic.on("broadcast", { event: "ended" }, () => {
      events.push({ table: "broadcast", type: "ended", row: { session_id: sessionId } });
    });
    await subscribe(topic, name);
  }
  return browser;
}

/**
 * A fake account (#60): made confirmed with the admin API (no email), signed
 * in with a password. Added to `browsers`, so it's deleted at the end.
 */
async function openAccount(name, email, keys, server, browsers) {
  const password = `fake-${randomUUID()}`;
  const { user } = must(await server.auth.admin.createUser({ email, password, email_confirm: true }), `${name}: create`);
  const client = createClient(keys.url, keys.publishable, NO_SESSION);
  const browser = { name, client, userId: user.id, events: [], deletes: [] };
  browsers.push(browser);
  const { session } = must(await client.auth.signInWithPassword({ email, password }), `${name}: sign in`);
  await client.realtime.setAuth(session.access_token);
  return browser;
}

/**
 * Subscribes a browser the way the live page does (liveSession.ts): one
 * channel, each table filtered to its session. Returns the DELETE events it
 * receives (#101), to see whether the filter keeps other sessions' out.
 */
async function openPageChannel(browser, sessionId) {
  /** @type {{ table: string, old: Record<string, unknown> }[]} */
  const deletes = [];
  const channel = browser.client.channel(`check-page-${browser.name}`);
  for (const table of ["sessions", "steps", "decisions", "steers", "files"]) {
    const filter = table === "sessions" ? `id=eq.${sessionId}` : `session_id=eq.${sessionId}`;
    channel.on("postgres_changes", { event: "*", schema: "public", table, filter }, (change) => {
      if (change.eventType === "DELETE") deletes.push({ table, old: change.old });
    });
  }
  await subscribe(channel, `${browser.name} (page)`);
  return deletes;
}

async function main() {
  const keys = localKeys();
  const server = createClient(keys.url, keys.secret, NO_SESSION);
  const run = randomUUID().slice(0, 8);
  const browsers = [];
  /** @type {string[]} */
  const sessionIds = [];
  /** @type {string[]} */
  const teamIds = [];

  try {
    // --- The server sets up two fake sessions with links --------------------
    const created = must(
      await server
        .from("sessions")
        .insert([
          { claude_session_id: `fake-realtime-check-${run}-a`, title: "Fake session A", host_name: "Test Host" },
          { claude_session_id: `fake-realtime-check-${run}-b`, title: "Fake session B", host_name: "Other Host" },
        ])
        .select("id, title"),
      "insert sessions",
    );
    const a = created.find((s) => s.title === "Fake session A");
    const b = created.find((s) => s.title === "Fake session B");
    sessionIds.push(a.id, b.id);

    const decision = must(
      await server
        .from("decisions")
        .insert({ session_id: a.id, source: "claude", question: "Fake decision for the link?" })
        .select("id")
        .single(),
      "insert decision",
    );
    const links = must(
      await server
        .from("links")
        .insert([
          { session_id: a.id },
          { session_id: a.id, decision_id: decision.id },
          { session_id: b.id },
        ])
        .select("token, session_id, decision_id"),
      "insert links",
    );
    const sessionLinkA = links.find((l) => l.session_id === a.id && !l.decision_id).token;
    const decisionLinkA = links.find((l) => l.decision_id === decision.id).token;
    const sessionLinkB = links.find((l) => l.session_id === b.id).token;

    // --- Warm-up ---------------------------------------------------------------
    // Right after `supabase db reset`, the first postgres_changes subscriber
    // received nothing (seen twice in #3; every later subscriber was fine). A
    // throwaway server-side subscription takes that hit instead of a browser.
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 10000);
      server
        .channel("check-warm-up")
        .on("postgres_changes", { event: "*", schema: "public", table: "steps" }, () => {})
        .subscribe((status) => {
          if (status === "SUBSCRIBED") {
            clearTimeout(timer);
            resolve(undefined);
          }
        });
    });

    // --- Four fake browsers subscribe --------------------------------------
    const maya = await openBrowser("maya-session-link", keys, sessionLinkA, browsers);
    const priya = await openBrowser("priya-decision-link", keys, decisionLinkA, browsers, a.id);
    const eve = await openBrowser("eve-no-link", keys, null, browsers);
    const omar = await openBrowser("omar-other-session", keys, sessionLinkB, browsers, b.id);
    const omarPage = await openPageChannel(omar, b.id);
    await sleep(1000); // let the subscriptions settle on the server

    // --- The server writes, as the hooks will -----------------------------
    const step = must(
      await server
        .from("steps")
        .insert({ session_id: a.id, kind: "tool", tool_use_id: `toolu_fake_${run}`, tool_name: "Read", summary: "Reading src/signup.tsx", status: "running" })
        .select("id")
        .single(),
      "insert step A",
    );
    must(await server.from("steps").update({ status: "done", duration_ms: 12 }).eq("id", step.id), "update step A");
    // #100: a file change, as the Edge Function's `file` action stores it.
    must(
      await server.from("steps").insert({ session_id: a.id, kind: "tool", tool_use_id: `toolu_fake_edit_${run}`, tool_name: "Edit", summary: "Editing src/signup.tsx", status: "done" }),
      "insert edit step A",
    );
    must(
      await server.rpc("record_file", {
        p_claude_session_id: `fake-realtime-check-${run}-a`,
        p_tool_use_id: `toolu_fake_edit_${run}`,
        p_path: "src/signup.tsx",
        p_created: false,
        p_too_big: false,
        p_hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-fake old line", "+fake new line"] }],
        p_text: "fake new line\n",
      }),
      "record file A",
    );
    must(
      await server.from("decisions").insert({ session_id: a.id, source: "claude", question: "One-step or two-step sign-up?" }),
      "insert decision A",
    );
    must(await server.from("sessions").update({ title: "Fake session A, renamed" }).eq("id", a.id), "update session A");
    must(
      await server.from("steps").insert({ session_id: b.id, kind: "prompt", summary: "A prompt in session B" }),
      "insert step B",
    );

    await sleep(SETTLE_MS);

    // --- Who received what --------------------------------------------------
    const results = [];
    const check = (label, ok) => results.push({ label, ok });
    /** Behaviour worth seeing that isn't ours to check. */
    const notes = [];
    const got = (browser, table, type, sessionId) =>
      browser.events.some((e) => e.table === table && e.type === type && (e.row.session_id ?? e.row.id) === sessionId);
    const anyFrom = (browser, sessionId) =>
      browser.events.some((e) => (e.row.session_id ?? e.row.id) === sessionId);

    for (const viewer of [maya, priya]) {
      check(`${viewer.name}: gets the new step`, got(viewer, "steps", "INSERT", a.id));
      check(`${viewer.name}: gets the step's update to done`, viewer.events.some((e) => e.table === "steps" && e.type === "UPDATE" && e.row.status === "done"));
      check(`${viewer.name}: gets the new decision`, got(viewer, "decisions", "INSERT", a.id));
      check(`${viewer.name}: gets the session's update`, got(viewer, "sessions", "UPDATE", a.id));
      check(
        `${viewer.name}: never sees claude_session_id`,
        viewer.events.every((e) => !("claude_session_id" in e.row)),
      );
      check(`${viewer.name}: gets nothing from session B`, !anyFrom(viewer, b.id));
      // #100: the file change's metadata, never its text (file_texts isn't published).
      check(`${viewer.name}: gets the file change`, got(viewer, "files", "INSERT", a.id));
      check(
        `${viewer.name}: the file change carries no text or hunks`,
        viewer.events.filter((e) => e.table === "files").every((e) => !("text" in e.row) && !("hunks" in e.row)),
      );
    }
    check(`${eve.name}: gets nothing at all`, eve.events.length === 0);
    check(`${omar.name}: gets session B's step`, got(omar, "steps", "INSERT", b.id));
    check(`${omar.name}: gets nothing from session A`, !anyFrom(omar, a.id));

    // --- Presence (#15): who's watching -----------------------------------
    // A private channel, `presence:<id>`: policies on realtime.messages let
    // only browsers that can view the session join it. Eve (no link yet) and
    // Omar (another session's link) are refused, as is a topic that isn't a
    // session id.
    const mayaHere = await joinPresence(maya, a.id);
    const priyaHere = await joinPresence(priya, a.id);
    const eveHere = await joinPresence(eve, a.id);
    const omarHere = await joinPresence(omar, a.id);
    const omarJunk = await joinPresence(omar, a.id, "presence:not-a-session");
    const omarPrivate = await joinPresence(omar, a.id, `session:${a.id}`); // a private join of another topic
    await sleep(2000); // let the presence diffs arrive
    check(`${maya.name}: joins the presence channel`, mayaHere.status === "SUBSCRIBED");
    check(`${priya.name}: joins the presence channel (decision link)`, priyaHere.status === "SUBSCRIBED");
    check(`${maya.name}: sees Priya watching`, presentKeys(mayaHere).includes(priya.userId));
    check(`${priya.name}: sees Maya watching`, presentKeys(priyaHere).includes(maya.userId));
    check(
      `${priya.name}: sees Maya's name`,
      priyaHere.channel?.presenceState()[maya.userId]?.[0]?.name === maya.name,
    );
    check(`${eve.name}: can't join session A's presence (no link)`, eveHere.status !== "SUBSCRIBED");
    check(`${omar.name}: can't join session A's presence (other session)`, omarHere.status !== "SUBSCRIBED");
    check(`${omar.name}: can't join a presence topic that isn't a session id`, omarJunk.status !== "SUBSCRIBED");
    check(`${omar.name}: can't join session A's other topic as a private channel`, omarPrivate.status !== "SUBSCRIBED");
    check(`${maya.name}: never sees Eve or Omar`, !presentKeys(mayaHere).some((k) => k === eve.userId || k === omar.userId));

    // Priya leaves (closing the tab untracks the same way): Maya sees her go.
    await priyaHere.channel?.untrack();
    await sleep(2000);
    check(`${maya.name}: sees Priya leave`, !presentKeys(mayaHere).includes(priya.userId));
    await priyaHere.channel?.track({ name: priya.name });

    // --- Phase 2: join and revoke on live subscriptions --------------------
    // Eve joins now, on the subscription she already has. If she then gets
    // events, her silence above was the rules at work, not a dead connection.
    // The host revokes Maya's link: she should stop getting events at once.
    must(await eve.client.rpc("join_session", { p_token: decisionLinkA, p_display_name: eve.name }), "eve: join");
    must(await server.from("links").update({ revoked_at: new Date().toISOString() }).eq("token", sessionLinkA), "revoke Maya's link");
    const late = must(
      await server
        .from("steps")
        .insert({ session_id: a.id, kind: "notice", summary: "A step after the revoke" })
        .select("id")
        .single(),
      "insert late step A",
    );
    await sleep(SETTLE_MS);

    const gotLate = (browser) => browser.events.some((e) => e.table === "steps" && e.row.id === late.id);
    check(`${eve.name}: gets steps once she joins (same subscription)`, gotLate(eve));
    check(`${maya.name}: gets nothing once her link is revoked`, !gotLate(maya));
    check(`${priya.name}: still gets steps (her link is live)`, gotLate(priya));

    // Presence after a revoke: a new join is checked again and refused. A
    // channel already open keeps its cached access until the browser's token
    // changes (Supabase's docs), which is why the page leaves the channel on
    // `stopped`. Recorded, not checked: it's Realtime's behaviour, not ours.
    await priyaHere.channel?.track({ name: `${priya.name} (renamed)` });
    await sleep(2000);
    const stale = mayaHere.channel?.presenceState()[priya.userId]?.[0]?.name === `${priya.name} (renamed)`;
    notes.push(`after her link's revoke, Maya's open presence channel ${stale ? "still sees" : "no longer sees"} Priya's updates`);
    // A new join: close the open channel first (client.channel() would hand it back).
    if (mayaHere.channel) await maya.client.removeChannel(mayaHere.channel);
    const mayaAgain = await joinPresence(maya, a.id);
    check(`${maya.name}: can't join presence again once her link is revoked`, mayaAgain.status !== "SUBSCRIBED");

    // --- Phase 3: the host stops sharing session A (#13) ------------------
    // stop_sharing revokes the links as it ends the session, so Priya gets no
    // update to `ended`. The trigger pushes `ended` on session:<id> instead.
    must(await server.rpc("stop_sharing", { p_claude_session_id: `fake-realtime-check-${run}-a` }), "stop sharing A");
    await sleep(SETTLE_MS);

    check(`${priya.name}: gets the ended broadcast when sharing stops`, got(priya, "broadcast", "ended", a.id));
    check(
      `${priya.name}: gets no update to ended (why the broadcast is needed)`,
      !priya.events.some((e) => e.table === "sessions" && e.row.status === "ended"),
    );
    check(`${omar.name}: gets no ended broadcast (session B is still live)`, !got(omar, "broadcast", "ended", b.id));
    // #79: stop_sharing adds a stop step in the same transaction, so an open
    // page never gets it either, and draws its own stop line.
    check(
      `${priya.name}: gets no stop step (her access goes with it)`,
      !priya.events.some((e) => e.table === "steps" && e.row.kind === "sharing" && e.row.summary === "The host stopped sharing"),
    );

    // Presence after a stop: nobody can join session A's channel any more.
    if (priyaHere.channel) await priya.client.removeChannel(priyaHere.channel);
    const priyaAgain = await joinPresence(priya, a.id);
    check(`${priya.name}: can't join presence once sharing stops`, priyaAgain.status !== "SUBSCRIBED");

    // --- Phase 4: session A is deleted, as the daily job does (#101) --------
    // The job deletes sessions that stopped more than 7 days ago. To delete
    // only this check's session (never a dev database's own), A's stop is
    // moved back a century and the job runs with 99 years.
    must(
      await server.from("sessions").update({ ended_at: new Date(Date.now() - 100 * 365.25 * 864e5).toISOString() }).eq("id", a.id),
      "age session A",
    );
    const removed = must(await server.rpc("delete_ended_sessions", { p_after: "99 years" }), "delete ended sessions");
    await sleep(SETTLE_MS);

    check("the job deletes session A, and only it", removed === 1);
    const left = must(await server.from("sessions").select("id").in("id", [a.id, b.id]), "sessions left");
    check("session A is gone, session B stays", left.length === 1 && left[0].id === b.id);
    const bSteps = must(await server.from("steps").select("id").eq("session_id", b.id), "session B's steps");
    check("session B's steps stay", bSteps.length > 0);
    const bIds = new Set([b.id, ...bSteps.map((s) => s.id)]);
    const idOnly = (list) => list.every((d) => Object.keys(d.old).every((k) => k === "id"));
    const noneOfB = (list) => list.every((d) => !bIds.has(d.old.id));
    // Deletes skip RLS (docs/data-model.md): any page may get them, carrying
    // the deleted row's id only. What matters is that they say nothing and
    // never name the page's own rows, so the page's view is unchanged.
    // Unfiltered, Omar hears the deletes: so the page's silence below is its
    // filters at work, not deletes that were never sent.
    check(`${omar.name}: unfiltered, he gets the deletes`, omar.deletes.length > 0);
    check(`${omar.name}: the deletes he gets carry ids only`, idOnly(omar.deletes));
    check(`${omar.name}: none of them is session B's`, noneOfB(omar.deletes));
    check(`${omar.name} (filtered as the page): the deletes carry ids only`, idOnly(omarPage));
    check(`${omar.name} (filtered as the page): none of them is session B's`, noneOfB(omarPage));
    check(`${eve.name}: the deletes she gets carry ids only`, idOnly(eve.deletes));
    notes.push(
      `deleting session A sent Omar ${omar.deletes.length} deletes unfiltered, ` +
        `${omarPage.length} through the page's filters, Eve (no link) ${eve.deletes.length}`,
    );

    // --- Phase 5: the dashboard (#60) ----------------------------------------
    // Two fake accounts, made with the admin API (confirmed, no email sent).
    // Noor joins session B. A send reaches her private `inbox:<id>` topic and
    // nobody else's; only she can listen there. Her dashboard's presence join
    // listens without tracking: she sees Omar watching, he never sees her.
    const noor = await openAccount("Noor", `fake-dash-${run}-noor@example.com`, keys, server, browsers);
    const sam = await openAccount("Sam", `fake-dash-${run}-sam@example.com`, keys, server, browsers);
    must(await noor.client.rpc("join_session", { p_token: sessionLinkB, p_display_name: noor.name }), "noor: join B");

    const inbox = (browser, userId, hints) => {
      const channel = browser.client.channel(`inbox:${userId}`, { config: { private: true } });
      channel.on("broadcast", { event: "sent" }, () => hints.push(userId));
      return trySubscribe(channel).then(async (status) => {
        if (status !== "SUBSCRIBED") await browser.client.removeChannel(channel);
        return status;
      });
    };
    /** @type {string[]} */ const noorHints = [];
    /** @type {string[]} */ const samHints = [];
    /** @type {string[]} */ const snoopHints = [];
    const [noorInbox, samInbox, samSnoop, eveInbox] = await Promise.all([
      inbox(noor, noor.userId, noorHints),
      inbox(sam, sam.userId, samHints),
      inbox(sam, noor.userId, snoopHints),
      inbox(eve, eve.userId, []),
    ]);
    check(`${noor.name}: joins her inbox`, noorInbox === "SUBSCRIBED");
    check(`${sam.name}: joins his inbox`, samInbox === "SUBSCRIBED");
    check(`${sam.name}: can't join Noor's inbox`, samSnoop !== "SUBSCRIBED");
    check(`${eve.name}: an anonymous browser has no inbox`, eveInbox !== "SUBSCRIBED");

    // #71: a send limits a link to its recipients; opened first, B stays
    // open to Omar, so this phase checks only the hint (Phase 7 the limit).
    must(await server.rpc("open_link", { p_token: sessionLinkB }), "open B to anyone");
    must(
      await server.from("sends").insert({ recipient: noor.userId, sender: sam.userId, link_token: sessionLinkB }),
      "send B to Noor",
    );
    await sleep(SETTLE_MS);
    check(`${noor.name}: a send to her hints her inbox`, noorHints.length === 1);
    check(`${sam.name}: the sender's inbox hears nothing`, samHints.length === 0 && snoopHints.length === 0);

    const mine = must(await noor.client.rpc("my_sessions"), "noor: my_sessions");
    check(`${noor.name}: my_sessions lists session B, joined`, mine.some((s) => s.session_id === b.id && s.joined));
    must(await noor.client.rpc("needs_me"), "noor: needs_me");

    const omarWatching = await joinPresence(omar, b.id);
    const listener = noor.client.channel(`presence:${b.id}`, { config: { private: true, presence: { key: noor.userId } } });
    listener.on("presence", { event: "sync" }, () => {});
    const listening = await trySubscribe(listener);
    await sleep(2000);
    check(`${noor.name}: joins B's presence without tracking`, listening === "SUBSCRIBED");
    check(`${noor.name}: sees Omar watching`, Object.keys(listener.presenceState()).includes(omar.userId));
    check(`${omar.name}: never sees Noor (she doesn't track)`, !presentKeys(omarWatching).includes(noor.userId));

    // --- Phase 6: what viewers can do (#71) -----------------------------------
    // Sam hosts session B. Turning a switch off on his account reaches Omar's
    // open page as an update to B's row, with the switches readable.
    must(await server.from("sessions").update({ host_user: sam.userId }).eq("id", b.id), "sam hosts B");
    await sleep(1000);
    const seen = omar.events.length;
    must(
      await sam.client.rpc("set_viewer_permissions", { p_answer_prompts: false, p_answer_questions: true, p_send_notes: true }),
      "sam: prompts off",
    );
    await sleep(SETTLE_MS);
    const switched = omar.events
      .slice(seen)
      .find((e) => e.table === "sessions" && e.type === "UPDATE" && e.row.id === b.id);
    check(`${omar.name}: hears the host turn prompts off`, switched?.row.viewers_answer_prompts === false);
    check(
      `${omar.name}: and the other two stay on`,
      switched?.row.viewers_answer_questions === true && switched?.row.viewers_send_notes === true,
    );
    check(`${omar.name}: never sees host_user`, omar.events.every((e) => !("host_user" in e.row)));

    // --- Phase 7: sessions only a team can open (#71) -----------------------
    // Session C, shared with a plain link: Omar (anonymous) and Noor (an
    // account) both watch. Sending C to Noor limits it to her and the host:
    // the page hears `access` on C's topic, Omar stops getting its steps and
    // can't join it again or its presence, and Noor keeps both.
    const [c] = must(
      await server
        .from("sessions")
        .insert({ claude_session_id: `fake-realtime-check-${run}-c`, title: "Fake session C", host_name: "Test Host" })
        .select("id"),
      "insert session C",
    );
    sessionIds.push(c.id);
    const [{ token: sessionLinkC }] = must(await server.from("links").insert({ session_id: c.id }).select("token"), "insert link C");
    must(await omar.client.rpc("join_session", { p_token: sessionLinkC, p_display_name: omar.name }), "omar: join C");
    must(await noor.client.rpc("join_session", { p_token: sessionLinkC, p_display_name: noor.name }), "noor: join C");
    /** @type {unknown[]} */
    const noorSteps = [];
    const noorChannel = noor.client.channel("check-noor-c");
    noorChannel.on("postgres_changes", { event: "INSERT", schema: "public", table: "steps", filter: `session_id=eq.${c.id}` }, (change) =>
      noorSteps.push(change.new),
    );
    await subscribe(noorChannel, "Noor (session C)");
    /** @type {string[]} */
    const accessHints = [];
    const omarTopic = omar.client.channel(`session:${c.id}`);
    omarTopic.on("broadcast", { event: "access" }, () => accessHints.push(c.id));
    await subscribe(omarTopic, "omar (session C's topic)");
    await sleep(1000);
    const omarStepsOfC = () => omar.events.filter((e) => e.table === "steps" && e.row.session_id === c.id).length;

    must(await server.from("steps").insert({ session_id: c.id, kind: "prompt", summary: "Before the send" }), "step C, before");
    await sleep(SETTLE_MS);
    check(`${omar.name}: watches session C before it's sent`, omarStepsOfC() === 1);
    check(`${noor.name}: so does she`, noorSteps.length === 1);

    must(await server.from("sends").insert({ recipient: noor.userId, sender: sam.userId, link_token: sessionLinkC }), "send C to Noor");
    must(await server.from("steps").insert({ session_id: c.id, kind: "prompt", summary: "After the send" }), "step C, after");
    await sleep(SETTLE_MS);
    check(`${omar.name}: hears the access hint on C's topic`, accessHints.length === 1);
    check(`${omar.name}: gets no step of C once it's sent to Noor`, omarStepsOfC() === 1);
    check(`${noor.name}: still gets C's steps`, noorSteps.length === 2);
    const omarAgain = await omar.client.rpc("join_session", { p_token: sessionLinkC, p_display_name: omar.name });
    check(`${omar.name}: joining C again is refused (TI401)`, omarAgain.error?.code === "TI401");
    const omarPresenceC = await joinPresence(omar, c.id);
    check(`${omar.name}: can't join C's presence`, omarPresenceC.status !== "SUBSCRIBED");
    const noorPresenceC = await joinPresence(noor, c.id);
    check(`${noor.name}: joins C's presence`, noorPresenceC.status === "SUBSCRIBED");

    // --- Phase 8: desktop notifications (#121) --------------------------------
    // Sam hosts session C, which Noor joined (and Sam too, as hosts do). A new
    // brief hints Noor's inbox, never the host's; a permission prompt hints
    // nobody. Then Sam invites Noor's email to a team: her inbox hears it.
    must(await server.from("sessions").update({ host_user: sam.userId }).eq("id", c.id), "sam hosts C");
    must(await sam.client.rpc("join_session", { p_token: sessionLinkC, p_display_name: sam.name }), "sam: join C");
    await sleep(1000);
    const noorBefore = noorHints.length;
    const samBefore = samHints.length;
    must(
      await server.from("decisions").insert({ session_id: c.id, kind: "approval", source: "claude", question: "Fake: run `npm test`?" }),
      "approval in C",
    );
    await sleep(SETTLE_MS);
    check(`${noor.name}: a permission prompt hints nobody`, noorHints.length === noorBefore);
    must(await server.from("decisions").insert({ session_id: c.id, source: "claude", question: "Fake: one page or a wizard?" }), "brief in C");
    await sleep(SETTLE_MS);
    check(`${noor.name}: a new brief in a session she joined hints her inbox`, noorHints.length === noorBefore + 1);
    check(`${sam.name}: the host's own inbox hears nothing`, samHints.length === samBefore);

    const [team] = must(await sam.client.rpc("create_team", { p_name: `Design (fake ${run})` }), "sam: create team");
    teamIds.push(team.team_id);
    must(
      await sam.client.rpc("invite_to_team", { p_team_id: team.team_id, p_email: `fake-dash-${run}-noor@example.com` }),
      "sam: invite Noor",
    );
    await sleep(SETTLE_MS);
    check(`${noor.name}: a team invite to her email hints her inbox`, noorHints.length === noorBefore + 2);
    check(`${sam.name}: the inviter's inbox hears nothing`, samHints.length === samBefore && snoopHints.length === 0);

    for (const { label, ok } of results) console.log(`${ok ? "ok    " : "FAILED"}  ${label}`);
    for (const note of notes) console.log(`note    ${note}`);
    const failed = results.filter((r) => !r.ok).length;
    console.log(failed ? `\n${failed} of ${results.length} checks failed` : `\nAll ${results.length} checks passed`);
    if (failed) {
      for (const browser of browsers) console.log(`${browser.name} received:`, JSON.stringify(browser.events.map((e) => `${e.table} ${e.type}`)));
    }
    process.exitCode = failed ? 1 : 0;
  } finally {
    // --- Clean up everything this run created ------------------------------
    await server.removeAllChannels();
    // An owner can't be deleted while they own a team (#84).
    if (teamIds.length) await server.from("teams").delete().in("id", teamIds);
    for (const browser of browsers) {
      await browser.client.removeAllChannels();
      await server.auth.admin.deleteUser(browser.userId);
    }
    if (sessionIds.length) await server.from("sessions").delete().in("id", sessionIds);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
