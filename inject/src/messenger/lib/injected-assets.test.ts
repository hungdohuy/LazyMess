import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repoUrl = (path: string) => new URL(`../../../../${path}`, import.meta.url);
const repoAsset = (path: string) => Bun.file(repoUrl(path)).text();

describe("hand-maintained injected assets", () => {
  test("the MCP bridge contains no raw NUL bytes", async () => {
    const source = await repoAsset("src-tauri/inject/mcp-bridge.js");

    expect(source).not.toContain("\0");
    expect(source).toContain('listen("execute-js"');
    expect(source).toContain('listen("get-page-state"');
    expect(source).toContain('listen("get-page-map"');
  });

  test("the MCP page map bounds untrusted DOM traversal and output", async () => {
    const source = await repoAsset("src-tauri/inject/mcp-bridge.js");

    expect(source).toContain("Number.isFinite(p.maxDepth)");
    expect(source).toContain("MAX_VISITED_NODES");
    expect(source).toContain("MAX_ELEMENTS");
    expect(source).toContain("MAX_OUTPUT_CHARS");
    expect(source).toContain("if (!visibleNow) return");
    expect(source).toContain("truncated: exhausted");
    expect(source).toContain("var contentSource = roots");
    expect(source).toContain("return mapVisible(root)");
    expect(source).not.toContain("return root.innerText || root.textContent");
    expect(source).toContain(
      "if (!scopes.length && document.documentElement) roots.push(document.documentElement)",
    );
    expect(source).not.toContain('((document.body && document.body.innerText) || "")');
  });

  test("release capabilities cannot listen for app events", async () => {
    const release = JSON.parse(await repoAsset("src-tauri/capabilities/default.json")) as {
      permissions: unknown[];
    };
    const development = JSON.parse(await repoAsset("src-tauri/dev-capabilities/mcp.json")) as {
      permissions: unknown[];
    };

    expect(release.permissions).not.toContain("core:event:allow-listen");
    expect(development.permissions).toContain("core:event:allow-listen");
  });

  test("only Facebook and Messenger pages can reach Chatpane, not user-content hosts", async () => {
    const release = JSON.parse(await repoAsset("src-tauri/capabilities/default.json")) as {
      remote: { urls: string[] };
    };

    for (const url of release.remote.urls) {
      expect(new URL(url).hostname).toMatch(/^(\*\.)?(facebook|messenger)\.com$/);
    }
  });

  test("the connectivity screen keeps an explicit webview fallback", async () => {
    const splash = await repoAsset("dist/index.html");

    expect(splash).toContain('id="open-anyway"');
    expect(splash).toContain('invoke("open_messenger_anyway")');
    expect(splash).toContain('invoke("connect_messenger", { retryStartupTransients })');
    expect(splash).toContain('retry.addEventListener("click", () => connect(false))');
    expect(splash).toContain("connect(true)");
    expect(splash).toContain('["blocked", "unreachable", "error"]');
  });

  test("media viewer controls use a measured safe top inset", async () => {
    const css = await repoAsset("src-tauri/inject/messenger.css");

    expect(css).toContain("data-chatpane-media-controls");
    expect(css).toContain("data-chatpane-media-actions");
    expect(css).toContain("translate: 0 var(--chatpane-media-controls-offset");
  });

  test("macOS downloads declare a Files & Folders permission purpose", async () => {
    const info = await repoAsset("src-tauri/Info.plist");

    expect(info).toContain("<key>NSDownloadsFolderUsageDescription</key>");
    expect(info).toContain("LazyMess saves photos, videos, and files");
  });

  test("release builds bundle the pre-signed macOS share extension", async () => {
    const release = JSON.parse(await repoAsset("src-tauri/tauri.conf.release.json")) as {
      build: { beforeBundleCommand: string };
      bundle: {
        createUpdaterArtifacts: boolean;
        macOS: { files: Record<string, string> };
      };
    };
    const [buildEntrypoint, buildScript] = await Promise.all([
      repoAsset("share-extension/macos/build.ts"),
      repoAsset("share-extension/macos/build.sh"),
    ]);
    const packageJson = JSON.parse(await repoAsset("package.json")) as {
      scripts: Record<string, string>;
    };

    expect(release.build.beforeBundleCommand).toBe("bun run build:share-extension");
    expect(packageJson.scripts["build:share-extension"]).toBe("bun share-extension/macos/build.ts");
    expect(release.bundle.macOS.files["PlugIns/Chatpane Share.appex"]).toBe(
      "target/share-extension/Chatpane Share.appex",
    );
    expect(release.bundle.createUpdaterArtifacts).toBe(true);
    expect(buildEntrypoint).toContain('if (process.platform !== "darwin")');
    expect(buildEntrypoint).toContain("process.env.APPLE_SIGNING_IDENTITY?.trim()");
    expect(buildEntrypoint).not.toContain('|| "-"');
    expect(buildScript).toContain('codesign --force --options runtime "$TIMESTAMP_OPTION"');
    expect(buildScript).toContain('--entitlements "$SCRIPT_DIR/entitlements.plist"');
    expect(buildScript).toContain('--sign "$IDENTITY"');
  });

  test("the share extension build rejects multiline bundle versions", async () => {
    const outputDir = await mkdtemp(join(tmpdir(), "chatpane-share-version-"));
    try {
      const result = Bun.spawnSync([
        "sh",
        fileURLToPath(repoUrl("share-extension/macos/build.sh")),
        outputDir,
        "arm64",
        "-",
        "1.2.3\nextra",
      ]);

      expect(result.exitCode).not.toBe(0);
      expect(new TextDecoder().decode(result.stderr)).toContain("invalid bundle version");
    } finally {
      await rm(outputDir, { force: true, recursive: true });
    }
  });

  test("Settings loads its generated scripts before paint and after the form", async () => {
    const settings = await repoAsset("dist/settings.html");
    expect(settings).toContain('<script src="settings-early.js"></script>');
    expect(settings.indexOf('src="settings-early.js"')).toBeLessThan(settings.indexOf("<body>"));
    expect(settings.indexOf('src="settings.js"')).toBeGreaterThan(settings.indexOf('id="check"'));
  });
});
