import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { AnthropicProvider } from "../src/llm/anthropic.js";
import { toolSpecs } from "../src/tools/caseTools.js";

function fakeClient(response: unknown) {
  const calls: any[] = [];
  const client = {
    beta: {
      messages: {
        create: async (body: any) => {
          calls.push(body);
          return response;
        },
      },
    },
  };
  return { client: client as unknown as Anthropic, calls };
}

describe("AnthropicProvider", () => {
  it("画像・ツール・フォールバックを Messages API の形に変換し、応答の生ブロックを次回そのまま送り返す", async () => {
    const raw = [
      { type: "thinking", thinking: "", signature: "sig" },
      { type: "tool_use", id: "tu_1", name: "write_draft", input: { title: "t", body: "b" } },
    ];
    const { client, calls } = fakeClient({ content: raw, stop_reason: "tool_use" });
    const p = new AnthropicProvider("claude-opus-5-5", "medium", client);

    const first = await p.complete({
      system: "sys",
      tools: toolSpecs,
      turns: [
        {
          role: "user",
          parts: [
            { type: "image", mediaType: "image/png", data: "AAAA" },
            { type: "text", text: "見て" },
          ],
        },
      ],
    });
    expect(first.stop).toBe("tool_calls");
    expect(first.turn.parts).toEqual([
      { type: "tool_call", id: "tu_1", name: "write_draft", input: { title: "t", body: "b" } },
    ]);

    const req = calls[0];
    expect(req).toMatchObject({ model: "claude-opus-5-5", output_config: { effort: "medium" }, fallbacks: "default" });
    expect(req.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(req.thinking).toBeUndefined();
    expect(req.messages[0].content[0]).toEqual({
      type: "image",
      source: { type: "base64", media_type: "image/png", data: "AAAA" },
    });
    expect(req.tools.every((t: any) => t.strict === true)).toBe(true);

    await p.complete({
      system: "sys",
      tools: toolSpecs,
      turns: [
        { role: "user", parts: [{ type: "text", text: "見て" }] },
        first.turn,
        { role: "user", parts: [{ type: "tool_result", callId: "tu_1", content: "ok", isError: false }] },
      ],
    });
    expect(calls[1].messages[1].content).toBe(raw);
    expect(calls[1].messages[2].content[0]).toEqual({
      type: "tool_result",
      tool_use_id: "tu_1",
      content: "ok",
      is_error: false,
    });
  });

  it("拒否を refusal として返す", async () => {
    const { client } = fakeClient({ content: [], stop_reason: "refusal" });
    const r = await new AnthropicProvider("claude-opus-5-5", "low", client).complete({
      system: "",
      tools: [],
      turns: [{ role: "user", parts: [{ type: "text", text: "x" }] }],
    });
    expect(r.stop).toBe("refusal");
  });
});

describe("createProvider", () => {
  it("LLM_MODEL が無ければ Sonnet 5.5 を使う", async () => {
    const { createProvider } = await import("../src/llm/factory.js");
    expect(createProvider({ ANTHROPIC_API_KEY: "dummy" }).name).toBe("anthropic:claude-sonnet-5-5");
    expect(createProvider({ ANTHROPIC_API_KEY: "dummy", LLM_MODEL: "claude-opus-5-5" }).name).toBe(
      "anthropic:claude-opus-5-5",
    );
  });
});
