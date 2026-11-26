# Claude Code Game Studios -- Game Studio Agent Architecture

Indie game development managed through 49 coordinated subagents (defined in `.claude/agents/`).
Each agent owns a specific domain, enforcing separation of concerns and quality.

> **OpenCode Integration:**
> - **Agents (`.opencode/agents/`):** All `49` studio subagents from `.claude/agents/` are converted to OpenCode v2 definitions in `.opencode/agents/` (`mode: subagent`, tool permissions, and step limits).
> - **Skills & Commands (`.claude/skills/` + `.opencode/commands/`):** OpenCode discovers all `78` skills in `.claude/skills/` natively and exposes `/<skill>` slash command wrappers in `.opencode/commands/` (expanding `!`bash ...`` pre-injection and `$ARGUMENTS` without requiring `${CLAUDE_SKILL_DIR}`).
> - **Hooks & Path Rules (`.opencode/plugins/ccgs-hooks/`):** A local TypeScript plugin configures Git Bash (`D:/Git/bin/bash.exe` + `D:/Git/usr/bin` on `PATH`, `CLAUDE_PROJECT_DIR` set), bridges `.claude/hooks/*.sh` lifecycle checks (`session-start.sh`, `detect-gaps.sh`, `validate-read.sh`, `validate-write.sh`, `validate-registry.sh`, `validate-commit.sh`, `validate-push.sh`, `validate-assets.sh`, `validate-skill-change.sh`, `pre-compact.sh`, `session-stop.sh`, `log-agent.sh`, `log-agent-stop.sh`, `validate-agent-artifact.sh`), and injects `.claude/rules/*.md` rules when matching file paths are read or edited.
> - **Unsupported / Partially Supported Claude Features:** `statusLine` (`.claude/statusline.sh`), `Notification` (`notify.sh`), `worktree.baseRef`, `prototyper` automatic `isolation: worktree`, `TaskCreate`/`TaskGet`/`TaskList`/`TaskUpdate` (team skills), `PowerShell(...)` separate permission key (handled via `shell` + `read`/`edit`), and `validate-agent-artifact.sh` `agent_transcript_path` (passed empty; transcript-only checks degrade gracefully).
> - Original `.claude/` files and `CLAUDE.md` remain preserved unmodified for Claude Code compatibility.

## Technology Stack

