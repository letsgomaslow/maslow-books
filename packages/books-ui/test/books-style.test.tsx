import { act, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { routes as appRoutes } from "../../../apps/books-local/src/routes";
import {
  readStoredStyle,
  STYLE_STORAGE_KEY,
  StyleFromUrl,
  setBooksStyle,
  styleFromSearch,
  useAccountingFirst,
  useBooksStyle,
} from "../src/components/shell/style";
import { LocationProbe, mockFetch } from "./helpers";

function StyleProbe() {
  const style = useBooksStyle();
  const accountingFirst = useAccountingFirst();
  return <output data-testid="style">{`${style}:${accountingFirst ? "accounting" : "plain"}`}</output>;
}

describe("the style store", () => {
  it("is Coach with nothing stored", () => {
    render(<StyleProbe />);
    expect(screen.getByTestId("style")).toHaveTextContent("coach:plain");
  });

  it("is Classic when Classic is stored", () => {
    localStorage.setItem(STYLE_STORAGE_KEY, "classic");
    render(<StyleProbe />);
    expect(screen.getByTestId("style")).toHaveTextContent("classic:accounting");
  });

  it("is Coach for a junk stored value", () => {
    localStorage.setItem(STYLE_STORAGE_KEY, "sparkly");
    expect(readStoredStyle()).toBe("coach");
    render(<StyleProbe />);
    expect(screen.getByTestId("style")).toHaveTextContent("coach:plain");
  });

  it("is Coach when storage throws", () => {
    localStorage.setItem(STYLE_STORAGE_KEY, "classic");
    const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    try {
      expect(readStoredStyle()).toBe("coach");
    } finally {
      spy.mockRestore();
    }
  });

  it("re-renders after setBooksStyle, and stores the choice", () => {
    render(<StyleProbe />);
    expect(screen.getByTestId("style")).toHaveTextContent("coach:plain");
    act(() => setBooksStyle("classic"));
    expect(screen.getByTestId("style")).toHaveTextContent("classic:accounting");
    expect(localStorage.getItem(STYLE_STORAGE_KEY)).toBe("classic");
    act(() => setBooksStyle("coach"));
    expect(screen.getByTestId("style")).toHaveTextContent("coach:plain");
  });

  it("follows another tab through the storage event", () => {
    render(<StyleProbe />);
    act(() => {
      localStorage.setItem(STYLE_STORAGE_KEY, "classic");
      window.dispatchEvent(new StorageEvent("storage", { key: STYLE_STORAGE_KEY, newValue: "classic" }));
    });
    expect(screen.getByTestId("style")).toHaveTextContent("classic:accounting");
  });
});

describe("styleFromSearch", () => {
  it("reads the style param", () => {
    expect(styleFromSearch("?style=classic")).toBe("classic");
    expect(styleFromSearch("?from=2026-01-01&style=coach")).toBe("coach");
    expect(styleFromSearch("?style=x")).toBe("invalid");
    expect(styleFromSearch("")).toBeNull();
    expect(styleFromSearch("?from=2026-01-01")).toBeNull();
  });
});

function renderAt(path: string) {
  const router = createMemoryRouter(
    [
      {
        path: "*",
        element: (
          <>
            <StyleFromUrl />
            <LocationProbe />
          </>
        ),
      },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

describe("StyleFromUrl", () => {
  it("stores a valid ?style= and removes it, keeping the other params and the hash", async () => {
    const router = renderAt("/reports/profit-and-loss?from=2026-01-01&style=classic#top");
    expect(await screen.findByTestId("location")).toHaveTextContent(/^\/reports\/profit-and-loss\?from=2026-01-01$/);
    expect(localStorage.getItem(STYLE_STORAGE_KEY)).toBe("classic");
    expect(router.state.location.hash).toBe("#top");
  });

  it("removes a bogus ?style= without storing it", async () => {
    const router = renderAt("/money?style=bogus&to=2026-03-31");
    expect(await screen.findByTestId("location")).toHaveTextContent(/^\/money\?to=2026-03-31$/);
    expect(localStorage.getItem(STYLE_STORAGE_KEY)).toBeNull();
    expect(router.state.location.search).toBe("?to=2026-03-31");
  });

  it("leaves an address with no style param alone", async () => {
    renderAt("/transactions?from=2026-01-01");
    expect(await screen.findByTestId("location")).toHaveTextContent(/^\/transactions\?from=2026-01-01$/);
    expect(localStorage.getItem(STYLE_STORAGE_KEY)).toBeNull();
  });
});

describe("StyleFromUrl in the app's Root (outside the shell)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("/welcome?style=classic stores Classic and leaves the address clean", async () => {
    vi.stubGlobal("fetch", mockFetch({ "GET /api/companies": [] }).fetch);
    const router = createMemoryRouter(appRoutes, { initialEntries: ["/welcome?style=classic"] });
    render(<RouterProvider router={router} />);
    await waitFor(() => expect(localStorage.getItem(STYLE_STORAGE_KEY)).toBe("classic"));
    await waitFor(() => expect(router.state.location.search).toBe(""));
    expect(router.state.location.pathname).toBe("/welcome");
  });
});
