// Renders each capture in docs/screenshots/raw into a PNG card. Usage: npx tsx scripts/render-screenshots.ts
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const RAW = "docs/screenshots/raw";
const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const MAX_LINES = 46;

const page = await (await chromium.launch()).newPage({ viewport: { width: 1100, height: 400 }, deviceScaleFactor: 2 });
for (const f of readdirSync(RAW).filter((x) => x.endsWith(".json")).sort()) {
  const { title, command, output } = JSON.parse(readFileSync(join(RAW, f), "utf8")) as { title: string; command: string; output: string };
  const lines = output.split("\n");
  const shown = lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `... ${lines.length - MAX_LINES} more lines`] : lines;
  await page.setContent(`<!doctype html><html><body style="margin:0;background:#f6f4ef;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif">
  <div id="card" style="margin:24px;background:#fff;border:1px solid #e2ddd3;border-radius:12px;overflow:hidden;width:1050px">
    <div style="padding:14px 18px;border-bottom:1px solid #ece7dd;display:flex;align-items:center;gap:10px">
      <span style="width:10px;height:10px;border-radius:50%;background:#e0dbd0;display:inline-block"></span>
      <span style="width:10px;height:10px;border-radius:50%;background:#e0dbd0;display:inline-block"></span>
      <span style="width:10px;height:10px;border-radius:50%;background:#e0dbd0;display:inline-block"></span>
      <span style="margin-left:8px;font-weight:600;font-size:15px;color:#1f1d1a">${esc(title)}</span>
    </div>
    <div style="padding:12px 18px 4px;font:13px/1.5 Menlo,Consolas,monospace;color:#0f6b4f">$ ${esc(command)}</div>
    <pre style="margin:0;padding:4px 18px 18px;font:12.5px/1.55 Menlo,Consolas,monospace;color:#2b2925;white-space:pre-wrap;word-break:break-word">${esc(shown.join("\n"))}</pre>
  </div></body></html>`);
  await page.locator("#card").screenshot({ path: join("docs/screenshots", f.replace(".json", ".png")) });
  console.log("rendered", f.replace(".json", ".png"));
}
process.exit(0);
