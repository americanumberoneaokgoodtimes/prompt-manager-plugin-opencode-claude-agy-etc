# Changelog

All notable changes to this project will be documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

---

## [1.2.0] — 2026-12-04

### Fixed
- **MCP `initialize` echoed client's `protocolVersion` instead of the server's own.** Server now always responds with `"2024-11-05"`.
- **`UserPromptSubmit` hook fired on every message.** `hooks/hooks.json` and the manual installer path now set `matcher: "^/(?:prompt-manager:)?p(?:\\s|$)"` so the hook subprocess only spawns for `/p` commands.
- **Windows path double-escaping in installer.** `installMcpOnly` was calling `.replace(/\\/g, "\\\\")` before `JSON.stringify`, producing quadruple backslashes in written config files. Removed — `JSON.stringify` handles escaping correctly.
- **`readJson` corrupted URLs containing `//` in JSONC config files.** The comment-stripping regex ran unconditionally, stripping `//` inside quoted string values. Now tries `JSON.parse` first; only falls back to JSONC stripping on failure.
- **OpenCode V2 `execute` dropped the `delivery` parameter.** `ctx.session.prompt()` call now forwards `delivery` from the command invocation.
- **OpenCode V2 had no raw chat interception.** Added `ctx.session.hook("prompt", ...)` with the same dedup logic as the V1 `chat.message` hook, so `/p <id>` typed directly in chat is expanded in V2 as well. Wrapped in `try/catch` for compatibility with older V2 builds that may not expose `ctx.session.hook`.

### Changed
- `systemInstruction` strings for non-send operations (`edit`, `delete`, `list`, `inspect`, `error`) shortened significantly to reduce unnecessary token overhead. The model receives the same information in ~20 tokens instead of ~200.
- `package.json` keywords expanded with `opencode-p-plugin`, `agy-p-plugin`, `claude-p-plugin`, `prompt-template`, `hook`, `mcp-server`, `slash-command`.
- Repository URL updated to `https://github.com/americanumberoneaokgoodtimes/prompt-manager-plugin`.

### Docs
- README Troubleshooting: documented that in Claude Code `/p <id>` remains visible in the transcript (prompt is injected as system context, not a message replacement) — expected behavior, contrast with Antigravity which replaces the user message.

---

## [1.1.0] — 2026-11-30

### Fixed
- **OpenCode v2 `setup()` was silently doing nothing.** The previous implementation returned a v1-style hook object from `Plugin.define` `setup()`, which OpenCode v2 ignores entirely. The `/p` command, MCP server registration, and prompt interception were all inactive for v2 users. `setup()` now uses the v2 `ctx` API: `ctx.command.transform()` registers `/p`, `ctx.mcp.transform()` registers the MCP server. The v1 `server()` function is preserved unchanged.
- **README OpenCode config key corrected.** `opencode.json` examples now use `"plugins"` (plural) for OpenCode 2 and document `"plugin"` (singular) for OpenCode 1 only. Both keys are accepted by v2 but `"plugins"` is current.
- **OpenCode 2 binary documented.** When v1 and v2 are installed side by side, v2 ships as `opencode2`. README and installer now detect and use whichever binary is present.

### Added
- **`install.mjs` — interactive multi-platform installer.** Auto-detects Claude Code, OpenCode 2, OpenCode 1, Antigravity, Cursor, Windsurf, and Roo/Cline. For each detected platform it attempts a CLI install first, then falls back to editing config files directly. Supports `--yes` (non-interactive), `--dry-run`, and `--scope project|local|user`. Run with `node install.mjs`.
- **`npm run install-plugin`** script alias for the installer.

### Changed
- `opencode/plugin.js` v2 `setup` now calls `setupV2(ctx)` which is a standalone async function, keeping v1 and v2 code clearly separated.
- `install.mjs` added to `files` in `package.json` so it ships with the npm package.

---

## [1.0.3] — 2026-11-24

### Changed
- Renamed package to `@americanumberoneaokgoodtimes/p-plugin` with public npm access.
- Added dual OpenCode v1/v2 plugin definition using `Plugin.define` and `server` hook.
- Configured npm package metadata (`files`, `exports`, `engines`, `peerDependencies`).

---

## [1.0.0] — 2026-11-20

### Added
- Initial release: `/p <id>` sends a saved prompt, `/p e <id> <text>` saves one, `/p d <id>` deletes it.
- Antigravity `PreInvocation` hook (`scripts/p-hook.mjs`).
- Claude Code `UserPromptSubmit` hook (`scripts/claude-hook.mjs`, `hooks/hooks.json`).
- OpenCode v1 plugin (`opencode/plugin.js`) with `command.execute.before` and `chat.message` hooks.
- Stdio MCP server (`scripts/mcp-server.mjs`) with `list_prompts`, `get_prompt`, `save_prompt`, `delete_prompt` tools.
- Standalone CLI (`scripts/p.mjs`): `list`, `get`, `set`, `delete`, `path` subcommands.
- Shared prompt store at `~/.prompt-manager/prompts.json` with atomic writes and Windows lock retry.
- `skills/p/SKILL.md` for Antigravity and Claude Code skill registration.
