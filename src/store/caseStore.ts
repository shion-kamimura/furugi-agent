import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { caseSchema, type Case, type ImageMediaType, type Photo } from "../domain/case.js";

/**
 * 案件の保存先。特定のDBに寄せないため、まずはファイルで持つ。
 * 置き換えるときはこの interface を実装する。
 */
export interface CaseStore {
  save(c: Case): Promise<void>;
  get(id: string): Promise<Case | undefined>;
  list(): Promise<Case[]>;
  savePhoto(caseId: string, bytes: Buffer, mediaType: ImageMediaType, now: string): Promise<Photo>;
  readPhoto(photo: Photo): Promise<Buffer>;
  /** 書き出し先（承認済み操作の実行結果）を DATA_DIR 内に置く */
  writeExport(name: string, content: string): Promise<string>;
}

const EXT: Record<ImageMediaType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

const ID_PATTERN = /^[A-Za-z0-9-]+$/;

export class JsonFileCaseStore implements CaseStore {
  constructor(private readonly dataDir: string) {}

  private casePath(id: string): string {
    if (!ID_PATTERN.test(id)) throw new Error(`invalid case id: ${id}`);
    return path.join(this.dataDir, "cases", `${id}.json`);
  }

  async save(c: Case): Promise<void> {
    const file = this.casePath(c.id);
    await mkdir(path.dirname(file), { recursive: true });
    // 途中で落ちても壊れたファイルを残さないよう、一時ファイルから置き換える
    const tmp = `${file}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(c, null, 2), "utf8");
    await rename(tmp, file);
  }

  async get(id: string): Promise<Case | undefined> {
    let raw: string;
    try {
      raw = await readFile(this.casePath(id), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw e;
    }
    return caseSchema.parse(JSON.parse(raw));
  }

  async list(): Promise<Case[]> {
    const dir = path.join(this.dataDir, "cases");
    let names: string[];
    try {
      names = await readdir(dir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
    const cases = await Promise.all(
      names.filter((n) => n.endsWith(".json")).map((n) => this.get(n.slice(0, -".json".length))),
    );
    return cases
      .filter((c): c is Case => c !== undefined)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async savePhoto(caseId: string, bytes: Buffer, mediaType: ImageMediaType, now: string): Promise<Photo> {
    if (!ID_PATTERN.test(caseId)) throw new Error(`invalid case id: ${caseId}`);
    const id = randomUUID();
    const rel = path.join("photos", caseId, `${id}.${EXT[mediaType]}`);
    const abs = path.join(this.dataDir, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, bytes);
    return { id, path: rel, mediaType, addedAt: now };
  }

  async readPhoto(photo: Photo): Promise<Buffer> {
    return readFile(path.join(this.dataDir, photo.path));
  }

  async writeExport(name: string, content: string): Promise<string> {
    if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new Error(`invalid export name: ${name}`);
    const rel = path.join("exports", name);
    const abs = path.join(this.dataDir, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content, "utf8");
    return rel;
  }
}
