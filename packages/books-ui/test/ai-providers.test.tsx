import type { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, test } from "vitest";
import {
  type AiProviderDescriptor,
  type AiProviderId,
  type AiProviderListing,
  type AiProviders,
  type AiSettings,
  type AiUsageSummary,
  findRetiredWords,
  type LocalModelSettingsBody,
  SettingsScreen,
} from "../src/index";
import { apiError, type Call, MIRROR, renderInShell, requestedUrls, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const ALL = { pdf: true, pdfText: false, image: true, structuredJson: true, reportsUsage: true, reportsCost: true };

const DESCRIPTORS: Record<string, AiProviderDescriptor> = {
  "claude-code": {
    id: "claude-code",
    kind: "cli",
    label: "Claude Code (your Claude subscription)",
    vendor: "Anthropic",
    dataNote: "Files are sent to Anthropic",
    signInHint: "Run `claude` once in Terminal and sign in",
    capabilities: ALL,
    models: null,
    defaultModel: null,
    personalUseOnly: true,
  },
  codex: {
    id: "codex",
    kind: "cli",
    label: "Codex (your ChatGPT plan)",
    vendor: "OpenAI",
    dataNote: "Files are sent to OpenAI",
    signInHint: "Run `codex login` in Terminal",
    capabilities: { ...ALL, pdf: false, reportsCost: false },
    models: null,
    defaultModel: null,
    personalUseOnly: true,
  },
  "gemini-cli": {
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
  },
  anthropic: {
    id: "anthropic",
    kind: "api",
    label: "Anthropic API (your key)",
    vendor: "Anthropic",
    dataNote: "Files are sent to Anthropic",
    signInHint: "Create a key at console.anthropic.com → API keys, then paste it here",
    capabilities: ALL,
    models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
    defaultModel: "claude-opus-5-5",
    personalUseOnly: false,
  },
  openai: {
    id: "openai",
    kind: "api",
    label: "OpenAI API (your key)",
    vendor: "OpenAI",
    dataNote: "Files are sent to OpenAI",
    signInHint: "Create a key at platform.openai.com → API keys, then paste it here",
    capabilities: { ...ALL, reportsCost: false },
    models: null,
    defaultModel: "gpt-6.2-astra",
    personalUseOnly: false,
  },
  fake: {
    id: "fake",
    kind: "api",
    label: "Test provider",
    vendor: "Test",
    dataNote: "Files stay on this computer (test provider)",
    signInHint: "Nothing to sign in to",
    capabilities: ALL,
    models: null,
    defaultModel: null,
    personalUseOnly: false,
  },
  local: {
    id: "local",
    kind: "local",
    label: "Local model (Ollama or LM Studio)",
    vendor: "Local",
    dataNote: "Files stay on this computer",
    signInHint: "Start Ollama or LM Studio, choose its address below, then Check again",
    capabilities: { ...ALL, pdf: false, pdfText: true, image: false },
    models: ["llama3.1:8b", "qwen2.5vl:7b"],
    defaultModel: null,
    personalUseOnly: false,
  },
};

const noUsage = (providerId: AiProviderId): AiUsageSummary => ({
  providerId,
  runs: 0,
  failures: 0,
  inputTokens: 0,
  outputTokens: 0,
  knownCostMicroUsd: "0",
  runsWithoutCost: 0,
  estimatedCostRuns: 0,
});

type Over = Partial<Omit<AiProviderListing, "status">> & { state?: AiProviderListing["status"]["state"] };

function listing(id: AiProviderId, over: Over = {}): AiProviderListing {
  const { state = "connected", ...rest } = over;
  const descriptor = DESCRIPTORS[id];
  if (!descriptor) throw new Error(`no descriptor ${id}`);
  return {
    descriptor,
    status: { state, version: descriptor.kind === "cli" ? "2.1.323" : null, detail: "", problems: [] },
    checked: true,
    enabled: false,
    hasKey: false,
    keyLast4: null,
    usage: noUsage(id),
    lastRun: null,
    ...rest,
  };
}

const SETTINGS: AiSettings = { enabled: [], defaultProvider: null, overrides: {}, models: {}, autoCategorize: true };

function body(providers: AiProviderListing[], settings: Partial<AiSettings> = {}): AiProviders {
  const merged = { ...SETTINGS, ...settings };
  return {
    providers: providers.map((p) => ({ ...p, enabled: merged.enabled.includes(p.descriptor.id) })),
    settings: merged,
  };
}

const STANDARD = [
  listing("claude-code"),
  listing("codex", { state: "installedNotSignedIn" }),
  listing("gemini-cli", { state: "unsupported" }),
  listing("anthropic", { state: "keyMissing" }),
  listing("openai", { state: "keyInvalid", hasKey: true, keyLast4: "9999" }),
];

function routes(providers: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "GET /api/companies": [WORKING, MIRROR],
    [`GET ${co}/tasks`]: [],
    [`GET ${co}/tags`]: { groups: [] },
    [`GET ${co}/business-profile`]: { registeredStates: [] },
    [`GET ${co}/mercury/accounts`]: [],
    [`GET ${co}/source-accounts`]: [],
    [`GET ${co}/mercury/connection`]: {
      connected: false,
      tokenLast4: null,
      org: null,
      syncStart: null,
      status: "notConnected",
      statusMessage: null,
      envFileExists: false,
      hasComparison: false,
    },
    "GET /api/ai/providers": providers,
    "GET /api/ai/usage": [],
    ...extra,
  };
}