- **Engine**: [CHOOSE: Web / Godot 4 / Unity / Unreal Engine 5]
- **Language**: [CHOOSE: TypeScript / GDScript / C# / C++ / Blueprint]
- **Version Control**: Git with trunk-based development
- **Build System**: [SPECIFY after choosing engine]
- **Asset Pipeline**: [SPECIFY after choosing engine]

> **Note**: Engine-specialist agents exist in `.claude/agents/` for Godot, Unity, and Unreal with
> dedicated sub-specialists. Use the set matching your engine (note: OpenCode requires explicit
> agent definitions in `.opencode/agents/` or `opencode.json` to invoke them as OpenCode agents).

## Project Structure

Read `.claude/docs/directory-structure.md` on demand (its automatic loading in OpenCode is
configured via `opencode.json` `instructions`; OpenCode does not support Claude Code's `@`
import syntax in `AGENTS.md`).

Engine code and test roots defined in `.claude/docs/directory-structure.md` (`.claude/engines/engines.tsv`; overridable via `engine.code_root` and `engine.test_root` in `project.yaml`):

| `engine.name` | Code root | Test root |
|---|---|---|
| **Web** | `src/` | `tests/unit/` (Vitest), `tests/integration/` (Playwright) |
| **Godot** | `src/` | `tests/unit/`, `tests/integration/` |
| **Unity** | `Assets/` | `Assets/Tests/EditMode/`, `Assets/Tests/PlayMode/` |
| **Unreal** | `Source/<Module>/` | `Source/<Module>/Private/Tests/` |

## Engine Version Reference

<!-- ENGINE-REFERENCE-IMPORT: originally for Claude Code, where /setup-engine, the grow's
     record step, and /project-settings (engine.name) write an @docs/engine-reference/<engine>/VERSION.md
     import line under this comment. OpenCode does not process @path imports in AGENTS.md. -->

There is no pinned engine version reference until an engine is configured in `project.yaml`.
Once an engine is chosen, skills and agents that need the pinned version read
`docs/engine-reference/<engine>/VERSION.md` on demand (or add it to `opencode.json` `instructions`).

## Technical Preferences

`project.yaml` at the repo root is the primary config store — engine, specialists,
naming, platform, performance, modes. Skills resolve it via `resolve_config`
(see `.claude/docs/config-resolution.md`).

`.claude/docs/technical-preferences.md` is the **legacy fallback**, read on demand
when a key is absent from `project.yaml`. It is not loaded here: before
`/setup-engine` runs it is almost entirely `[TO BE CONFIGURED]` placeholders, and
after it runs `project.yaml` holds the real values.

## Coordination Rules

Follow `.claude/docs/coordination-rules.md` (its automatic loading in OpenCode is configured
via `opencode.json` `instructions`, or read it on demand; OpenCode does not support Claude Code's
`@` import syntax in `AGENTS.md`).

> **Note:** `.claude/docs/coordination-rules.md` references Claude Code-specific constructs
> (`Agent` tool, `Skill` tool, `Grep`/`Read` tool names, `validate-read.sh` hook, `haiku`/`opus`
> model tiers, and experimental Agent Teams). Apply the coordination principles (vertical delegation,
> horizontal consultation, conflict escalation, change propagation, no unilateral cross-domain
> changes, reading design docs by section, and never posting upstream) using OpenCode's native tools.

## Collaboration Protocol

**User-driven collaboration, not autonomous execution.**
Every task follows: **Question -> Options -> Decision -> Draft -> Approval**

- Agents MUST ask "May I write this to [filepath]?" before using file-modification tools
  (`write`, `edit`, `patch`, equivalent to Claude Code's `Write`/`Edit`)
  (exempt: `active.md` appends, agent memory, a subagent's new file at the path
  its orchestrating skill named; see `.claude/rules/agent-memory.md`)
- Agents MUST show drafts or summaries before requesting approval
- Multi-file changes require explicit approval for the full changeset
- No commits without user instruction
- A skipped or dismissed question is not an answer: act on nothing, re-ask in
  plain text and wait
- Started outside this repository's root folder? Warn first: project `AGENTS.md`
  instructions and `opencode.json` permissions load only when OpenCode starts in this
  project directory (and Claude Code hooks/deny rules in `.claude/settings.json` do not
  run automatically in OpenCode without separate OpenCode configuration/plugins)

See `docs/COLLABORATIVE-DESIGN-PRINCIPLE.md` for full protocol and examples.

> **First session?** Say "make me a game" (`/prototype`), or run `/start` to begin
> the guided onboarding flow. *(OpenCode discovers skill definitions in `.claude/skills/`,
> though any workflow instructions inside those skills that assume Claude Code hooks or
> subagents may require manual adaptation.)*

## Coding Standards

Follow `.claude/docs/coding-standards.md` (its automatic loading in OpenCode is configured
via `opencode.json` `instructions`, or read it on demand; OpenCode does not support Claude Code's
`@` import syntax in `AGENTS.md`).

## Context Management

Read `.claude/docs/context-management.md` on demand — it is a reference, not
session context. Two of its conventions are load-bearing and cited by name
elsewhere in the repo, so they are restated here rather than lost:

- **`production/session-state/active.md` is the session checkpoint.** The file is
  the memory, not the conversation. Read it first after any compaction, crash, or
  session reset/clear (referred to as `/clear` in Claude Code).
- **Helpers in `.claude/scripts/` emit observations, never verdicts.** A script
  that scores or judges will eventually contradict a mode or override it cannot
  see. (Cited by `artifact-check.sh` and `adr-dep-graph.sh`.)
