import { spawnSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

// Packages Nimble.app (macOS, Apple Silicon) from an already-built repo:
//
//   bun run package:nimble
//
// What it does (all local, no signing identity needed):
//   1. Builds the shared SDK/UI, the runtime (bundled Cline CLI + backend
//      bundle + notices) and the Next.js export.
//   2. Embeds the export + icons into the Go shell and builds it with the
//      `production` Wails tag.
//   3. Assembles Nimble.app/Contents/{MacOS,Resources}, merges Info.plist
//      with the voice-input usage strings, copies the bundled CLI, backend,
//      remote helpers and notices into Resources/bin, and ad-hoc signs.
//
// `--skip-build` re-packages whatever was last built.

const APP_ROOT = join(import.meta.dir, "..");
const SRC_TAURI = join(APP_ROOT, "src-tauri");
const DIST = join(APP_ROOT, "dist", "nimble");
const APP = join(DIST, "Nimble.app");
const APP_NAME = "Nimble";
const BUNDLE_ID = "com.nimble.app";
const args = new Set(process.argv.slice(2));
const skipBuild = args.has("--skip-build");

const APP_VERSION = "0.1.0";

function version(): string {
	return APP_VERSION;
}

function run(command: string, cmdArgs: string[], cwd: string) {
	const result = spawnSync(command, cmdArgs, { cwd, stdio: "inherit" });
	if (result.status !== 0) {
		throw new Error(`${command} ${cmdArgs.join(" ")} failed (${result.status})`);
	}
}

const WEB_EXPORT_STEPS = `
import { recordWebviewInputs, writeDesktopThirdPartyNotices } from "./scripts/third-party-notices";
recordWebviewInputs();
await writeDesktopThirdPartyNotices({ allowMissingInputLists: false });
`;

async function build() {
	run("bun", ["run", "build:ui"], APP_ROOT);
	run("bun", ["run", "build:runtime"], APP_ROOT);

	// Production web export. Produces webview/out, strips source maps and
	// records what was bundled so the third-party notices match.
	run("bun", ["run", "build:web"], APP_ROOT);
	run("bun", ["-e", WEB_EXPORT_STEPS], APP_ROOT);

	// Embed the export in the Go binary.
	const out = join(SRC_TAURI, "out");
	rmSync(out, { recursive: true, force: true });
	cpSync(join(APP_ROOT, "webview", "out"), out, { recursive: true });

	const go = Bun.which("go") ?? "go";
	rmSync(join(SRC_TAURI, "bin", "nimble"), { force: true });
	run(
		go,
		["build", "-tags", "production", "-trimpath", "-ldflags", `-s -w -X main.buildEpochMs=${Date.now()}`, "-o", "bin/nimble", "."],
		SRC_TAURI,
	);
}

function plist(): string {
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleName</key><string>${APP_NAME}</string>
	<key>CFBundleDisplayName</key><string>${APP_NAME}</string>
	<key>CFBundleIdentifier</key><string>${BUNDLE_ID}</string>
	<key>CFBundleVersion</key><string>${version()}</string>
	<key>CFBundleShortVersionString</key><string>${version()}</string>
	<key>CFBundleExecutable</key><string>${APP_NAME}</string>
	<key>CFBundlePackageType</key><string>APPL</string>
	<key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
	<key>CFBundleIconFile</key><string>icon</string>
	<key>CFBundleDevelopmentRegion</key><string>en</string>
	<key>LSMinimumSystemVersion</key><string>12.0</string>
	<key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
	<key>NSHighResolutionCapable</key><true/>
	<key>NSMicrophoneUsageDescription</key>
	<string>Nimble uses the microphone to transcribe speech into chat input.</string>
	<key>NSSpeechRecognitionUsageDescription</key>
	<string>Nimble uses speech recognition to turn your voice into chat input.</string>
	<key>NSPrincipalClass</key><string>NSApplication</string>
</dict>
</plist>
`;
}

function packageApp() {
	if (existsSync(APP)) rmSync(APP, { recursive: true, force: true });
	const contents = join(APP, "Contents");
	const macos = join(contents, "MacOS");
	const resources = join(contents, "Resources");
	mkdirSync(macos, { recursive: true });
	mkdirSync(resources, { recursive: true });

	// The Go shell (with embedded export).
	cpSync(join(SRC_TAURI, "bin", "nimble"), join(macos, APP_NAME));

	// Icons: the temporary Nimble icon is the upstream Cline icon for now.
	cpSync(join(SRC_TAURI, "icons", "icon.icns"), join(resources, "icon.icns"));

	// Runtime payload: the bundled Cline CLI, backend bundle, remote helpers
	// (if built) and third-party notices.
	const binSrc = join(SRC_TAURI, "bin");
	const binDst = join(resources, "bin");
	mkdirSync(binDst, { recursive: true });
	for (const entry of readdirSync(binSrc)) {
		if (entry === "nimble" || entry === "nimble-dev" || entry.startsWith("cline-cli")) continue;
		cpSync(join(binSrc, entry), join(binDst, entry), { recursive: true });
	}
	// The CLI is named cline-cli-<triple>; the Go launcher looks for cline-cli
	// beside the app binary, so copy it under that name. (Also copy it into
	// Resources/bin, where the in-app notices/docs list expects the payload.)
	const cliName = readdirSync(binSrc).find(
		(f) => f.startsWith("cline-cli-") && !f.endsWith(".txt"),
	);
	if (!cliName) throw new Error("bundled Cline CLI not found in src-tauri/bin; run build:runtime");
	cpSync(join(binSrc, cliName), join(macos, "cline-cli"));
	cpSync(join(SRC_TAURI, "entitlements.plist"), join(contents, "Resources", "entitlements.plist"));

	writeFileSync(join(contents, "Info.plist"), plist());

	// Ad-hoc sign, inside out: the bundled CLI first (it is the only nested
	// Mach-O executable; Resources/bin holds scripts and data), then the app.
	// The CLI needs the Bun JIT entitlements under the hardened runtime.
	const cliEntitlements = join(SRC_TAURI, "entitlements.plist");
	run("codesign", ["--force", "--sign", "-", "--entitlements", cliEntitlements, join(macos, "cline-cli")], APP_ROOT);
	run("codesign", ["--force", "--sign", "-", "--entitlements", cliEntitlements, APP], APP_ROOT);
	run("codesign", ["--verify", "--strict", APP], APP_ROOT);

	// A copy in dist for convenience.
	const zipped = join(DIST, "Nimble.app");
	console.log(`\nBuilt ${zipped}`);
}

async function main() {
	if (skipBuild) {
		packageApp();
		return;
	}
	await build();
	packageApp();
}

main().catch((error) => {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
});
