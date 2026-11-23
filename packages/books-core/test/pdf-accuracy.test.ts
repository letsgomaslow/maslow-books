import { describe, expect, it } from "vitest";
import { localPdfExtractor } from "../src/import/pdf/registry.ts";
import { renderPdf } from "../src/synth/pdf.ts";
import { noisyVariants } from "../src/synth/variants.ts";
import { type Verdict, verdict } from "./pdf-helpers.ts";

describe("local PDF accuracy", () => {
  it("200 noisy variants: ≥ 98% tie out and match the truth, and none ties out with wrong rows", async () => {
    const variants = noisyVariants(42, 200);
    const verdicts: (Verdict & { layout: string })[] = [];
    for (const { layout, statement } of variants) {
      const bytes = await renderPdf(statement, layout);
      const result = await localPdfExtractor.extract(bytes, { kind: layout.kind, fileName: "variant.pdf" });
      verdicts.push({ ...verdict(result, statement, layout.kind), layout: layout.id });
    }
    const passed = verdicts.filter((v) => v.status === "tiesOut" && v.matches).length;
    console.log(`PDF accuracy: ${passed}/${verdicts.length}`);
    const wrongButTied = verdicts.filter((v) => v.status === "tiesOut" && !v.matches);
    expect(wrongButTied).toEqual([]);
    const failures = verdicts.filter((v) => !(v.status === "tiesOut" && v.matches));
    for (const f of failures) expect(["difference", "unrecognized"]).toContain(f.status);
    expect(passed / verdicts.length).toBeGreaterThanOrEqual(0.98);
  }, 300_000);
});
