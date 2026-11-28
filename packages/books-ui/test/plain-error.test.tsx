import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { BANK_CONNECTION_NAME } from "../src/format/bankName";
import { plainError, plainStoredError } from "../src/format/plainError";
import { findRetiredWords } from "../src/help/retired";
import { ApiError, ErrorAlert } from "../src/index";

const api = (code: string, message = "server words", status = 409) => new ApiError(status, code, message);

describe("plainError", () => {
  it("INVALID_TOKEN names the bank and offers Replace token", () => {
    const onReplaceToken = vi.fn();
    const { message, fix } = plainError(api("INVALID_TOKEN", "raw", 422), { onReplaceToken });
    expect(message).toBe("Mercury stopped accepting the saved token.");
    expect(fix).toMatchObject({ label: "Replace token" });
    (fix as { onClick: () => void }).onClick();
    expect(onReplaceToken).toHaveBeenCalled();
  });

  it("MERCURY_UNAUTHORIZED (the bank refused the saved token) reads the same", () => {
    expect(plainError(api("MERCURY_UNAUTHORIZED", "raw", 502)).message).toBe(
      "Mercury stopped accepting the saved token.",
    );
  });

  it("a saved sync error: UNAUTHORIZED, the code a run stores, reads like MERCURY_UNAUTHORIZED; no code keeps its sentence", () => {
    expect(plainStoredError("UNAUTHORIZED", "old sentence").message).toBe("Mercury stopped accepting the saved token.");
    expect(plainStoredError("INVALID_TOKEN", "old sentence").message).toBe(
      "Mercury stopped accepting the saved token.",
    );
    expect(plainStoredError("NETWORK", "Couldn't reach Mercury.").message).toBe("Couldn't reach Mercury.");
    expect(plainStoredError(null, "Couldn't reach Mercury.").message).toBe("Couldn't reach Mercury.");
  });

  it("leaves EIN_TOKEN_EXPIRED alone: it is not the saved token", () => {
    const e = api("EIN_TOKEN_EXPIRED", "The EIN from Mercury expired. Open Fill from Mercury again.");
    expect(plainError(e).message).toBe("The EIN from Mercury expired. Open Fill from Mercury again.");
  });

  it("CLOSED_PERIOD names the month and links to Unlock", () => {
    const { message, fix } = plainError(api("CLOSED_PERIOD"), { month: "January" });
    expect(message).toBe("January is locked, so this can't change it.");
    expect(fix).toEqual({ label: "Unlock January", to: "/month-end/lock" });
  });

  it("CLOSED_PERIOD without a month stays generic", () => {
    const { message, fix } = plainError(api("CLOSED_PERIOD"));
    expect(message).toBe("That month is locked, so this can't change it.");
    expect(fix).toEqual({ label: "Unlock a month", to: "/month-end/lock" });
  });

  it("CLOSED_PERIOD with the entry in hand offers Fix in a later month for it (spec §5.8)", () => {
    const { message, fix } = plainError(api("CLOSED_PERIOD", "Entry x is in a closed period"), {
      month: "March",
      correctEntryId: "e 1",
    });
    expect(message).toBe("March is locked, so this can't change it.");
    expect(fix).toEqual({ label: "Fix in a later month", to: "/cleanup-tasks?correct=e%201" });
  });

  it("UNDO_LOCKED says part of the import is in a locked month and links to Unlock", () => {
    const { message, fix } = plainError(
      api("UNDO_LOCKED", "The books are closed over this batch, so it can't be undone"),
    );
    expect(message).toBe("Part of this import is in a locked month, so it can't be undone.");
    expect(fix).toEqual({ label: "Unlock a month", to: "/month-end/lock" });
  });

  it("the locked-month words use no retired word", () => {
    const texts = [
      plainError(api("UNDO_LOCKED")),
      plainError(api("CLOSED_PERIOD"), { month: "March", correctEntryId: "e-1" }),
      plainError(api("CLOSED_PERIOD")),
    ].flatMap(({ message, fix }) => [message, fix?.label ?? ""]);
    expect(texts.flatMap(findRetiredWords)).toEqual([]);
  });

  it("UNREACHABLE says Maslow Books may have stopped and offers Try again", () => {
    const onRetry = vi.fn();
    const { message, fix } = plainError(new ApiError(0, "UNREACHABLE", "x"), { onRetry });
    expect(message).toBe("Can't reach Maslow Books. It may have stopped.");
    expect(fix).toMatchObject({ label: "Try again" });
  });

  it("an unknown code keeps the server message, tidied", () => {
    const e = api("SOMETHING", "Entry 3f2b8c1a-1111-4222-8333-444455556666 is off by 12345 cents on 2026-10-03.", 422);
    expect(plainError(e)).toEqual({ message: "Entry is off by $123.45 on Oct 3, 2026.", fix: null });
  });

  it("a negative amount reads -$5.00, the way the app's money formatter writes it (not $-5.00)", () => {
    expect(plainError(api("SOMETHING", "Off by -500 cents and 12345 cents", 422)).message).toBe(
      "Off by -$5.00 and $123.45",
    );
  });

  it("builds the bank's name from the constant", () => {
    expect(plainError(api("INVALID_TOKEN")).message.startsWith(BANK_CONNECTION_NAME)).toBe(true);
  });
});

describe("ErrorAlert fix", () => {
  it("renders a link fix and a button fix next to the message", () => {
    render(
      <MemoryRouter>
        <ErrorAlert message="January is locked." fix={{ label: "Unlock January", to: "/month-end/lock" }} />
        <ErrorAlert message="Down." fix={{ label: "Try again", onClick: () => {} }} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Unlock January" })).toHaveAttribute("href", "/month-end/lock");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
  it("renders nothing without a message", () => {
    const { container } = render(<ErrorAlert message={null} fix={{ label: "x", to: "/" }} />);
    expect(container).toBeEmptyDOMElement();
  });
});
