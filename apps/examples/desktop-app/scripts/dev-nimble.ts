import { spawn as spawnProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

// Development launcher for the Nimble (Wails) desktop app.
//
//   bun run dev:nimble
//
// It starts the Next.js dev server on :3125, builds the Go shell with the
// Wails dev asset proxy (no `production` tag), and runs it with
// FRONTEND_DEVSERVER_URL pointing at Next. The Go shell starts the sidecar
// from source with Bun and connects the webview to it — the same arrangement
// as `tauri dev` before the migration, without Rust.

const APP_ROOT = join(import.meta.dir, "..");
const SRC_TAURI = join(APP_ROOT, "src-tauri");
const WEB_PORT = "3125";

const children: ReturnType<typeof spawnProcess>[] = [];
let stopping = false;

function run(
	command: string,
	args: string[],
	options: {
		cwd?: string;
		env?: Record<string, string | undefined>;
		// Long-lived children end the session when they exit; build steps do not.
		watched?: boolean;
	} = {},
) {
	const child = spawnProcess(command, args, {
		cwd: options.cwd ?? APP_ROOT,
		env: { ...process.env, ...options.env },
		stdio: "inherit",
	});
	children.push(child);
	if (options.watched) {
		child.on("exit", (code) => {
			if (!stopping) stopAll(code ?? 0);
		});
	}
	return child;
}

function stopAll(code = 0) {
	if (stopping) return;
	stopping = true;
	for (const child of children) {
		if (!child.killed) child.kill("SIGTERM");
	}
	setTimeout(() => process.exit(code), 500);
}

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));

async function waitForHttp(url: string, timeoutMs: number): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			const response = await fetch(url);
			if (response.ok) return;
		} catch {
			// Not up yet.
		}
		await new Promise((resolve) => setTimeout(resolve, 300));
	}
	throw new Error(`timed out waiting for ${url}`);
}

async function main() {
	// The shared UI package must be built before Next compiles the webview.
	await new Promise<void>((resolve, reject) => {
		const ui = run("bun", ["run", "build:ui"]);
		ui.on("exit", (code) =>
			code === 0 ? resolve() : reject(new Error(`build:ui failed (${code})`)),
		);
		children.splice(children.indexOf(ui), 1);
	});

	// Bind Next to IPv4 explicitly. Wails' dev asset server proxies to
	// FRONTEND_DEVSERVER_URL, and Next's default bind is IPv6-any, which the
	// proxy's tcp4 dial to 127.0.0.1:3125 does not reach.
	run(
		"bun",
		["run", "next", "dev", "webview", "-H", "127.0.0.1", "-p", WEB_PORT, "--turbo"],
		{ watched: true },
	);
	await waitForHttp(`http://127.0.0.1:${WEB_PORT}/`, 60_000);

	// A debug build without the `production` tag, so Wails proxies assets to
	// FRONTEND_DEVSERVER_URL instead of using the embedded export.
	const bin = join(SRC_TAURI, "bin", "nimble-dev");
	await new Promise<void>((resolve, reject) => {
		const build = run(
			"go",
			["build", "-o", bin, "."],
			{
				cwd: SRC_TAURI,
				env: { CGO_ENABLED: "1" },
			},
		);
		build.on("exit", (code) =>
			code === 0
				? resolve()
				: reject(new Error(`go build failed (${code})`)),
		);
		// run()'s exit handler treats an exit as end-of-session; remove this
		// one so the build finishing does not stop the dev server.
		children.splice(children.indexOf(build), 1);
	});
	if (!existsSync(bin)) throw new Error("go build produced no binary");

	run(bin, [], {
		cwd: APP_ROOT,
		watched: true,
		env: {
			NIMBLE_DEV: "1",
			NIMBLE_APP_ROOT: APP_ROOT,
			FRONTEND_DEVSERVER_URL: `http://127.0.0.1:${WEB_PORT}`,
		},
	});
}

main().catch((error) => {
	console.error(error instanceof Error ? error.message : error);
	stopAll(1);
});
