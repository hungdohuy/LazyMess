import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const chromium =
  (Bun.env.CHROME_BIN && Bun.which(Bun.env.CHROME_BIN)) ||
  Bun.which("google-chrome") ||
  Bun.which("chromium");

// Facebook's surfaces as measured on the live page (dark mode): which
// variable paints what, and the light/dark islands that declare them again.
const FACEBOOK = `
  :root, .__fb-dark-mode {
    --web-wash: #1c1c1d; --surface-background: #252728; --card-background: #252728;
    --messenger-card-background: #242526; --popover-background: #3b3c3e;
    --mwp-header-background-color: var(--messenger-card-background);
    --mwp-message-row-background: var(--messenger-card-background);
  }
  body { margin: 0; background-color: var(--web-wash); }
  .app { display: flex; height: 400px; }
  .nav { width: 200px; background-color: var(--messenger-card-background); }
  .column { height: 100px; background-color: var(--surface-background); }
  .card { width: 400px; background-color: var(--messenger-card-background); }
  .header { height: 40px; background-color: var(--mwp-header-background-color); }
  .row { height: 30px; background-color: var(--mwp-message-row-background); }
  .incoming { height: 30px; background-color: var(--web-wash); }
  .menu { height: 30px; background-color: var(--popover-background); }
  .layer-card { height: 30px; background-color: var(--card-background); }
`;

// A theme's page color and LazyMess's palette mapping for it (themes.rs).
const THEME = `
  :root { --chatpane-page: #102030; --chatpane-list-opacity: 0.5; }
  html[data-chatpane-translucent="wallpaper"] { --chatpane-chat-opacity: 0.55; }
  :root, [style*="--chat-outgoing-message-bubble-background-color"], .__fb-dark-mode {
    --surface-background: var(--chatpane-page) !important;
    --card-background: var(--chatpane-page) !important;
    --messenger-card-background: var(--chatpane-page) !important;
    --popover-background: var(--chatpane-page) !important;
    --mwp-header-background-color: var(--chatpane-page) !important;
  }
`;

const BODY = `
  <div class="app">
    <div role="navigation" class="nav" id="nav" data-chatpane-pane="list">
      <div class="column" id="column"></div>
      <div class="__fb-dark-mode"><div class="column" id="island-column"></div></div>
      <div class="layer-card" id="list-ring"></div>
    </div>
    <div role="main">
      <div class="card" id="card">
        <div class="header" id="header"></div>
        <div class="__fb-dark-mode" id="host"
          style="--chat-outgoing-message-bubble-background-color: #0084ff; --mwp-message-row-background: #242526; --chat-outgoing-message-background-gradient: linear-gradient(red, blue); background-image: linear-gradient(red, blue)">
          <div data-mw-file-dropzone id="zone"><div role="log">
            <div class="row" id="row"></div><div class="incoming" id="incoming"></div>
          </div></div>
        </div>
      </div>
    </div>
  </div>
  <div class="layer"><div role="menu" class="menu" id="menu"></div><div class="layer-card" id="layer-card"></div></div>
  <pre id="result">RUNNING</pre>`;

test.skipIf(!chromium)(
  "translucent themes clear the window and panes but keep floating surfaces solid",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "chatpane-translucent-"));
    const css = await readFile(
      new URL("../../../../src-tauri/inject/messenger.css", import.meta.url),
      "utf8",
    );
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        new Response(
          `<!doctype html><html class="__fb-dark-mode" data-chatpane-chats data-chatpane-translucent="blur">
          <head><style>${FACEBOOK}</style><style>${css}</style><style id="theme">${THEME}</style></head>
          <body>${BODY}<script>(${runFixture.toString()})()</script></body></html>`,
          { headers: { "Content-Type": "text/html" } },
        ),
    });
    try {
      const process = Bun.spawn(
        [
          chromium!,
          "--headless",
          "--disable-gpu",
          "--no-sandbox",
          "--no-first-run",
          `--user-data-dir=${join(directory, "profile")}`,
          "--dump-dom",
          server.url.href,
        ],
        { stdout: "pipe", stderr: "pipe", timeout: 30_000, killSignal: "SIGKILL" },
      );
      const [output, errors, exit] = await Promise.all([
        new Response(process.stdout).text(),
        new Response(process.stderr).text(),
        process.exited,
      ]);
      expect(exit, errors).toBe(0);
      expect(output.match(/<pre id="result">([^<]+)/)?.[1]).toBe("PASS");
    } finally {
      await server.stop(true);
      await rm(directory, { recursive: true, force: true });
    }
  },
  60_000,
);

