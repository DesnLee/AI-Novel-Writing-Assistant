import { Buffer } from "node:buffer";
import { isDemoSandbox } from "../../../platform/deployment/demo/config";
import { ragConfig } from "../../../config/rag";
import type {
  QdrantPayload,
  QdrantPoint,
  VectorSearchFilter,
  VectorSearchResult,
} from "../VectorStoreService";
import { protectRagRead, RagIndexUnavailableError } from "../execution";
import { runWithConcurrency } from "../utils";

interface SurrealSqlResponse {
  status: string;
  result?: unknown;
  detail?: string;
}

function identifier(value: string): string {
  if (!/^[a-zA-Z0-9_]+$/.test(value)) {
    throw new Error("SurrealDB collection name is invalid.");
  }
  return value;
}

function sqlString(value: string): string {
  return JSON.stringify(value);
}

function recordId(table: string, id: string): string {
  return `type::record(${sqlString(table)}, ${sqlString(id)})`;
}

const SURREALDB_MAX_SQL_BYTES = 512 * 1024;

export class SurrealDbVectorStore {
  private ensuredDimension = 0;

  private table(): string {
    return identifier(ragConfig.qdrantCollection);
  }

  private headers(): HeadersInit {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "text/plain",
      "surreal-ns": ragConfig.surrealdbNamespace,
      "surreal-db": ragConfig.surrealdbDatabase,
    };
    if (ragConfig.surrealdbUsername || ragConfig.surrealdbPassword) {
      const credentials = Buffer.from(
        `${ragConfig.surrealdbUsername}:${ragConfig.surrealdbPassword}`,
      ).toString("base64");
      headers.Authorization = `Basic ${credentials}`;
    }
    return headers;
  }

  private async fetchWithTimeout(path: string, init?: RequestInit): Promise<Response> {
    if (isDemoSandbox()) throw new Error("体验空间未启用向量检索。");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ragConfig.surrealdbTimeoutMs);
    try {
      return await fetch(`${ragConfig.surrealdbUrl}${path}`, {
        ...init,
        headers: {
          ...this.headers(),
          ...(init?.headers ?? {}),
        },
        signal: controller.signal,
        redirect: "error",
      });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error(`SurrealDB 请求超时（>${ragConfig.surrealdbTimeoutMs}ms）。`);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private async query<T = unknown>(query: string): Promise<T[]> {
    const response = await this.fetchWithTimeout("/sql", {
      method: "POST",
      body: query,
    });
    if (!response.ok) {
      throw new Error(`SurrealDB 请求失败(${response.status})：${await response.text()}`);
    }
    const rows = await response.json() as SurrealSqlResponse[];
    const failed = rows.find((row) => row.status.toUpperCase() !== "OK");
    if (failed) {
      throw new Error(`SurrealDB 查询失败：${failed.detail ?? failed.status}`);
    }
    return rows.map((row) => row.result as T);
  }

  async ensureCollection(dimension: number): Promise<void> {
    if (dimension <= 0) throw new Error("向量维度无效。");
    if (this.ensuredDimension === dimension) return;
    const table = this.table();
    const responses = await this.query<unknown>(
      `DEFINE TABLE IF NOT EXISTS ${table} SCHEMALESS;`
      + `SELECT vectorDimension FROM ${recordId(table, "__rag_meta")};`,
    );
    const existing = responses.at(-1);
    const currentDimension = Array.isArray(existing)
      ? Number((existing[0] as { vectorDimension?: unknown } | undefined)?.vectorDimension)
      : undefined;
    if (Number.isSafeInteger(currentDimension) && currentDimension !== dimension) {
      throw new Error(`SurrealDB 集合维度不匹配：existing=${currentDimension}, expected=${dimension}`);
    }
    if (currentDimension !== dimension) {
      await this.query(
        `UPSERT ${recordId(table, "__rag_meta")} CONTENT `
        + JSON.stringify({ _ragMeta: true, vectorDimension: dimension }) + ";",
      );
    }
    await this.query(
      `DEFINE INDEX IF NOT EXISTS ${table}_vector_idx ON ${table} `
      + `FIELDS vector HNSW DIMENSION ${dimension} DIST COSINE;`,
    );
    this.ensuredDimension = dimension;
  }

  async assertReadOnlyCollection(dimension?: number): Promise<void> {
    return protectRagRead(async () => {
      try {
        const responses = await this.query<unknown>(
          `SELECT vectorDimension FROM ${recordId(this.table(), "__rag_meta")};`,
        );
        const rows = responses.at(-1);
        const actual = Array.isArray(rows)
          ? Number((rows[0] as { vectorDimension?: unknown } | undefined)?.vectorDimension)
          : Number.NaN;
        if (!Number.isSafeInteger(actual) || actual < 1 || (dimension !== undefined && dimension !== actual)) {
          throw new RagIndexUnavailableError();
        }
      } catch (error) {
        throw error instanceof RagIndexUnavailableError ? error : new RagIndexUnavailableError(error);
      }
    });
  }

  async upsertPoints(points: QdrantPoint[]): Promise<void> {
    if (points.length === 0) return;
    const table = this.table();
    const statements = points.map((point) => {
      const statement = `UPSERT ${recordId(table, point.id)} CONTENT `
        + JSON.stringify({ ...point.payload, vector: point.vector, pointId: point.id, _ragPoint: true })
        + ";";
      const bytes = Buffer.byteLength(statement, "utf8");
      if (bytes > SURREALDB_MAX_SQL_BYTES) {
        throw new Error(
          `SurrealDB single point SQL is too large: point=${point.id}, bytes=${bytes}, limit=${SURREALDB_MAX_SQL_BYTES}`,
        );
      }
      return { statement, bytes };
    });
    const batches: string[][] = [];
    let batch: string[] = [];
    let batchBytes = 0;
    for (const item of statements) {
      const separatorBytes = batch.length > 0 ? 1 : 0;
      if (batch.length > 0 && batchBytes + separatorBytes + item.bytes > SURREALDB_MAX_SQL_BYTES) {
        batches.push(batch);
        batch = [];
        batchBytes = 0;
      }
      batch.push(item.statement);
      batchBytes += (batch.length > 1 ? 1 : 0) + item.bytes;
    }
    if (batch.length > 0) batches.push(batch);

    await runWithConcurrency(batches, ragConfig.qdrantUpsertConcurrency, async (items) => {
      await this.upsertSqlBatch(items);
    });
  }

  private async upsertSqlBatch(statements: string[]): Promise<void> {
    try {
      await this.query(statements.join("\n"));
    } catch (error) {
      if (
        !(error instanceof Error)
        || !error.message.includes("SurrealDB 请求失败(413)")
        || statements.length <= 1
      ) {
        throw error;
      }
      const splitAt = Math.ceil(statements.length / 2);
      await this.upsertSqlBatch(statements.slice(0, splitAt));
      await this.upsertSqlBatch(statements.slice(splitAt));
    }
  }

  async deletePoints(pointIds: string[]): Promise<void> {
    if (pointIds.length === 0) return;
    const table = this.table();
    await this.query(pointIds.map((id) =>
      `DELETE ${recordId(table, id)};`,
    ).join("\n"));
  }

  async search(vector: number[], limit: number, filter: VectorSearchFilter): Promise<VectorSearchResult[]> {
    if (vector.length === 0 || limit <= 0) return [];
    const predicates = [`_ragPoint = true`, `tenantId = ${sqlString(filter.tenantId)}`];
    if (filter.novelId) predicates.push(`novelId = ${sqlString(filter.novelId)}`);
    if (filter.worldId) predicates.push(`worldId = ${sqlString(filter.worldId)}`);
    if (filter.ownerTypes?.length) {
      predicates.push(`ownerType IN ${JSON.stringify(filter.ownerTypes)}`);
    }
    if (filter.ownerIds?.length) {
      predicates.push(`ownerId IN ${JSON.stringify(filter.ownerIds)}`);
    }
    for (const [key, values] of Object.entries(filter.facets ?? {})) {
      if (!/^[a-zA-Z]+$/.test(key)) continue;
      const normalized = Array.from(new Set((values ?? []).map((value) => value.trim()).filter(Boolean)));
      if (normalized.length > 0) {
        const list = JSON.stringify(normalized);
        predicates.push(`(${key} IN ${list} OR ${key} CONTAINSANY ${list})`);
      }
    }
    const query = `SELECT *, vector::similarity::cosine(vector, ${JSON.stringify(vector)}) AS score `
      + `FROM ${this.table()} WHERE ${predicates.join(" AND ")} `
      + `AND vector <|${limit},COSINE|> ${JSON.stringify(vector)} ORDER BY score DESC LIMIT ${limit};`;
    const [results] = await this.query<Array<Record<string, unknown>>>(query);
    return (results ?? []).flatMap((row) => {
      const pointId = typeof row.pointId === "string" ? row.pointId : "";
      const score = Number(row.score);
      if (!pointId || !Number.isFinite(score)) return [];
      const {
        id: _recordId,
        vector: _vector,
        score: _score,
        pointId: _pointId,
        _ragPoint,
        _ragMeta,
        ...payload
      } = row;
      return [{ id: pointId, score, payload: payload as unknown as QdrantPayload }];
    });
  }

  async healthCheck(): Promise<{ ok: boolean; detail?: string }> {
    try {
      const response = await this.fetchWithTimeout("/health");
      if (!response.ok) throw new Error(`SurrealDB health check failed(${response.status})。`);
      await response.body?.cancel();
      await this.query("RETURN 1;");
      return { ok: true };
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : "SurrealDB health check failed" };
    }
  }
}
