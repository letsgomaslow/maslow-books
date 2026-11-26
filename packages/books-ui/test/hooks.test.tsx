import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { useCompany, useTransactions } from "../src/index";
import { TestProviders, WORKING } from "./helpers";

const OTHER = { ...WORKING, id: "co-other", name: "Other books" };

const row = (id: string) => ({ bankTransactionId: id, entryId: id, description: id });

function TransactionsProbe() {
  const { company, setCompanyId } = useCompany();
  const tx = useTransactions({ from: "2026-01-01", to: "2026-01-31" });
  return (
    <div>
      <p>{`company:${company?.name ?? "none"}`}</p>
      <ul>
        {(tx.data?.rows ?? []).map((r) => (
          <li key={r.entryId}>{r.description}</li>
        ))}
      </ul>
      <button type="button" onClick={() => setCompanyId(OTHER.id)}>
        Switch
      </button>
    </div>
  );
}

describe("query hooks", () => {
  test("switching company never shows the previous company's rows while the new ones load", async () => {
    let releaseMirror: () => void = () => {};
    const mirrorGate = new Promise<void>((resolve) => {
      releaseMirror = resolve;
    });
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const path = new URL(String(input), "http://localhost").pathname;
      if (path === "/api/companies") return json([WORKING, OTHER]);
      if (path.endsWith(`${WORKING.id}/transactions`)) return json({ rows: [row("working-row")], total: 1 });
      if (path.endsWith(`${OTHER.id}/transactions`)) {
        await mirrorGate;
        return json({ rows: [row("other-row")], total: 1 });
      }
      return json([]);
    }) as typeof fetch;

    render(
      <TestProviders fetch={fetchImpl}>
        <TransactionsProbe />
      </TestProviders>,
    );
    expect(await screen.findByText("working-row")).toBeInTheDocument();
    act(() => screen.getByRole("button", { name: "Switch" }).click());
    expect(await screen.findByText("company:Other books")).toBeInTheDocument();
    expect(screen.queryByText("working-row")).not.toBeInTheDocument();
    releaseMirror();
    await waitFor(() => expect(screen.getByText("other-row")).toBeInTheDocument());
  });
});
