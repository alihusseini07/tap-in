# Claude Code integration notes

What Tap In relies on from Claude Code, collected while planning (Dec 7–8, 2026). Check the hooks reference before building on any detail: it changes. Source: https://code.claude.com/docs/en/hooks

## Plugins and hooks

- A plugin defines hooks in `hooks/hooks.json`. When the plugin is enabled, its hooks merge with the user's and project's hooks. Admins can restrict hooks with `allowManagedHooksOnly`.
- **HTTP hooks:** `type: "http"` POSTs the event's JSON to a URL. Headers can use environment variables, but only those listed in `allowedEnvVars` (use this for the session/plugin secret, never hard-code it).
- To verify before building: how a plugin bundles an MCP server (for `ask_teammate`) and a slash command. Check the plugins docs.

## Input every hook receives

`session_id`, `prompt_id`, `transcript_path`, `cwd`, `permission_mode`, `effort`, `hook_event_name` (plus `agent_id` / `agent_type` inside subagents). Command hooks get these on stdin; HTTP hooks get them as the POST body.

- `transcript_path` points to the conversation JSON on the host's machine. It's written asynchronously and can lag, so it may not include the current turn's latest messages when a hook fires. Read the last few turns, not just the newest line. Only a command hook (running locally) can read it; an HTTP hook can't.

## Hooks we use

| Hook | What Tap In does with it |
| --- | --- |
| SessionStart | Create the session; show the host a share link. |
| UserPromptSubmit | Log the host's prompts. Timeout is lowered to 30 s here. |
| PreToolUse | Gate hard-to-undo actions; answer `AskUserQuestion` from the web page. |
| PostToolUse | Post each step; return pending answers and steers as `additionalContext`. |
| Stop | If answers or steers are queued, keep Claude working. |

## Sending text back to Claude: `additionalContext`

Inside `hookSpecificOutput`; added to Claude's context as a system reminder.

- SessionStart: at the start of the conversation. UserPromptSubmit: alongside the prompt.
- PreToolUse and PostToolUse: next to the tool result.
- Stop: at the end of the turn, and the conversation continues.
- Capped at 10,000 characters per field.

```json
{
  "hookSpecificOutput": {
    "hookEventName": "PostToolUse",
    "additionalContext": "Maya (designer) answered your question: use the one-step sign-up form."
  }
}
```

Other controls: top-level `decision: "block"` + `reason` (UserPromptSubmit, PostToolUse, Stop and others). On Stop, exit code 2 keeps Claude working instead of stopping.

## Approvals: PreToolUse `permissionDecision`

Inside `hookSpecificOutput`: `allow`, `deny`, `ask` or `defer`, plus `permissionDecisionReason`. Matchers filter on tool name (a plain name, a `|` list or a regex).

## Answering Claude's questions (`AskUserQuestion`)

A PreToolUse hook (matcher `AskUserQuestion`) can answer for the user:

- Return `permissionDecision: "allow"` **and** `updatedInput`. "allow" alone is not enough for this tool.
- `updatedInput` replaces the whole input: echo back the original `questions` array and add `answers`, keyed by question text, value = the chosen option's label. Multi-select: labels joined with commas.

```json
{
  "hookSpecificOutput": {
    "hookEventName": "PreToolUse",
    "permissionDecision": "allow",
    "updatedInput": {
      "questions": [
        {
          "question": "One-step or two-step sign-up?",
          "header": "Sign-up",
          "options": [
            {"label": "One-step", "description": "Email and password on one screen"},
            {"label": "Two-step", "description": "Email first, then details"}
          ],
          "multiSelect": false
        }
      ],
      "answers": {"One-step or two-step sign-up?": "One-step"}
    }
  }
}
```

- If nobody answers in time, return no decision so the normal prompt appears in the host's terminal.
- In non-interactive `-p` runs, `AskUserQuestion` is offered only when the run has a permission host.

## Timeouts

- Default 600 s for `command`, `http` and `mcp_tool` hooks; 30 s for `prompt` hooks; 60 s for `agent` hooks.
- Lowered to 30 s for UserPromptSubmit.
- So any "wait for a teammate" inside a hook must finish well inside these limits, with a fallback.

## Other hook types (not used yet)

- `prompt`: sends a prompt to a Claude model for a single-turn decision returned as JSON.
- `agent`: spawns a subagent with tools like Read, Grep and Glob before deciding. Experimental.

## Usage and terms

- Teammates must never sign in with anyone's Claude account. Third-party developers may not offer claude.ai login or route requests through Free, Pro or Max credentials for their users. Tap In's design keeps the host on their own Claude Code; teammates only send text to our app. Source: https://code.claude.com/docs/en/legal-and-compliance
