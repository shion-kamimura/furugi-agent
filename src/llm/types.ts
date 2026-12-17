/**
 * LLM との境界。特定のサービスに依存しないよう、会話はこの中立な形で持つ。
 * 各プロバイダはこの形と自分の API の形を相互に変換する。
 */

export type Part =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: string; data: string /* base64 */ }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; callId: string; content: string; isError: boolean };

export interface Turn {
  role: "user" | "assistant";
  parts: Part[];
  /**
   * プロバイダ固有の応答本体。次の要求でそのまま送り返す必要があるもの
   * （思考ブロックなど）を落とさないために持つ。中立な処理では読まない。
   */
  providerRaw?: unknown;
}

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema（MCP の inputSchema と同じ形） */
  inputSchema: Record<string, unknown>;
}

export type StopKind = "end" | "tool_calls" | "max_tokens" | "refusal";

export interface CompletionRequest {
  system: string;
  turns: Turn[];
  tools: ToolSpec[];
}

export interface CompletionResult {
  turn: Turn;
  stop: StopKind;
}

export interface LlmProvider {
  readonly name: string;
  complete(req: CompletionRequest): Promise<CompletionResult>;
}

export function textOf(turn: Turn): string {
  return turn.parts
    .filter((p): p is Extract<Part, { type: "text" }> => p.type === "text")
    .map((p) => p.text)
    .join("\n")
    .trim();
}
