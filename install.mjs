#!/usr/bin/env node
/**
 * Prompt Manager Plugin — Interactive Installer
 *
 * Installs the /p prompt manager to:
 *   • Claude Code   (full: hook + MCP server + skill)
 *   • OpenCode 2    (full: /p command + MCP server)
 *   • OpenCode 1    (full: v1 plugin hook + MCP server)
 *   • Antigravity   (full: hook + MCP server + skill)
 *   • Cursor        (MCP server only)
 *   • Windsurf      (MCP server only)
 *   • Roo / Cline   (MCP server only)
 *
 * Requires Node.js >= 18. No npm install needed.
 *
 * Usage:
 *   node install.mjs
 *   node install.mjs --yes              (non-interactive, install all detected)
 *   node install.mjs --scope project    (Claude Code: project scope instead of user)
 *   node install.mjs --dry-run          (print what would happen without doing it)
 */

import { execSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIR = __dirname;
const PLUGIN_NAME = "prompt-manager";
const MCP_SERVER_PATH = path.join(PLUGIN_DIR, "scripts", "mcp-server.mjs");

const IS_WIN = process.platform === "win32";
const HOME = os.homedir();

const args = process.argv.slice(2);
const OPT_YES = args.includes("--yes") || args.includes("-y");
const OPT_DRY_RUN = args.includes("--dry-run");
const OPT_SCOPE = (() => {
  const i = args.findIndex((a) => a === "--scope");
  return i !== -1 && args[i + 1] ? args[i + 1] : "user";
})();

// ---------------------------------------------------------------------------
// Terminal helpers
// ---------------------------------------------------------------------------

const C = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  cyan: "\x1b[36m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  gray: "\x1b[90m",
};

function colorize(text, ...codes) {
  if (!process.stdout.isTTY) return text;
  return codes.join("") + text + C.reset;
}

function print(msg = "") {
  process.stdout.write(msg + "\n");
}

function printHeader() {
  print();
  print(colorize("  ╔═══════════════════════════════════════════════════╗", C.cyan, C.bold));
  print(colorize("  ║   Prompt Manager Plugin — Installer               ║", C.cyan, C.bold));
  print(colorize("  ║   /p <id>  ·  /p e <id> <text>  ·  /p d <id>     ║", C.cyan));
  print(colorize("  ╚═══════════════════════════════════════════════════╝", C.cyan, C.bold));
  print();
  if (OPT_DRY_RUN) {
    print(colorize("  ── DRY RUN: no files will be written ──", C.yellow, C.bold));
    print();
  }
}

function ok(msg) {
  print(`  ${colorize("✓", C.green, C.bold)} ${msg}`);
}

function warn(msg) {
  print(`  ${colorize("!", C.yellow, C.bold)} ${msg}`);
}

function fail(msg) {
  print(`  ${colorize("✗", C.red, C.bold)} ${msg}`);
}

function info(msg) {
  print(`  ${colorize("·", C.blue)} ${msg}`);
}

function heading(msg) {
  print();
  print(colorize(`  ${msg}`, C.bold));
  print(colorize(`  ${"─".repeat(msg.length)}`, C.dim));
}

// ---------------------------------------------------------------------------
// Prompt helper
// ---------------------------------------------------------------------------

function ask(question, defaultYes = true) {
  if (OPT_YES) return Promise.resolve(true);
  const hint = defaultYes ? "[Y/n]" : "[y/N]";
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(`\n  ${question} ${colorize(hint, C.dim)} `, (answer) => {
      rl.close();
      const a = answer.trim().toLowerCase();
      resolve(a === "" ? defaultYes : a === "y" || a === "yes");
    });
  });
}

// ---------------------------------------------------------------------------
// Shell helpers
// ---------------------------------------------------------------------------

