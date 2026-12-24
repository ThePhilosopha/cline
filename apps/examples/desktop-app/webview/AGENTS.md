<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Nimble appearance conventions

**The design system lives in [`DESIGN.md`](./DESIGN.md). Read it before changing any UI.** It is the source of truth for voice and wording, the four themes and tokens, glass tiers, typography, motion, components, screen layouts, accessibility and verification. Summaries below are reminders only; extend DESIGN.md first when a new pattern is needed.

- Theme is one of `indigo | teal | violet | amber` (no light/dark switch), stored in `localStorage` key `nimble.theme.v1` and applied to `html[data-nimble-theme]` before paint by `NIMBLE_THEME_BOOTSTRAP_SCRIPT` in `app/layout.tsx`. Read/write through `contexts/nimble-theme-context.tsx` (`useNimbleTheme`), not localStorage directly.
- All theme tokens and glass utilities live in `styles/nimble.css`, scoped to `html[data-nimble-theme]` so the shared `@cline/ui` theme stays untouched. Use `.n-glass`, `.n-glass-strong`, `.n-glass-deep`, `.n-card`, `.n-pill` for new glass surfaces and `var(--n-*)` tokens; do not add per-screen palettes or gradient images.
- Screen transitions: wrap screen roots in `NimbleScreen` and report the screen key via `useReportNimbleScreen(key)` (`onboarding`, `settings`, `sessions`, `chat:<id>`, `chat:welcome`). `NimbleScreenProvider` bumps `driftNonce` so `NimbleBackdrop` drifts once, then rests (unless ambient motion is on). Do not animate blobs on in-screen state changes.
- The assistant is the particle orb (`NimbleOrb`, `components/nimble/nimble-orb.tsx`); do not reintroduce `AgentWelcomeHero` in the welcome/onboarding flow. The optional ambient background is the saved setting `nimble.backdrop.motion.v1` (`useNimbleTheme().ambient`).
- Brand marks: `NimbleMark`, `NimbleGlyph`, `NimbleLogo` from `components/nimble/nimble-logo.tsx`; SVG sources in `public/nimble/`. App icons come from `public/nimble/mark.svg` (regenerate with sharp; keep `src-tauri/assets/tray-template.png` monochrome).
- Keep user-facing copy as "Nimble" and plain professional English (see DESIGN.md glossary). Internal identifiers, env vars, `cline-cli`, the hub protocol, data dirs and API/provider ids stay "cline".
