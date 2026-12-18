import type { CompletionRequest, CompletionResult, LlmProvider, Turn } from "./types.js";

/**
 * API キー無しで流れ（ツール呼び出し → 案件更新 → 返答）を確かめるための決まった応答。
 * 判断の質は見ない。LLM_PROVIDER=mock で使う。
 */
export class MockProvider implements LlmProvider {
  readonly name = "mock";
  private seq = 0;

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const last = req.turns.at(-1);
    if (last?.role !== "user") throw new Error("mock: 最後の発話がユーザーではありません");

    const gotToolResults = last.parts.some((p) => p.type === "tool_result");
    if (gotToolResults) {
      return {
        stop: "end",
        turn: {
          role: "assistant",
          parts: [
            { type: "text", text: "（mock）案件を更新し、下書きを作りました。人が確かめることを確認してください。" },
          ],
        },
      };
    }

    // 写真ラベルを除いた、最後のテキスト（ユーザーの本文）だけを使う
    const lastText = last.parts.findLast((p) => p.type === "text");
    const userText =
      (lastText?.type === "text" && !/^写真 \d+:$/.test(lastText.text) ? lastText.text : "") || "写真のみ";
    const images = last.parts.filter((p) => p.type === "image").length;
    const id = () => `mock_${++this.seq}`;
    const turn: Turn = {
      role: "assistant",
      parts: [
        {
          type: "tool_call",
          id: id(),
          name: "record_judgments",
          input: {
            judgments: [
              {
                field: "category",
                value: "トップス（仮）",
                confidence: "low",
                basis: `mock: 入力「${userText.slice(0, 40)}」、写真${images}枚`,
              },
            ],
          },
        },
        {
          type: "tool_call",
          id: id(),
          name: "set_to_verify",
          input: { items: ["ブランドタグの表記", "着丈・身幅の採寸"] },
        },
        {
          type: "tool_call",
          id: id(),
          name: "write_draft",
          input: { title: `【古着】${userText.slice(0, 30)}`, body: `${userText}\n\n状態: 確認中\nサイズ: 採寸待ち` },
        },
      ],
    };
    return { turn, stop: "tool_calls" };
  }
}
