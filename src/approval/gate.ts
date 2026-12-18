import { randomUUID } from "node:crypto";
import {
  type Approval,
  type ApprovalAction,
  approvedDraft,
  type Case,
  type Draft,
  type Execution,
  latestDraft,
} from "../domain/case.js";

/**
 * 承認ゲート。公開・価格変更・在庫停止は、承認レコードが無いと呼べない。
 * 承認レコードを作るのは人の操作（HTTP の承認エンドポイント）だけで、LLM のツールからは作れない。
 */

export class ApprovalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApprovalError";
  }
}

/** 人が承認したことを案件に記録する。下書きが無い案件は承認できない */
export function recordApproval(c: Case, action: ApprovalAction, now: string): Approval {
  const draft = latestDraft(c);
  if (!draft) throw new ApprovalError("承認する下書きがありません");
  if (action !== "approve_draft" && !approvedDraft(c)) {
    throw new ApprovalError("先に最新の下書きを確定（approve_draft）してください");
  }
  // 同じ版への同じ承認は1件にまとめる（二重押しで記録が増えない）
  const existing = c.approvals.find((a) => a.action === action && a.draftVersion === draft.version);
  if (existing) return existing;
  const approval: Approval = { id: randomUUID(), action, draftVersion: draft.version, approvedAt: now };
  c.approvals.push(approval);
  c.updatedAt = now;
  return approval;
}

export interface GatedResult {
  ok: boolean;
  detail: string;
}

/**
 * 承認を確かめてから操作を実行し、結果を案件に残す。
 * 最新の下書き版に対する承認が無ければ例外。成功済みの承認で再実行しない。
 */
export async function runGated(
  c: Case,
  action: Exclude<ApprovalAction, "approve_draft">,
  adapterName: string,
  operation: (draft: Draft) => Promise<GatedResult>,
  now: () => string,
): Promise<Execution> {
  const draft = approvedDraft(c);
  if (!draft) throw new ApprovalError("最新の下書きが確定されていません");
  const approval = c.approvals.find((a) => a.action === action && a.draftVersion === draft.version);
  if (!approval) throw new ApprovalError(`${action} の承認レコードがありません（下書き v${draft.version}）`);

  const done = c.executions.find((e) => e.approvalId === approval.id && e.ok);
  if (done) return done;

  let result: GatedResult;
  try {
    result = await operation(draft);
  } catch (e) {
    result = { ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
  const at = now();
  const execution: Execution = {
    id: randomUUID(),
    action,
    approvalId: approval.id,
    adapter: adapterName,
    ok: result.ok,
    detail: result.detail,
    at,
  };
  c.executions.push(execution);
  c.updatedAt = at;
  return execution;
}
