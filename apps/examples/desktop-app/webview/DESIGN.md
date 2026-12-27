# Nimble design system

The source of truth for Nimble's desktop interface: tokens, materials, type,
motion, components, wording and screens. Built on the approved glass look
(Indigo, Teal, Violet, Amber) and the "Nimble, always simple" voice. If a new
screen or component is not covered here, extend this file first, then build it.

Everything is scoped to `html[data-nimble-theme]` in `styles/nimble.css` so the
shared `@cline/ui` theme (used by the cloud dashboard and CLI webview) stays
untouched. Never add a fourth palette or a light/dark switch.

---

## 1. Voice and wording

Aimed at business users, writers and researchers. Coding still works, but the
interface never assumes it.

- Plain professional English. No developer vocabulary in the default flow:
  no provider, session, workspace, agent, MCP, hub, token, JSON, repo, branch.
- Button labels are verbs: Save, Allow, Try again, Stop, Choose another folder.
- Status lines are past tense and one line: "Read the lease summary · 4 seconds".
- Errors say what happened and what to do next, never codes or stack traces.
- "Nimble" is the only product name the user sees. Internal identifiers, env vars,
  `cline-cli`, the hub protocol, data dirs and API/provider ids stay "cline".

### Glossary (UI label ← current technical term)

| User-facing             | Replaces                         |
|-------------------------|----------------------------------|
| Project                 | Workspace                        |
| This computer / Cloud / Another computer | Environment (Local / Cloud / Remote) |
| Which assistant         | Provider                         |
| Conversation            | Session                          |
| Assistant               | Agent                            |
| Plan / Do               | Plan / Act                       |
| Actions                 | Tools                            |
| Skills & tools          | Customize                        |
| Extensions              | Marketplace                      |
| Added tools             | MCP servers                      |
| Request                 | Prompt                           |
| Another computer        | SSH host                         |
| Routines                | Schedules                        |
| Advanced → Diagnostics  | Debug, Remote, Hub, BYOK         |
| Shortcuts / Keyboard shortcuts | Keys, keybindings         |
| Save a problem report   | Export diagnostics               |
| About Nimble, Report a problem | About, Report an issue    |
| Built in / Added by you | Built-in and plugin, installed   |
| Allow Nimble to work in this folder | Workspace trust          |

---

## 2. Colour and themes

Four complete themes, no light/dark switch. Stored in `localStorage` key
`nimble.theme.v1`, applied pre-paint by `NIMBLE_THEME_BOOTSTRAP_SCRIPT`
(`app/layout.tsx`), accessed via `useNimbleTheme` (`contexts/nimble-theme-context.tsx`).

| Token | Indigo (default) | Teal | Violet | Amber |
|---|---|---|---|---|
| `--n-bg` | `#171a2c` | `#10262a` | `#1d1633` | `#2b1a17` |
| `--n-b1` blob 1 | `#4f5bd5` | `#2fa58a` | `#8a4fd6` | `#d97a3a` |
| `--n-b2` blob 2 | `#2c8fd0` | `#3d7fd6` | `#d24f9f` | `#c24d80` |
| `--n-b3` blob 3 | `#7a4fc9` | `#7dc04a` | `#4f6fe0` | `#e0b14a` |
| `--n-accent` | `oklch(72% 0.17 275)` | `oklch(76% 0.12 168)` | `oklch(74% 0.17 305)` | `oklch(80% 0.14 65)` |

Shared text and lines: `--n-text-1 oklch(99% 0.003 285)`, `--n-text-2 oklch(90% 0.01 285)`,
`--n-text-3 oklch(70% 0.014 285)`. Semantic: `--n-ok`, `--n-err`, `--n-ok-soft`, `--n-err-soft`.

Derived accent values are computed per theme: `--n-accent-fg` (text on accent),
`--n-accent-soft` (26–30% accent), `--n-accent-line` (50–52% accent).

**Contrast:** body text ≥ 4.5:1 and large text ≥ 3:1 against the brightest
point of the backdrop in every theme. Check over the blob edges, not the flat tint.
A single veil on the backdrop (53% of `--n-bg`) keeps this true on every screen;
screens never add their own.

---

## 3. Glass materials

Glass is decoration over a live backdrop: frost + translucency + lit edge +
depth. Use the tiers below; never nest glass over glass.

