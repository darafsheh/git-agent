---
description: Use when creating, modifying, or reviewing eve agent skills for this repository.
---

Before creating or changing a skill, inspect `node_modules/eve/docs/skills.mdx`
for the current eve skill rules.

Author skills as repository changes under `agent/skills/`.

Prefer a packaged skill when the skill may need references, scripts, or assets:

```text
agent/skills/<skill-name>/SKILL.md
```

Packaged skills must include `description` frontmatter. Write the description as
the task that should trigger loading the skill, not as a label.

Use flat markdown files such as `agent/skills/<skill-name>.md` only for very
small skills that need no sibling files.

Use TypeScript `defineSkill` only when markdown is not enough. Do not add typed
runtime behavior to a skill; add an eve tool instead.

When publishing a skill to GitHub, provide complete file contents to
`publish_repo_change`. After the PR is created, always include the PR number and
URL in the final response.
