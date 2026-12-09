# clean-ui

A Claude Code skill for building and reviewing web UI that's **clean, intuitive and consistently themed** (light and dark mode from design tokens, a clear type hierarchy), not flashy. It runs five third-party skills in a fixed order, each for one job.

## Usage

```
/clean-ui theme                 # set up semantic tokens, light + dark mode, type scale
/clean-ui build <what>          # theme if needed, build with the guardrail on, then review
/clean-ui review <files or page> # the three-skill review only
```

## What it does

1. **Theme (`tailwind-v4`).**
   - Semantic tokens in two tiers: raw values for light and dark, mapped through `@theme inline`.
   - Colour roles modelled on the Radix 12-step scale: one neutral, one accent, plus status roles (success, danger, attention, neutral).
   - A 12–24px type scale with 16px body text and three text levels; spacing, radius and shadows.
   - Dark mode follows the system, with an optional toggle and no flash.
   - Sentence case throughout.
2. **Build with the guardrail on (`baseline-ui`).**
   - No animation, gradients or glow unless asked.
   - One primary action per view, and buttons that name the outcome.
   - Every state designed: loading, empty, error, disabled, long content.
   - Phone-first targets and layout, progressive disclosure, and text rendered as text.
3. **Review in order,** on the rendered page in both modes, at phone and desktop width:
   1. `ux-heuristics`: walk the main task, Krug and Nielsen, severity 0–4;
   2. `web-design-guidelines`: `file:line` rule checks;
   3. `accessibility`: WCAG 2.2, contrast in both modes, live regions.

   It reports one merged list, most severe first, and asks before fixing.

When the skills disagree, a table in the skill says which rule wins: sentence case, the project's stack, semantic tokens, the project's `CLAUDE.md`.

## Required skills

Install each as a plain folder in `~/.claude/skills/<name>/`. Copy the folder from GitHub; the `npx skills` installer also works, but copying runs nothing. Each copy carries a `SOURCE.md` with its origin.

| Skill | Source | Commit used | License |
| --- | --- | --- | --- |
| `tailwind-v4` | [existential-birds/beagle `skills/tailwind-v4`](https://github.com/existential-birds/beagle/tree/main/skills/tailwind-v4) | `ab52fb8` | Apache-2.0 |
| `baseline-ui` | [ibelick/skills `skills/baseline-ui`](https://github.com/ibelick/skills/tree/main/skills/baseline-ui) | `aa3806d` | MIT |
| `ux-heuristics` | [wondelai/skills `ux-heuristics`](https://github.com/wondelai/skills/tree/main/ux-heuristics) | `436074a` | MIT |
| `web-design-guidelines` | [vercel-labs/agent-skills `skills/web-design-guidelines`](https://github.com/vercel-labs/agent-skills/tree/main/skills/web-design-guidelines) | `5a37a63` | none in repo (upstream guidelines MIT) |
| `accessibility` | [addyosmani/web-quality-skills `skills/accessibility`](https://github.com/addyosmani/web-quality-skills/tree/main/skills/accessibility) | `afa8da9` | MIT |

All five are markdown only: no scripts, hooks or MCP servers. Install single skill folders, not whole repos or plugins; some of those repos also ship skills with scripts.

**Considered and left out** (Dec 9, 2026): Anthropic `frontend-design`, `impeccable`, `ui-ux-pro-max`, `interface-design`, `taste-skill` and Emil Kowalski's skills. They lean toward bold or decorative visuals, and some install hooks or scripts.

## Install this skill

```sh
git clone git@github.com:alihusseini07/clean-ui.git ~/Documents/GitHub/clean-ui
ln -s ~/Documents/GitHub/clean-ui/clean-ui ~/.claude/skills/clean-ui
```