| Tier | Token / utility | Where | Fill | Blur | Notes |
|---|---|---|---|---|---|
| Chrome | `--n-glass`, `.n-glass` / `.n-glass-strong` | History drawer, top bar, floating composer | 40% / 56% | 26–50px, saturate 175–185% | Hairline border `--n-line`, inset top highlight `--n-hi` |
| Deep | `--n-glass-deep`, `.n-glass-deep` | Dialogs, overlays | 58% | 22px, saturate 170% | Reads as the darkest layer |
| Card | `.n-card` | Settings blocks, history rows, starter cards, approvals | 40% | 24px, saturate 170% | `border: 1px solid --n-line`, radius 15px, ambient float shadow |
| Pill | `.n-pill` | Context chips, location, status | 40% | inherits | radius 999px, height 25px, 11px text |

Tokens: `--n-line rgba(255,255,255,.13)`, `--n-line-strong rgba(255,255,255,.22)`,
`--n-hi rgba(255,255,255,.18)`, `--n-blur 36px`, `--n-ease cubic-bezier(.22,1,.36,1)`.

Required fallbacks (in `styles/nimble.css`):
- `@media (prefers-reduced-transparency: reduce)` — every glass surface becomes
  solid (`--n-bg` mixed with a little white or black), blur and blobs removed.
- `@supports not (backdrop-filter: blur(1px))` — same opaque fallback.
- `@media (prefers-reduced-motion: reduce)` — no drift, no ambient motion,
  screen changes become a 200ms fade, no scale or blur.

Performance: at most five glass surfaces on screen at once; never animate the
blur radius on scroll; the particle orb and the backdrop are the only always-on
decorative motion.

---

## 4. Typography

Two faces, already bundled: Inter (`@fontsource-variable/inter`) and Geist Mono
(`@fontsource-variable/geist-mono`). No new font dependencies.

| Role | Face | Size / line | Weight / tracking | Use |
|---|---|---|---|---|
| Display | Inter | 30–40px / 1.1 | 600, -0.03em | Welcome greeting, onboarding title |
| Heading | Inter | 22–26px / 1.2 | 600, -0.02em | Settings sections, empty states |
| Body / answer | Inter | 14–15px / 1.6 | 400, 0 | Chat answers, descriptions; measure ≤ 66ch |
| UI | Inter | 12.5–13px / 1.4 | 520–600 | Buttons, rows, labels |
| Eyebrow / meta | Geist Mono | 9.5–11px / 1.4 | 500, 0.08–0.14em, uppercase | Time, status, group labels, counts |
| Composer | Inter | 13.5–15px / 22px line | 400 | Input and placeholder |
| Code | Geist Mono | 13px / 20px | 400 | Only when the answer is code |

Rules: hierarchy comes from weight, size and space, not colour. No all-caps
headings. Numbers in tables and counts are tabular. Never centre body copy.

---

## 5. Space, shape, elevation

- Spacing scale (px): 2, 4, 6, 8, 10, 12, 14, 16, 20, 22, 24, 28, 32.
- Radii: 9px controls, 10–11px rows, 13–15px cards, 16px bubbles, 19px composer, 999px pills, 8px mark tile.
- Elevation: cards sit on an ambient shadow (`0 10px 24px -16px rgba(0,0,0,.5)`)
  plus the inset top highlight; the composer and dialogs float higher
  (`0 24px 54px -34px rgba(0,0,0,.75)`). No heavy drop shadows, no borders thicker than 1px.
- Layout: sidebar 212px, reading column ≤ 620px centred, top bar 46px, title bar 34px.

---

## 6. Motion

- Easing: `--n-ease cubic-bezier(.22,1,.36,1)`;
  out-easing `cubic-bezier(.4,0,1,1)`.
- Screen change (`NimbleScreen`): out 160ms (fade, lift -4px, blur 3px),
  80ms beat, in 420ms (fade, rise 10px, blur 4px), 80ms delay. Under reduced
  motion a 200ms fade only.
- Backdrop: with "Moving background" off the three blobs rest static, and on a
  screen change they drift once (3.2s) via the `driftNonce` nonce, then rest.
- Moving background: the setting "Moving background" (default on unless the OS
  asks for reduced motion; stored in `localStorage` key
  `nimble.backdrop.motion.v1`). When on, each blob wanders the whole window on a
  curved path for ever, about 14px a second on a 1280x800 window (9 to 21 at any
  moment), with no stops, no jumps and no scaling; the one-off drift is skipped.
  X and Y run separately, X taking twice as long, with fixed delays that stop
  both slowing at once. It pauses while the window is hidden
  (`html[data-nimble-hidden="true"]`).
