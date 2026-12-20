import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  chatAnswer,
  closedLocalPort,
  modelList,
  type OpenAiStyleMock,
  startOpenAiStyleMock,
} from "./support/mock-server.ts";

let mock: OpenAiStyleMock;
beforeAll(async () => {
  mock = await startOpenAiStyleMock();
});
afterAll(async () => {
  await mock.close();
});
beforeEach(() => mock.reset());

describe("OpenAI-style mock (a stand-in for Ollama and LM Studio)", () => {
  it("answers, records the body, delays and redirects", async () => {
    expect(mock.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
    mock.on("POST", "/v1/chat/completions", { body: chatAnswer('{"ok":true}') });
    mock.on("GET", "/v1/models", { body: modelList(["qwen2.5:7b"]) });
    mock.on("GET", "/v1/slow", { body: { slow: true }, delayMs: 200 });
    mock.on("GET", "/v1/moved", { redirectTo: "http://127.0.0.1:9/v1/models" });

    const sent = JSON.stringify({ model: "qwen2.5:7b", messages: [] });
    const chat = await globalThis.fetch(`${mock.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer k" },
      body: sent,
    });
    expect(chat.status).toBe(200);
    const answer = (await chat.json()) as { object: string; choices: { message: { content: string } }[] };
    expect(answer.object).toBe("chat.completion");
    expect(answer.choices[0]?.message.content).toBe('{"ok":true}');
    expect(mock.requests).toEqual([
      { method: "POST", path: "/v1/chat/completions", authorization: "Bearer k", body: sent },
    ]);

    const models = await globalThis.fetch(`${mock.baseUrl}/models`);
    expect(await models.json()).toEqual({
      object: "list",
      data: [{ id: "qwen2.5:7b", object: "model", owned_by: "library" }],
    });

    const started = Date.now();
    const slow = await globalThis.fetch(`${mock.baseUrl}/slow`);
    expect(await slow.json()).toEqual({ slow: true });
    expect(Date.now() - started).toBeGreaterThanOrEqual(190);

    const moved = await globalThis.fetch(`${mock.baseUrl}/moved`, { redirect: "manual" });
    expect(moved.status).toBe(302);
    expect(moved.headers.get("location")).toBe("http://127.0.0.1:9/v1/models");

    const unknown = await globalThis.fetch(`${mock.baseUrl}/nothing-here`);
    expect(unknown.status).toBe(404);
    await unknown.arrayBuffer();
  });

  it("a reply can be a function of the request, and a string body is sent as is", async () => {
    mock.on("POST", "/v1/chat/completions", (req) => ({ status: 503, body: `seen ${req.body.length}` }));
    const res = await globalThis.fetch(`${mock.baseUrl}/chat/completions`, { method: "POST", body: "abc" });
    expect(res.status).toBe(503);
    expect(await res.text()).toBe("seen 3");
  });

  it("a chunked reply has no content-length and the full body", async () => {
    const big = "x".repeat(300_000);
    mock.on("GET", "/v1/models", { body: big, chunked: true });
    const res = await globalThis.fetch(`${mock.baseUrl}/models`);
    expect(res.headers.get("content-length")).toBeNull();
    expect(await res.text()).toBe(big);
  });

  it("chatAnswer carries the finish reason, refusal and usage", () => {
    const body = chatAnswer("", {
      finishReason: "length",
      refusal: "no",
      usage: { prompt_tokens: 1, completion_tokens: 2 },
    });
    expect(body.choices[0]).toMatchObject({ finish_reason: "length", message: { content: "", refusal: "no" } });
    expect(body.usage).toEqual({ prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 });
  });

  it("closedLocalPort's address refuses a connection", async () => {
    const address = await closedLocalPort();
    expect(address).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
    await expect(globalThis.fetch(`${address}/models`)).rejects.toThrow();
  });
});