function runFixture() {
  const result = document.getElementById("result")!;
  const root = document.documentElement;
  // [r, g, b, alpha] in 0-255 and 0-1, from rgb(), rgba() or color(srgb …).
  const paint = (id: string) => {
    const element =
      id === "html" ? root : id === "body" ? document.body : document.getElementById(id)!;
    const color = getComputedStyle(element).backgroundColor;
    const srgb = /^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)$/.exec(color);
    if (srgb) {
      const [r, g, b] = [srgb[1], srgb[2], srgb[3]].map((c) => Math.round(Number(c) * 255));
      return [r!, g!, b!, srgb[4] === undefined ? 1 : Number(srgb[4])];
    }
    const rgb = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(color);
    if (!rgb) throw new Error(`${id}: unreadable color ${color}`);
    return [
      Number(rgb[1]),
      Number(rgb[2]),
      Number(rgb[3]),
      rgb[4] === undefined ? 1 : Number(rgb[4]),
    ];
  };
  const expectPaint = (id: string, rgb: [number, number, number] | null, alpha: number) => {
    const [r, g, b, a] = paint(id);
    if (Math.abs(a! - alpha) > 0.01) throw new Error(`${id}: alpha ${a}, expected ${alpha}`);
    if (rgb && alpha > 0 && [r, g, b].some((c, i) => Math.abs(c! - rgb[i]!) > 1)) {
      throw new Error(`${id}: rgb(${r}, ${g}, ${b}), expected rgb(${rgb.join(", ")})`);
    }
  };
  const page: [number, number, number] = [0x10, 0x20, 0x30];
  const facebook: [number, number, number] = [0x24, 0x25, 0x26];
  try {
    // The window's own layers and the chat background go clear.
    expectPaint("html", null, 0);
    expectPaint("body", null, 0);
    expectPaint("zone", null, 0);
    // The list at the theme's opacity; what repaints it inside goes clear.
    expectPaint("nav", page, 0.5);
    expectPaint("column", null, 0);
    expectPaint("island-column", null, 0);
    // --card-background rings a group's front picture: clear in the list too.
    expectPaint("list-ring", null, 0);
    // The chat card at the default opacity; the header goes clear over it.
    expectPaint("card", page, 0.7);
    expectPaint("header", null, 0);
    // A gradient chat's rows keep the page color until your bubbles paint the
    // gradient themselves (chat-gradient.ts), then go clear too.
    expectPaint("row", page, 1);
    root.setAttribute("data-chatpane-bubble-gradients", "");
    expectPaint("row", null, 0);
    // Light incoming bubbles use --web-wash: untouched.
    expectPaint("incoming", [0x1c, 0x1c, 0x1d], 1);
    // Floating layers outside the panes keep the solid page color.
    expectPaint("menu", page, 1);
    expectPaint("layer-card", page, 1);

    // A theme can set the opacity per hint.
    root.setAttribute("data-chatpane-translucent", "wallpaper");
    expectPaint("card", page, 0.55);

    // Without a page color of its own, Messenger's card color is used.
    document.getElementById("theme")!.remove();
    root.setAttribute("data-chatpane-translucent", "blur");
    expectPaint("card", facebook, 0.7);
    expectPaint("nav", facebook, 0.3);

    // The login page, and a window without the effect, stay solid.
    root.setAttribute("data-chatpane-login", "");
    expectPaint("body", null, 1);
    expectPaint("card", facebook, 1);
    root.removeAttribute("data-chatpane-login");
    root.removeAttribute("data-chatpane-translucent");
    expectPaint("nav", facebook, 1);
    expectPaint("row", facebook, 1);
    result.textContent = "PASS";
  } catch (error) {
    result.textContent = `FAIL: ${error instanceof Error ? error.message : String(error)}`;
  }
}
