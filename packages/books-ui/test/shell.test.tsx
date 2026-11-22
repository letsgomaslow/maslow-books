import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, test } from "vitest";
import { AppShell, BOOKS_NAV, COMPANY_STORAGE_KEY, useCompany, useSetReview } from "../src/index";
import { defaultRoutes, MIRROR, mockFetch, TestProviders, WORKING } from "./helpers";

const BANNER = "Mercury mirror — read-only copy for comparison";

function Probe() {
  const { company, readOnly } = useCompany();
  const setReview = useSetReview();
  const [error, setError] = useState("");
  const tryWrite = () =>
    setReview.mutateAsync({ entryIds: ["e1"], status: "reviewed" }).catch((e: { code?: string }) => {
      setError(e.code ?? "unknown");
    });
  return (
    <div>
      <p>{`company:${company?.name ?? "none"} readOnly:${String(readOnly)}`}</p>
      <button type="button" onClick={tryWrite}>
        Try write
      </button>
      <p>{`error:${error}`}</p>
    </div>
  );
}

function renderShell(fetchImpl: typeof fetch) {
  return render(
    <TestProviders fetch={fetchImpl}>
      <AppShell nav={BOOKS_NAV}>
        <Probe />
      </AppShell>
    </TestProviders>,
  );
}

describe("AppShell and company selection", () => {
  test("opens on Working books with no banner and the full left nav", async () => {
    const { fetch } = mockFetch({ ...defaultRoutes(), [`GET /api/companies/${WORKING.id}/tasks`]: [{}, {}, {}] });
    renderShell(fetch);
    expect(await screen.findByText("company:Working books readOnly:false")).toBeInTheDocument();
    expect(screen.queryByText(BANNER)).not.toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Books" });
    for (const label of ["Home", "Transactions", "Cleanup tasks", "Journal entries", "Invoices", "Chart of accounts"]) {
      expect(within(nav).getByRole("link", { name: new RegExp(`^${label}`) })).toBeInTheDocument();
    }
    for (const label of ["Balance sheet", "Profit & loss", "Cash flow", "General ledger", "Trial balance"]) {
      expect(within(nav).getByRole("link", { name: label })).toBeInTheDocument();
    }
    expect(within(nav).getByRole("link", { name: "Settings" })).toBeInTheDocument();
    expect(await within(nav).findByText("3 open")).toBeInTheDocument();
  });

  test("mirror banner and disabled writes", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, MIRROR.id);
    const { fetch, calls } = mockFetch(defaultRoutes());
    renderShell(fetch);
    expect(await screen.findByText(BANNER)).toBeInTheDocument();
    expect(screen.getByText("company:Mercury mirror readOnly:true")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try write" }));
    expect(await screen.findByText("error:READ_ONLY_COMPANY")).toBeInTheDocument();
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  test("switching company in the header persists the choice and shows the banner", async () => {
    const { fetch } = mockFetch(defaultRoutes());
    renderShell(fetch);
    await screen.findByText("company:Working books readOnly:false");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Company" }), MIRROR.id);
    expect(await screen.findByText(BANNER)).toBeInTheDocument();
    expect(localStorage.getItem(COMPANY_STORAGE_KEY)).toBe(MIRROR.id);
  });

  test("nav links keep the selected period", async () => {
    const { fetch } = mockFetch(defaultRoutes());
    render(
      <TestProviders fetch={fetch} initialPath="/transactions?from=2026-03-01&to=2026-03-31&entry=e1">
        <AppShell nav={BOOKS_NAV}>
          <Probe />
        </AppShell>
      </TestProviders>,
    );
    await screen.findByText("company:Working books readOnly:false");
    const nav = screen.getByRole("navigation", { name: "Books" });
    expect(within(nav).getByRole("link", { name: "Balance sheet" })).toHaveAttribute(
      "href",
      "/reports/balance-sheet?from=2026-03-01&to=2026-03-31",
    );
    expect(within(nav).getByRole("link", { name: /^Transactions/ })).toHaveAttribute("aria-current", "page");
  });

  test("an unknown stored company falls back to Working books", async () => {
    localStorage.setItem(COMPANY_STORAGE_KEY, "gone");
    const { fetch } = mockFetch(defaultRoutes());
    renderShell(fetch);
    await waitFor(() => expect(screen.getByText("company:Working books readOnly:false")).toBeInTheDocument());
  });
});
