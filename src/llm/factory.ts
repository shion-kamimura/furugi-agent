import { AnthropicProvider } from "./anthropic.js";
import { MockProvider } from "./mock.js";
import type { LlmProvider } from "./types.js";

/** 段階1の既定。複数モデルの比較は後で行う（docs/product-concept.md） */
export const DEFAULT_MODEL = "claude-sonnet-5-5";

const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

/** LLM は環境変数で切り替える。プロバイダを足すときはここに分岐を足す */
export function createProvider(env: NodeJS.ProcessEnv): LlmProvider {
  const provider = env.LLM_PROVIDER ?? "anthropic";
  switch (provider) {
    case "mock":
      return new MockProvider();
    case "anthropic": {
      const effort = env.LLM_EFFORT ?? "medium";
      if (!EFFORTS.includes(effort as (typeof EFFORTS)[number])) throw new Error(`LLM_EFFORT が不正です: ${effort}`);
      return new AnthropicProvider(env.LLM_MODEL ?? DEFAULT_MODEL, effort as (typeof EFFORTS)[number]);
    }
    default:
      throw new Error(`未対応の LLM_PROVIDER: ${provider}`);
  }
}
