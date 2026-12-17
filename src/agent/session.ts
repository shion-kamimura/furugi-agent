import { randomUUID } from "node:crypto";
import { latestDraft, newCase, type Case, type HumanEdit, type ImageMediaType } from "../domain/case.js";
import type { CaseStore } from "../store/caseStore.js";
import type { LlmProvider, Part, Turn } from "../llm/types.js";
import { textOf } from "../llm/types.js";
import { applyHumanEdit, runTool, toolSpecs } from "../tools/caseTools.js";

/**
 * 1チャット = 1案件。会話の履歴（画像を含む）はメモリで持ち、
 * 確定・書き出し・終了のときに案件として保存する。
 */

const MAX_STEPS = 8;

export interface IncomingPhoto {
  mediaType: ImageMediaType;
  bytes: Buffer;
}

export interface AgentReply {
  text: string;
  stop: string;
}

export function buildSystemPrompt(pastEdits: HumanEdit[]): string {
  const lines = [
    "あなたは一点物の古着を扱う小さな店の出品担当エージェントです。1点ごとの案件を持ち、写真と会話から判断を出し、BASE 向けの出品文の下書きを作ります。",
    "",
    "進め方:",
    "- 写真と説明から、カテゴリ・ブランド・ライン・年代・素材・色・サイズ表記・状態の候補を record_judgments で記録する。確信度と根拠を必ず付ける。",
    "- 状態は毛玉、黄ばみ、シミ、タグの有無、リペア、匂いの観点で見る。写真で分からないものは推測で埋めず、set_to_verify で人が確かめることとして返す。",
    "- 採寸は人が測った値だけを record_measurements で記録する。足りなければ会話で聞く。一度に聞くのは3つまで。",
    "- 人が似た取引の情報をくれたら add_market_note で残す。価格は段階1では提案も固定もしない。",
    "- 材料がそろったら write_draft で下書きを作る。人の指摘を受けたら新しい版を作る。",
    "- 公開・価格変更・在庫停止はあなたにはできない。人が画面で下書きを確定し、承認したときだけ実行される。",
    "- 返答は日本語で短く。いまの判断、人が確かめること、次に必要な情報を伝える。",
  ];
  if (pastEdits.length > 0) {
    lines.push("", "これまでに人が下書きを直した例（次の下書きに反映する）:");
    for (const e of pastEdits) {
      if (e.titleBefore !== e.titleAfter) lines.push(`- タイトル「${e.titleBefore}」→「${e.titleAfter}」`);
      for (const l of e.removedLines.slice(0, 5)) lines.push(`- 削除された行: ${l}`);
      for (const l of e.addedLines.slice(0, 5)) lines.push(`- 追加された行: ${l}`);
    }
  }
  return lines.join("\n");
}

export class ChatSession {
  readonly case: Case;
  private readonly turns: Turn[] = [];
  /** 人が画面で下書きを直したことを、次の発話でエージェントに伝えるための控え */
  private pendingNotes: string[] = [];

  constructor(
    private readonly llm: LlmProvider,
    private readonly store: CaseStore,
    private readonly system: string,
    private readonly clock: () => string = () => new Date().toISOString(),
    existing?: Case,
  ) {
    this.case = existing ?? newCase(randomUUID(), clock());
  }

  async send(text: string, photos: IncomingPhoto[]): Promise<AgentReply> {
    const now = this.clock();
    const parts: Part[] = [];
    const photoIds: string[] = [];
    for (const p of photos) {
      const saved = await this.store.savePhoto(this.case.id, p.bytes, p.mediaType, now);
      this.case.photos.push(saved);
      photoIds.push(saved.id);
      parts.push({ type: "text", text: `写真 ${this.case.photos.length}:` });
      parts.push({ type: "image", mediaType: p.mediaType, data: p.bytes.toString("base64") });
    }
    const notes = this.pendingNotes.splice(0);
    const body = [...notes, text].filter((s) => s.trim() !== "").join("\n\n");
    if (body) parts.push({ type: "text", text: body });
    if (parts.length === 0) throw new Error("空のメッセージは送れません");

    this.turns.push({ role: "user", parts });
    this.case.conversation.push({ role: "user", text, photoIds, at: now });

    for (let step = 0; step < MAX_STEPS; step++) {
      const { turn, stop } = await this.llm.complete({ system: this.system, turns: this.turns, tools: toolSpecs });
      this.turns.push(turn);

      const calls = turn.parts.filter((p): p is Extract<Part, { type: "tool_call" }> => p.type === "tool_call");
      if (stop === "tool_calls" && calls.length > 0) {
        const ctx = { case: this.case, now: this.clock() };
        // 並列に来た呼び出しの結果は1つのユーザー発話にまとめて返す
        const results: Part[] = calls.map((c) => {
          const r = runTool(ctx, c.name, c.input);
          return { type: "tool_result", callId: c.id, content: r.content, isError: r.isError };
        });
        this.turns.push({ role: "user", parts: results });
        continue;
      }

      const reply =
        stop === "refusal"
          ? "この依頼には応答できませんでした。内容を変えて送ってください。"
          : stop === "max_tokens"
            ? `${textOf(turn)}\n（応答が長さの上限で途切れました）`
            : textOf(turn);
      this.case.conversation.push({ role: "assistant", text: reply, photoIds: [], at: this.clock() });
      return { text: reply, stop };
    }
    const reply = "処理の手数が上限に達しました。もう一度送ってください。";
    this.case.conversation.push({ role: "assistant", text: reply, photoIds: [], at: this.clock() });
    return { text: reply, stop: "step_limit" };
  }

  /** 人が下書きを直す。差分を残し、次の発話でエージェントに伝える */
  editDraft(title: string, body: string): void {
    const before = latestDraft(this.case)?.version;
    applyHumanEdit(this.case, title, body, this.clock());
    const after = latestDraft(this.case)?.version;
    if (after !== before) {
      this.pendingNotes.push(
        `[画面からの通知] 人が下書きを v${after} に直しました。以後はこの版を基準にしてください。\nタイトル: ${title}\n本文:\n${body}`,
      );
    }
  }

  async save(): Promise<void> {
    await this.store.save(this.case);
  }
}

/** 最近の案件から、人が直した差分を新しい順に集める */
export async function recentHumanEdits(store: CaseStore, limit = 5): Promise<HumanEdit[]> {
  const cases = await store.list();
  return cases
    .flatMap((c) => c.humanEdits)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
}