- Hover: transform/background/shadow only (≤ 250ms), never blur.
- Every animation has a `prefers-reduced-motion` fallback, and every state
  change has a text label so motion never carries meaning alone.

---

## 7. Components

### Particle orb (`NimbleOrb`)
- Replaces the Cline bot (`AgentWelcomeHero`) on the welcome screen and onboarding.
- A sphere of ~220 small dots orbiting in 3D (CSS 3D transforms, one shared
  keyframe, per-particle `--z`, `--y`, `--r`, `--i` variables), adapted from the
  MIT-licensed "Particle Orb CSS" Pen by Nate Wiley
  (`https://codepen.io/natewiley/pen/GgONKy`). No canvas, no JS animation loop.
- Size 84px on welcome (scale for onboarding); dots ~1.6px; loop ≈20s.
- Colour comes from the active theme's accent (`--n-accent`), with a small hue
  spread; never hard-code the Pen's red.
- `state`: `resting` (slow, gentle), `working` (slightly faster, brighter),
  `static` (no animation). `data-nimble-orb-state` on the root. Text status
  always sits beside it ("Ready", "Working…"); never rely on the orb alone.
- `aria-hidden="true"`, no pointer events. Hidden-window pause via
  `html[data-nimble-hidden="true"]`. Reduced motion → static dot field.
- Licence: keep the MIT notice in the CSS comment and this file.

### Composer
- Floating glass card (`.n-glass-strong`, radius 19px, `data-nimble-composer`),
  placeholder "Or just ask…" on welcome, "Reply, or ask for a change…" in a
  thread. Attach + send on the right; send is the accent tile. Enter sends,
  Shift+Enter breaks line.
- Under the request box one quiet button reads "Assistant: <name>", or
  "<name> is not running". The model, thinking level and memory chip appear
  only after pressing it.

### Start panel (`.n-start`)
- One glass panel (radius 19px) joining the five jobs, their example requests
  and the request box. The panel owns the glass; the request box inside it has
  no fill, border or blur of its own.
- Jobs: Research, Plan, Create, Analyse, Polish. Small accent icon, name, one
  short hint. Five columns, two below 640px. Pressing one marks it
  (`aria-pressed`), changes the placeholder and offers three example requests as
  chips. An example is written into the box; nothing is sent until Start.
- With a file attached the chips offer things to do with the file instead.
- A project page uses the same panel without the jobs.
- The project picker sits in the panel's lower row: No project, each project,
  Choose a folder.

### Needs you
- One `.n-card` per waiting question or permission, oldest first, answered in
  place. Never opens the conversation unless the person asks for it.
- A question shows its choices as buttons and a field for another answer. One
  saved when Nimble closed says "Asked before Nimble closed".
- After an answer, focus moves to the next item, or to the section heading.

### Lists and project cards
- Continue, documents and files: one `.n-card` holding rows divided by hairlines
  (`.n-list`), title over one line of plain detail. Rows have no glass.
- Project card: name, goal, then whether it needs you and when it was last used.
- Documents are files Nimble made; Your files are everything else.

### Job receipt
- Shown when a job ends: files read, made, changed and deleted, and estimated
  cost only when known. Never a made-up zero. Undo changes / Bring the changes
  back sit on the receipt, and a line says why when undo is not possible.

### Conversation thread
- Single centred column ≤ 620px; user turns are quiet bubbles on the right;
  assistant answers are plain full-width text in the column (not a bubble).
- Action/progress lines are one-line past-tense pills: green dot, text, time.
  Never show raw tool JSON. Expand for details on click.
- Approvals: raised glass card (`.n-card`) with an icon tile, a plain sentence
  of what will happen and where, and Allow / Not now. Nothing changes without
  Allow. A computer command stays under "Show details" with one warning line;
  it opens by itself when it looks able to delete or move files.
- Streaming indicator: shimmering title text; stop button replaces send.

### Pills and chips
- `.n-pill`: project name, location ("This computer"), mode. Radius 999px, 26px
  tall, 11px text, 12px icon. One row max above the thread.

### Top bar and History drawer
- No permanent sidebar. One row in the title bar: "Nimble", Today (with a count
  of what needs you) and Projects at the left; History, Settings and the theme
  dots at the right. The conversation header sits between them. The open screen
  is marked with `aria-current`. Below 768px History and Settings keep only
  their icons.
- History opens the drawer (also Cmd/Ctrl+B): search, past conversations,
  Projects, Routines, Skills & tools. Closed on every launch.
- In Settings the drawer stays open, because it holds the section list.
- The drawer never repeats the top bar: no logo and no Settings button.

