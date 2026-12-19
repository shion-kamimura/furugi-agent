/**
 * 本物のサーバープロセスを mock の LLM で起動し、チャットから書き出しまでを HTTP で通す。
 * テスト（test/）はアプリを直接呼ぶので、起動経路（src/server.ts、環境変数、ポート）はここで確かめる。
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const PORT = Number(process.env.SMOKE_PORT ?? 18787);
const BASE = `http://127.0.0.1:${PORT}`;
// 1x1 PNG
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function call(method: string, url: string, body?: unknown): Promise<{ status: number; json: unknown }> {
  const res = await fetch(BASE + url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

function expectStatus(label: string, actual: number, expected: number): void {
  if (actual !== expected) throw new Error(`${label}: status ${actual}（期待値 ${expected}）`);
  console.log(`ok  ${label} (${actual})`);
}

async function waitForServer(server: ChildProcess): Promise<void> {
  for (let i = 0; i < 50; i++) {
    if (server.exitCode !== null) throw new Error(`サーバーが終了しました（exit ${server.exitCode}）`);
    try {
      await fetch(`${BASE}/api/config`);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw new Error("サーバーが10秒以内に起動しませんでした");
}

const dataDir = await mkdtemp(path.join(tmpdir(), "furugi-smoke-"));
const server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
  env: { ...process.env, LLM_PROVIDER: "mock", DATA_DIR: dataDir, PORT: String(PORT) },
  stdio: "inherit",
});

try {
  await waitForServer(server);

  const page = await fetch(`${BASE}/`);
  expectStatus("GET / でチャット画面を返す", page.status, 200);

  const config = await call("GET", "/api/config");
  if ((config.json as { llm: string }).llm !== "mock") throw new Error("LLM_PROVIDER=mock が効いていません");

  const created = await call("POST", "/api/sessions");
  expectStatus("案件を作る", created.status, 201);
  const id = (created.json as { case: { id: string } }).case.id;

  const sent = await call("POST", `/api/sessions/${id}/messages`, {
    text: "90年代のスウェット",
    photos: [{ mediaType: "image/png", base64: PNG }],
  });
  expectStatus("写真付きで送ると下書きができる", sent.status, 200);

  expectStatus("承認前は書き出せない", (await call("POST", `/api/sessions/${id}/publish`)).status, 409);
  expectStatus(
    "下書きを確定する",
    (await call("POST", `/api/sessions/${id}/approvals`, { action: "approve_draft" })).status,
    201,
  );
  expectStatus(
    "書き出しを承認する",
    (await call("POST", `/api/sessions/${id}/approvals`, { action: "publish" })).status,
    201,
  );
  const published = await call("POST", `/api/sessions/${id}/publish`);
  expectStatus("書き出す", published.status, 200);
  const exportPath = (published.json as { execution: { detail: string } }).execution.detail;
  JSON.parse(await readFile(path.join(dataDir, exportPath), "utf8"));
  console.log(`ok  書き出したファイルを読める (${exportPath})`);

  expectStatus("保存して閉じる", (await call("POST", `/api/sessions/${id}/close`)).status, 200);
  expectStatus("閉じた案件を読める", (await call("GET", `/api/cases/${id}`)).status, 200);
  console.log("smoke: ok");
} finally {
  server.kill();
  await rm(dataDir, { recursive: true, force: true });
}
