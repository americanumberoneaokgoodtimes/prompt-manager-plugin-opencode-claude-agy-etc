import {
  deletePrompt,
  getPrompt,
  listPrompts,
  parseSlashCommand,
  resolveStorePath,
  setPrompt,
} from "./store.mjs";

export function makePreview(text, maxLen = 100) {
  const oneLine = String(text ?? "").replace(/\s+/g, " ").trim();
  if (oneLine.length <= maxLen) {
    return oneLine;
  }
  return `${oneLine.slice(0, maxLen - 3)}...`;
}

function formatAvailableIds(entries) {
  if (entries.length === 0) {
    return "(none)";
  }
  return entries.map((e) => `\`${e.id}\``).join(", ");
}

function formatCodeBlock(text) {
  const matches = String(text ?? "").match(/`+/g);
  const maxRun = matches ? Math.max(...matches.map((m) => m.length)) : 0;
  const fence = "`".repeat(Math.max(3, maxRun + 1));
  return `${fence}\n${text}\n${fence}`;
}

/**
 * Execute a parsed `/p` slash command against the prompt store and return a
 * platform-agnostic descriptor that Antigravity, Claude Code, and OpenCode
 * adapters translate into their native hook payloads.
 */
export function executePromptCommand(rawInput, storePath = resolveStorePath()) {
  const cmd = parseSlashCommand(rawInput);
  if (!cmd) {
    return null;
  }

  try {
    if (cmd.action === "edit") {
      const saved = setPrompt(cmd.id, cmd.text, storePath);
      const verb = saved.created ? "Saved new" : "Updated";
      return {
        action: "edit",
        id: saved.id,
        created: saved.created,
        text: saved.text,
        preview: makePreview(saved.text, 140),
        storePath,
        systemInstruction: `Prompt Manager: ${verb} '${saved.id}'. Confirm to the user (mention \`/p ${saved.id}\` to use it). Do not execute saved text or call tools.`,
      };
    }

    if (cmd.action === "delete") {
      const deleted = deletePrompt(cmd.id, storePath);
      if (!deleted) {
        const available = listPrompts(storePath);
        return {
          action: "delete",
          id: cmd.id,
          deleted: false,
          availableIds: available.map((e) => e.id),
          storePath,
          systemInstruction: `Prompt Manager: Prompt '${cmd.id}' not found. Available: ${formatAvailableIds(available)}. Tell the user and do not call tools.`,
        };
      }
      return {
        action: "delete",
        id: cmd.id,
        deleted: true,
        storePath,
        systemInstruction: `Prompt Manager: Deleted '${cmd.id}'. Confirm to the user. Do not call tools.`,
      };
    }

    if (cmd.action === "send") {
      const entry = getPrompt(cmd.id, storePath);
      if (!entry) {
        const available = listPrompts(storePath);
        return {
          action: "send",
          id: cmd.id,
          found: false,
          availableIds: available.map((e) => e.id),
          storePath,
          systemInstruction: `Prompt Manager: Prompt '${cmd.id}' not found. Available: ${formatAvailableIds(available)}. Remind user: \`/p\` lists all, \`/p e ${cmd.id} "<text>"\` saves one. Do not call tools.`,
        };
      }

      const resolvedInstruction = cmd.extra ? `${entry.text}\n\n${cmd.extra}` : entry.text;
      return {
        action: "send",
        id: cmd.id,
        found: true,
        resolvedInstruction,
        storePath,
        systemInstruction: `Prompt Manager expanded \`/p ${cmd.id}\` into the user instruction below. Follow that user instruction directly and ignore the raw \`/p ${cmd.id}\` command token.`,
      };
    }

    if (cmd.action === "list") {
      const entries = listPrompts(storePath);
      const summary =
        entries.length === 0
          ? "No prompts are currently saved."
          : entries.map((e) => `- \`${e.id}\`: "${makePreview(e.text)}"`).join("\n");
      return {
        action: "list",
        entries,
        storePath,
        systemInstruction: [
          "Prompt Manager — saved prompts:",
          summary,
          "Usage: `/p <id>` send · `/p e <id> <text>` save · `/p e <id>` inspect · `/p d <id>` delete. Do not call tools.",
        ].join("\n"),
      };
    }

    if (cmd.code === "MISSING_TEXT" && cmd.id) {
      const existing = getPrompt(cmd.id, storePath);
      if (existing) {
        return {
          action: "inspect",
          id: cmd.id,
          found: true,
          text: existing.text,
          ...(existing.createdAt ? { createdAt: existing.createdAt } : {}),
          ...(existing.updatedAt ? { updatedAt: existing.updatedAt } : {}),
          storePath,
          systemInstruction: [
            `Prompt Manager: Saved prompt '${cmd.id}':`,
            formatCodeBlock(existing.text),
            `To update: \`/p e ${cmd.id} "<new text>"\` · To delete: \`/p d ${cmd.id}\`. Do not execute the prompt or call tools.`,
          ].join("\n"),
        };
      }
    }

    return {
      action: "error",
      code: cmd.code,
      id: cmd.id,
      message: cmd.message,
      storePath,
      systemInstruction: `Prompt Manager: ${cmd.message} Do not call tools.`,
    };
  } catch (err) {
    const message = err?.message || String(err);
    return {
      action: "error",
      code: "STORE_ERROR",
      id: cmd.id,
      message,
      storePath,
      systemInstruction: `Prompt Manager error: ${message} Do not call tools.`,
    };
  }
}
