import Anthropic from "@anthropic-ai/sdk";
import type { CompletionRequest, CompletionResult, LlmProvider, Part, StopKind, Turn } from "./types.js";

type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** サーバー側フォールバック（拒否時に別モデルで続ける）に対応するモデル */
const FALLBACK_MODELS = [
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-5",
  "claude-fable-5-1",
  "claude-fable-5-2",
];

export class AnthropicProvider implements LlmProvider {
  readonly name: string;
  private readonly client: Anthropic;

  constructor(
    private readonly model: string,
    private readonly effort: Effort,
    client?: Anthropic,
  ) {
    this.name = `anthropic:${model}`;
    // 認証は ANTHROPIC_API_KEY か `ant auth login` のプロファイルから SDK が解決する
    this.client = client ?? new Anthropic();
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const useFallbacks = FALLBACK_MODELS.includes(this.model);
    const response = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 16000,
      system: req.system,
      output_config: { effort: this.effort },
      tools: req.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
        strict: true,
      })),
      messages: req.turns.map(toMessage),
      ...(useFallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    });

    const parts: Part[] = [];
    for (const block of response.content) {
      if (block.type === "text") parts.push({ type: "text", text: block.text });
      else if (block.type === "tool_use")
        parts.push({ type: "tool_call", id: block.id, name: block.name, input: block.input });
    }
    return {
      turn: { role: "assistant", parts, providerRaw: response.content },
      stop: toStop(response.stop_reason),
    };
  }
}

function toStop(reason: string | null): StopKind {
  switch (reason) {
    case "tool_use":
      return "tool_calls";
    case "max_tokens":
      return "max_tokens";
    case "refusal":
      return "refusal";
    default:
      return "end";
  }
}

function toMessage(turn: Turn): Anthropic.Beta.BetaMessageParam {
  if (turn.role === "assistant" && turn.providerRaw) {
    // 思考ブロックを含む応答はそのまま送り返す
    return { role: "assistant", content: turn.providerRaw as Anthropic.Beta.BetaContentBlockParam[] };
  }
  const content: Anthropic.Beta.BetaContentBlockParam[] = turn.parts.map((p) => {
    switch (p.type) {
      case "text":
        return { type: "text", text: p.text };
      case "image":
        return {
          type: "image",
          source: {
            type: "base64",
            media_type: p.mediaType as "image/jpeg" | "image/png" | "image/webp" | "image/gif",
            data: p.data,
          },
        };
      case "tool_call":
        return { type: "tool_use", id: p.id, name: p.name, input: p.input as Record<string, unknown> };
      case "tool_result":
        return { type: "tool_result", tool_use_id: p.callId, content: p.content, is_error: p.isError };
      default: {
        const unknownPart: never = p;
        throw new Error(`未対応の Part: ${JSON.stringify(unknownPart)}`);
      }
    }
  });
  return { role: turn.role, content };
}