function which(cmd) {
  try {
    const result = spawnSync(IS_WIN ? "where" : "which", [cmd], { encoding: "utf8", stdio: "pipe" });
    if (result.status === 0 && result.stdout.trim()) {
      return result.stdout.trim().split("\n")[0].trim();
    }
  } catch {
    // ignore
  }
  return null;
}

function run(cmd, opts = {}) {
  if (OPT_DRY_RUN) {
    info(colorize(`[dry-run] ${cmd}`, C.gray));
    return { status: 0, stdout: "", stderr: "" };
  }
  try {
    const out = execSync(cmd, { encoding: "utf8", stdio: "pipe", ...opts });
    return { status: 0, stdout: out || "", stderr: "" };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: err.stdout || "",
      stderr: err.stderr || err.message || String(err),
    };
  }
}

function getVersion(cmd) {
  const r = run(`${cmd} --version`);
  if (r.status === 0) {
    return (r.stdout + r.stderr).trim().replace(/^v/, "");
  }
  return null;
}

// ---------------------------------------------------------------------------
// JSON/JSONC helpers
// ---------------------------------------------------------------------------

function readJson(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    // Strip single-line and block comments for JSONC.
    const stripped = raw
      .replace(/\/\/[^\n]*/g, "")
      .replace(/\/\*[\s\S]*?\*\//g, "");
    return JSON.parse(stripped);
  } catch {
    return null;
  }
}

function writeJson(filePath, data) {
  if (OPT_DRY_RUN) {
    info(colorize(`[dry-run] write ${filePath}`, C.gray));
    info(colorize(JSON.stringify(data, null, 2).split("\n").slice(0, 8).join("\n") + "...", C.gray));
    return;
  }
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

function backupFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const backup = filePath + ".bak." + Date.now();
  if (!OPT_DRY_RUN) {
    fs.copyFileSync(filePath, backup);
  }
  info(`Backed up ${path.basename(filePath)} → ${path.basename(backup)}`);
}

// ---------------------------------------------------------------------------
// Platform detection
// ---------------------------------------------------------------------------

function detectClaudeCode() {
  const bin = which("claude");
  if (!bin) return null;
  const ver = getVersion("claude");
  return { bin, version: ver || "unknown", name: "Claude Code" };
}

function detectOpenCode() {
  // Try opencode2 first (v2 installed alongside v1)
  const bin2 = which("opencode2");
  if (bin2) {
    const ver = getVersion("opencode2");
    return { bin: "opencode2", version: ver || "2.x", major: 2, name: "OpenCode 2" };
  }
  // Try opencode
  const bin1 = which("opencode");
  if (!bin1) return null;
  const ver = getVersion("opencode");
  if (!ver) return { bin: "opencode", version: "unknown", major: 1, name: "OpenCode" };
  const major = parseInt(ver.split(".")[0], 10);
  if (major >= 2) {
    return { bin: "opencode", version: ver, major: 2, name: "OpenCode 2" };
  }
  return { bin: "opencode", version: ver, major: 1, name: "OpenCode 1" };
}

function detectAntigravity() {
  const bin = which("agy");
  if (!bin) return null;
  const ver = getVersion("agy");
  return { bin, version: ver || "unknown", name: "Antigravity" };
}

function detectCursor() {
  // Cursor doesn't have a CLI, but check for config file location
  const locations = [
    IS_WIN
      ? path.join(process.env.APPDATA || "", "Cursor", "User", "globalStorage")
      : path.join(HOME, ".config", "Cursor", "User", "globalStorage"),
    path.join(HOME, ".cursor"),
    path.join(process.cwd(), ".cursor"),
  ];
  for (const loc of locations) {
    if (fs.existsSync(loc)) {
      return { configDir: loc, name: "Cursor", mcpOnly: true };
    }
  }
  return null;
}

