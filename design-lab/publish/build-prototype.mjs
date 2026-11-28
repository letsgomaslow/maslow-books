// Builds design-lab/publish/maslow-books-prototype.html: one self-contained page body for the Artifact viewer
// (no html/head/body tags; all CSS/JS inlined; Google Fonts link allowed by the viewer's CSP).
import { readFileSync, writeFileSync } from "node:fs";
const root = new URL("../prototype/", import.meta.url);
const html = readFileSync(new URL("index.html", root), "utf8");
const block = (name) => html.split(`<!-- build:${name} -->`)[1].split(`<!-- /build:${name} -->`)[0];
const cssFiles = [...block("css").matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
const jsFiles = [...block("js").matchAll(/src="([^"]+)"/g)].map((m) => m[1]);
const css = cssFiles.map((f) => `/* ${f} */\n${readFileSync(new URL(f, root), "utf8")}`).join("\n");
const js = jsFiles.map((f) => `/* ${f} */\n${readFileSync(new URL(f, root), "utf8").replace(/<\/script/gi, "<\\/script")}`).join("\n;\n");

// The Artifact viewer blocks downloads a page starts itself. In the published build, every <a download>
// (all exports go through one) opens a sheet with the file's contents and a Copy button instead.
const DOWNLOAD_SHIM = `
(() => {
  const revoke = URL.revokeObjectURL.bind(URL);
  URL.revokeObjectURL = (u) => setTimeout(() => revoke(u), 120000);
  async function show(a) {
    const name = a.getAttribute("download") || "file.txt";
    let text = "";
    try { text = await (await fetch(a.href)).text(); } catch (e) { text = "(This file couldn't be read.)"; }
    const pre = MB.util.h("pre", { style: { margin: 0, padding: "14px", borderRadius: "12px", background: "var(--glass)", border: "1px solid var(--glass-edge)", font: "12px/1.5 var(--font-mono)", whiteSpace: "pre", overflow: "auto", maxHeight: "62vh" } }, text.length > 200000 ? text.slice(0, 200000) + "\\n…" : text);
    MB.ui.sheet({ title: name, wide: true, sub: "This shared page can't save files, so here are the contents. Copy them, or open the prototype locally to download.",
      body: pre,
      foot: (api) => [MB.ui.btn("Close", { kind: "ghost", onClick: () => api.close() }), MB.ui.btn("Copy", { kind: "primary", icon: "copy", onClick: async () => {
        try { await navigator.clipboard.writeText(text); MB.ui.toast("Copied " + name); }
        catch (e) { const r = document.createRange(); r.selectNodeContents(pre); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); MB.ui.toast("Selected. Press ⌘C to copy."); }
      } })] });
  }
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (this.hasAttribute("download")) { show(this); return; } return click.call(this); };
  document.addEventListener("click", (e) => { const a = e.target.closest && e.target.closest("a[download]"); if (a) { e.preventDefault(); show(a); } }, true);
})();
`;

const body = html.split(/<body[^>]*>/)[1].split("<!-- build:js -->")[0];
const logo = readFileSync(new URL("assets/maslow-mark-gradient.svg", root), "utf8");
const out = `<title>Maslow Books</title>
<meta name="description" content="Maslow Books — full working UX prototype (fictional data)">
<link rel="icon" href="data:image/svg+xml;base64,${Buffer.from(logo).toString("base64")}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&family=IBM+Plex+Mono:wght@500&display=swap">
<style>
${css}
:root { color-scheme: dark; }
[data-mode="day"] { color-scheme: light; }
</style>
<script>document.documentElement.dataset.mode = "night";</script>
${body}
<script>
${js}
;
${DOWNLOAD_SHIM}
;MB.app.boot();
</script>
`;
writeFileSync(new URL("maslow-books-prototype.html", import.meta.url), out);
console.log(`wrote ${out.length} bytes from ${cssFiles.length} css + ${jsFiles.length} js files`);
