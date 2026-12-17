import { z } from "zod";

/**
 * 案件（1点の古着）。docs/product-concept.md の「案件が持つもの」の段階1部分を型にしたもの。
 * 価格・底値は段階1では固定しないため持たない（相場メモだけ残す）。
 */

export const CONFIDENCES = ["high", "medium", "low"] as const;
export type Confidence = (typeof CONFIDENCES)[number];

/** 古着として見る材料のうち、写真と会話から判断する項目 */
export const JUDGMENT_FIELDS = [
  "category",
  "brand",
  "line",
  "era",
  "material",
  "color",
  "size",
  "condition",
] as const;
export type JudgmentField = (typeof JUDGMENT_FIELDS)[number];

export interface Judgment {
  value: string;
  confidence: Confidence;
  /** 判断の根拠（タグの表記、縫製、写真の何番など） */
  basis: string;
  updatedAt: string;
}

export interface Photo {
  id: string;
  /** DATA_DIR からの相対パス */
  path: string;
  mediaType: ImageMediaType;
  addedAt: string;
}

export const IMAGE_MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export type ImageMediaType = (typeof IMAGE_MEDIA_TYPES)[number];

export interface Measurement {
  /** 着丈、身幅、肩幅、袖丈、ウエスト、股下など */
  name: string;
  cm: number;
}

export interface MarketNote {
  source: string;
  /** 分かる範囲の取引価格（円）。不明なら null */
  priceJpy: number | null;
  note: string;
  addedAt: string;
}

export type DraftAuthor = "agent" | "human";

export interface Draft {
  version: number;
  author: DraftAuthor;
  mall: "base";
  title: string;
  body: string;
  createdAt: string;
}

/** 人が直した差分。次の提案の入力になる */
export interface HumanEdit {
  fromVersion: number;
  toVersion: number;
  titleBefore: string;
  titleAfter: string;
  removedLines: string[];
  addedLines: string[];
  at: string;
}

export const APPROVAL_ACTIONS = ["approve_draft", "publish", "price_change", "stop_inventory"] as const;
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];

export interface Approval {
  id: string;
  action: ApprovalAction;
  /** 承認した時点の下書き版。承認後に下書きが変わったら、その承認は使えない */
  draftVersion: number;
  approvedAt: string;
}

export interface Execution {
  id: string;
  action: ApprovalAction;
  approvalId: string;
  adapter: string;
  ok: boolean;
  detail: string;
  at: string;
}

/** 会話の保存形。画像は写真IDで参照し、本体は持たない */
export interface ConversationEntry {
  role: "user" | "assistant";
  text: string;
  photoIds: string[];
  at: string;
}

export interface Case {
  id: string;
  createdAt: string;
  updatedAt: string;
  photos: Photo[];
  measurements: Measurement[];
  judgments: Partial<Record<JudgmentField, Judgment>>;
  /** 材料が足りず、推測で埋めずに人へ返す項目 */
  toVerify: string[];
  marketNotes: MarketNote[];
  drafts: Draft[];
  humanEdits: HumanEdit[];
  approvals: Approval[];
  executions: Execution[];
  conversation: ConversationEntry[];
}

export type CaseStatus = "intake" | "drafted" | "approved";

export function newCase(id: string, now: string): Case {
  return {
    id,
    createdAt: now,
    updatedAt: now,
    photos: [],
    measurements: [],
    judgments: {},
    toVerify: [],
    marketNotes: [],
    drafts: [],
    humanEdits: [],
    approvals: [],
    executions: [],
    conversation: [],
  };
}

export function latestDraft(c: Case): Draft | undefined {
  return c.drafts.at(-1);
}

/** 最新の下書き版に対する承認があれば、その下書きが確定版 */
export function approvedDraft(c: Case): Draft | undefined {
  const draft = latestDraft(c);
  if (!draft) return undefined;
  const ok = c.approvals.some((a) => a.action === "approve_draft" && a.draftVersion === draft.version);
  return ok ? draft : undefined;
}

export function caseStatus(c: Case): CaseStatus {
  if (approvedDraft(c)) return "approved";
  if (c.drafts.length > 0) return "drafted";
  return "intake";
}

/** 行単位の単純な差分。人が何を消し、何を足したかだけ残す */
export function diffDrafts(before: Draft, after: Draft, at: string): HumanEdit {
  const beforeLines = before.body.split("\n").map((l) => l.trimEnd());
  const afterLines = after.body.split("\n").map((l) => l.trimEnd());
  const beforeSet = new Set(beforeLines);
  const afterSet = new Set(afterLines);
  return {
    fromVersion: before.version,
    toVersion: after.version,
    titleBefore: before.title,
    titleAfter: after.title,
    removedLines: beforeLines.filter((l) => l !== "" && !afterSet.has(l)),
    addedLines: afterLines.filter((l) => l !== "" && !beforeSet.has(l)),
    at,
  };
}

/** 保存ファイルの読み込み境界で使う検証スキーマ */
export const caseSchema: z.ZodType<Case> = z.object({
  id: z.string().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  photos: z.array(
    z.object({
      id: z.string(),
      path: z.string(),
      mediaType: z.enum(IMAGE_MEDIA_TYPES),
      addedAt: z.string(),
    }),
  ),
  measurements: z.array(z.object({ name: z.string(), cm: z.number() })),
  judgments: z.partialRecord(
    z.enum(JUDGMENT_FIELDS),
    z.object({
      value: z.string(),
      confidence: z.enum(CONFIDENCES),
      basis: z.string(),
      updatedAt: z.string(),
    }),
  ),
  toVerify: z.array(z.string()),
  marketNotes: z.array(
    z.object({ source: z.string(), priceJpy: z.number().nullable(), note: z.string(), addedAt: z.string() }),
  ),
  drafts: z.array(
    z.object({
      version: z.number().int(),
      author: z.enum(["agent", "human"]),
      mall: z.literal("base"),
      title: z.string(),
      body: z.string(),
      createdAt: z.string(),
    }),
  ),
  humanEdits: z.array(
    z.object({
      fromVersion: z.number().int(),
      toVersion: z.number().int(),
      titleBefore: z.string(),
      titleAfter: z.string(),
      removedLines: z.array(z.string()),
      addedLines: z.array(z.string()),
      at: z.string(),
    }),
  ),
  approvals: z.array(
    z.object({
      id: z.string(),
      action: z.enum(APPROVAL_ACTIONS),
      draftVersion: z.number().int(),
      approvedAt: z.string(),
    }),
  ),
  executions: z.array(
    z.object({
      id: z.string(),
      action: z.enum(APPROVAL_ACTIONS),
      approvalId: z.string(),
      adapter: z.string(),
      ok: z.boolean(),
      detail: z.string(),
      at: z.string(),
    }),
  ),
  conversation: z.array(
    z.object({
      role: z.enum(["user", "assistant"]),
      text: z.string(),
      photoIds: z.array(z.string()),
      at: z.string(),
    }),
  ),
});
