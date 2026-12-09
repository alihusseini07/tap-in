---
name: clean-ui
description: Build or review clean, intuitive, themed web UI (light and dark mode from design tokens, a clear type hierarchy) by running five installed skills in a fixed order. tailwind-v4 for the theme tokens, baseline-ui as the guardrail while building, then ux-heuristics, web-design-guidelines and accessibility as the review. Usability and clarity first, never flashy. Use when designing, restyling or reviewing a page or component, setting up a theme, or asked for a UI/UX pass. Usage — /clean-ui build <what> | /clean-ui review <files or page> | /clean-ui theme
argument-hint: "build <what> | review <files or page> | theme"
---

# Clean UI

Arguments: `$ARGUMENTS`

A pass that makes a UI **smooth, intuitive, clean and consistently themed**. It's not for making things "nice and flashy": no decorative motion, gradients, glows or "signature" visuals unless the user asks. When in doubt, choose the plainer option that makes the main task faster.

It runs five skills, each for one job. They must be installed in `~/.claude/skills/` (see this skill's README). If one is missing, say which and stop.

| Job | Skill | When |
| --- | --- | --- |
| Theme mechanics: tokens, light and dark mode, Tailwind v4 | `tailwind-v4` | Theme step |
| Guardrail: no slop, no flash, sane defaults | `baseline-ui` | All the time while building |
| Usability review: Krug, Nielsen, severity | `ux-heuristics` | Review, first |
| Interface rules review: `file:line` findings | `web-design-guidelines` | Review, second |
| Accessibility review: WCAG 2.2 | `accessibility` | Review, last |

To use a skill: read its `SKILL.md` (and the reference files it points to when you reach that part). Don't just name it.

## 0. Parse the arguments and read the project

- `build <what>`: steps 1 (if the theme isn't set up yet), 2, then 3 on what you built.
- `review <files or page>`: step 3 only.
- `theme`: step 1 only.
- Nothing: ask which.

Before anything else:

- Read the project's `CLAUDE.md` (and nested ones) and follow its rules: branches, commits, plan docs, tests. They win over this skill.
- Find the stack: CSS entry file, Tailwind version and how it's loaded, component library (shadcn, Radix, Base UI, none), class helpers (`cn`, CVA), routing, test setup. Don't add a library because a skill assumes it.
- Find what exists: tokens, colours, type sizes, shared components. Reuse before adding.
- If the user is directing the UI step by step, do one step, show it, and wait. Don't batch several design changes.

## 1. Theme: tokens first (`tailwind-v4`)

Read `tailwind-v4` and its `references/theming.md` and `references/dark-mode.md`. Run its setup gates first: confirm the project really is on Tailwind v4 and how it's loaded.

Build **semantic tokens** so components never carry their own light and dark values:

- **Two tiers.** Raw values on `:root`, overridden for dark mode, then mapped into Tailwind with `@theme inline` (`--color-surface: var(--surface)`). Components use `bg-surface`, `text-muted` and so on. A `dark:` class in a component is a smell; fix the token instead.
- **Dark mode:** follow the system (`prefers-color-scheme`), with an optional user toggle saved in `localStorage`. Use a `@custom-variant dark` on a class or data attribute, set before first paint so the wrong theme never flashes. Set `color-scheme: light dark` and a `theme-color` meta for each mode.
- **Colour roles.** Model them on the Radix 12-step scale: 1–2 page and subtle backgrounds, 3–5 component normal, hover and pressed, 6–8 borders, 9–10 solid fills, 11–12 low- and high-contrast text. Use one neutral (gray, or a warmer one) and **one accent**. Dark mode lifts surfaces lighter for elevation; it isn't an inversion.
  - Pairs: `background`/`foreground`, `surface` (cards), `muted`/`muted-foreground`, `accent`/`accent-foreground`, `border`, `ring`.
  - Status roles, each with a solid, a muted background, a border and a text token: `success` (done), `danger` (real failures only), `attention` (running, waiting, needs you), `neutral` (cancelled, didn't finish, notices).
  - Use OKLCH values (see `tailwind-v4`).
- **Type scale** (size / line height): 12/16, 14/20, 16/24, 18/26, 20/28, 24/30, plus 28/36 or 30/36 for a page's single most important line.
  - Body and inputs are 16px, so iOS doesn't zoom into inputs. Dense labels are 14px, meta text (times, counts) 12px with `tabular-nums`.
  - Weights: 400 and 500; 600 only for headings.
  - Make three text levels from size, weight and colour (foreground, muted, subtle), not from more sizes.
  - A mono stack for code, paths and commands.
- **Spacing:** 4, 8, 12, 16, 24, 32, 48, 64. **Radius:** one small and one large. **Shadows:** Tailwind's default scale, sparingly; prefer borders and surface steps.
- **Sentence case** for every heading, label and button.

Document the tokens where the project keeps such things (a comment block in the CSS, or a short doc), so a later pass can restyle by changing token values only.

## 2. Build with the guardrail on (`baseline-ui`)

Read `baseline-ui` and apply its constraints to everything you write in this pass. Two exceptions:

- **Ignore its Stack section** (`motion/react`, `tw-animate-css`, `cn`) unless the project already uses those.
- **Use the project's tokens** where it says "Tailwind defaults".

Then, on every screen:

- **One primary action per view,** visually obvious: one filled button, everything else quieter.
- **Buttons name the outcome** ("Send answer", "Allow `npm publish`"), never Yes/No or OK.
- **Every state is designed,** not just the happy path:
  - loading (specific text, never a bare "Loading…"), empty (one clear next action), error (next to where it happened, saying how to fix it), disabled (and why), done;
  - very long and very short content, and many items.
- **Status is never colour alone.** Pair it with an icon or a word.
- **Phone first:**
  - targets at least 44px with space between them; primary actions within thumb reach;
  - `h-dvh` and safe-area insets for anything fixed;
  - no sideways scrolling: `min-w-0`, `break-words`, wrapping for paths and code.
- **Progressive disclosure:** show what the task needs, fold the rest (details, evidence, logs) behind a clear disclosure, and open errors by default.
- **Motion** only to show cause and effect or a state change, 200ms or less, honouring `prefers-reduced-motion`. Otherwise none.
- **Render user and model text as text,** never HTML.
- Keep the change scoped: restyle through tokens and shared components rather than one-off classes.

## 3. Review, in this order

Check the result **rendered**, not only the code: light and dark, at phone width (390 × 844) and desktop width, with realistic fake data, including long and empty cases. Take screenshots. If the browser window can't shrink to phone width, load the page in a 390 × 844 same-origin iframe and confirm `scrollWidth` equals the frame width.

1. **`ux-heuristics`.** Read its `SKILL.md`; use `references/audit-template.md` for a full pass.
   - Walk each page's primary task end to end (e.g. understand → decide → see it confirmed), and run its Quick Diagnostic and the Trunk Test.
   - Rate each issue 0–4 for severity.
2. **`web-design-guidelines`.** Read `references/command.md` and check the changed files. Output terse `file:line` findings.
3. **`accessibility`.** Check:
   - names and roles; keyboard and focus-visible;
   - target size; contrast **in both modes**; reduced motion;
   - `aria-live` for content that updates on its own.

   Run Lighthouse or axe if available; otherwise do the manual checks it lists.

**Report one combined list, most severe first.** For each finding give:
- where it is (`file:line` or the screen);
- which skill raised it;
- why it matters, in one line;
- the fix.

Merge duplicates the skills raise. Then **ask before fixing,** unless the user said to fix as you go. After fixing, re-check the affected screens in both modes.

## When the skills disagree

| Conflict | What wins |
| --- | --- |
| `web-design-guidelines` asks for Title Case | Sentence case (this skill), unless the project says otherwise |
| `baseline-ui`'s Stack section (`motion/react`, `tw-animate-css`, `cn`) | The project's existing stack; don't add libraries for it |
| `baseline-ui`'s "use Tailwind defaults" | The project's semantic tokens, once step 1 exists |
| `tailwind-v4` examples like `bg-white dark:bg-slate-900` | Semantic tokens; no per-component dark classes |
| `accessibility`'s Lighthouse-first workflow | Use it if the tools exist; otherwise its manual checklist |
| Any skill nudging toward decoration or "delight" | Clarity and the main task's speed |
| A skill's advice vs the project's `CLAUDE.md` | The project's `CLAUDE.md` |

## What not to do

- Don't install UI libraries, fonts or icon packs without asking. Inline SVG icons are fine.
- Don't restyle unrelated pages "while you're there". Note them instead.
- Don't fix review findings before the user has seen the list, unless told to.
- Don't use real names, keys or client data in demo content or screenshots.