### Dialogs, menus, toasts
- Menus and popovers use a solid tint of the theme (`--popover`), not glass:
  they can open over white paper or bright text, where glass cannot be read.
- Dialogs: deep glass, 15px radius, 1px `--n-line`. Buttons are verbs. Destructive
  actions ask a plain question.

### Theme controls
- Four gradient-dot swatches in the top bar; wide cards in Settings → General,
  in the Appearance group above the "Moving background" switch. No box of their
  own inside that card. Under reduced motion the switch is off, disabled and
  says why.

### Lists of abilities
- Skills, plugins, added tools, actions, rules and connectors are compact rows
  in one card per group ("Built in", "Added by you"), never a box per item.
  Name and one line, switch on the right; locations, commands and identifiers
  sit under a disclosure. Search appears above about eight items. Switching a
  whole group is a quiet "Turn all off" / "Turn all on" button.

### Settings page
- `settings-blocks.tsx`: `SettingsGroup` (15px/600 `h2`, optional one line, one
  `.n-card` of rows split by hairlines) and `SettingsRow` (13px title and one
  line on the left, control on the right and wrapping when narrow; `stacked`
  puts the control below at full width).
- Page title 24px/600/-0.02em, description 14px, column 760px, left aligned.
  Cards sit straight on the backdrop: no pane behind them, no glass inside them.

---

## 8. Screen layouts

- **Today**: column ≤ 1080px, left aligned. Greeting plus one plain statement
  ("Two things need you."), the start panel, then two columns: Needs you, and
  Continue (running first, five at most). One column below 900px. On the first
  day the orb appears with an invitation to create a project and a short note on
  how files are treated.
- **Projects**: heading, Create a project, cards in three columns (two below
  900px, one below 640px).
- **Project**: back to Projects, name, goal, its waiting questions, the start
  panel, then Documents, Your files and Conversations beside What Nimble
  remembers.
- **Conversation**: thread column; composer docked at the bottom with the soft
  edge (`.n-edge`); approvals and questions inline as raised glass.
- **Conversation history**: grouped Today / Yesterday / Earlier, search at the
  top, rows as card glass, rename/delete in the context menu.
- **Settings**: General, Which assistant, Voice, Shortcuts, Routines,
  Diagnostics, Another computer, About (Skills & tools holds Installed and
  Extensions). General is the default:
  Appearance (theme, moving background, text size, app icon), Notifications,
  Privacy and help (reports, welcome steps). Diagnostics holds Send a report,
  Background service (restart, with technical details closed) and Terminal.
- **On this computer** (Settings): In use now, Your models (one line each, "Use"
  or "In use"; memory, load, details and delete under More options), Get another
  model, Runs with (Ollama or LM Studio; address and machine facts under
  Technical details). Models too large for the computer sit in one closed list
  after those that fit, with one neutral line of reason; red is for errors only.
  A running model always has a row with Unload. Runs with and its setup help move to the top while the
  chosen app cannot be used. Online Ollama models say "Runs online through
  Ollama", never a size.
- **Other services** (Settings): one list (search, Connected, Popular, All
  services). A service opens its own page: Back to other services, Connect,
  Models, More options, Disconnect. Ollama and LM Studio rows go to On this
  computer instead. Focus goes to the heading, and back to the
  row on return. A failed save says what to do in an alert on that page.
- **Extensions**: page header, then one list grouped "For everyday work" and
  "For developers" from the catalogue's categories, with neutral type icons.
- **About Nimble**: version and update check, help rows, and upstream release
  notes closed under "Technical release notes".
- **Voice** (Settings): always reachable. With nothing suitable connected it
  says what is needed and offers Connect a service; otherwise the microphone
  switch, then service and model.
- **Onboarding**: Welcome (orb, plain description) → choose assistant → send a
  first request. Skippable, three short steps.
- **Startup / errors**: plain status sentence and a Try again button; never a
  code or stack trace.

---

## 9. Accessibility

- Focus: 2px `--n-accent` outline, 2px offset, visible on every glass surface.
- Keyboard: every control reachable; dialogs trap focus and return it; Escape
  closes menus and dialogs.
- Text on glass: verify contrast over the brightest blob in every theme; the
  reduced-transparency fallback is solid.
- Motion: reduced-motion stops drift, ambient backdrop and orb; all meaning has
  a text equivalent.
- Selection: content surfaces (messages, code, inputs, settings) selectable;
  chrome is not.

---

## 10. Do and don't

