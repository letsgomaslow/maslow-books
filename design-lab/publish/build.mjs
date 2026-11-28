// Inlines the mockup's CSS and JS into one page body for publishing (no html/head/body tags).
import { readFileSync, writeFileSync } from "node:fs";
const dir = new URL("../mockup/", import.meta.url);
const html = readFileSync(new URL("index.html", dir), "utf8");
const css = readFileSync(new URL("styles.css", dir), "utf8");
const js = readFileSync(new URL("app.js", dir), "utf8");
const body = html.split(/<body[^>]*>/)[1].split("</body>")[0].replace('<script src="app.js"></script>', "");
const out = `<title>Books Aurora Glass</title>
<style>
${css}
:root { color-scheme: dark; }
[data-mode="day"] { color-scheme: light; }
</style>
<script>document.documentElement.dataset.mode = "night";</script>
${body}
<script>
${js}
</script>
`;
writeFileSync(new URL("books-aurora-glass.html", import.meta.url), out);
console.log("wrote", out.length, "bytes");
