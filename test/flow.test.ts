import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { newCase } from "../src/domain/case.js";
import { MockProvider } from "../src/llm/mock.js";
import type { CompletionRequest, LlmProvider } from "../src/llm/types.js";
import { JsonFileCaseStore } from "../src/store/caseStore.js";
import { runTool } from "../src/tools/caseTools.js";
import { FileExportAdapter } from "../src/tools/mall.js";

// 1x1 PNG
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

let dataDir: string;
let store: JsonFileCaseStore;

function makeApp(llm: LlmProvider = new MockProvider()) {
  return createApp({
    store,
    llm,
    mall: new FileExportAdapter(store),
    indexHtmlPath: path.resolve("public/index.html"),
  });
}

async function call(app: ReturnType<typeof makeApp>, method: string, url: string, body?: unknown) {
  const res = await app.request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as any };
}

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "furugi-"));
  store = new JsonFileCaseStore(dataDir);
});

describe("段階1: 写真から承認済み下書きまでが案件に残る", () => {
  it("チャット → 下書き → 人の修正 → 確定 → 書き出し → 保存", async () => {
    const app = makeApp();
    const created = await call(app, "POST", "/api/sessions");
    expect(created.status).toBe(201);
    const id = created.json.case.id as string;

    const sent = await call(app, "POST", `/api/sessions/${id}/messages`, {
      text: "90年代のリーバイスのデニムジャケット",
      photos: [{ mediaType: "image/png", base64: PNG }],
    });
    expect(sent.status).toBe(200);
    expect(sent.json.case.photos).toHaveLength(1);
    expect(sent.json.case.judgments.category.confidence).toBe("low");
    expect(sent.json.case.toVerify).toContain("ブランドタグの表記");
    expect(sent.json.case.drafts).toHaveLength(1);
    expect(sent.json.case.status).toBe("drafted");

    // 承認前の書き出しは拒否される
    const early = await call(app, "POST", `/api/sessions/${id}/publish`);
    expect(early.status).toBe(409);

    const edited = await call(app, "PUT", `/api/sessions/${id}/draft`, {
      title: "90s Levi's デニムジャケット 70505",
      body: "90年代のリーバイスのデニムジャケット\n\n状態: 目立つダメージなし\nサイズ: 採寸待ち",
    });
    expect(edited.json.case.drafts.at(-1)).toMatchObject({ version: 2, author: "human" });
    expect(edited.json.case.humanEdits[0]).toMatchObject({
      removedLines: ["状態: 確認中"],
      addedLines: ["状態: 目立つダメージなし"],
    });

    // 確定の前に公開を承認することはできない
    expect((await call(app, "POST", `/api/sessions/${id}/approvals`, { action: "publish" })).status).toBe(409);

    const approved = await call(app, "POST", `/api/sessions/${id}/approvals`, { action: "approve_draft" });
    expect(approved.status).toBe(201);
    expect(approved.json.case.status).toBe("approved");
    expect(approved.json.case.approvedDraft.version).toBe(2);

    // 確定しただけでは公開できない（publish の承認が別に要る）
    expect((await call(app, "POST", `/api/sessions/${id}/publish`)).status).toBe(409);
    await call(app, "POST", `/api/sessions/${id}/approvals`, { action: "publish" });
    const published = await call(app, "POST", `/api/sessions/${id}/publish`);
    expect(published.status).toBe(200);
    expect(published.json.execution.ok).toBe(true);
    const exported = JSON.parse(await readFile(path.join(dataDir, published.json.execution.detail), "utf8"));
    expect(exported).toMatchObject({ title: "90s Levi's デニムジャケット 70505", price: null, stock: 1 });

    // 同じ承認で再実行しても、実行記録は増えない
    const again = await call(app, "POST", `/api/sessions/${id}/publish`);
    expect(again.json.execution.id).toBe(published.json.execution.id);
    expect(again.json.case.executions).toHaveLength(1);

    await call(app, "POST", `/api/sessions/${id}/close`);
    const saved = await store.get(id);
    expect(saved?.conversation.map((e) => e.role)).toEqual(["user", "assistant"]);
    expect(saved?.conversation[0]?.photoIds).toHaveLength(1);
    expect((await call(app, "GET", `/api/cases`)).json.cases[0]).toMatchObject({ id, status: "approved" });
  });

  it("確定後に下書きが変わると、その確定は使えなくなる", async () => {
    const app = makeApp();
    const id = (await call(app, "POST", "/api/sessions")).json.case.id;
    await call(app, "POST", `/api/sessions/${id}/messages`, { text: "ニット" });
    await call(app, "POST", `/api/sessions/${id}/approvals`, { action: "approve_draft" });
    const edited = await call(app, "PUT", `/api/sessions/${id}/draft`, { title: "ニット", body: "直した本文" });
    expect(edited.json.case.status).toBe("drafted");
    expect(edited.json.case.approvedDraft).toBeNull();
  });

  it("人の修正は次の案件の system に入り、次の発話でエージェントに伝わる", async () => {
    const seen: CompletionRequest[] = [];
    const mock = new MockProvider();
    const spy: LlmProvider = {
      name: "spy",
      complete: (req) => {
        seen.push(structuredClone(req));
        return mock.complete(req);
      },
    };
    const app = makeApp(spy);

    const id = (await call(app, "POST", "/api/sessions")).json.case.id;
    await call(app, "POST", `/api/sessions/${id}/messages`, { text: "スウェット" });
    await call(app, "PUT", `/api/sessions/${id}/draft`, { title: "USA製 スウェット", body: "スウェット" });
    await call(app, "POST", `/api/sessions/${id}/messages`, { text: "採寸は着丈68" });
    const lastUser = seen.at(-2)?.turns.at(-1);
    expect(JSON.stringify(lastUser)).toContain("人が下書きを v2 に直しました");
    await call(app, "POST", `/api/sessions/${id}/close`);

    const id2 = (await call(app, "POST", "/api/sessions")).json.case.id;
    await call(app, "POST", `/api/sessions/${id2}/messages`, { text: "パーカー" });
    expect(seen.at(-1)?.system).toContain("タイトル「【古着】スウェット」→「USA製 スウェット」");
  });

  it("壊れた入力は境界で弾く", async () => {
    const app = makeApp();
    const id = (await call(app, "POST", "/api/sessions")).json.case.id;
    expect((await call(app, "POST", `/api/sessions/${id}/messages`, { text: "" })).status).toBe(400);
    expect(
      (await call(app, "POST", `/api/sessions/${id}/messages`, { photos: [{ mediaType: "image/tiff", base64: PNG }] }))
        .status,
    ).toBe(400);
    expect((await call(app, "POST", `/api/sessions/nope/messages`, { text: "x" })).status).toBe(404);
    expect((await call(app, "POST", `/api/sessions/${id}/approvals`, { action: "approve_draft" })).status).toBe(409);
  });
});

describe("ツール境界", () => {
  it("スキーマに合わない入力は案件に触らずエラーを返す", () => {
    const c = newCase("c1", "t0");
    const r = runTool({ case: c, now: "t1" }, "record_judgments", {
      judgments: [{ field: "price", value: "3000", confidence: "high", basis: "x" }],
    });
    expect(r.isError).toBe(true);
    expect(c.judgments).toEqual({});
    expect(c.updatedAt).toBe("t0");
  });

  it("承認や公開のツールは LLM に渡さない", async () => {
    const { toolSpecs } = await import("../src/tools/caseTools.js");
    const names = toolSpecs.map((t) => t.name);
    expect(names).not.toContain("publish");
    expect(names.some((n) => n.includes("approv"))).toBe(false);
    for (const t of toolSpecs) expect(t.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
  });
});
