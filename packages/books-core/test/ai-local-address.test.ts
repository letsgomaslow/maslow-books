import { describe, expect, it } from "vitest";
import { LOCAL_PRESETS, parseLocalAddress } from "../src/ai/local-address.ts";

const REFUSAL = "Use an address on this computer: localhost, 127.0.0.1 or [::1].";

describe("parseLocalAddress", () => {
  it("has the Ollama and LM Studio presets", () => {
    expect(LOCAL_PRESETS).toEqual({ ollama: "http://localhost:11434/v1", lmStudio: "http://localhost:1234/v1" });
  });

  it.each([
    ["http://localhost:11434/v1", "http://localhost:11434/v1"],
    ["http://127.0.0.1:1234/v1", "http://127.0.0.1:1234/v1"],
    ["http://[::1]:11434/v1", "http://[::1]:11434/v1"],
    ["http://localhost:11434", "http://localhost:11434/v1"],
    ["http://localhost:11434/", "http://localhost:11434/v1"],
    ["HTTP://LOCALHOST:11434/v1/", "http://localhost:11434/v1"],
    ["  http://localhost:11434/v1  ", "http://localhost:11434/v1"],
    ["https://localhost:8443/api/v1", "https://localhost:8443/api/v1"],
    ["http://127.1:11434/v1", "http://127.0.0.1:11434/v1"],
    ["http://0x7f000001:11434/v1", "http://127.0.0.1:11434/v1"],
    ["http://localhost:11434/v1?", "http://localhost:11434/v1"],
    ["http://localhost:11434/v1#", "http://localhost:11434/v1"],
  ])("accepts %s as %s", (text, address) => {
    expect(parseLocalAddress(text)).toEqual({ ok: true, address });
  });

  it.each([
    "http://0.0.0.0:11434/v1",
    "http://[::ffff:127.0.0.1]/v1",
    "http://192.168.1.5:11434/v1",
    "http://localhost.evil.test/v1",
    "http://user:pw@localhost:11434/v1",
    "http://user@localhost:11434/v1",
    "http://localhost:11434/v1?x=1",
    "http://localhost:11434/v1#a",
    "ftp://localhost/v1",
    "file:///tmp/x",
    "",
    "localhost:11434",
  ])("refuses %s", (text) => {
    expect(parseLocalAddress(text)).toEqual({ ok: false, message: REFUSAL });
  });
});