function detectWindsurf() {
  const locations = [
    IS_WIN
      ? path.join(process.env.APPDATA || "", "Windsurf")
      : path.join(HOME, ".windsurf"),
    path.join(HOME, ".config", "windsurf"),
    path.join(process.cwd(), ".windsurf"),
  ];
  for (const loc of locations) {
    if (fs.existsSync(loc)) {
      return { configDir: loc, name: "Windsurf", mcpOnly: true };
    }
  }
  return null;
}

function detectRooOrCline() {
  // VS Code extension storage paths
  const extPaths = [
    path.join(HOME, ".vscode", "extensions"),
    IS_WIN
      ? path.join(process.env.APPDATA || "", "Code", "User", "globalStorage")
      : path.join(HOME, ".config", "Code", "User", "globalStorage"),
  ];
  for (const p of extPaths) {
    if (fs.existsSync(p)) {
      const dirs = fs.readdirSync(p).catch?.() ?? (fs.existsSync(p) ? fs.readdirSync(p) : []);
      const hasRoo = dirs.some((d) => d.startsWith("rooveterinaryinc.roo-cline"));
      const hasCline = dirs.some((d) => d.startsWith("saoudrizwan.claude-dev"));
      if (hasRoo || hasCline) {
        return {
          name: hasRoo ? "Roo Cline" : "Cline",
          mcpConfigDir: IS_WIN
            ? path.join(process.env.APPDATA || "", "Code", "User", "globalStorage",
                hasRoo ? "rooveterinaryinc.roo-cline" : "saoudrizwan.claude-dev")
            : path.join(HOME, ".config", "Code", "User", "globalStorage",
                hasRoo ? "rooveterinaryinc.roo-cline" : "saoudrizwan.claude-dev"),
          mcpOnly: true,
        };
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Installer: Claude Code
// ---------------------------------------------------------------------------

async function installClaudeCode(platform) {
  heading(`Installing to ${platform.name} ${colorize(platform.version, C.dim)}`);

  // Try the CLI plugin install first (Claude Code v2.1+ with marketplace support)
  const useCLI = await ask(
    `Use \`claude plugin install\` command? (Recommended. Falls back to manual if CLI too old.)`,
    true,
  );

  if (useCLI) {
    const pluginPath = OPT_DRY_RUN ? PLUGIN_DIR : PLUGIN_DIR;
    const pluginArg = IS_WIN
      ? pluginPath.replace(/\\/g, "/")
      : pluginPath;
    const scopeFlag = OPT_SCOPE === "project" ? "--scope project" : OPT_SCOPE === "local" ? "--scope local" : "";
    const cmd = `claude plugin install "${pluginArg}" ${scopeFlag}`.trim();
    info(`Running: ${colorize(cmd, C.dim)}`);
    const result = run(cmd);
    if (result.status === 0) {
      ok(`Claude Code plugin installed (scope: ${OPT_SCOPE})`);
      info("Run /plugin in a session to confirm, or: claude plugin list");
      return true;
    }
    warn(`CLI install failed: ${result.stderr.trim() || result.stdout.trim()}`);
    warn("Falling back to manual settings.json install...");
  }

  // Manual fallback: edit settings.json
  return installClaudeCodeManual();
}

async function installClaudeCodeManual() {
  const settingsPath =
    OPT_SCOPE === "project"
      ? path.join(process.cwd(), ".claude", "settings.json")
      : path.join(HOME, ".claude", "settings.json");

  info(`Editing: ${settingsPath}`);
  backupFile(settingsPath);

  const settings = readJson(settingsPath) || {};
  settings.hooks = settings.hooks || {};
  settings.hooks.UserPromptSubmit = settings.hooks.UserPromptSubmit || [];

  const hookCmd = IS_WIN
    ? `node "${MCP_SERVER_PATH.replace(/\\/g, "\\\\")}/../claude-hook.mjs"`
    : `node "${path.join(PLUGIN_DIR, "scripts", "claude-hook.mjs")}"`;

  const hookEntry = {
    matcher: "",
    hooks: [{ type: "command", command: hookCmd, timeout: 10 }],
  };

  // Check if already registered
  const alreadyHooked = settings.hooks.UserPromptSubmit.some(
    (group) =>
      Array.isArray(group.hooks) &&
      group.hooks.some((h) => typeof h.command === "string" && h.command.includes("claude-hook")),
  );

  if (!alreadyHooked) {
    settings.hooks.UserPromptSubmit.push(hookEntry);
  } else {
    info("UserPromptSubmit hook already present, skipping.");
  }

  // MCP server
  settings.mcpServers = settings.mcpServers || {};
  if (!settings.mcpServers[PLUGIN_NAME]) {
    settings.mcpServers[PLUGIN_NAME] = {
      command: "node",
      args: [path.join(PLUGIN_DIR, "scripts", "mcp-server.mjs")],
    };
  } else {
    info("MCP server 'prompt-manager' already present in settings, skipping.");
  }

  writeJson(settingsPath, settings);
  ok(`Updated ${settingsPath}`);
  ok(`Hook and MCP server registered`);

  // Also copy skills
  const skillsDst = path.join(
    OPT_SCOPE === "project" ? process.cwd() : HOME,
    ".claude",
    "skills",
    "p",
  );
  const skillsSrc = path.join(PLUGIN_DIR, "skills", "p", "SKILL.md");
  if (fs.existsSync(skillsSrc) && !fs.existsSync(path.join(skillsDst, "SKILL.md"))) {
    if (!OPT_DRY_RUN) {
      fs.mkdirSync(skillsDst, { recursive: true });
      fs.copyFileSync(skillsSrc, path.join(skillsDst, "SKILL.md"));
    }
    ok(`Skill /p installed to ${skillsDst}`);
  }

  info("Restart Claude Code or run /reload-plugins to apply changes.");
  return true;
}

// ---------------------------------------------------------------------------
// Installer: OpenCode 2
// ---------------------------------------------------------------------------

async function installOpenCode2(platform) {
  heading(`Installing to ${platform.name} ${colorize(platform.version, C.dim)}`);

  // Try CLI plugin add
  const useCLI = await ask(`Use \`${platform.bin} plugin add\` command? (Recommended.)`, true);

  if (useCLI) {
    const pluginPath = IS_WIN
      ? `file:///${PLUGIN_DIR.replace(/\\/g, "/")}`
      : `file://${PLUGIN_DIR}`;
    const cmd = `${platform.bin} plugin add "${pluginPath}"`;
    info(`Running: ${colorize(cmd, C.dim)}`);
    const result = run(cmd);
    if (result.status === 0) {
      ok(`OpenCode 2 plugin added`);
      info("Run: opencode plugin list  — to confirm");
      return true;
    }
    warn(`CLI add failed: ${result.stderr.trim() || result.stdout.trim()}`);
    warn("Falling back to manual opencode.jsonc edit...");
  }

  // Manual fallback: edit opencode.jsonc
  const configCandidates = [
    path.join(HOME, ".config", "opencode", "opencode.jsonc"),
    path.join(HOME, ".config", "opencode", "opencode.json"),
  ];
  let configPath = configCandidates.find((p) => fs.existsSync(p));
  if (!configPath) {
    configPath = configCandidates[0];
    info(`Creating ${configPath}`);
  } else {
    info(`Editing: ${configPath}`);
    backupFile(configPath);
  }

  const config = readJson(configPath) || { $schema: "https://opencode.ai/config.json" };

  // OpenCode 2 uses "plugins" (plural); v1 used "plugin" (singular)
  config.plugins = config.plugins || [];

  const fileUrl = IS_WIN
    ? `file:///${PLUGIN_DIR.replace(/\\/g, "/")}`
    : `file://${PLUGIN_DIR}`;

  if (!config.plugins.includes(fileUrl)) {
    config.plugins.push(fileUrl);
  } else {
    info("Plugin path already in opencode config, skipping.");
  }

  writeJson(configPath, config);
  ok(`Updated ${configPath}`);
  ok(`Plugin registered — use /p in OpenCode to verify`);
  return true;
}

// ---------------------------------------------------------------------------
// Installer: OpenCode 1
// ---------------------------------------------------------------------------

async function installOpenCode1(platform) {
  heading(`Installing to ${platform.name} (v1) ${colorize(platform.version, C.dim)}`);

  const configCandidates = [
    path.join(HOME, ".config", "opencode", "opencode.json"),
    path.join(HOME, ".opencode.json"),
    path.join(process.cwd(), "opencode.json"),
  ];
  let configPath = configCandidates.find((p) => fs.existsSync(p));
  if (!configPath) {
    configPath = configCandidates[0];
    info(`Creating ${configPath}`);
  } else {
    info(`Editing: ${configPath}`);
    backupFile(configPath);
  }

  const config = readJson(configPath) || { $schema: "https://opencode.ai/config.json" };

  // OpenCode 1 uses singular "plugin" key
  config.plugin = config.plugin || [];
  if (!Array.isArray(config.plugin)) {
    config.plugin = [config.plugin];
  }

  const fileUrl = IS_WIN
    ? `file:///${path.join(PLUGIN_DIR, "opencode", "plugin.js").replace(/\\/g, "/")}`
    : `file://${path.join(PLUGIN_DIR, "opencode", "plugin.js")}`;

  if (!config.plugin.includes(fileUrl)) {
    config.plugin.push(fileUrl);
  } else {
    info("Plugin already in opencode config, skipping.");
  }

  writeJson(configPath, config);
  ok(`Updated ${configPath}`);
  ok(`Plugin registered — use /p in OpenCode to verify`);
  return true;
}

// ---------------------------------------------------------------------------
// Installer: Antigravity
// ---------------------------------------------------------------------------

async function installAntigravity(platform) {
  heading(`Installing to ${platform.name} ${colorize(platform.version, C.dim)}`);

  const useCLI = await ask(`Use \`agy plugin install\` command? (Recommended.)`, true);

  if (useCLI) {
    const cmd = `agy plugin install "${PLUGIN_DIR}"`;
    info(`Running: ${colorize(cmd, C.dim)}`);
    const result = run(cmd);
    if (result.status === 0) {
      ok(`Antigravity plugin installed`);
      info("Run: agy plugin list  — to confirm");
      info("In a session run: /skills reload  — to load /p");
      return true;
    }
    warn(`CLI install failed: ${result.stderr.trim() || result.stdout.trim()}`);
    warn("Falling back to symlink install...");
  }

  // Fallback: copy/symlink to .agents/plugins/prompt-manager
  const agentsDir = path.join(process.cwd(), ".agents", "plugins", PLUGIN_NAME);
  if (!fs.existsSync(agentsDir)) {
    if (!OPT_DRY_RUN) {
      fs.mkdirSync(agentsDir, { recursive: true });
      // Create a minimal plugin.json that points back to the real directory
      const proxyManifest = {
        $schema: "https://antigravity.google/schemas/v1/plugin.json",
        name: PLUGIN_NAME,
        displayName: "Prompt Manager",
        version: "1.0.0",
        description: "Prompt Manager (/p) — installed by p-plugin installer",
        pluginRoot: PLUGIN_DIR,
      };
      fs.writeFileSync(path.join(agentsDir, "plugin.json"), JSON.stringify(proxyManifest, null, 2));
    }
    ok(`Created workspace plugin directory: ${agentsDir}`);
  } else {
    info("Workspace plugin directory already exists, skipping.");
  }

  warn("Manual step required: run  agy plugin enable prompt-manager  to activate.");
  return true;
}

// ---------------------------------------------------------------------------
// Installer: MCP-only (Cursor, Windsurf, Roo/Cline)
// ---------------------------------------------------------------------------

async function installMcpOnly(platform) {
  heading(`Installing MCP server to ${platform.name}`);
  info("This platform supports MCP servers but not pre-submit hooks.");
  info("You can manage prompts conversationally, but /p won't intercept messages.");
  print();

  const mcpEntry = {
    command: "node",
    args: [IS_WIN ? MCP_SERVER_PATH.replace(/\\/g, "\\\\") : MCP_SERVER_PATH],
  };

  // Cursor: ~/.cursor/mcp.json or .cursor/mcp.json
  if (platform.name === "Cursor") {
    const mcpPaths = [
      path.join(HOME, ".cursor", "mcp.json"),
      path.join(process.cwd(), ".cursor", "mcp.json"),
    ];
    const target = await ask("Install to project (.cursor/mcp.json)?", false)
      ? mcpPaths[1]
      : mcpPaths[0];
    backupFile(target);
    const existing = readJson(target) || { mcpServers: {} };
    existing.mcpServers = existing.mcpServers || {};
    existing.mcpServers[PLUGIN_NAME] = mcpEntry;
    writeJson(target, existing);
    ok(`MCP server registered in ${target}`);
    return true;
  }

  // Windsurf: ~/.windsurf/mcp.json or .windsurf/mcp.json
  if (platform.name === "Windsurf") {
    const mcpPaths = [
      path.join(HOME, ".windsurf", "mcp.json"),
      path.join(process.cwd(), ".windsurf", "mcp.json"),
    ];
    const target = await ask("Install to project (.windsurf/mcp.json)?", false)
      ? mcpPaths[1]
      : mcpPaths[0];
    backupFile(target);
    const existing = readJson(target) || { mcpServers: {} };
    existing.mcpServers = existing.mcpServers || {};
    existing.mcpServers[PLUGIN_NAME] = mcpEntry;
    writeJson(target, existing);
    ok(`MCP server registered in ${target}`);
    return true;
  }

  // Roo / Cline: VS Code extension globalStorage
  if (platform.mcpConfigDir) {
    const target = path.join(platform.mcpConfigDir, "settings", "cline_mcp_settings.json");
    if (!fs.existsSync(path.dirname(target))) {
      info(`Config dir not found: ${path.dirname(target)}`);
      info(`Add manually to ${platform.name}'s MCP config:`);
      print(colorize(`    "prompt-manager": ${JSON.stringify(mcpEntry, null, 4)}`, C.dim));
      return false;
    }
    backupFile(target);
    const existing = readJson(target) || { mcpServers: {} };
    existing.mcpServers = existing.mcpServers || {};
    existing.mcpServers[PLUGIN_NAME] = mcpEntry;
    writeJson(target, existing);
    ok(`MCP server registered in ${target}`);
    return true;
  }

  // Generic fallback
  print();
  info("Add this entry to your MCP config file:");
  print(colorize(`    "${PLUGIN_NAME}": ${JSON.stringify(mcpEntry, null, 4)}`, C.dim));
  return false;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  // Node version check
  const nodeMajor = parseInt(process.versions.node.split(".")[0], 10);
  if (nodeMajor < 18) {
    fail(`Node.js >= 18 is required. You have ${process.versions.node}.`);
    process.exit(1);
  }

  printHeader();

  // Detect platforms
  print(colorize("  Detecting installed platforms...", C.dim));
  print();

  const claudeCode = detectClaudeCode();
  const openCode = detectOpenCode();
  const antigravity = detectAntigravity();
  const cursor = detectCursor();
  const windsurf = detectWindsurf();
  const rooCline = detectRooOrCline();

  const detected = [
    claudeCode && { type: "claude-code", ...claudeCode },
    openCode && { type: "opencode", ...openCode },
    antigravity && { type: "antigravity", ...antigravity },
    cursor && { type: "cursor", ...cursor },
    windsurf && { type: "windsurf", ...windsurf },
    rooCline && { type: "roo-cline", ...rooCline },
  ].filter(Boolean);

  if (detected.length === 0) {
    warn("No supported platforms detected on this machine.");
    print();
    info("Supported platforms: Claude Code, OpenCode, Antigravity, Cursor, Windsurf, Roo/Cline");
    info(`Make sure the CLI is on your PATH. Plugin is at: ${PLUGIN_DIR}`);
    print();
    info("Manual Claude Code install:");
    info("  Add to ~/.claude/settings.json under hooks.UserPromptSubmit");
    info(`  Hook command: node "${path.join(PLUGIN_DIR, "scripts", "claude-hook.mjs")}"`);
    info("  MCP server: node " + path.join(PLUGIN_DIR, "scripts", "mcp-server.mjs"));
    print();
    process.exit(0);
  }

  // Print detected
  heading("Detected platforms");
  for (const p of detected) {
    const badge = p.mcpOnly
      ? colorize("[MCP only]", C.yellow)
      : colorize("[full]", C.green);
    const ver = p.version ? colorize(`v${p.version}`, C.dim) : "";
    ok(`${p.name} ${ver} ${badge}`);
  }

  // Also list undetected
  const allPlatforms = ["Claude Code (claude)", "OpenCode (opencode / opencode2)", "Antigravity (agy)"];
  const detectedNames = detected.map((p) => p.name.toLowerCase());
  const missed = allPlatforms.filter(
    (p) => !detectedNames.some((d) => p.toLowerCase().includes(d)),
  );
  if (missed.length) {
    print();
    for (const p of missed) {
      print(`  ${colorize("·", C.gray)} ${colorize(p + " — not found in PATH", C.gray)}`);
    }
  }

  // Collect what to install
  print();

  const toInstall = [];

  for (const platform of detected) {
    const yes = await ask(`Install to ${colorize(platform.name, C.bold)}?`, true);
    if (yes) {
      toInstall.push(platform);
    }
  }

  if (toInstall.length === 0) {
    print();
    info("Nothing to install. Exiting.");
    return;
  }

  // Run installers
  const results = [];

  for (const platform of toInstall) {
    let success = false;
    try {
      switch (platform.type) {
        case "claude-code":
          success = await installClaudeCode(platform);
          break;
        case "opencode":
          if (platform.major >= 2) {
            success = await installOpenCode2(platform);
          } else {
            success = await installOpenCode1(platform);
          }
          break;
        case "antigravity":
          success = await installAntigravity(platform);
          break;
        case "cursor":
        case "windsurf":
        case "roo-cline":
          success = await installMcpOnly(platform);
          break;
        default:
          warn(`Unknown platform type: ${platform.type}`);
      }
    } catch (err) {
      fail(`Error installing to ${platform.name}: ${err?.message || err}`);
      success = false;
    }
    results.push({ platform, success });
  }

  // Summary
  heading("Installation summary");
  for (const { platform, success } of results) {
    if (success) {
      ok(`${platform.name} — installed`);
    } else {
      fail(`${platform.name} — failed or skipped`);
    }
  }

  print();
  info("Prompt store: ~/.prompt-manager/prompts.json (shared across all tools)");
  info("Override path: set PROMPT_MANAGER_STORE_PATH env var");
  info("Quick test:    node scripts/p.mjs list");
  print();

  const anySuccess = results.some((r) => r.success);
  if (anySuccess) {
    print(colorize("  ✓ Ready! Try /p in your agent session.", C.green, C.bold));
    print(colorize("    /p e 1 \"my first saved prompt\"", C.dim));
    print(colorize("    /p 1", C.dim));
  }
  print();
}

main().catch((err) => {
  fail(`Unexpected error: ${err?.message || err}`);
  if (err?.stack) {
    process.stderr.write(err.stack + "\n");
  }
  process.exit(1);
});
