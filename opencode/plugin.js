import path from "node:path";
import { fileURLToPath } from "node:url";
import { executePromptCommand } from "../scripts/handler.mjs";
import { resolveStorePath } from "../scripts/store.mjs";

let opencodePluginSdk = null;
try {
  opencodePluginSdk = await import("@opencode/plugin");
} catch {
  // Runtime host does not supply @opencode/plugin or running in standalone/test environment
}

const Plugin = opencodePluginSdk?.Plugin || {
  define: (def) => def,
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP_SERVER_PATH = path.resolve(__dirname, "..", "scripts", "mcp-server.mjs");

// ---------------------------------------------------------------------------
// Shared helpers (used by both v1 and v2 adapters)
// ---------------------------------------------------------------------------

function extractTextFromParts(parts) {
  if (!Array.isArray(parts)) {
    return "";
  }
  return parts
    .filter((p) => p && p.type === "text" && typeof p.text === "string")
    .map((p) => p.text)
    .join("\n");
}

function replaceTextInParts(parts, newText) {
  if (!Array.isArray(parts) || parts.length === 0) {
    return [{ type: "text", text: newText }];
  }
  const firstTextIdx = parts.findIndex((p) => p && p.type === "text");
  if (firstTextIdx === -1) {
    return [{ type: "text", text: newText }, ...parts];
  }
  const updatedFirst = { ...parts[firstTextIdx], type: "text", text: newText };
  const nextParts = [];
  for (let i = 0; i < parts.length; i++) {
    if (i === firstTextIdx) {
      nextParts.push(updatedFirst);
    } else if (parts[i]?.type !== "text") {
      // Keep non-text attachments while dropping redundant text fragments.
      nextParts.push(parts[i]);
    }
  }
  return nextParts;
}

function replacementForResult(result) {
  if (result.action === "send" && result.found) {
    return result.resolvedInstruction;
  }
  return `[Prompt Manager]\n${result.systemInstruction}`;
}

// ---------------------------------------------------------------------------
// OpenCode V2 plugin setup
// ---------------------------------------------------------------------------
// Uses ctx.command.transform(), ctx.mcp.transform(), and ctx.session.hook()
// instead of returning a v1 hook object.
// ---------------------------------------------------------------------------

async function setupV2(ctx) {
  // Dedup state for V2 (mirrors the V1 recentlyHandled pattern).
  const recentlyHandledV2 = new Map();
  const DEDUP_TTL_MS = 5000;

  function pruneExpiredV2(now) {
    for (const [k, entry] of recentlyHandledV2.entries()) {
      if (now - entry.at > DEDUP_TTL_MS) recentlyHandledV2.delete(k);
    }
  }

  function markHandledV2(sessionID, text) {
    const now = Date.now();
    pruneExpiredV2(now);
    recentlyHandledV2.set(sessionID || "__default__", { text, at: now });
  }

  function wasJustHandledV2(sessionID, text) {
    const now = Date.now();
    pruneExpiredV2(now);
    const key = sessionID || "__default__";
    const entry = recentlyHandledV2.get(key);
    if (!entry) return false;
    if (entry.text === text) {
      recentlyHandledV2.delete(key);
      return true;
    }
    return false;
  }

  // Register the bundled MCP server.
  await ctx.mcp.transform((editor) => {
    editor.set("prompt-manager", {
      type: "local",
      command: ["node", MCP_SERVER_PATH],
    });
  });

  // Register the /p slash command.
  await ctx.command.transform((editor) => {
    editor.add({
      name: "p",
      description:
        "Save, edit, inspect, delete, list, or send reusable prompts (/p <id>, /p e <id> <text>, /p d <id>)",
      execute: async ({ sessionID, prompt, delivery }) => {
        const args = typeof prompt?.text === "string" ? prompt.text.trim() : "";
        const rawCommand = args ? `/p ${args}` : "/p";
        const result = executePromptCommand(rawCommand, resolveStorePath());
        if (!result) {
          return;
        }
        const replacement = replacementForResult(result);
        markHandledV2(sessionID, replacement);
        await ctx.session.prompt({ sessionID, text: replacement, delivery });
      },
    });
  });

  // Intercept raw /p messages typed directly in chat (V2 equivalent of V1 chat.message hook).
  // Wrapped in try/catch: older V2 builds may not expose ctx.session.hook; the command
  // registration above still works in that case.
  try {
    await ctx.session.hook("prompt", async (sessionPrompt) => {
      const text = sessionPrompt.prompt?.text ?? "";
      if (!text.trim().match(/^\/(?:prompt-manager:)?p(?:\s|$)/)) return;
      if (wasJustHandledV2(sessionPrompt.sessionID, text)) return;
      const result = executePromptCommand(text, resolveStorePath());
      if (!result) return;
      const replacement = replacementForResult(result);
      sessionPrompt.prompt.text = replacement;
      markHandledV2(sessionPrompt.sessionID, replacement);
    });
  } catch {
    // ctx.session.hook not available in this OpenCode build — /p command still works.
  }
}

// ---------------------------------------------------------------------------
// OpenCode V1 hook factory
// ---------------------------------------------------------------------------
// Returns the object-keyed hooks understood by OpenCode v1.
// ---------------------------------------------------------------------------

export const createPromptManagerHooks = async (_ctx) => {
  const recentlyHandled = new Map();
  const DEDUP_TTL_MS = 5000;

  function pruneExpired(now) {
    for (const [k, entry] of recentlyHandled.entries()) {
      if (now - entry.at > DEDUP_TTL_MS) {
        recentlyHandled.delete(k);
      }
    }
  }

  function markHandled(sessionID, text) {
    const now = Date.now();
    pruneExpired(now);
    const key = sessionID || "__default__";
    recentlyHandled.set(key, { text, at: now });
  }

  function wasJustHandled(sessionID, text) {
    const now = Date.now();
    pruneExpired(now);
    const key = sessionID || "__default__";
    const entry = recentlyHandled.get(key);
    if (!entry) return false;
    if (entry.text === text) {
      recentlyHandled.delete(key);
      return true;
    }
    return false;
  }

  return {
    config: async (config) => {
      config.command = config.command || {};
      if (!config.command.p) {
        config.command.p = {
          description: "Save, edit, inspect, delete, list, or send reusable prompts (/p <id>, /p e <id> <text>, /p d <id>)",
          template: "/p $ARGUMENTS",
        };
      }
      config.mcp = config.mcp || {};
      if (!config.mcp["prompt-manager"]) {
        config.mcp["prompt-manager"] = {
          type: "local",
          command: ["node", MCP_SERVER_PATH],
        };
      }
    },

    "command.execute.before": async (input, output) => {
      const commandName = typeof input?.command === "string" ? input.command.replace(/^\/+/, "") : "";
      if (commandName !== "p" && commandName !== "prompt-manager:p") {
        return;
      }
      const args = typeof input.arguments === "string" ? input.arguments.trim() : "";
      const rawCommand = args ? `/p ${args}` : "/p";
      const result = executePromptCommand(rawCommand, resolveStorePath());
      if (!result) {
        return;
      }
      const replacement = replacementForResult(result);
      output.parts = replaceTextInParts(output.parts, replacement);
      markHandled(input.sessionID, replacement);
    },

    "chat.message": async (input, output) => {
      if (!output || !Array.isArray(output.parts)) {
        return;
      }
      const text = extractTextFromParts(output.parts);
      if (wasJustHandled(input?.sessionID, text)) {
        return;
      }
      const result = executePromptCommand(text, resolveStorePath());
      if (!result) {
        return;
      }
      output.parts = replaceTextInParts(output.parts, replacementForResult(result));
    },
  };
};

/**
 * OpenCode v1 function-style plugin entrypoint.
 */
export const PromptManagerPlugin = async (ctx) => {
  return await createPromptManagerHooks(ctx);
};

/**
 * OpenCode dual-compatibility plugin definition supporting both V1 and V2.
 *
 * - V2 loader reads `id` and `setup(ctx)` from Plugin.define.
 *   setup() registers the /p command, MCP server, and prompt hook via ctx.
 * - V1 loader calls `server(ctx)` and uses the returned hook object.
 *
 * Keep each implementation on its own API; the spread of Plugin.define(...)
 * lets V2 type-check the definition separately from server().
 */
export const plugin = {
  // --- V2 Loader ---
  ...Plugin.define({
    id: "@americanumberoneaokgoodtimes/p-plugin",
    name: "prompt-manager",
    description: "Prompt Manager plugin for OpenCode (/p)",
    setup: setupV2,
  }),

  // --- V1 Loader ---
  async server(ctx) {
    return await createPromptManagerHooks(ctx);
  },
};

export default plugin;
