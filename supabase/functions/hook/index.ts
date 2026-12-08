// Receives Tap In hook events from the plugin's hook script.
// Hello-world for now (#2); #4 makes it create sessions and #5 log steps.
//
// Types for the Supabase edge runtime (Deno).
import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";

// Callers must send an API key (`apikey` header): publishable or secret.
// How the plugin authenticates is decided in #3/#4.
export default {
  fetch: withSupabase({ auth: ["publishable", "secret"] }, () => {
    return Response.json({ ok: true });
  }),
};

/* To call it locally:

  1. `supabase start`, then `supabase functions serve`
  2. Get the publishable key from `supabase status`, then:

  curl -X POST http://127.0.0.1:54321/functions/v1/hook \
    --header "apikey: <publishable key>" --data '{}'

*/
