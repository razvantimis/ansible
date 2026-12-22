#!/usr/bin/env node
// Run Claude Code as one of several logged-in accounts without re-auth.
// The default ~/.claude login is DEFAULT_PROFILE; every other profile is a
// CLAUDE_CONFIG_DIR under ~/.claude-profiles/<name>. Claude Code keys the
// Keychain entry on a hash of that exact path string, so never spell it differently.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PROFILES_DIR = join(homedir(), ".claude-profiles");
const DEFAULT_CONFIG_DIR = join(homedir(), ".claude");
const DEFAULT_PROFILE = "max";
// Linked from ~/.claude so every account shares instructions, skills, settings,
// sessions and memory. Login state (.claude.json, Keychain) stays per profile.
const SHARED_ENTRIES = [
  "CLAUDE.md", "settings.json", "statusline-command.sh", "history.jsonl", "skills", "agents",
  "hooks", "plugins", "projects", "plans", "file-history", "tasks", "agent-memory",
];
// Session-scoped vars a parent Claude session sets; leaking them makes the child think
// it is nested inside that session.
const PARENT_SESSION_ENV = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_CONFIG_DIR|CLAUDE_AGENT_SDK_VERSION|CLAUDE_CODE_(ENTRYPOINT|SESSION_ID|SESSION_ATTENDED|TASK_LIST_ID|EXECPATH|MESSAGING_.*|CHILD_.*))$/;

function listProfiles(): string[] {
  const extra = existsSync(PROFILES_DIR)
    ? readdirSync(PROFILES_DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
    : [];
  return [DEFAULT_PROFILE, ...extra.filter((n) => n !== DEFAULT_PROFILE)];
}

function envFor(profile: string): NodeJS.ProcessEnv {
  if (!listProfiles().includes(profile)) {
    throw new Error(`unknown profile "${profile}". Known: ${listProfiles().join(", ")}. Create one with: claude-as setup <name>`);
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !PARENT_SESSION_ENV.test(k)));
  if (profile !== DEFAULT_PROFILE) env.CLAUDE_CONFIG_DIR = join(PROFILES_DIR, profile);
  return env;
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function brokenLinks(profile: string): string[] {
  if (profile === DEFAULT_PROFILE) return [];
  return SHARED_ENTRIES.filter((name) => !isLink(join(PROFILES_DIR, profile, name)));
}

// Idempotent: creates the profile dir, links the shared entries and seeds
// .claude.json with the user-scope MCP servers. Never touches an existing file.
function setup(profile: string): void {
  if (!/^[a-z0-9-]+$/.test(profile) || profile === DEFAULT_PROFILE) {
    throw new Error(`profile name must match [a-z0-9-]+ and not be "${DEFAULT_PROFILE}"`);
  }
  const dir = join(PROFILES_DIR, profile);
  mkdirSync(dir, { recursive: true });
  for (const name of SHARED_ENTRIES) {
    const path = join(dir, name);
    if (!existsSync(path) && !isLink(path)) symlinkSync(join(DEFAULT_CONFIG_DIR, name), path);
  }
  const config = join(dir, ".claude.json");
  if (!existsSync(config)) {
    const defaultConfig = join(homedir(), ".claude.json");
    const mcpServers = existsSync(defaultConfig) ? JSON.parse(readFileSync(defaultConfig, "utf8")).mcpServers ?? {} : {};
    writeFileSync(config, JSON.stringify({ hasCompletedOnboarding: true, mcpServers }, null, 2) + "\n");
  }
  const broken = brokenLinks(profile);
  if (broken.length) throw new Error(`${dir}: not linked to ${DEFAULT_CONFIG_DIR}: ${broken.join(", ")}`);
  console.log(`${profile}: ready at ${dir}`);
}

function status(): boolean {
  let allLoggedIn = true;
  for (const profile of listProfiles()) {
    const result = spawnSync("claude", ["auth", "status", "--json"], { env: envFor(profile), encoding: "utf8" });
    let line: string;
    try {
      const s = JSON.parse(result.stdout);
      if (!s.loggedIn) allLoggedIn = false;
      line = s.loggedIn
        ? `${s.planTier ?? s.subscriptionType} · ${s.orgName} · login until ${s.loginExpiresAt?.slice(0, 10)}`
        : `NOT LOGGED IN, run: claude-as ${profile} auth login`;
    } catch {
      allLoggedIn = false;
      line = `status failed: ${(result.stderr || result.stdout).trim()}`;
    }
    const broken = brokenLinks(profile);
    const links = broken.length ? ` · NOT SHARED (not a symlink to ~/.claude): ${broken.join(", ")}` : "";
    console.log(`${profile.padEnd(8)} ${line}${links}`);
  }
  return allLoggedIn;
}

function run(profile: string, args: string[]): void {
  const child = spawn("claude", args, { env: envFor(profile), stdio: "inherit" });
  // The terminal sends SIGINT to the whole process group; claude handles it, we must survive it.
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(sig, () => { if (sig !== "SIGINT") child.kill(sig); });
  }
  child.on("exit", (code, signal) => process.exit(code ?? (signal ? 128 : 1)));
  child.on("error", (err) => { console.error(`claude-as: failed to start claude: ${err.message}`); process.exit(127); });
}

const [cmd, ...rest] = process.argv.slice(2);
try {
  if (!cmd || cmd === "-h" || cmd === "--help") {
    console.log(`usage:
  claude-as <profile> [claude args...]   run claude as that account (e.g. claude-as ultra --resume <id> --fork-session)
  claude-as setup <profile>              create ~/.claude-profiles/<profile>, then log in with: claude-as <profile> auth login
  claude-as list                         profile names
  claude-as status                       login, plan and shared-link health per profile (exit 1 if any is logged out)
  claude-as dir <profile>                CLAUDE_CONFIG_DIR for the profile (empty for ${DEFAULT_PROFILE})
"${DEFAULT_PROFILE}" is the default ${DEFAULT_CONFIG_DIR} login`);
  } else if (cmd === "list") {
    console.log(listProfiles().join("\n"));
  } else if (cmd === "status") {
    process.exitCode = status() ? 0 : 1;
  } else if (cmd === "setup") {
    setup(rest[0] ?? "");
  } else if (cmd === "dir") {
    console.log(envFor(rest[0] ?? "").CLAUDE_CONFIG_DIR ?? "");
  } else {
    run(cmd, rest);
  }
} catch (err) {
  console.error(`claude-as: ${(err as Error).message}`);
  process.exit(2);
}
