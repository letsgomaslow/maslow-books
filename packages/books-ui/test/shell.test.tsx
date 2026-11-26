import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { Route, Routes } from "react-router";
import { describe, expect, test } from "vitest";
import {
  AppShell,
  BOOKS_NAV,
  COMPANY_STORAGE_KEY,
  NotFoundScreen,
  pickCompany,
  useCompany,
  useSetReview,
  withoutCompanyIds,
} from "../src/index";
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
    const { fetch, calls } = mockFetch({ ...defaultRoutes(), "GET /api/companies": [MIRROR] });
    renderShell(fetch);
    expect(await screen.findByText(BANNER)).toBeInTheDocument();
    expect(screen.getByText("company:Mercury mirror readOnly:true")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try write" }));
    expect(await screen.findByText("error:READ_ONLY_COMPANY")).toBeInTheDocument();
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  test('an unknown path shows "We can\'t find that page" and Back to Home', async () => {
    const { fetch } = mockFetch(defaultRoutes());
    render(
      <TestProviders fetch={fetch} initialPath="/no/such/page">
        <AppShell nav={BOOKS_NAV}>
          <Routes>
            <Route path="*" element={<NotFoundScreen />} />
          </Routes>
        </AppShell>
      </TestProviders>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "We can't find that page" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText("The link may be old, or the page may have moved.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Home" })).toHaveAttribute("href", "/");
    expect(screen.queryByText(/not built yet/)).not.toBeInTheDocument();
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

describe("withoutCompanyIds", () => {
  test("drops every id that belongs to one company and keeps the period, tabs and filters", () => {
    const params = new URLSearchParams(
      "from=2026-01-01&to=2026-03-31&entry=e1&correct=e4&category=meals&account=sa-1&ledger=l1&page=3" +
        "&tab=card&review=unreviewed&method=auto&status=resolved&freq=quarterly&q=coffee",
    );
    expect(withoutCompanyIds(params).toString()).toBe(
      "from=2026-01-01&to=2026-03-31&tab=card&review=unreviewed&method=auto&status=resolved&freq=quarterly&q=coffee",
    );
    expect(params.get("entry")).toBe("e1");
  });
});

describe("pickCompany", () => {
  const acme = { ...WORKING, id: "acme", name: "Acme" };
  const demo = { ...WORKING, id: "demo", name: "Demo", isDemo: true };
  test("a stored real business wins; a stored demo outside demo mode does not", () => {
    expect(pickCompany([acme, MIRROR, demo], "acme", false)?.id).toBe("acme");
    expect(pickCompany([demo, acme], "demo", false)?.id).toBe("acme");
  });
  test("a stored mirror falls back to the working business", () => {
    expect(pickCompany([acme, MIRROR], MIRROR.id, false)?.id).toBe("acme");
  });
  test("the mirror alone is still picked", () => {
    expect(pickCompany([MIRROR], MIRROR.id, false)?.id).toBe(MIRROR.id);
    expect(pickCompany([MIRROR, demo], MIRROR.id, false)?.id).toBe(MIRROR.id);
  });
  test("demo mode opens the stored demo, else the first demo, else falls back to real books", () => {
    expect(pickCompany([acme, demo], "acme", true)?.id).toBe("demo");
    expect(pickCompany([acme], "acme", true)?.id).toBe("acme");
  });
  test("the first non-demo working company, else the first non-demo, else null", () => {
    expect(pickCompany([MIRROR, acme], null, false)?.id).toBe("acme");
    expect(pickCompany([MIRROR, demo], null, false)?.id).toBe(MIRROR.id);
    expect(pickCompany([demo], null, false)).toBeNull();
    expect(pickCompany([], null, false)).toBeNull();
  });
});
