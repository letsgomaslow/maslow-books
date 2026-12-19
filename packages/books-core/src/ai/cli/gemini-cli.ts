// Detection only: Google's docs say Gemini CLI was replaced by Antigravity CLI on 2026-06-18, and its headless file
// input can't be verified yet. The full adapter is a spec §9 item.
import type { CommandRunner } from "../../secret-store/run-command.ts";
import { type AiProvider, aiFailure, type ProviderDescriptor } from "../types.ts";
import { cliRunner, detectCli } from "./detect.ts";

const DESCRIPTOR: ProviderDescriptor = {
  id: "gemini-cli",
  kind: "cli",
  label: "Gemini CLI",
  vendor: "Google",
  dataNote: "Files are sent to Google",
  signInHint: "Not supported yet",
  capabilities: {
    pdf: false,
    pdfText: false,
    image: false,
    structuredJson: false,
    reportsUsage: false,
    reportsCost: false,
  },
  models: null,
  defaultModel: null,
  personalUseOnly: true,
};

/** Gemini CLI, listed so the owner sees it was found, but never used. */
export function createGeminiCliProvider(opts: { run?: CommandRunner } = {}): AiProvider {
  const run = cliRunner(opts.run, DESCRIPTOR.label);
  return {
    descriptor: DESCRIPTOR,
    async status() {
      const { installed, version } = await detectCli(run, "gemini");
      if (!installed) {
        return { state: "notInstalled", version: null, detail: "Gemini CLI isn't installed.", problems: [] };
      }
      const detail = "Detected. Gemini CLI can't take files headlessly in a way this app can verify yet.";
      return { state: "unsupported", version, detail, problems: [] };
    },
    async run() {
      return aiFailure("UNSUPPORTED_INPUT", { phrase: DESCRIPTOR.label });
    },
  };
}