| Do | Don't |
|---|---|
| Reuse `var(--n-*)` tokens and `.n-glass*` utilities | Hard-code hex values or a new palette in a component |
| Keep copy plain and specific | Use provider, session, agent, MCP, token, repo |
| One accent per screen for the primary action | Colour-code by hue to convey meaning |
| Use the orb and backdrop as the only ambient motion | Add loops, parallax or autoplay animation elsewhere |
| Keep new glass on chrome and raised cards | Nest glass inside glass, blur on scroll |
| Run `bun run typecheck` and the desktop tests after changes | Change `sdk/packages/ui` for a desktop-only decision |

---

## 11. Verification checklist

- [ ] `bun run typecheck` from `apps/examples/desktop-app`.
- [ ] `test:chat-ui`, `test:settings-ui`, `test:desktop-client` pass; welcome and
      onboarding tests updated for `NimbleOrb`.
- [ ] Browser preview (`dev:web`) in all four themes: orb renders and stays
      within its box; composer, pills and starter cards read clearly; no
      horizontal overflow at 360px.
- [ ] Ambient switch persists across reload; off under reduced motion; blobs
      stop when the window is hidden.
- [ ] Reduced transparency fallback is solid and legible; reduced motion stops
      orb and backdrop.
- [ ] `bun run package:nimble` builds and launches; orb and backdrop present in
      the packaged window.

---

## Credits

- Particle orb adapted from "Particle Orb CSS" by Nate Wiley
  (https://codepen.io/natewiley/pen/GgONKy), MIT License.
- Glass tokens and themes from the approved Nimble glass interface
  (see `STATUS.md`).

---

## Document designs

A document page is white paper, not glass. Its colours, type and spacing come
from the file, never from the theme. The six designs live in one table of values
in `sidecar/documents/designs.ts`; the page view, previews and PDF read the look
back from the file, so there is no second copy to keep in step.

| Design | For | Type | Character |
|---|---|---|---|
| Letter | Letters and notices | Georgia 11 | Quiet serif, widest margins |
| Report | Reports and proposals | Arial 10.5 | Ruled title, shaded table headings |
| Listing | Property and products | Trebuchet MS 11 | Large coloured title |
| Briefing | Market notes, summaries | Verdana 9 | Compact, scannable |
| Agreement | Contracts and terms | Times New Roman 11.5 | Centred title, formal |
| Studio | Creative work | Arial 10.5 | Very large black title, strong accent |

Rules:
- Only fonts present on both Mac and Windows: Georgia, Arial, Verdana,
  Trebuchet MS, Times New Roman, Courier New.
- Four accents per design, each at least 4.5:1 on white.
- A design never changes words, list numbers, pictures, or bold and italic.
- A table without lines is there for layout and stays without them.

## Document page

A document opens beside the conversation in the shared right-hand column, in
place of Changes or Files; only one is open. Under 768 pixels it covers the
window and its close button reads "Back".

- Bar: one row of ordinary buttons on the column's own glass. Name first, then
  Design, Save as PDF, Open in Word (or "Open in your app"). No second glass
  layer.
- Editing row: Bold, Italic, one kind-of-paragraph menu, Undo, Redo, then the
  saving state as quiet text ("Saving", "Saved"), announced politely.
- Notices sit between the bar and the page, one line each, with at most one
  action. Problems use `--destructive` text; everything else is muted text.
- The page sits in its own frame, so nothing in the file can affect Nimble. White paper,
  square corners, a soft shadow, 24 pixels of room around it. Nothing in the
  page follows the theme.
- Marks on the paper: a 3 pixel blue bar beside a paragraph Nimble changed; a
  small grey "Edit this part in Word" under one that cannot be edited here. A bar
  is never the only sign: the notice says how many paragraphs changed.
- The page is one Tab stop. Arrow keys move between paragraphs; Escape goes back
  to the bar.
- Design menu: six rows with name and purpose, each with its four accents as
  24 pixel circles with a spoken name, then "Match another document".
- PDFs and older documents use the same bar with only Close and "Open in your
  app". A PDF shows five pages at a time; an older document offers one button,
  "Make a Word copy".

## Three designs (Polish)

One card under the last answer. Three real first pages, 210 pixels wide, on
white, in a wrapping row; the suggested one has an outlined "Suggested" label,
the reason, and the only filled button. Pressing a page opens it larger in a
dialog. The card stays after a choice, so another can be chosen.

## File rows

Each file has a 44 by 56 pixel picture of its first page, loaded only when the
row is on screen, or the file symbol when there is none.

