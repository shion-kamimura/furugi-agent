import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** ワークフローの `jobs:` 直下（2文字インデント）にあるジョブ ID を集める */
async function workflowJobIds(): Promise<string[]> {
  const dir = path.resolve(".github/workflows");
  const ids: string[] = [];
  for (const file of await readdir(dir)) {
    if (!file.endsWith(".yml")) continue;
    const lines = (await readFile(path.join(dir, file), "utf8")).split("\n");
    const start = lines.indexOf("jobs:");
    for (const line of lines.slice(start + 1)) {
      const m = /^ {2}([a-z0-9-]+):\s*$/.exec(line);
      if (m?.[1]) ids.push(m[1]);
    }
  }
  return ids.sort();
}

describe("GitHub のルールセット", () => {
  it("必須チェックはワークフローのジョブと一致する（ずれると PR がマージできなくなる）", async () => {
    const ruleset = JSON.parse(await readFile(path.resolve(".github/rulesets/main.json"), "utf8")) as {
      rules: { type: string; parameters?: { required_status_checks?: { context: string }[] } }[];
    };
    const required = ruleset.rules
      .flatMap((r) => r.parameters?.required_status_checks ?? [])
      .map((c) => c.context)
      .sort();
    expect(required).toEqual(await workflowJobIds());
  });
});
