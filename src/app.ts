import { readFile } from "node:fs/promises";
import { Hono } from "hono";
import { z } from "zod";
import { buildSystemPrompt, ChatSession, recentHumanEdits } from "./agent/session.js";
import { ApprovalError, recordApproval, runGated } from "./approval/gate.js";
import { APPROVAL_ACTIONS, approvedDraft, type Case, caseStatus, IMAGE_MEDIA_TYPES } from "./domain/case.js";
import type { LlmProvider } from "./llm/types.js";
import type { CaseStore } from "./store/caseStore.js";
import type { MallAdapter } from "./tools/mall.js";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const messageBody = z.object({
  text: z.string().max(10_000).default(""),
  photos: z
    .array(z.object({ mediaType: z.enum(IMAGE_MEDIA_TYPES), base64: z.string().min(1) }))
    .max(10)
    .default([]),
});
const draftBody = z.object({ title: z.string().min(1).max(200), body: z.string().min(1).max(20_000) });
const approvalBody = z.object({ action: z.enum(APPROVAL_ACTIONS) });

export interface AppDeps {
  store: CaseStore;
  llm: LlmProvider;
  mall: MallAdapter;
  indexHtmlPath: string;
  clock?: () => string;
}

/** 画面に返す案件の形。状態と確定版を計算して付ける */
function view(c: Case) {
  return { ...c, status: caseStatus(c), approvedDraft: approvedDraft(c) ?? null };
}

export function createApp(deps: AppDeps): Hono {
  const clock = deps.clock ?? (() => new Date().toISOString());
  const sessions = new Map<string, ChatSession>();
  const app = new Hono();

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
    if (err instanceof ApprovalError) return c.json({ error: err.message }, 409);
    if (err instanceof z.ZodError) return c.json({ error: z.prettifyError(err) }, 400);
    console.error(err);
    return c.json({ error: err instanceof Error ? err.message : "internal error" }, 500);
  });

  const session = (id: string): ChatSession => {
    const s = sessions.get(id);
    if (!s) throw new HttpError(404, "チャットが見つかりません（サーバー再起動後の再開は段階1の範囲外です）");
    return s;
  };

  app.get("/", async (c) => c.html(await readFile(deps.indexHtmlPath, "utf8")));

  app.get("/api/config", (c) => c.json({ llm: deps.llm.name, mall: deps.mall.name }));

  /** 新しいチャット = 新しい案件 */
  app.post("/api/sessions", async (c) => {
    const system = buildSystemPrompt(await recentHumanEdits(deps.store));
    const s = new ChatSession(deps.llm, deps.store, system, clock);
    sessions.set(s.case.id, s);
    return c.json({ case: view(s.case) }, 201);
  });

  app.post("/api/sessions/:id/messages", async (c) => {
    const s = session(c.req.param("id"));
    const body = messageBody.parse(await c.req.json());
    const photos = body.photos.map((p) => {
      const bytes = Buffer.from(p.base64, "base64");
      if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) throw new HttpError(400, "写真は1枚5MBまでです");
      return { mediaType: p.mediaType, bytes };
    });
    if (!body.text.trim() && photos.length === 0) throw new HttpError(400, "本文か写真が必要です");
    const reply = await s.send(body.text, photos);
    return c.json({ reply, case: view(s.case) });
  });

  /** 人が下書きを直す */
  app.put("/api/sessions/:id/draft", async (c) => {
    const s = session(c.req.param("id"));
    const body = draftBody.parse(await c.req.json());
    s.editDraft(body.title, body.body);
    return c.json({ case: view(s.case) });
  });

  /** 人の承認。承認レコードを作れるのはここだけ */
  app.post("/api/sessions/:id/approvals", async (c) => {
    const s = session(c.req.param("id"));
    const { action } = approvalBody.parse(await c.req.json());
    const approval = recordApproval(s.case, action, clock());
    await s.save();
    return c.json({ approval, case: view(s.case) }, 201);
  });

  /** 承認済みの公開（段階1は書き出し）を実行する */
  app.post("/api/sessions/:id/publish", async (c) => {
    const s = session(c.req.param("id"));
    const execution = await runGated(s.case, "publish", deps.mall.name, (d) => deps.mall.publish(s.case, d), clock);
    await s.save();
    return c.json({ execution, case: view(s.case) });
  });

  /** チャットを閉じ、会話を含めて案件を保存する */
  app.post("/api/sessions/:id/close", async (c) => {
    const id = c.req.param("id");
    const s = session(id);
    await s.save();
    sessions.delete(id);
    return c.json({ case: view(s.case) });
  });

  app.get("/api/cases", async (c) => {
    const cases = await deps.store.list();
    return c.json({
      cases: cases.map((x) => ({
        id: x.id,
        status: caseStatus(x),
        title: x.drafts.at(-1)?.title ?? null,
        updatedAt: x.updatedAt,
      })),
    });
  });

  app.get("/api/cases/:id", async (c) => {
    const id = c.req.param("id");
    const found = sessions.get(id)?.case ?? (await deps.store.get(id));
    if (!found) throw new HttpError(404, "案件が見つかりません");
    return c.json({ case: view(found), open: sessions.has(id) });
  });

  app.get("/api/cases/:id/photos/:photoId", async (c) => {
    const id = c.req.param("id");
    const found = sessions.get(id)?.case ?? (await deps.store.get(id));
    const photo = found?.photos.find((p) => p.id === c.req.param("photoId"));
    if (!photo) throw new HttpError(404, "写真が見つかりません");
    const bytes = await deps.store.readPhoto(photo);
    return c.body(new Uint8Array(bytes), 200, { "content-type": photo.mediaType });
  });

  return app;
}

export class HttpError extends Error {
  constructor(
    readonly status: 400 | 404,
    message: string,
  ) {
    super(message);
  }
}
