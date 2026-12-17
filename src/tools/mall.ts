import type { Case, Draft } from "../domain/case.js";
import type { CaseStore } from "../store/caseStore.js";
import type { GatedResult } from "../approval/gate.js";

/**
 * モールへの書き出しの境界。段階1は承認済み下書きをファイルに書き出すだけ。
 * 段階3で BASE API v2 を実装するときは、この interface を実装して差し替える。
 * 呼び出しは必ず approval/gate.ts の runGated を通す。
 */
export interface MallAdapter {
  readonly name: string;
  publish(c: Case, draft: Draft): Promise<GatedResult>;
}

/** BASE の商品項目（title / detail / price / stock）に寄せた JSON を書き出す */
export class FileExportAdapter implements MallAdapter {
  readonly name = "file-export:base";

  constructor(private readonly store: CaseStore) {}

  async publish(c: Case, draft: Draft): Promise<GatedResult> {
    const item = {
      caseId: c.id,
      draftVersion: draft.version,
      title: draft.title,
      detail: draft.body,
      // 段階1は価格を固定しない。登録前に人が入れる
      price: null,
      stock: 1,
      photos: c.photos.map((p) => p.path),
    };
    const location = await this.store.writeExport(
      `${c.id}-v${draft.version}.base.json`,
      JSON.stringify(item, null, 2),
    );
    return { ok: true, detail: location };
  }
}
