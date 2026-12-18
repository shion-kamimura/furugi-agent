import { z } from "zod";
import { type Case, CONFIDENCES, diffDrafts, JUDGMENT_FIELDS, latestDraft } from "../domain/case.js";
import type { ToolSpec } from "../llm/types.js";

/**
 * エージェントが案件を更新するツール。形は MCP のツール定義（name / description / inputSchema）に合わせる。
 * 公開・承認のツールはここに置かない。承認は人の操作でしか作れない。
 */

export interface ToolContext {
  case: Case;
  now: string;
}

interface CaseTool<S extends z.ZodType> {
  name: string;
  description: string;
  input: S;
  run(ctx: ToolContext, input: z.infer<S>): string;
}

function defineTool<S extends z.ZodType>(tool: CaseTool<S>): CaseTool<S> {
  return tool;
}

const recordJudgments = defineTool({
  name: "record_judgments",
  description:
    "写真と会話から読み取った判断（カテゴリ、ブランド、ライン、年代、素材、色、サイズ表記、状態）を案件に記録する。" +
    "根拠には何を見てそう判断したかを書く。確信が持てない項目は low にし、推測で埋めない。",
  input: z.strictObject({
    judgments: z.array(
      z.strictObject({
        field: z.enum(JUDGMENT_FIELDS),
        value: z.string(),
        confidence: z.enum(CONFIDENCES),
        basis: z.string(),
      }),
    ),
  }),
  run(ctx, input) {
    for (const j of input.judgments) {
      ctx.case.judgments[j.field] = { value: j.value, confidence: j.confidence, basis: j.basis, updatedAt: ctx.now };
    }
    return `記録しました: ${input.judgments.map((j) => `${j.field}=${j.value}(${j.confidence})`).join(", ")}`;
  },
});

const recordMeasurements = defineTool({
  name: "record_measurements",
  description: "人が測った採寸（cm）を案件に記録する。同じ名前の項目は上書きする。写真から寸法を推定して記録しない。",
  input: z.strictObject({
    measurements: z.array(z.strictObject({ name: z.string(), cm: z.number() })),
  }),
  run(ctx, input) {
    for (const m of input.measurements) {
      const i = ctx.case.measurements.findIndex((x) => x.name === m.name);
      if (i >= 0) ctx.case.measurements[i] = m;
      else ctx.case.measurements.push(m);
    }
    return `採寸を記録しました: ${input.measurements.map((m) => `${m.name} ${m.cm}cm`).join(", ")}`;
  },
});

const setToVerify = defineTool({
  name: "set_to_verify",
  description:
    "材料が足りず、人が手や目で確かめる必要がある項目の一覧を、現在の状態で置き換える。確かめ終えた項目は外す。",
  input: z.strictObject({ items: z.array(z.string()) }),
  run(ctx, input) {
    ctx.case.toVerify = input.items;
    return input.items.length ? `人が確かめること: ${input.items.join(" / ")}` : "人が確かめることはありません";
  },
});

const addMarketNote = defineTool({
  name: "add_market_note",
  description:
    "人が見つけて伝えた似た取引のメモを案件に残す。自分で価格を作らない。価格が分からなければ price_jpy は null。",
  input: z.strictObject({
    source: z.string(),
    price_jpy: z.number().nullable(),
    note: z.string(),
  }),
  run(ctx, input) {
    ctx.case.marketNotes.push({ source: input.source, priceJpy: input.price_jpy, note: input.note, addedAt: ctx.now });
    return "相場メモを残しました";
  },
});

const writeDraft = defineTool({
  name: "write_draft",
  description:
    "BASE 向けの出品文の下書きを新しい版として保存する。タイトルは検索されやすい語（ブランド、アイテム、年代、特徴）を先に置き、" +
    "本文は「説明・サイズ（採寸）・状態・注意事項」の順で書く。未確認の項目は断定せず「確認中」と書く。価格は書かない。",
  input: z.strictObject({ title: z.string(), body: z.string() }),
  run(ctx, input) {
    const prev = latestDraft(ctx.case);
    const version = (prev?.version ?? 0) + 1;
    ctx.case.drafts.push({
      version,
      author: "agent",
      mall: "base",
      title: input.title,
      body: input.body,
      createdAt: ctx.now,
    });
    return `下書き v${version} を保存しました。人の確認と確定を待ちます。`;
  },
});

const TOOLS = [recordJudgments, recordMeasurements, setToVerify, addMarketNote, writeDraft] as const;

export const toolSpecs: ToolSpec[] = TOOLS.map((t) => {
  const { $schema: _ignored, ...inputSchema } = z.toJSONSchema(t.input) as Record<string, unknown>;
  return { name: t.name, description: t.description, inputSchema };
});

export interface ToolOutcome {
  content: string;
  isError: boolean;
}

/** ツール入力は LLM からの境界なので、必ずスキーマで検証してから案件に触る */
export function runTool(ctx: ToolContext, name: string, rawInput: unknown): ToolOutcome {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { content: `未知のツール: ${name}`, isError: true };
  const parsed = tool.input.safeParse(rawInput);
  if (!parsed.success) return { content: `入力が不正です: ${z.prettifyError(parsed.error)}`, isError: true };
  const content = (tool.run as (ctx: ToolContext, input: unknown) => string)(ctx, parsed.data);
  ctx.case.updatedAt = ctx.now;
  return { content, isError: false };
}

/** 人が下書きを直したとき。新しい版として保存し、差分を残す */
export function applyHumanEdit(c: Case, title: string, body: string, now: string): void {
  const prev = latestDraft(c);
  if (!prev) throw new Error("直す下書きがありません");
  if (prev.title === title && prev.body === body) return;
  const next = {
    version: prev.version + 1,
    author: "human" as const,
    mall: "base" as const,
    title,
    body,
    createdAt: now,
  };
  c.drafts.push(next);
  c.humanEdits.push(diffDrafts(prev, next, now));
  c.updatedAt = now;
}
