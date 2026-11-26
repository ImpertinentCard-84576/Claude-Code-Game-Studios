---
description: "Old name of /project-settings. Prints one line, then runs /project-settings."
---

<!-- OpenCode command wrapper for .claude/skills/settings/SKILL.md -->
> **OpenCode Skill Wrapper:** Source skill `.claude/skills/settings/SKILL.md` (resolve any relative `references/*` or `CONTRACT.md` paths under `.claude/skills/settings/`). Original Claude model hint: `sonnet`.
# /settings — old name of /project-settings

Several AI tools keep `/settings` for a command of their own, so this skill is now
`/project-settings`.

1. Print this line exactly, as the first line of your reply:

   /settings is now /project-settings. Running /project-settings.

2. Run the `project-settings` skill with the Skill tool, passing these arguments unchanged
   (none, if this is empty): $ARGUMENTS

Do nothing else here: `/project-settings` does the work.
