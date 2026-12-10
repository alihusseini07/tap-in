// @ts-check
// The plugin's one server URL (#32). Hooks never see plugin.json's userConfig
// default (#1), so share.mjs keeps its own; the MCP server gets the manifest's
// through .mcp.json. If the two ever differ, hooks and ask_teammate talk to
// different servers. Hosts point at the hosted project with no setup.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { serverUrl } from "../scripts/share.mjs";

const manifest = JSON.parse(readFileSync(new URL("../.claude-plugin/plugin.json", import.meta.url), "utf8"));

/** serverUrl() with no setting from Claude Code. */
function defaultUrl() {
  const saved = process.env.CLAUDE_PLUGIN_OPTION_SERVER_URL;
  delete process.env.CLAUDE_PLUGIN_OPTION_SERVER_URL;
  try {
    return serverUrl();
  } finally {
    if (saved !== undefined) process.env.CLAUDE_PLUGIN_OPTION_SERVER_URL = saved;
  }
}

test("hooks' default server URL is the manifest's userConfig default", () => {
  assert.equal(defaultUrl(), manifest.userConfig.server_url.default);
});

test("the default is the hosted hook function, over https", () => {
  const url = new URL(defaultUrl());
  assert.equal(url.protocol, "https:");
  assert.match(url.hostname, /^[a-z]{20}\.supabase\.co$/);
  assert.equal(url.pathname, "/functions/v1/hook");
});

test("the manifest declares the default's host under network.hosts", () => {
  assert.ok(manifest.network?.hosts?.includes(new URL(defaultUrl()).hostname));
});

test("a server_url the host set wins over the default", () => {
  const saved = process.env.CLAUDE_PLUGIN_OPTION_SERVER_URL;
  process.env.CLAUDE_PLUGIN_OPTION_SERVER_URL = "http://127.0.0.1:54321/functions/v1/hook";
  try {
    assert.equal(serverUrl(), "http://127.0.0.1:54321/functions/v1/hook");
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_PLUGIN_OPTION_SERVER_URL;
    else process.env.CLAUDE_PLUGIN_OPTION_SERVER_URL = saved;
  }
});
