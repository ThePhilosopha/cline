# Nimble Wails migration — status

## Done
- Wails v3.1.0 Go shell in `src-tauri/` replaces Tauri in place; `webview/lib/native-bridge.ts` wraps the bound `CallNative` method and Wails events.
- Sidecar env isolation (`~/Library/Application Support/Nimble/cline`, Hub on 25467), telemetry off by default.
- `bun run dev` (scripts/dev-nimble.ts) and `bun run package:nimble` (dist/nimble/Nimble.app) both launch the shell, sidecar and Hub.
- Sidecar trusts `wails://localhost`, `wails://localhost:3125`, `http(s)://wails.localhost` in addition to the Tauri origins.

## Root cause of the stuck "Starting Cline…" screen (fixed)
In `next dev` (Next 16.4.6) React hydration streamed through Next's dev "React debug
channel", which is delivered over the HMR WebSocket. The Wails page origin is
`wails://` (or `wails://localhost:3125`), so Next built the socket URL as
`wss://localhost:3125/_next/hmr` against a plain HTTP server. The socket never
connected, the debug channel was never closed, and React's
`createFromReadableStream` waited forever with no error (so the app never
hydrated, no WebSocket to the sidecar was opened, and the startup screen never
moved). Production had no such channel; the packaged app was hydrated fine
once its probe ran.

Fix: `experimental.reactDebugChannel: false` in `webview/next.config.mjs`.
Dev and packaged app now hydrate; the webview opens the transport socket
(`origin="wails://localhost:3125"` in dev, `origin="wails://localhost"` in the
bundle) and the native bridge calls flow.

## Verified
- `bun run dev`: DOM hydrated, React roots present, WS to sidecar ESTABLISHED, native bridge calls (`get_desktop_backend_endpoint`, `set_window_title`, `set_tray_status`) reach Go.
- `bun run package:nimble` builds; `open dist/nimble/Nimble.app` spawns sidecar + Hub, transport ESTABLISHED, hub reported healthy (`set_tray_status {hubHealthy:true}`).
- `SIGTERM` to Nimble: sidecar logs `code_sidecar_sigterm` and exits; Hub outlives it by design.
- Go `go vet` + `go test` pass; `bun run typecheck`, `test:desktop-client` (23/23), `test:sidecar` (1495/1496, the one failure is the pre-existing upstream `commands-git-worktree` test).

## Verified by user
- Packaged app works end to end with a local Ollama model and a cloud model (mimo flash 2.6 cloud): user confirmed chatting works in the launched Nimble.app.
- Visual inspection by screenshot was not possible in this session (screen capture permission denied).

## Glass redesign (implemented)
Approved design language, scoped to the desktop webview (`webview/styles/nimble.css`, gated on `html[data-nimble-theme]`; `sdk/packages/ui` theme untouched):

- Four complete themes (no light/dark switch): **Indigo** (default), **Teal**, **Violet**, **Amber**. Each owns `--n-bg` flat tint, three blob colours `--n-b1/2/3` and one accent. Stored in `localStorage` key `nimble.theme.v1`, applied pre-paint by `NIMBLE_THEME_BOOTSTRAP_SCRIPT`.
- Backdrop: flat tint + three blurred CSS blobs (`.n-backdrop`) drifting 3.2s only on screen change (`driftNonce`), paused when the window is hidden.
- Screen change (`NimbleScreen`): out 160ms, 80ms beat, in 420ms with 80ms delay, `cubic-bezier(.22,1,.36,1)`; `prefers-reduced-motion` swaps to a 200ms fade with no drift.
- Glass on sidebar, top bar, composer, cards, approval/question cards, settings column and sessions table; chat/scroll edge (`.n-edge`) fades above the composer. Semantic tokens remapped to glass so existing shadcn/@cline components inherit it.
- Brand: Nimble monogram (zig `N` in rounded accent tile) via `NimbleMark` / `NimbleLogo`; app icon, `.icns`, tray template, favicon and `public/nimble/*.svg` regenerated from `mark.svg`. App-icon picker reduced to the single Nimble icon (retired ids migrate).
- User-facing copy in the desktop UI renamed Cline → Nimble (including Hub/Account labels); internal ids, env vars, `cline-cli`, hub protocol and API/provider ids unchanged.

### Theme palettes

| Token | Indigo | Teal | Violet | Amber |
|---|---|---|---|---|
| `--n-bg` | `#171a2c` | `#10262a` | `#1d1633` | `#2b1a17` |
| `--n-b1` | `#4f5bd5` | `#2fa58a` | `#8a4fd6` | `#d97a3a` |
| `--n-b2` | `#2c8fd0` | `#3d7fd6` | `#d24f9f` | `#c24d80` |
| `--n-b3` | `#7a4fc9` | `#7dc04a` | `#4f6fe0` | `#e0b14a` |
| `--n-accent` | `oklch(72% 0.17 275)` | `oklch(76% 0.12 168)` | `oklch(74% 0.17 305)` | `oklch(80% 0.14 65)` |

## Design system (adopted)

- `webview/DESIGN.md` is now the source of truth for voice, wording glossary, tokens, glass tiers, typography, motion, components, screens, accessibility and verification; `webview/AGENTS.md` points to it. The four earlier visual directions (Atelier, Brief, Orbital, Studio) were discarded in favour of evolving this glass system in place.
- Assistant mark: `NimbleOrb` (particle sphere, `components/nimble/nimble-orb.tsx`), adapted from the MIT-licensed Particle Orb CSS Pen (Nate Wiley); replaces `AgentWelcomeHero` on welcome and onboarding. States `resting | working | static`; reduced motion renders a static dot field.
- Backdrop gains an optional gentle ambient drift ("Move the background gently", Settings → General), stored in `nimble.backdrop.motion.v1`, default on unless the OS asks for reduced motion.

## Known items
- 10 jsdom tests in the desktop webview (`desktop-notifications`, `desktop-tray`, `desktop-window-title` native-title, `window-title-bar`, `window-controls-dialog`) still mocks the old `@tauri-apps/*` modules or `__TAURI_INTERNALS__` and fail under Wails. They are migration test drift, not redesign regressions.
- Packaged `dist/nimble/Nimble.app` built and launched: process + sidecar start, Hub ready on 25467, bundle `icon.icns` is the regenerated Nimble icon, export contains `nimble.theme.v1` and the Nimble assets. Visual inspection of the Wails window/Dock/tray was not possible (macOS screen-capture and assistive-access permissions are denied in this session); the webview was checked in browser preview for themes, persistence and rename.
