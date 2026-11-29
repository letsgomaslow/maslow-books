import type { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { type ContractorSummary, ContractorsScreen, type Payee, type PayeeCandidate } from "../src/index";
import { type Call, defaultRoutes, MockReply, renderInShell, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;
const FAQ =
  "https://www.irs.gov/faqs/small-business-self-employed-other-business/form-1099-misc-independent-contractors";
const TIN = "00-0001234";

const row = (over: Partial<ContractorSummary["rows"][number]>): ContractorSummary["rows"][number] => ({
  payeeId: "p-ada",
  name: "Ada Contracting",
  entityType: "individual",
  tinMasked: "••-•••1234",
  w9ReceivedOn: "2026-02-01",
  reportableCents: "960000",
  excludedCents: "61250",
  exclusions: [{ reason: "cardPayment", amountCents: "61250" }],
  needs1099: true,
  missing: [],
  exemptReason: null,
  ...over,
});

const SUMMARY: ContractorSummary = {
  taxYear: 2026,
  thresholdCents: "200000",
  thresholdSource: FAQ,
  thresholdNote: null,
  dueDate: "2027-01-31",
  dueSource: "https://www.irs.gov/pub/irs-pdf/p1099.pdf",
  dueNote: "Jan 31, 2027 is a Sunday: the IRS accepts it on the next business day, Feb 1, 2027.",
  rows: [
    row({}),
    // Precedence (ruling F20): exempt, then below threshold, then missing, then needs a 1099.
    row({ payeeId: "p-bea", name: "Bea Design", missing: ["tin", "w9"], tinMasked: null, w9ReceivedOn: null }),
    row({
      payeeId: "p-cal",
      name: "Cal Writes",
      reportableCents: "150000",
      excludedCents: "0",
      exclusions: [],
      needs1099: false,
      missing: ["tin"],
    }),
    row({
      payeeId: "p-dee",
      name: "Dee Corp",
      entityType: "corporation",
      needs1099: false,
      exemptReason: "corporation",
      missing: ["tin", "w9", "address", "entityType"],
      exclusions: [
        { reason: "paymentApp", amountCents: "30000" },
        { reason: "refund", amountCents: "1000" },
      ],
      excludedCents: "31000",
    }),
  ],
};

const ADA: Payee = {
  id: "p-ada",
  name: "Ada Contracting",
  is1099: true,
  entityType: "individual",
  legalServices: false,
  tinType: "ein",
  tinMasked: "••-•••1234",
  w9ReceivedOn: "2026-02-01",
  addressStreet: "1 Test Way",
  addressCity: "Sampletown",
  addressState: "OR",
  addressZip: "97000",
  email: null,
  archived: false,
  aliasKeys: ["ADA CONTRACTING"],
};

const CANDIDATES: PayeeCandidate[] = [
  { aliasKey: "NORTHWIND CLOUD", sampleDescription: "Northwind Cloud 0423", payments: 4, totalCents: "120000" },
];

function renderAt(path = "/taxes/contractors?year=2026", extra: Record<string, unknown> = {}) {
  return renderInShell(
    path,
    {
      ...defaultRoutes(),
      [`GET ${co}/contractors`]: SUMMARY,
      [`GET ${co}/payees`]: [ADA],
      [`GET ${co}/payees/candidates`]: CANDIDATES,
      [`POST ${co}/payees/p-ada/reveal-tin`]: { tin: TIN },
      [`PUT ${co}/payees/p-ada`]: (c: Call) => ({ ...ADA, ...(c.body as object) }),
      [`POST ${co}/payees`]: (c: Call) => ({ ...ADA, id: "p-new", ...(c.body as object) }),
      ...extra,
    },
    [{ path: "taxes/contractors", element: <ContractorsScreen today="2026-11-23" /> }],
  );
}

/** Every mutation the cache still holds: its variables and state. */
const mutationStates = (qc: QueryClient) =>
  qc
    .getMutationCache()
    .getAll()
    .map((m) => m.state);

const cells = (name: string) =>
  within(screen.getByRole("row", { name: new RegExp(`^${name}`) }))
    .getAllByRole("cell")
    .map((c) => c.textContent);

describe("1099 contractors screen", () => {
  test("the header sentence comes from the due date and threshold, with the IRS source", async () => {
    renderAt();
    expect(await screen.findByRole("heading", { level: 1, name: "1099 contractors" })).toBeInTheDocument();
    expect(
      await screen.findByText(
        "File Form 1099-NEC and send copies by Jan 31, 2027 for payments of $2,000 or more in 2026",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /IRS source/ })).toHaveAttribute("href", FAQ);
    expect(screen.getByText(SUMMARY.dueNote ?? "")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Tax year" })).toHaveValue("2026");
  });

  test("statuses and exclusions are text, in the ruled order", async () => {
    renderAt();
    await screen.findByRole("button", { name: "Ada Contracting" });
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).toEqual(["Name", "Entity type", "Tax ID", "W-9", "Reportable", "Excluded", "Status"]);
    expect(cells("Ada Contracting")).toEqual([
      "Ada Contracting",
      "Individual",
      "••-•••1234",
      "Feb 1, 2026",
      "9,600.00",
      "612.50Card payment 612.50",
      "Needs a 1099",
    ]);
    expect(cells("Bea Design").at(-1)).toBe("Missing: Tax ID, W-9");
    expect(cells("Bea Design")[2]).toBe("Not on file");
    expect(cells("Cal Writes").at(-1)).toBe("Below threshold");
    expect(cells("Dee Corp").at(-1)).toBe("Exempt: corporation");
    expect(cells("Dee Corp")[5]).toBe("310.00Payment app 300.00; Refund netted 10.00");
  });

  test("Show TIN calls reveal, and the full TIN leaves the DOM when the panel closes", async () => {
    const user = userEvent.setup();
    const { calls } = renderAt();
    const trigger = await screen.findByRole("button", { name: "Ada Contracting" });
    await user.click(trigger);
    const panel = await screen.findByRole("dialog", { name: "Ada Contracting" });
    const tin = within(panel).getByLabelText("Tax ID");
    // Masked on screen, but not a password field: browsers must not offer to save a TIN to their password store.
    expect(tin).toHaveAttribute("type", "text");
    expect(tin).toHaveClass("mb-input--secret");
    expect(tin).toHaveAttribute("autocomplete", "off");
    expect(tin).toHaveAttribute("spellcheck", "false");
    expect(tin).toHaveAttribute("data-1p-ignore");
    expect(tin).toHaveAttribute("data-lpignore", "true");
    expect(panel.querySelector('input[type="password"]')).toBeNull();
    expect(tin).toHaveValue("");
    expect(within(panel).getByText("Leave blank to keep ••-•••1234")).toBeInTheDocument();
    expect(screen.queryByText(TIN)).not.toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "Show tax ID" }));
    expect(await within(panel).findByText(TIN)).toBeInTheDocument();
    expect(calls.filter((c) => c.path === `${co}/payees/p-ada/reveal-tin`)).toHaveLength(1);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByText(TIN)).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(TIN);
    expect(trigger).toHaveFocus();
  });

  test("saving with a blank TIN leaves tin out of the body", async () => {
    const user = userEvent.setup();
    const { calls } = renderAt();
    await user.click(await screen.findByRole("button", { name: "Ada Contracting" }));
    const panel = await screen.findByRole("dialog", { name: "Ada Contracting" });
    await user.selectOptions(within(panel).getByLabelText("Entity type"), "soleProprietor");
    await user.click(within(panel).getByRole("button", { name: "Save payee" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const body = calls.find((c) => c.method === "PUT")?.body as Record<string, unknown>;
    expect(body).not.toHaveProperty("tin");
    expect(body).toMatchObject({
      name: "Ada Contracting",
      is1099: true,
      entityType: "soleProprietor",
      tinType: "ein",
      aliasKeys: ["ADA CONTRACTING"],
    });
  });

  test("a typed TIN is sent; an INVALID_TIN refusal shows beside the TIN field", async () => {
    const user = userEvent.setup();
    const refusal = {
      error: {
        code: "VALIDATION_ERROR",
        message: "An EIN must be 9 digits, written NN-NNNNNNN",
        details: { issues: [{ path: "tin", message: "An EIN must be 9 digits, written NN-NNNNNNN" }] },
      },
    };
    const { calls, queryClient } = renderAt(undefined, { [`PUT ${co}/payees/p-ada`]: new MockReply(400, refusal) });
    await user.click(await screen.findByRole("button", { name: "Ada Contracting" }));
    const panel = await screen.findByRole("dialog", { name: "Ada Contracting" });
    await user.type(within(panel).getByLabelText("Tax ID"), "12-345");
    await user.click(within(panel).getByRole("button", { name: "Save payee" }));
    const tin = within(panel).getByLabelText("Tax ID");
    await waitFor(() => expect(tin).toHaveAttribute("aria-invalid", "true"));
    expect(within(panel).getByText("An EIN must be 9 digits, written NN-NNNNNNN")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PUT")?.body).toMatchObject({ tin: "12-345" });
    // The refused TIN isn't kept in the mutation cache either (the field still holds it, for correcting).
    expect(JSON.stringify(mutationStates(queryClient))).not.toContain("12-345");
  });

  test("a typed TIN leaves the mutation cache once the save settles", async () => {
    const user = userEvent.setup();
    const { calls, queryClient } = renderAt();
    await user.click(await screen.findByRole("button", { name: "Ada Contracting" }));
    const panel = await screen.findByRole("dialog", { name: "Ada Contracting" });
    await user.type(within(panel).getByLabelText("Tax ID"), "12-3456789");
    await user.click(within(panel).getByRole("button", { name: "Save payee" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === "PUT")?.body).toMatchObject({ tin: "12-3456789" });
    await waitFor(() => expect(JSON.stringify(mutationStates(queryClient))).not.toContain("3456789"));
    expect(mutationStates(queryClient).some((m) => m.variables !== undefined)).toBe(false);
  });

  test("Enter in Add a payee key adds the key and doesn't save; Save then sends it", async () => {
    const user = userEvent.setup();
    const { calls } = renderAt();
    await user.click(await screen.findByRole("button", { name: "Ada Contracting" }));
    const panel = await screen.findByRole("dialog", { name: "Ada Contracting" });
    const field = within(panel).getByLabelText("Add a payee key");
    await user.type(field, "ada llc{Enter}");
    expect(within(within(panel).getByRole("list", { name: "Payee keys" })).getByText("ADA LLC")).toBeInTheDocument();
    expect(field).toHaveValue("");
    expect(field).toHaveFocus();
    expect(within(panel).getByRole("button", { name: "Save payee" })).toBeEnabled();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    await user.click(within(panel).getByRole("button", { name: "Save payee" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1);
    expect(calls.find((c) => c.method === "PUT")?.body).toMatchObject({ aliasKeys: ["ADA CONTRACTING", "ADA LLC"] });
  });

  test("Find contractors lists payee keys; Mark as contractor creates a payee with that key", async () => {
    const user = userEvent.setup();
    let marked = false;
    const { calls } = renderAt(undefined, {
      [`GET ${co}/payees/candidates`]: () => (marked ? [] : CANDIDATES),
      [`POST ${co}/payees`]: (c: Call) => {
        marked = true;
        return { ...ADA, id: "p-new", ...(c.body as object) };
      },
    });
    await user.click(await screen.findByRole("button", { name: "Find contractors" }));
    const panel = await screen.findByRole("dialog", { name: "Find contractors" });
    expect(await within(panel).findByText("Northwind Cloud 0423")).toBeInTheDocument();
    expect(within(panel).getByText("1,200.00")).toBeInTheDocument();
    expect(calls.some((c) => c.path === `${co}/payees/candidates`)).toBe(true);
    await user.click(within(panel).getByRole("button", { name: "Mark Northwind Cloud as contractor" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === `${co}/payees`)).toBe(true));
    expect(calls.find((c) => c.method === "POST" && c.path === `${co}/payees`)?.body).toEqual({
      name: "Northwind Cloud",
      is1099: true,
      aliasKeys: ["NORTHWIND CLOUD"],
    });
    // The marked row leaves the list; focus stays in the panel, so Esc still closes it and returns focus.
    await waitFor(() => expect(within(panel).queryByText("Northwind Cloud 0423")).not.toBeInTheDocument());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Find contractors" })).toHaveFocus();
  });

  test("the Payees table in the side panel (a portal) states its table roles, which a phone's stacking needs (R22)", async () => {
    renderAt(undefined, { [`GET ${co}/payees/candidates`]: CANDIDATES });
    await userEvent.click(await screen.findByRole("button", { name: "Find contractors" }));
    const panel = await screen.findByRole("dialog", { name: "Find contractors" });
    const table = await within(panel).findByRole("table", { name: "Payees" });
    expect(table.closest("main")).toBeNull();
    expect(table).toHaveAttribute("role", "table");
    for (const group of table.querySelectorAll("thead, tbody")) expect(group).toHaveAttribute("role", "rowgroup");
    for (const row of table.querySelectorAll("tr")) expect(row).toHaveAttribute("role", "row");
    for (const head of table.querySelectorAll("th")) expect(head).toHaveAttribute("role", "columnheader");
    for (const cell of table.querySelectorAll("td")) expect(cell).toHaveAttribute("role", "cell");
  });

  test("a payee unchecked as a contractor is listed under Not 1099 contractors, and re-checking brings it back", async () => {
    const user = userEvent.setup();
    const bob: Payee = { ...ADA, id: "p-bob", name: "Bob Hauling", is1099: false, aliasKeys: ["BOB HAULING"] };
    let marked = false;
    const bobRow = row({
      payeeId: "p-bob",
      name: "Bob Hauling",
      reportableCents: "300000",
      exclusions: [],
      excludedCents: "0",
    });
    const { calls } = renderAt(undefined, {
      [`GET ${co}/payees`]: () => [ADA, { ...bob, is1099: marked }],
      [`GET ${co}/contractors`]: () => ({ ...SUMMARY, rows: marked ? [...SUMMARY.rows, bobRow] : SUMMARY.rows }),
      [`PUT ${co}/payees/p-bob`]: (c: Call) => {
        marked = (c.body as { is1099: boolean }).is1099;
        return { ...bob, ...(c.body as object) };
      },
    });
    await screen.findByRole("button", { name: "Ada Contracting" });
    expect(screen.queryByRole("row", { name: /^Bob Hauling/ })).not.toBeInTheDocument();
    const others = await screen.findByText("Not 1099 contractors (1)");
    await user.click(others);
    await user.click(screen.getByRole("button", { name: "Bob Hauling" }));
    const panel = await screen.findByRole("dialog", { name: "Bob Hauling" });
    const box = within(panel).getByRole("checkbox", { name: "1099 contractor" });
    expect(box).not.toBeChecked();
    await user.click(box);
    await user.click(within(panel).getByRole("button", { name: "Save payee" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === "PUT")?.body).toMatchObject({ is1099: true, aliasKeys: ["BOB HAULING"] });
    expect(await screen.findByRole("row", { name: /^Bob Hauling/ })).toBeInTheDocument();
    expect(cells("Bob Hauling")[4]).toBe("3,000.00");
    expect(screen.queryByText(/Not 1099 contractors/)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "1099 contractors" })).toHaveFocus();
  });

  test("a reversed payment reads as Reversed", async () => {
    const reversed = row({ exclusions: [{ reason: "reversed", amountCents: "240000" }], excludedCents: "240000" });
    renderAt(undefined, { [`GET ${co}/contractors`]: { ...SUMMARY, rows: [reversed] } });
    await screen.findByRole("button", { name: "Ada Contracting" });
    expect(cells("Ada Contracting")[5]).toBe("2,400.00Reversed 2,400.00");
  });

  test("the Taxes pills link to 1099 contractors, the current one", async () => {
    renderAt();
    const nav = await screen.findByRole("navigation", { name: "In this section" });
    const pill = within(nav).getByRole("link", { name: "1099 contractors" });
    expect(pill).toHaveAttribute("href", "/taxes/contractors");
    expect(pill).toHaveAttribute("aria-current", "page");
  });
});
