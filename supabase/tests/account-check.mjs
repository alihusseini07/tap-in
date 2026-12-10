// Sign-in check (#59): a browser that joined sessions through links signs
// in with an email code and keeps them, on the local stack, with real emails
// read from its inbox (Mailpit). pgTAP (`supabase test db`) covers the
// database functions; it can't send or read an email, so this script does.
//
// Run from the repo root, with the local stack up (`supabase start`):
//
//   node supabase/tests/account-check.mjs
//
// It shares two fake sessions, signs in two anonymous fake browsers that join
// them, signs both in to one fake account with emailed codes (the way
// web/src/lib/account.ts does: a move ticket while anonymous, signInWithOtp,
// verifyOtp, finish_account_move), checks who sees what, then deletes
// everything it created. Exit code 0 means every check passed.
//
// Each run uses 4 anonymous sign-ins and sends 4 emails (local limits:
// `[auth.rate_limit]` in supabase/config.toml).

import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { localKeys, must } from "./local.mjs";

/** The local stack's inbox (supabase status: MAILPIT_URL). */
const MAILPIT = "http://127.0.0.1:54324/api/v1";
const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false } };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The 6-digit code in the newest email to `email`, waiting up to 10 s. */
async function codeFor(email) {
  for (let i = 0; i < 40; i++) {
    const list = await (await fetch(`${MAILPIT}/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
    const newest = list.messages?.[0];
    if (newest) {
      const message = await (await fetch(`${MAILPIT}/message/${newest.ID}`)).json();
      const code = message.Text.match(/\b(\d{6})\b/)?.[1];
      if (code) return { code, subject: message.Subject, id: newest.ID };
    }
    await sleep(250);
  }
  throw new Error(`no email reached ${email}`);
}

async function deleteMail(id) {
  await fetch(`${MAILPIT}/messages`, { method: "DELETE", body: JSON.stringify({ IDs: [id] }) });
}

/** Signs `client` in to `email` as account.ts does; returns the account's user id and the move's result. */
async function signIn(client, email) {
  const ticket = must(await client.rpc("begin_account_move"), "begin_account_move");
  must(await client.auth.signInWithOtp({ email, options: { shouldCreateUser: true } }), "signInWithOtp");
  const mail = await codeFor(email);
  const verified = must(await client.auth.verifyOtp({ email, token: mail.code, type: "email" }), "verifyOtp");
  await deleteMail(mail.id);
  const [move] = must(await client.rpc("finish_account_move", { p_ticket: ticket }), "finish_account_move");
  return { userId: verified.user.id, isAnonymous: verified.user.is_anonymous, subject: mail.subject, move, ticket };
}

async function main() {
  const keys = localKeys();
  const server = createClient(keys.url, keys.secret, NO_SESSION);
  const run = randomUUID().slice(0, 8);
  const email = `fake-account-check-${run}@example.com`;
  /** @type {string[]} */
  const userIds = [];
  /** @type {string[]} */
  const claudeIds = [`fake-account-check-${run}-a`, `fake-account-check-${run}-b`];
  const results = [];
  const check = (label, ok) => results.push({ label, ok: !!ok });

  try {
    const [a] = must(await server.rpc("start_sharing", { p_claude_session_id: claudeIds[0], p_project: "fake-app" }), "share A");
    const [b] = must(await server.rpc("start_sharing", { p_claude_session_id: claudeIds[1], p_project: "fake-app" }), "share B");

    // --- The laptop browser: joins A as "Noor (fake)", then signs in -------
    const laptop = createClient(keys.url, keys.publishable, NO_SESSION);
    const laptopAnon = must(await laptop.auth.signInAnonymously(), "laptop anonymous").user.id;
    userIds.push(laptopAnon);
    must(await laptop.rpc("join_session", { p_token: a.token, p_display_name: "Noor (fake)" }), "laptop joins A");

    const first = await signIn(laptop, email);
    userIds.push(first.userId);
    check("the email is Tap In's, with a code", first.subject === "Your Tap In sign-in code");
    check("signing in from an anonymous browser makes a new, non-anonymous user", first.userId !== laptopAnon && first.isAnonymous === false);
    check("the move takes the browser's join", first.move.moved === 1);
    check("the account takes the browser's name", first.move.display_name === "Noor (fake)");
    const seenA = must(await laptop.from("sessions").select("id").eq("id", a.session_id), "laptop reads A");
    check("the account sees session A", seenA.length === 1);
    const ticketAgain = await laptop.rpc("finish_account_move", { p_ticket: first.ticket });
    check("the ticket works once", ticketAgain.error?.code === "P0002");

    // --- The phone browser: joins B as a Guest, then signs in to the same email
    const phone = createClient(keys.url, keys.publishable, NO_SESSION);
    const phoneAnon = must(await phone.auth.signInAnonymously(), "phone anonymous").user.id;
    userIds.push(phoneAnon);
    must(await phone.rpc("join_session", { p_token: b.token }), "phone joins B");
    await sleep(1100); // the local stack sends at most one email a second per address

    const second = await signIn(phone, email);
    check("a known email signs in to its existing account", second.userId === first.userId);
    check("the second browser's join moves too", second.move.moved === 1);
    const seenBoth = must(await phone.from("sessions").select("id").in("id", [a.session_id, b.session_id]), "phone reads");
    check("the account now sees both sessions, on the second browser too", seenBoth.length === 2);
    const names = must(await server.from("viewers").select("display_name").eq("user_id", first.userId), "names");
    check("the account's name is its name in both sessions", names.every((v) => v.display_name === "Noor (fake)"));

    // --- An unproven email isn't an account (#59, pre-PR audit) ---------
    // An anonymous browser attaching someone's email with updateUser must not
    // become an account: with email confirmations on, it stays anonymous
    // until the address confirms, and is_account() wants a confirmed email.
    const intruder = createClient(keys.url, keys.publishable, NO_SESSION);
    const intruderId = must(await intruder.auth.signInAnonymously(), "intruder anonymous").user.id;
    userIds.push(intruderId);
    await intruder.auth.updateUser({ email: `fake-not-mine-${run}@example.com` });
    await intruder.auth.refreshSession();
    const named = await intruder.rpc("set_profile_name", { p_name: "Not me" });
    check("an anonymous browser that attaches an email it hasn't proved is not an account", named.error?.code === "28000");
    const made = await intruder.rpc("create_device_code");
    check("so it can't make a connect code either", made.error?.code === "28000");
    const { data: still } = await intruder.auth.getUser();
    check("it stays anonymous, with no email, until the address confirms", still.user?.is_anonymous === true && !still.user?.email);
    // The address's real owner then signs in with a code: their own user, not the intruder's.
    const owner = createClient(keys.url, keys.publishable, NO_SESSION);
    const ownerAnon = must(await owner.auth.signInAnonymously(), "owner anonymous").user.id;
    userIds.push(ownerAnon);
    await sleep(1100);
    const ownerIn = await signIn(owner, `fake-not-mine-${run}@example.com`);
    userIds.push(ownerIn.userId);
    check("the address's owner signs in to their own user, not the intruder's", ownerIn.userId !== intruderId);

    // --- Stopping sharing still cuts the account off ---------------------
    must(await server.rpc("stop_sharing", { p_claude_session_id: claudeIds[0] }), "stop A");
    const afterStop = must(await phone.from("sessions").select("id").eq("id", a.session_id), "read A after stop");
    check("stopping sharing cuts the account off, as any viewer", afterStop.length === 0);

    for (const { label, ok } of results) console.log(`${ok ? "ok    " : "FAILED"}  ${label}`);
    const failed = results.filter((r) => !r.ok).length;
    console.log(failed ? `\n${failed} of ${results.length} checks failed` : `\nAll ${results.length} checks passed`);
    process.exitCode = failed ? 1 : 0;
  } finally {
    // --- Clean up everything this run created ------------------------------
    await server.from("sessions").delete().in("claude_session_id", claudeIds);
    for (const id of new Set(userIds)) await server.auth.admin.deleteUser(id);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
