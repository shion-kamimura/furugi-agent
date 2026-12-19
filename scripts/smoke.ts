/**
 * 起動中のサーバーに HTTP API で1案件を通す実機テスト。
 * チャット → 下書き → 確定 → 書き出し承認 → 書き出し → 保存 までを順に叩き、
 * 判断・人が確かめること・下書きを表示する。LLM は起動側の LLM_PROVIDER に従う。
 *
 *   node --import tsx scripts/smoke.ts [--base http://localhost:8787] [--text "説明"] [写真...]
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

const MEDIA: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif" };
// 写真を渡さないときの 1x1 PNG
const TINY_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const args = process.argv.slice(2);
let base = process.env.SMOKE_BASE ?? "http://localhost:8787";
let text = "90年代のリーバイスのデニムジャケット。タグは赤タブ、ボタン裏に刻印あり。";
const files: string[] = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--base") base = args[++i]!;
  else if (args[i] === "--text") text = args[++i]!;
  else files.push(args[i]!);
}

async function call(method: string, p: string, body?: unknown) {
  const started = Date.now();
  const res = await fetch(base + p, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json()) as any;
  console.log(`${method} ${p} → ${res.status} (${Date.now() - started}ms)`);
  if (!res.ok) throw new Error(`${method} ${p}: ${res.status} ${json.error ?? ""}`);
  return json;
}

const photos = files.length
  ? await Promise.all(
      files.map(async (f) => {
        const mediaType = MEDIA[path.extname(f).toLowerCase()];
        if (!mediaType) throw new Error(`対応していない写真の形式: ${f}`);
        return { mediaType, base64: (await readFile(f)).toString("base64") };
      }),
    )
  : [{ mediaType: "image/png", base64: TINY_PNG }];

const config = await call("GET", "/api/config");
console.log(`llm=${config.llm} mall=${config.mall}\n`);

const id = (await call("POST", "/api/sessions")).case.id as string;
const sent = await call("POST", `/api/sessions/${id}/messages`, { text, photos });
const c = sent.case;
console.log(`\n--- 返答 (stop=${sent.reply.stop}) ---\n${sent.reply.text}`);
console.log(`\n--- 判断 ---`);
for (const [field, j] of Object.entries<any>(c.judgments ?? {})) console.log(`${field}: ${JSON.stringify(j.value)} [${j.confidence}] ${j.basis}`);
console.log(`\n--- 人が確かめること ---\n${(c.toVerify ?? []).map((v: string) => `- ${v}`).join("\n") || "(なし)"}`);
const draft = c.drafts?.at(-1);
if (!draft) throw new Error("下書きができていません");
console.log(`\n--- 下書き v${draft.version} ---\n${draft.title}\n\n${draft.body}\n`);

await call("POST", `/api/sessions/${id}/approvals`, { action: "approve_draft" });
await call("POST", `/api/sessions/${id}/approvals`, { action: "publish" });
const pub = await call("POST", `/api/sessions/${id}/publish`);
await call("POST", `/api/sessions/${id}/close`);
console.log(`\nOK case=${id} export=${pub.execution.detail}`);
