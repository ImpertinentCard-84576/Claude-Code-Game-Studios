---
description: "Old name of /next-step. Prints one line, then runs /next-step."
---

<!-- OpenCode command wrapper for .claude/skills/help/SKILL.md -->
> **OpenCode Skill Wrapper:** Source skill `.claude/skills/help/SKILL.md` (resolve any relative `references/*` or `CONTRACT.md` paths under `.claude/skills/help/`). Original Claude model hint: `haiku`.
# /help — old name of /next-step

Most AI tools keep `/help` for a command of their own, so this skill is now
`/next-step`.

1. Print this line exactly, as the first line of your reply:

   /help is now /next-step. Running /next-step.

2. Run the `next-step` skill with the Skill tool, passing these arguments unchanged
   (none, if this is empty): $ARGUMENTS

Do nothing else here: `/next-step` does the work.