const renderSettings = (r: Record<string, unknown>) =>
  renderInShell("/settings", r, [{ path: "settings", element: <SettingsScreen today="2026-11-22" /> }]);
const section = () => screen.findByRole("region", { name: "AI providers" });
const row = async (label: string) => within(await section()).findByRole("group", { name: label });
const puts = (calls: Call[], path: string) => calls.filter((c) => c.method === "PUT" && c.path === path);
const mutationStates = (qc: QueryClient) =>
  qc
    .getMutationCache()
    .getAll()
    .map((m) => m.state);

describe("Settings → AI providers", () => {
  test("the intro, both groups, and every status as text", async () => {
    renderSettings(routes(body(STANDARD)));
    const region = await section();
    expect(region).toHaveTextContent(
      "Maslow Books can use an AI model to read PDF statements and receipts. Pick one you already pay for. Nothing is sent until you turn a provider on.",
    );
    const local = await within(region).findByRole("group", { name: "On this Mac (your subscription)" });
    expect(local).toHaveTextContent("For your personal use on this Mac.");
    expect(within(region).getByRole("group", { name: "API keys" })).toBeInTheDocument();
    const claude = await row("Claude Code (your Claude subscription)");
    expect(claude).toHaveTextContent("Connected");
    expect(claude).toHaveTextContent("Version 2.1.323");
    expect(claude).toHaveTextContent("Reads PDFs · Reads images · Reports usage");
    expect(claude).toHaveTextContent("Files are sent to Anthropic");
    const codex = await row("Codex (your ChatGPT plan)");
    expect(codex).toHaveTextContent("Installed — not signed in");
    expect(codex).toHaveTextContent("Run `codex login` in Terminal");
    expect(codex).toHaveTextContent("Reads images · Reports usage");
    expect(await row("Anthropic API (your key)")).toHaveTextContent("Key needed");
    const openai = await row("OpenAI API (your key)");
    expect(openai).toHaveTextContent("Key rejected");
    expect(openai).toHaveTextContent("Key ••••9999");
    expect(within(openai).getByRole("button", { name: "Replace key" })).toBeInTheDocument();
    expect(within(openai).getByRole("button", { name: "Remove key" })).toBeInTheDocument();
    expect(within(await row("Anthropic API (your key)")).getByRole("button", { name: "Add key" })).toBeInTheDocument();
  });

  test("the switch is off-limits for a CLI that isn't installed, and loading checks nothing", async () => {
    const { calls } = renderSettings(routes(body([listing("claude-code", { state: "notInstalled" })])));
    const claude = await row("Claude Code (your Claude subscription)");
    expect(claude).toHaveTextContent("Not installed");
    expect(claude).toHaveTextContent("Run `claude` once in Terminal and sign in");
    expect(within(claude).getByRole("switch", { name: "Use Claude Code (your Claude subscription)" })).toBeDisabled();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  test("not checked yet: says so as text, and Check again asks the server", async () => {
    let checked = false;
    const { calls } = renderSettings(
      routes(() => body([listing("codex", { state: checked ? "connected" : "installedNotSignedIn", checked })]), {
        "POST /api/ai/providers/codex/check": () => {
          checked = true;
          return { state: "connected", version: "1.0.0", detail: "", problems: [] };
        },
      }),
    );
    const codex = await row("Codex (your ChatGPT plan)");
    expect(codex).toHaveTextContent("Not checked yet");
    expect(codex).not.toHaveTextContent("Installed — not signed in");
    expect(within(codex).getByRole("switch")).toBeDisabled();
    await userEvent.click(within(codex).getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(codex).toHaveTextContent("Connected"));
    expect(calls.filter((c) => c.method === "POST").map((c) => c.path)).toEqual(["/api/ai/providers/codex/check"]);
    expect(within(codex).getByRole("switch")).toBeEnabled();
  });

  test("turning Anthropic on sends PUT /api/ai/settings with it in enabled", async () => {
    const providers = [listing("claude-code"), listing("anthropic", { hasKey: true, keyLast4: "3456" })];
    const { calls } = renderSettings(
      routes(body(providers, { enabled: ["claude-code"] }), {
        "PUT /api/ai/settings": { ...SETTINGS, enabled: ["claude-code", "anthropic"] },
      }),
    );
    const anthropic = await row("Anthropic API (your key)");
    const toggle = within(anthropic).getByRole("switch", { name: "Use Anthropic API (your key)" });
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    await waitFor(() => expect(puts(calls, "/api/ai/settings")).toHaveLength(1));
    expect(puts(calls, "/api/ai/settings")[0]?.body).toEqual({ enabled: ["claude-code", "anthropic"] });
  });

  test("turning off the default provider also clears it as the default and from the overrides", async () => {
    const settings = { enabled: ["claude-code", "anthropic"] as AiProviderId[], defaultProvider: "anthropic" as const };
    const overrides = { statement: "anthropic" as const, receipt: "claude-code" as const };
    const providers = [listing("claude-code"), listing("anthropic", { hasKey: true, keyLast4: "3456" })];
    const { calls } = renderSettings(
      routes(body(providers, { ...settings, overrides }), { "PUT /api/ai/settings": SETTINGS }),
    );
    const anthropic = await row("Anthropic API (your key)");
    await userEvent.click(within(anthropic).getByRole("switch", { name: "Use Anthropic API (your key)" }));
    await waitFor(() => expect(puts(calls, "/api/ai/settings")).toHaveLength(1));
    expect(puts(calls, "/api/ai/settings")[0]?.body).toEqual({
      enabled: ["claude-code"],
      defaultProvider: null,
      overrides: { receipt: "claude-code" },
    });
  });

  test("a provider that is on can be turned off even when its key is rejected", async () => {
    renderSettings(
      routes(
        body([listing("openai", { state: "keyInvalid", hasKey: true, keyLast4: "9999" })], { enabled: ["openai"] }),
      ),
    );
    const openai = await row("OpenAI API (your key)");
    const toggle = within(openai).getByRole("switch", { name: "Use OpenAI API (your key)" });
    expect(toggle).toBeChecked();
    expect(toggle).toBeEnabled();
  });

  test("KeyDialog: a password field never prefilled; afterwards only ••••3456 is in the page", async () => {
    let saved = false;
    const key = "sk-ant-TEST-abcdef123456";
    const { calls, queryClient } = renderSettings(
      routes(() => body([listing("anthropic", saved ? { hasKey: true, keyLast4: "3456" } : { state: "keyMissing" })]), {
        "PUT /api/ai/providers/anthropic/key": () => {
          saved = true;
          return undefined;
        },
      }),
    );
    const anthropic = await row("Anthropic API (your key)");
    const add = within(anthropic).getByRole("button", { name: "Add key" });
    await userEvent.click(add);
    const dialog = await screen.findByRole("dialog", { name: "Add Anthropic API key" });
    const field = within(dialog).getByLabelText("Anthropic API key");
    expect(field).toHaveAttribute("type", "password");
    expect(field).toHaveValue("");
    await userEvent.type(field, key);
    await userEvent.click(within(dialog).getByRole("button", { name: "Save key" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(puts(calls, "/api/ai/providers/anthropic/key")[0]?.body).toEqual({ key });
    await waitFor(() => expect(anthropic).toHaveTextContent("Key ••••3456"));
    expect(document.body.innerHTML).not.toContain("abcdef");
    await waitFor(() => expect(JSON.stringify(mutationStates(queryClient))).not.toContain("abcdef"));
    await userEvent.click(within(anthropic).getByRole("button", { name: "Replace key" }));
    const again = await screen.findByRole("dialog", { name: "Replace Anthropic API key" });
    expect(within(again).getByLabelText("Anthropic API key")).toHaveValue("");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(within(anthropic).getByRole("button", { name: "Replace key" })).toHaveFocus();
  });

  test("Remove key sends DELETE …/key", async () => {
    const { calls } = renderSettings(
      routes(body([listing("anthropic", { hasKey: true, keyLast4: "3456" })]), {
        "DELETE /api/ai/providers/anthropic/key": undefined,
      }),
    );
    await userEvent.click(within(await row("Anthropic API (your key)")).getByRole("button", { name: "Remove key" }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "DELETE" && c.path === "/api/ai/providers/anthropic/key")).toBe(true),
    );
  });

  test("the model select saves the chosen model for that provider", async () => {
    const { calls } = renderSettings(
      routes(body([listing("anthropic", { hasKey: true, keyLast4: "3456" })]), { "PUT /api/ai/settings": SETTINGS }),
    );
    const anthropic = await row("Anthropic API (your key)");
    await userEvent.selectOptions(within(anthropic).getByLabelText("Model"), "claude-haiku-5-5");
    await waitFor(() => expect(puts(calls, "/api/ai/settings")).toHaveLength(1));
    expect(puts(calls, "/api/ai/settings")[0]?.body).toEqual({ models: { anthropic: "claude-haiku-5-5" } });
  });

  test("task choices: enabled providers only; Codex can't take statements (can't read PDFs)", async () => {
    const providers = [listing("claude-code"), listing("codex"), listing("anthropic", { hasKey: true })];
    const { calls } = renderSettings(
      routes(body(providers, { enabled: ["claude-code", "codex"] }), { "PUT /api/ai/settings": SETTINGS }),
    );
    const region = await section();
    const fallback = await within(region).findByLabelText("Default provider");
    const names = (select: HTMLElement) =>
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent);
    expect(names(fallback)).toEqual(["None", "Claude Code (your Claude subscription)", "Codex (your ChatGPT plan)"]);
    const statements = within(region).getByLabelText("Reading statements");
    const codex = within(statements).getByRole("option", { name: "Codex (your ChatGPT plan) — can't read PDFs" });
    expect(codex).toBeDisabled();
    expect(within(statements).getByRole("option", { name: "Use default" })).toBeEnabled();
    const receipts = within(region).getByLabelText("Reading receipts");
    expect(within(receipts).getByRole("option", { name: "Codex (your ChatGPT plan)" })).toBeEnabled();
    expect(within(region).getByLabelText("Suggesting categories")).toBeInTheDocument();
    await userEvent.selectOptions(receipts, "codex");
    await waitFor(() => expect(puts(calls, "/api/ai/settings")).toHaveLength(1));
    expect(puts(calls, "/api/ai/settings")[0]?.body).toEqual({ overrides: { receipt: "codex" } });
  });

  test("usage over the last 30 days: reported, estimated, included in the subscription, and not reported", async () => {
    const usage: AiUsageSummary[] = [
      {
        ...noUsage("anthropic"),
        runs: 3,
        failures: 1,
        inputTokens: 12000,
        outputTokens: 800,
        knownCostMicroUsd: "420000",
        estimatedCostRuns: 3,
      },
      {
        ...noUsage("claude-code"),
        runs: 1,
        inputTokens: 500,
        outputTokens: 50,
        knownCostMicroUsd: "420000",
        estimatedCostRuns: 1,
      },
      { ...noUsage("openai"), runs: 2, inputTokens: 900, outputTokens: 90, runsWithoutCost: 2 },
      { ...noUsage("fake"), runs: 1, inputTokens: 10, outputTokens: 1, knownCostMicroUsd: "420000" },
    ];
    const providers = [listing("claude-code"), listing("anthropic"), listing("openai"), listing("fake")];
    const { fetch } = renderSettings(routes(body(providers), { "GET /api/ai/usage": usage }));
    await userEvent.click(await within(await section()).findByText("Usage details"));
    const table = await within(await section()).findByRole("table", { name: "AI usage, last 30 days" });
    const cells = (label: string) =>
      within(within(table).getByRole("rowheader", { name: label }).closest("tr") as HTMLElement)
        .getAllByRole("cell")
        .map((c) => c.textContent);
    expect(cells("Anthropic API (your key)")).toEqual(["3", "1", "12,000", "800", "$0.42 est."]);
    expect(cells("Claude Code (your Claude subscription)")).toEqual([
      "1",
      "0",
      "500",
      "50",
      "$0.42 est. · included in your subscription",
    ]);
    expect(cells("OpenAI API (your key)")).toEqual(["2", "0", "900", "90", "not reported"]);
    expect(cells("Test provider")).toEqual(["1", "0", "10", "1", "$0.42"]);
    expect(requestedUrls(fetch).some((u) => u.endsWith("/api/ai/usage?since=2026-10-23"))).toBe(true);
  });

  it("has no Test a run or Gemini CLI", async () => {
    renderSettings(routes(body(STANDARD, { enabled: ["claude-code"] })));
    const region = await section();
    await row("Claude Code (your Claude subscription)");
    expect(within(region).queryByRole("button", { name: "Test a run" })).not.toBeInTheDocument();
    expect(within(region).queryByText(/Gemini/)).not.toBeInTheDocument();
    expect(within(region).queryByRole("group", { name: "Gemini CLI" })).not.toBeInTheDocument();
    // The other CLI and the keyed providers are still there.
    expect(within(region).getByRole("group", { name: "Codex (your ChatGPT plan)" })).toBeInTheDocument();
  });

  it("keeps the usage table behind a collapsed Usage details", async () => {
    const usage = [{ ...noUsage("anthropic"), runs: 3, inputTokens: 12000, outputTokens: 800 }];
    renderSettings(routes(body(STANDARD), { "GET /api/ai/usage": usage }));
    const summary = await within(await section()).findByText("Usage details");
    const disclosure = summary.closest("details");
    expect(disclosure).not.toHaveAttribute("open");
    await userEvent.click(summary);
    expect(disclosure).toHaveAttribute("open");
    expect(
      within(disclosure as HTMLElement).getByRole("table", { name: "AI usage, last 30 days" }),
    ).toBeInTheDocument();
  });

  describe("last run (P5-16)", () => {
    afterEach(() => {
      localStorage.clear();
    });

    test("a provider whose last run failed says so beside Connected", async () => {
      // 04:30 UTC on Nov 25 is the evening of Nov 24 on this machine (TZ=America/Los_Angeles).
      const lastRun = { ok: false, errorCode: "AUTH_FAILED" as const, at: "2026-11-25T04:30:00.000Z" };
      const providers = [
        listing("claude-code", { lastRun }),
        listing("codex", { lastRun: { ok: true, errorCode: null, at: "2026-11-25T04:30:00.000Z" } }),
      ];
      renderSettings(routes(body(providers)));
      const claude = await row("Claude Code (your Claude subscription)");
      expect(within(claude).getByText(/^Connected/)).toHaveTextContent(
        "Connected · last run failed (The AI provider didn't accept the sign-in or key) on Nov 24, 2026",
      );
      expect(claude).not.toHaveTextContent("AUTH_FAILED");
      const codex = await row("Codex (your ChatGPT plan)");
      expect(codex).toHaveTextContent("Connected");
      expect(codex).not.toHaveTextContent("last run failed");
    });
  });
});

describe("On this computer", () => {
  const LOCAL_LABEL = "Local model (Ollama or LM Studio)";
  const PRESETS = { ollama: "http://localhost:11434/v1", lmStudio: "http://localhost:1234/v1" };
  const LOCAL: LocalModelSettingsBody = {
    preset: "ollama",
    address: PRESETS.ollama,
    textModel: null,
    photoModel: null,
    presets: PRESETS,
  };
  /** The local provider's listing; `textModel` is its descriptor's `defaultModel`, `photoModel` its `image`. */
  const localListing = (over: Over = {}, models: { textModel?: string | null; photoModel?: string | null } = {}) => {
    const base = DESCRIPTORS.local as AiProviderDescriptor;
    const descriptor = {
      ...base,
      defaultModel: models.textModel ?? null,
      capabilities: { ...base.capabilities, image: (models.photoModel ?? null) !== null },
    };
    return listing("local", { descriptor, ...over });
  };
  const localRow = () => row(LOCAL_LABEL);
  /** The label as a regular expression (its brackets taken literally). */
  const LABEL_RE = LOCAL_LABEL.replace(/[()]/g, "\\$&");

  it("shows the local model with Files stay on this computer", async () => {
    renderSettings(routes(body([...STANDARD, localListing()]), { "GET /api/ai/local": LOCAL }));
    const group = await within(await section()).findByRole("group", { name: "On this computer" });
    const local = await within(group).findByRole("group", { name: LOCAL_LABEL });
    expect(local).toHaveTextContent("Files stay on this computer");
    expect(local).toHaveTextContent("Reads PDFs (their text)");
    expect(local).toHaveTextContent("Runs on this Mac with Ollama or LM Studio. Files stay on this computer.");
    expect(local).toHaveTextContent("For text, try llama3.1 or qwen2.5. For receipt photos, try qwen2.5vl or gemma3.");
    expect(local).toHaveTextContent("This can take a few minutes on a local model.");
    expect(local).toHaveTextContent(
      "If a long statement comes back short, raise the model's context length in Ollama or LM Studio.",
    );
    expect(local).toHaveTextContent("Scanned PDFs need another provider.");
    expect(await within(local).findByLabelText("Address")).toHaveValue(PRESETS.ollama);
  });

  it("Use Ollama saves the preset and doesn't check it", async () => {
    const { calls } = renderSettings(
      routes(body([localListing()]), {
        "GET /api/ai/local": { ...LOCAL, preset: "lmStudio", address: PRESETS.lmStudio },
        "PUT /api/ai/local": LOCAL,
      }),
    );
    await userEvent.click(await within(await localRow()).findByRole("button", { name: "Use Ollama" }));
    await waitFor(() => expect(puts(calls, "/api/ai/local")).toHaveLength(1));
    expect(puts(calls, "/api/ai/local")[0]?.body).toEqual({ preset: "ollama" });
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
  });

  it("a typed address off this computer shows the reason", async () => {
    const reason = "Use an address on this computer: localhost, 127.0.0.1 or [::1].";
    const { calls } = renderSettings(
      routes(body([localListing()]), {
        "GET /api/ai/local": LOCAL,
        "PUT /api/ai/local": apiError(422, "NOT_LOCAL", reason),
      }),
    );
    const local = await localRow();
    const field = await within(local).findByLabelText("Address");
    await userEvent.clear(field);
    await userEvent.type(field, "http://10.0.0.2:11434/v1");
    await userEvent.click(within(local).getByRole("button", { name: "Save address" }));
    await waitFor(() => expect(within(local).getByRole("alert")).toHaveTextContent(reason));
    expect(puts(calls, "/api/ai/local")[0]?.body).toEqual({ address: "http://10.0.0.2:11434/v1" });
  });

  it("choosing models saves textModel and photoModel", async () => {
    const { calls } = renderSettings(
      routes(body([localListing()]), { "GET /api/ai/local": LOCAL, "PUT /api/ai/local": LOCAL }),
    );
    const local = await localRow();
    await userEvent.selectOptions(await within(local).findByLabelText("Model for text"), "llama3.1:8b");
    await waitFor(() => expect(puts(calls, "/api/ai/local")).toHaveLength(1));
    await userEvent.selectOptions(within(local).getByLabelText("Model for receipt photos (optional)"), "qwen2.5vl:7b");
    await waitFor(() => expect(puts(calls, "/api/ai/local")).toHaveLength(2));
    expect(puts(calls, "/api/ai/local").map((c) => c.body)).toEqual([
      { textModel: "llama3.1:8b" },
      { photoModel: "qwen2.5vl:7b" },
    ]);
  });

  it("Use stays off until a text model is chosen", async () => {
    let textModel: string | null = null;
    renderSettings(
      routes(() => body([localListing({}, { textModel })]), {
        "GET /api/ai/local": () => ({ ...LOCAL, textModel }),
        "PUT /api/ai/local": () => {
          textModel = "llama3.1:8b";
          return { ...LOCAL, textModel };
        },
      }),
    );
    const local = await localRow();
    const use = within(local).getByRole("switch", { name: `Use ${LOCAL_LABEL}` });
    expect(use).toBeDisabled();
    await userEvent.selectOptions(await within(local).findByLabelText("Model for text"), "llama3.1:8b");
    await waitFor(() => expect(within(local).getByRole("switch", { name: `Use ${LOCAL_LABEL}` })).toBeEnabled());
  });

  it("Not running says how to start it", async () => {
    renderSettings(routes(body([localListing({ state: "serverNotRunning" })]), { "GET /api/ai/local": LOCAL }));
    const local = await localRow();
    expect(local).toHaveTextContent("Not running");
    expect(local).toHaveTextContent("Start Ollama or LM Studio, choose its address below, then Check again");
  });

  it("the local key dialog doesn't call it an API key", async () => {
    renderSettings(
      routes(body([localListing(), listing("openai", { state: "keyMissing" })]), { "GET /api/ai/local": LOCAL }),
    );
    const local = await localRow();
    await userEvent.click(within(local).getByRole("button", { name: "Add key (optional)" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Add a key for the local model (only if LM Studio asks for one)",
    });
    expect(dialog).not.toHaveTextContent("Local API");
    expect(local).not.toHaveTextContent("Local API");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(within(await row("OpenAI API (your key)")).getByRole("button", { name: "Add key" }));
    expect(await screen.findByRole("dialog", { name: "Add OpenAI API key" })).toBeInTheDocument();
  });

  it("local can be chosen for statements, receipts and suggestions", async () => {
    const local = localListing({}, { textModel: "llama3.1:8b" });
    renderSettings(routes(body([local], { enabled: ["local"] }), { "GET /api/ai/local": LOCAL }));
    const region = await section();
    await within(region).findByLabelText("Reading statements");
    const option = (label: string) =>
      within(within(region).getByLabelText(label)).getByRole("option", { name: new RegExp(`^${LABEL_RE}`) });
    for (const label of ["Reading statements", "Reading receipts", "Suggesting categories"]) {
      expect(option(label)).toBeEnabled();
    }
    expect(option("Reading statements")).toHaveTextContent(new RegExp(`^${LABEL_RE}$`));
    expect(option("Suggesting categories")).toHaveTextContent(new RegExp(`^${LABEL_RE}$`));
    expect(option("Reading receipts")).toHaveTextContent(
      `${LOCAL_LABEL} — PDF receipts only until you choose a photo model`,
    );
  });

  /** The local listing with `models` as the last Check again found them (null: not checked yet). */
  const withModels = (models: string[] | null) => {
    const base = localListing();
    return { ...base, descriptor: { ...base.descriptor, models } };
  };

  it("Use LM Studio saves its preset; the pressed button follows the saved settings", async () => {
    let saved: LocalModelSettingsBody = LOCAL;
    const { calls } = renderSettings(
      routes(body([localListing()]), {
        "GET /api/ai/local": () => saved,
        "PUT /api/ai/local": () => {
          saved = { ...LOCAL, preset: "lmStudio", address: PRESETS.lmStudio };
          return saved;
        },
      }),
    );
    const local = await localRow();
    const ollama = await within(local).findByRole("button", { name: "Use Ollama" });
    const lm = within(local).getByRole("button", { name: "Use LM Studio" });
    expect(ollama).toHaveAttribute("aria-pressed", "true");
    expect(lm).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(lm);
    await waitFor(() => expect(puts(calls, "/api/ai/local")).toHaveLength(1));
    expect(puts(calls, "/api/ai/local")[0]?.body).toEqual({ preset: "lmStudio" });
    await waitFor(() =>
      expect(within(local).getByRole("button", { name: "Use LM Studio" })).toHaveAttribute("aria-pressed", "true"),
    );
    expect(within(local).getByRole("button", { name: "Use Ollama" })).toHaveAttribute("aria-pressed", "false");
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
  });

  it("before Check again, it shows the saved models and says to check", async () => {
    renderSettings(routes(body([withModels(null)]), { "GET /api/ai/local": { ...LOCAL, textModel: "llama3.1:8b" } }));
    const local = await localRow();
    await waitFor(() =>
      expect(local).toHaveTextContent(
        "Model for text: llama3.1:8b · Model for receipt photos: none. Check again to list the models on this computer.",
      ),
    );
    expect(within(local).queryByLabelText("Model for text")).toBeNull();
  });

  it("when Check again found no models, it says to download one, not to choose one", async () => {
    renderSettings(routes(body([withModels([])]), { "GET /api/ai/local": LOCAL }));
    const local = await localRow();
    await waitFor(() =>
      expect(local).toHaveTextContent(
        "No models on this computer yet. Download one in Ollama or LM Studio (for example llama3.1), then Check again.",
      ),
    );
    expect(local).not.toHaveTextContent("Check again to list the models");
    expect(within(local).queryByLabelText("Model for text")).toBeNull();
    expect(findRetiredWords(local.textContent ?? "")).toEqual([]);
  });

  it("a saved model the server no longer lists stays the chosen one", async () => {
    renderSettings(routes(body([localListing()]), { "GET /api/ai/local": { ...LOCAL, textModel: "mistral:7b" } }));
    const select = await within(await localRow()).findByLabelText("Model for text");
    expect(select).toHaveValue("mistral:7b");
    const options = within(select)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toEqual(["Choose a model", "mistral:7b", "llama3.1:8b", "qwen2.5vl:7b"]);
  });

  it("Choose a model and None clear the model (null)", async () => {
    const saved = { ...LOCAL, textModel: "llama3.1:8b", photoModel: "qwen2.5vl:7b" };
    const { calls } = renderSettings(
      routes(body([localListing()]), { "GET /api/ai/local": saved, "PUT /api/ai/local": saved }),
    );
    const local = await localRow();
    await userEvent.selectOptions(await within(local).findByLabelText("Model for receipt photos (optional)"), "");
    await waitFor(() => expect(puts(calls, "/api/ai/local")).toHaveLength(1));
    await userEvent.selectOptions(within(local).getByLabelText("Model for text"), "");
    await waitFor(() => expect(puts(calls, "/api/ai/local")).toHaveLength(2));
    expect(puts(calls, "/api/ai/local").map((c) => c.body)).toEqual([{ photoModel: null }, { textModel: null }]);
  });

  it("a failed read of the local settings shows the alert", async () => {
    renderSettings(
      routes(body([localListing()]), {
        "GET /api/ai/local": apiError(500, "INTERNAL", "Couldn't read the local model's settings."),
      }),
    );
    const local = await localRow();
    await waitFor(() => expect(within(local).getByRole("alert")).toHaveTextContent("Couldn't read"));
    expect(within(local).queryByLabelText("Address")).toBeNull();
  });

  it("the local section speaks plainly", async () => {
    renderSettings(routes(body([localListing({}, { textModel: "llama3.1:8b" })]), { "GET /api/ai/local": LOCAL }));
    const group = await within(await section()).findByRole("group", { name: "On this computer" });
    await within(group).findByLabelText("Model for text");
    expect(findRetiredWords(group.textContent ?? "")).toEqual([]);
  });
});
