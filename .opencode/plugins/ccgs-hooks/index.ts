import { existsSync, readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { Plugin } from "@opencode/plugin";

interface RuleEntry {
  name: string;
  matchers: RegExp[];
  body: string;
}

interface HookResult {
  code: number;
  stdout: string;
  stderr: string;
}

const GIT_BASH_WIN = "D:\\Git\\bin\\bash.exe";
const GIT_BIN_PREFIX = "D:\\Git\\bin;D:\\Git\\usr\\bin";

function resolveBash(): string {
  return existsSync(GIT_BASH_WIN) ? GIT_BASH_WIN : "bash";
}

function buildHookEnv(rootDir: string): Record<string, string | undefined> {
  const existingPath = process.env.PATH ?? process.env.Path ?? "";
  const hasGitBin = existingPath.toLowerCase().includes("d:\\git\\bin");
  const nextPath = hasGitBin ? existingPath : `${GIT_BIN_PREFIX};${existingPath}`;
  return {
    ...process.env,
    PATH: nextPath,
    Path: nextPath,
    CLAUDE_PROJECT_DIR: rootDir,
  };
}

function runHookScript(rootDir: string, relScript: string, payload: Record<string, unknown>): HookResult {
  const fullPath = path.join(rootDir, relScript);
  if (!existsSync(fullPath)) {
    return { code: 0, stdout: "", stderr: "" };
  }
  const res = spawnSync(resolveBash(), [fullPath], {
    cwd: rootDir,
    input: JSON.stringify(payload),
    encoding: "utf8",
    timeout: 15_000,
    env: buildHookEnv(rootDir),
  });
  return {
    code: res.status ?? 0,
    stdout: (res.stdout ?? "").trim(),
    stderr: (res.stderr ?? "").trim(),
  };
}

function globToRegex(glob: string): RegExp {
  const normalized = glob.replaceAll("\\", "/").replace(/^\.\//, "");
  let out = "^";
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (ch === "{") {
      const end = normalized.indexOf("}", i);
      if (end !== -1) {
        const alts = normalized
          .slice(i + 1, end)
          .split(",")
          .map((part) => part.replace(/[.+^$|()[\]\\]/g, "\\$&"));
        out += `(?:${alts.join("|")})`;
        i = end;
        continue;
      }
    }
    if (ch === "*") {
      if (normalized[i + 1] === "*") {
        if (normalized[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else {
      out += ch.replace(/[.+^$|()[\]\\]/g, "\\$&");
    }
  }
  out += "$";
  return new RegExp(out, "i");
}

function loadRules(rootDir: string): RuleEntry[] {
  const rulesDir = path.join(rootDir, ".claude", "rules");
  if (!existsSync(rulesDir)) return [];
  const entries: RuleEntry[] = [];
  for (const file of readdirSync(rulesDir).sort()) {
    if (!file.endsWith(".md")) continue;
    const raw = readFileSync(path.join(rulesDir, file), "utf8");
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
    if (!match) continue;
    const fm = match[1];
    const body = match[2].trim();
    const globs: string[] = [];
    for (const line of fm.split(/\r?\n/)) {
      const item = line.match(/^\s*-\s*["']?(.+?)["']?\s*$/);
      if (item) globs.push(item[1]);
    }
    if (globs.length === 0 || !body) continue;
    entries.push({
      name: file.replace(/\.md$/, ""),
      matchers: globs.map(globToRegex),
      body,
    });
  }
  return entries;
}

function toRepoRelative(rootDir: string, rawPath: string): string | undefined {
  if (!rawPath) return undefined;
  const resolved = path.isAbsolute(rawPath) ? rawPath : path.resolve(rootDir, rawPath);
  const rel = path.relative(rootDir, resolved).replaceAll("\\", "/");
  if (!rel || rel.startsWith("..")) return undefined;
  return rel;
}

function extractToolPaths(input: Record<string, unknown> | undefined, tool: string): string[] {
  if (!input) return [];
  if (tool === "patch" && typeof input.patchText === "string") {
    const out: string[] = [];
    for (const m of input.patchText.matchAll(/^\*\*\*\s+(?:Add|Update|Delete)\s+File:\s*(.+)$/gm)) {
      out.push(m[1].trim());
    }
    return out;
  }
  const candidate = input.path ?? input.file_path ?? input.filePath;
  return typeof candidate === "string" ? [candidate] : [];
}

function extractDenyReason(res: HookResult): string | undefined {
  if (res.code === 2) {
    return res.stderr || res.stdout || "Blocked by CCGS hook.";
  }
  if (!res.stdout.startsWith("{")) return undefined;
  try {
    const parsed = JSON.parse(res.stdout) as {
      hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string };
      systemMessage?: string;
    };
    const decision = parsed.hookSpecificOutput?.permissionDecision;
    if (decision === "deny") {
      return parsed.hookSpecificOutput?.permissionDecisionReason || parsed.systemMessage || "Blocked by CCGS hook.";
    }
  } catch {
    // Non-JSON stdout is treated as informational.
  }
  return undefined;
}

function extractHookContext(res: HookResult): string | undefined {
  if (!res.stdout) return undefined;
  if (res.stdout.startsWith("{")) {
    try {
      const parsed = JSON.parse(res.stdout) as {
        hookSpecificOutput?: { additionalContext?: string; permissionDecisionReason?: string };
        systemMessage?: string;
      };
      return (
        parsed.hookSpecificOutput?.additionalContext ||
        parsed.hookSpecificOutput?.permissionDecisionReason ||
        parsed.systemMessage
      );
    } catch {
      return res.stdout;
    }
  }
  return res.stdout;
}

export default Plugin.define({
  id: "ccgs-hooks",
  async setup(ctx) {
    const rootDir = ctx.location.directory;
    const rules = loadRules(rootDir);
    const injectedRulesBySession = new Map<string, Set<string>>();
    const initializedSessions = new Set<string>();
    const ac = new AbortController();
    const registrations: Array<{ dispose(): Promise<void> }> = [];

    const ensureRulesForPaths = async (sessionID: string, rawPaths: string[]) => {
      if (!sessionID || rules.length === 0 || rawPaths.length === 0) return;
      let seen = injectedRulesBySession.get(sessionID);
      if (!seen) {
        seen = new Set<string>();
        injectedRulesBySession.set(sessionID, seen);
      }
      for (const rawPath of rawPaths) {
        const rel = toRepoRelative(rootDir, rawPath);
        if (!rel) continue;
        for (const rule of rules) {
          if (seen.has(rule.name)) continue;
          if (rule.matchers.some((rx) => rx.test(rel))) {
            seen.add(rule.name);
            await ctx.session.instructions.entry.put({
              sessionID,
              key: `ccgs-rule/${rule.name}`,
              value: `[CCGS Rule: .claude/rules/${rule.name}.md matched ${rel}]\n${rule.body}`,
            });
          }
        }
      }
    };

    registrations.push(
      await ctx.shell.hook("create.before", (event) => {
        const curPath = event.env.PATH ?? event.env.Path ?? "";
        if (!curPath.toLowerCase().includes("d:\\git\\bin")) {
          const nextPath = `${GIT_BIN_PREFIX};${curPath}`;
          event.env.PATH = nextPath;
          event.env.Path = nextPath;
        }
        event.env.CLAUDE_PROJECT_DIR = rootDir;
        if (!event.shell || event.shell.toLowerCase().includes("system32\\bash.exe")) {
          event.shell = resolveBash();
        }
      }),
    );

    registrations.push(
      await ctx.tool.hook("execute.before", async (event) => {
        const input = (event.input ?? {}) as Record<string, unknown>;
        const paths = extractToolPaths(input, event.tool);
        if (paths.length > 0) {
          await ensureRulesForPaths(event.sessionID, paths);
        }

        if (event.tool === "read" && paths[0]) {
          const res = runHookScript(rootDir, ".claude/hooks/validate-read.sh", {
            hook_event_name: "PreToolUse",
            session_id: event.sessionID,
            tool_name: "Read",
            tool_input: {
              file_path: paths[0],
              offset: input.offset,
              limit: input.limit,
            },
            agent_type: event.agent,
          });
          const deny = extractDenyReason(res);
          if (deny) throw new Error(deny);
          return;
        }

        if ((event.tool === "write" || event.tool === "edit") && paths[0]) {
          const isWrite = event.tool === "write";
          const payload = {
            hook_event_name: "PreToolUse",
            session_id: event.sessionID,
            tool_name: isWrite ? "Write" : "Edit",
            tool_input: isWrite
              ? { file_path: paths[0], content: input.content ?? "" }
              : {
                  file_path: paths[0],
                  old_string: input.oldString ?? "",
                  new_string: input.newString ?? "",
                  replace_all: Boolean(input.replaceAll),
                },
            agent_type: event.agent,
          };
          for (const script of [".claude/hooks/validate-registry.sh", ".claude/hooks/validate-write.sh"]) {
            const res = runHookScript(rootDir, script, payload);
            const deny = extractDenyReason(res);
            if (deny) throw new Error(deny);
            const info = extractHookContext(res);
            if (info && event.sessionID) {
              await ctx.session.instructions.entry.put({
                sessionID: event.sessionID,
                key: `ccgs-hook/${path.basename(script, ".sh")}`,
                value: info,
              });
            }
          }
          return;
        }

        if (event.tool === "patch" && paths.length > 0) {
          for (const target of paths) {
            const payload = {
              hook_event_name: "PreToolUse",
              session_id: event.sessionID,
              tool_name: "Edit",
              tool_input: { file_path: target, old_string: "", new_string: "" },
              agent_type: event.agent,
            };
            for (const script of [".claude/hooks/validate-registry.sh", ".claude/hooks/validate-write.sh"]) {
              const res = runHookScript(rootDir, script, payload);
              const deny = extractDenyReason(res);
              if (deny) throw new Error(deny);
            }
          }
          return;
        }

        if (event.tool === "shell" && typeof input.command === "string") {
          const payload = {
            hook_event_name: "PreToolUse",
            session_id: event.sessionID,
            tool_name: "Bash",
            tool_input: { command: input.command },
            agent_type: event.agent,
          };
          for (const script of [".claude/hooks/validate-commit.sh", ".claude/hooks/validate-push.sh"]) {
            const res = runHookScript(rootDir, script, payload);
            const deny = extractDenyReason(res);
            if (deny) throw new Error(deny);
          }
          return;
        }

        if (event.tool === "subagent") {
          const agentType = String(input.agent ?? input.subagent ?? "unknown");
          runHookScript(rootDir, ".claude/hooks/log-agent.sh", {
            hook_event_name: "SubagentStart",
            session_id: event.sessionID,
            agent_type: agentType,
            agent_id: (event as { id?: string }).id ?? "",
          });
        }
      }),
    );

    registrations.push(
      await ctx.tool.hook("execute.after", async (event) => {
        if (event.status !== "completed") return;
        const input = (event.input ?? {}) as Record<string, unknown>;
        const paths = extractToolPaths(input, event.tool);

        if ((event.tool === "write" || event.tool === "edit" || event.tool === "patch") && paths.length > 0) {
          for (const target of paths) {
            const payload = {
              hook_event_name: "PostToolUse",
              session_id: event.sessionID,
              tool_name: event.tool === "write" ? "Write" : "Edit",
              tool_input: { file_path: target },
              agent_type: event.agent,
            };
            for (const script of [".claude/hooks/validate-assets.sh", ".claude/hooks/validate-skill-change.sh"]) {
              const res = runHookScript(rootDir, script, payload);
              const msg = extractHookContext(res) || res.stderr;
              if ((res.code === 2 || msg) && event.sessionID) {
                await ctx.session.instructions.entry.put({
                  sessionID: event.sessionID,
                  key: `ccgs-post/${path.basename(script, ".sh")}`,
                  value: msg || `PostToolUse check failed (${script})`,
                });
              }
            }
          }
          return;
        }

        if (event.tool === "subagent") {
          const agentType = String(input.agent ?? input.subagent ?? "unknown");
          const payload = {
            hook_event_name: "SubagentStop",
            session_id: event.sessionID,
            agent_type: agentType,
            agent_id: (event as { id?: string }).id ?? "",
            agent_transcript_path: "",
          };
          runHookScript(rootDir, ".claude/hooks/log-agent-stop.sh", payload);
          const check = runHookScript(rootDir, ".claude/hooks/validate-agent-artifact.sh", payload);
          const msg = extractHookContext(check) || check.stderr;
          if (msg && event.sessionID) {
            await ctx.session.instructions.entry.put({
              sessionID: event.sessionID,
              key: "ccgs-post/validate-agent-artifact",
              value: msg,
            });
          }
        }
      }),
    );

    registrations.push(
      await ctx.session.hook("compaction", (event) => {
        runHookScript(rootDir, ".claude/hooks/pre-compact.sh", {
          hook_event_name: "PreCompact",
          session_id: event.sessionID,
        });
      }),
    );

    void (async () => {
      try {
        for await (const ev of ctx.event.subscribe({
          types: ["session.created", "session.idle"],
          signal: ac.signal,
        })) {
          const data = (ev as { data?: { id?: string; sessionID?: string } }).data;
          const sessionID = data?.id ?? data?.sessionID;
          if (!sessionID) continue;

          if (ev.type === "session.created" && !initializedSessions.has(sessionID)) {
            initializedSessions.add(sessionID);
            const parts: string[] = [];
            for (const script of [".claude/hooks/session-start.sh", ".claude/hooks/detect-gaps.sh"]) {
              const res = runHookScript(rootDir, script, {
                hook_event_name: "SessionStart",
                session_id: sessionID,
              });
              const txt = extractHookContext(res);
              if (txt) parts.push(txt);
            }
            if (parts.length > 0) {
              await ctx.session.instructions.entry.put({
                sessionID,
                key: "ccgs-session-start",
                value: parts.join("\n\n"),
              });
            }
          } else if (ev.type === "session.idle") {
            runHookScript(rootDir, ".claude/hooks/session-stop.sh", {
              hook_event_name: "Stop",
              session_id: sessionID,
            });
          }
        }
      } catch {
        // Subscription aborted during plugin unload.
      }
    })();

    return async () => {
      ac.abort();
      for (const reg of registrations) {
        await reg.dispose();
      }
    };
  },
});
