import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { createProvider } from "./llm/factory.js";
import { JsonFileCaseStore } from "./store/caseStore.js";
import { FileExportAdapter } from "./tools/mall.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const store = new JsonFileCaseStore(path.resolve(process.env.DATA_DIR ?? "./data"));
const llm = createProvider(process.env);
const app = createApp({
  store,
  llm,
  mall: new FileExportAdapter(store),
  indexHtmlPath: path.join(here, "..", "public", "index.html"),
});

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port }, () => {
  console.log(`furugi-agent: http://localhost:${port} (llm=${llm.name})`);
});
