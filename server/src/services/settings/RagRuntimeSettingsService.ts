import {isDemoSandbox} from "../../platform/deployment/demo/config";
import { ragConfig, type RagVectorStoreProvider } from "../../config/rag";
import { prisma } from "../../db/prisma";
import { isMissingTableError, normalizeOptionalText } from "./ragLegacyCompatibility";
import {
  CHUNK_OVERLAP_KEY,
  CHUNK_SIZE_KEY,
  FINAL_TOP_K_KEY,
  HTTP_TIMEOUT_MS_KEY,
  KEYWORD_CANDIDATES_KEY,
  QDRANT_API_KEY_KEY,
  QDRANT_TIMEOUT_MS_KEY,
  QDRANT_UPSERT_CONCURRENCY_KEY,
  QDRANT_UPSERT_MAX_BYTES_KEY,
  QDRANT_URL_KEY,
  RAG_ENABLED_KEY,
  RAG_RUNTIME_SETTING_KEYS,
  SURREALDB_DATABASE_KEY,
  SURREALDB_NAMESPACE_KEY,
  SURREALDB_PASSWORD_KEY,
  SURREALDB_TIMEOUT_MS_KEY,
  SURREALDB_URL_KEY,
  SURREALDB_USERNAME_KEY,
  VECTOR_STORE_PROVIDER_KEY,
  VECTOR_CANDIDATES_KEY,
  WORKER_MAX_ATTEMPTS_KEY,
  WORKER_POLL_MS_KEY,
  WORKER_RETRY_BASE_MS_KEY,
} from "./ragSettingKeys";

const INITIAL_RAG_RUNTIME_DEFAULTS = {
  enabled: ragConfig.enabled,
  vectorStoreProvider: ragConfig.vectorStoreProvider,
  qdrantUrl: ragConfig.qdrantUrl,
  qdrantApiKey: ragConfig.qdrantApiKey,
  qdrantTimeoutMs: ragConfig.qdrantTimeoutMs,
  qdrantUpsertMaxBytes: ragConfig.qdrantUpsertMaxBytes,
  qdrantUpsertConcurrency: ragConfig.qdrantUpsertConcurrency,
  surrealdbUrl: ragConfig.surrealdbUrl,
  surrealdbNamespace: ragConfig.surrealdbNamespace,
  surrealdbDatabase: ragConfig.surrealdbDatabase,
  surrealdbUsername: ragConfig.surrealdbUsername,
  surrealdbPassword: ragConfig.surrealdbPassword,
  surrealdbTimeoutMs: ragConfig.surrealdbTimeoutMs,
  chunkSize: ragConfig.chunkSize,
  chunkOverlap: ragConfig.chunkOverlap,
  vectorCandidates: ragConfig.vectorCandidates,
  keywordCandidates: ragConfig.keywordCandidates,
  finalTopK: ragConfig.finalTopK,
  workerPollMs: ragConfig.workerPollMs,
  workerMaxAttempts: ragConfig.workerMaxAttempts,
  workerRetryBaseMs: ragConfig.workerRetryBaseMs,
  httpTimeoutMs: ragConfig.httpTimeoutMs,
} as const;

export interface RagRuntimeSettings {
  enabled: boolean;
  vectorStoreProvider: RagVectorStoreProvider;
  qdrantUrl: string;
  qdrantApiKeyConfigured: boolean;
  qdrantTimeoutMs: number;
  qdrantUpsertMaxBytes: number;
  qdrantUpsertConcurrency: number;
  surrealdbUrl: string;
  surrealdbNamespace: string;
  surrealdbDatabase: string;
  surrealdbUsername: string;
  surrealdbPasswordConfigured: boolean;
  surrealdbTimeoutMs: number;
  chunkSize: number;
  chunkOverlap: number;
  vectorCandidates: number;
  keywordCandidates: number;
  finalTopK: number;
  workerPollMs: number;
  workerMaxAttempts: number;
  workerRetryBaseMs: number;
  httpTimeoutMs: number;
}

export interface RagRuntimeSettingsInput {
  enabled: boolean;
  vectorStoreProvider: RagVectorStoreProvider;
  qdrantUrl: string;
  qdrantApiKey?: string;
  clearQdrantApiKey?: boolean;
  qdrantTimeoutMs: number;
  qdrantUpsertMaxBytes: number;
  qdrantUpsertConcurrency: number;
  surrealdbUrl: string;
  surrealdbNamespace: string;
  surrealdbDatabase: string;
  surrealdbUsername: string;
  surrealdbPassword?: string;
  clearSurrealdbPassword?: boolean;
  surrealdbTimeoutMs: number;
  chunkSize: number;
  chunkOverlap: number;
  vectorCandidates: number;
  keywordCandidates: number;
  finalTopK: number;
  workerPollMs: number;
  workerMaxAttempts: number;
  workerRetryBaseMs: number;
  httpTimeoutMs: number;
}

export interface SaveRagRuntimeSettingsResult {
  settings: RagRuntimeSettings;
  connectionChanged: boolean;
  chunkingChanged: boolean;
  shouldReindex: boolean;
}

function normalizeUrl(value: string | undefined, fallback: string): string {
  const normalized = normalizeOptionalText(value) ?? normalizeOptionalText(fallback) ?? INITIAL_RAG_RUNTIME_DEFAULTS.qdrantUrl;
  return normalized.replace(/\/+$/, "");
}

function toBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) {
    return fallback;
  }
  const normalized = value.trim().toLowerCase();
  return !["0", "false", "off", "no"].includes(normalized);
}

function clampInt(value: number, fallback: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function applyRagRuntimeSettings(
  settings: Omit<RagRuntimeSettings, "qdrantApiKeyConfigured" | "surrealdbPasswordConfigured">,
  qdrantApiKey: string,
  surrealdbPassword: string,
): RagRuntimeSettings {
  ragConfig.enabled = !isDemoSandbox() && settings.enabled;
  ragConfig.vectorStoreProvider = settings.vectorStoreProvider;
  ragConfig.qdrantUrl = settings.qdrantUrl;
  ragConfig.qdrantApiKey = qdrantApiKey;
  ragConfig.qdrantTimeoutMs = settings.qdrantTimeoutMs;
  ragConfig.qdrantUpsertMaxBytes = settings.qdrantUpsertMaxBytes;
  ragConfig.qdrantUpsertConcurrency = settings.qdrantUpsertConcurrency;
  ragConfig.surrealdbUrl = settings.surrealdbUrl;
  ragConfig.surrealdbNamespace = settings.surrealdbNamespace;
  ragConfig.surrealdbDatabase = settings.surrealdbDatabase;
  ragConfig.surrealdbUsername = settings.surrealdbUsername;
  ragConfig.surrealdbPassword = surrealdbPassword;
  ragConfig.surrealdbTimeoutMs = settings.surrealdbTimeoutMs;
  ragConfig.chunkSize = settings.chunkSize;
  ragConfig.chunkOverlap = settings.chunkOverlap;
  ragConfig.vectorCandidates = settings.vectorCandidates;
  ragConfig.keywordCandidates = settings.keywordCandidates;
  ragConfig.finalTopK = settings.finalTopK;
  ragConfig.workerPollMs = settings.workerPollMs;
  ragConfig.workerMaxAttempts = settings.workerMaxAttempts;
  ragConfig.workerRetryBaseMs = settings.workerRetryBaseMs;
  ragConfig.httpTimeoutMs = settings.httpTimeoutMs;

  return {
    ...settings,
    qdrantApiKeyConfigured: Boolean(qdrantApiKey),
    surrealdbPasswordConfigured: Boolean(surrealdbPassword),
  };
}

function getDefaultSettings(): RagRuntimeSettings {
  return {
    enabled: INITIAL_RAG_RUNTIME_DEFAULTS.enabled,
    vectorStoreProvider: INITIAL_RAG_RUNTIME_DEFAULTS.vectorStoreProvider,
    qdrantUrl: normalizeUrl(INITIAL_RAG_RUNTIME_DEFAULTS.qdrantUrl, INITIAL_RAG_RUNTIME_DEFAULTS.qdrantUrl),
    qdrantApiKeyConfigured: Boolean(normalizeOptionalText(INITIAL_RAG_RUNTIME_DEFAULTS.qdrantApiKey)),
    qdrantTimeoutMs: clampInt(INITIAL_RAG_RUNTIME_DEFAULTS.qdrantTimeoutMs, 30000, 1000, 300000),
    qdrantUpsertMaxBytes: clampInt(INITIAL_RAG_RUNTIME_DEFAULTS.qdrantUpsertMaxBytes, 24 * 1024 * 1024, 1024 * 1024, 64 * 1024 * 1024),
    qdrantUpsertConcurrency: clampInt(INITIAL_RAG_RUNTIME_DEFAULTS.qdrantUpsertConcurrency, 3, 1, 16),
    surrealdbUrl: normalizeUrl(INITIAL_RAG_RUNTIME_DEFAULTS.surrealdbUrl, "http://127.0.0.1:8000"),
    surrealdbNamespace: normalizeOptionalText(INITIAL_RAG_RUNTIME_DEFAULTS.surrealdbNamespace) ?? "ai_novel",
    surrealdbDatabase: normalizeOptionalText(INITIAL_RAG_RUNTIME_DEFAULTS.surrealdbDatabase) ?? "knowledge",
    surrealdbUsername: normalizeOptionalText(INITIAL_RAG_RUNTIME_DEFAULTS.surrealdbUsername) ?? "",
    surrealdbPasswordConfigured: Boolean(normalizeOptionalText(INITIAL_RAG_RUNTIME_DEFAULTS.surrealdbPassword)),
    surrealdbTimeoutMs: clampInt(INITIAL_RAG_RUNTIME_DEFAULTS.surrealdbTimeoutMs, 30000, 1000, 300000),
    chunkSize: clampInt(INITIAL_RAG_RUNTIME_DEFAULTS.chunkSize, 800, 200, 4000),
    chunkOverlap: clampInt(INITIAL_RAG_RUNTIME_DEFAULTS.chunkOverlap, 120, 0, 1000),
    vectorCandidates: clampInt(INITIAL_RAG_RUNTIME_DEFAULTS.vectorCandidates, 40, 1, 200),
    keywordCandidates: clampInt(INITIAL_RAG_RUNTIME_DEFAULTS.keywordCandidates, 40, 1, 200),
    finalTopK: clampInt(INITIAL_RAG_RUNTIME_DEFAULTS.finalTopK, 8, 1, 50),
    workerPollMs: clampInt(INITIAL_RAG_RUNTIME_DEFAULTS.workerPollMs, 2500, 200, 60000),
    workerMaxAttempts: clampInt(INITIAL_RAG_RUNTIME_DEFAULTS.workerMaxAttempts, 5, 1, 20),
    workerRetryBaseMs: clampInt(INITIAL_RAG_RUNTIME_DEFAULTS.workerRetryBaseMs, 5000, 1000, 300000),
    httpTimeoutMs: clampInt(INITIAL_RAG_RUNTIME_DEFAULTS.httpTimeoutMs, 30000, 1000, 300000),
  };
}

async function getValueMap(): Promise<Map<string, string>> {
  const records = await prisma.appSetting.findMany({
    where: {
      key: {
        in: [...RAG_RUNTIME_SETTING_KEYS],
      },
    },
  });
  return new Map(records.map((item) => [item.key, item.value]));
}

export async function getRagRuntimeSettings(): Promise<RagRuntimeSettings> {
  const defaults = getDefaultSettings();
  try {
    const valueMap = await getValueMap();
    const qdrantApiKey = normalizeOptionalText(valueMap.get(QDRANT_API_KEY_KEY))
      ?? normalizeOptionalText(INITIAL_RAG_RUNTIME_DEFAULTS.qdrantApiKey)
      ?? "";
    const surrealdbPassword = normalizeOptionalText(valueMap.get(SURREALDB_PASSWORD_KEY))
      ?? normalizeOptionalText(INITIAL_RAG_RUNTIME_DEFAULTS.surrealdbPassword)
      ?? "";

    return applyRagRuntimeSettings({
      enabled: toBoolean(valueMap.get(RAG_ENABLED_KEY), defaults.enabled),
      vectorStoreProvider: valueMap.get(VECTOR_STORE_PROVIDER_KEY) === "surrealdb" ? "surrealdb" : "qdrant",
      qdrantUrl: normalizeUrl(valueMap.get(QDRANT_URL_KEY), defaults.qdrantUrl),
      qdrantTimeoutMs: clampInt(
        Number(valueMap.get(QDRANT_TIMEOUT_MS_KEY)),
        defaults.qdrantTimeoutMs,
        1000,
        300000,
      ),
      qdrantUpsertMaxBytes: clampInt(
        Number(valueMap.get(QDRANT_UPSERT_MAX_BYTES_KEY)),
        defaults.qdrantUpsertMaxBytes,
        1024 * 1024,
        64 * 1024 * 1024,
      ),
      qdrantUpsertConcurrency: clampInt(
        Number(valueMap.get(QDRANT_UPSERT_CONCURRENCY_KEY)),
        defaults.qdrantUpsertConcurrency,
        1,
        16,
      ),
      surrealdbUrl: normalizeUrl(valueMap.get(SURREALDB_URL_KEY), defaults.surrealdbUrl),
      surrealdbNamespace: normalizeOptionalText(valueMap.get(SURREALDB_NAMESPACE_KEY)) ?? defaults.surrealdbNamespace,
      surrealdbDatabase: normalizeOptionalText(valueMap.get(SURREALDB_DATABASE_KEY)) ?? defaults.surrealdbDatabase,
      surrealdbUsername: normalizeOptionalText(valueMap.get(SURREALDB_USERNAME_KEY)) ?? defaults.surrealdbUsername,
      surrealdbTimeoutMs: clampInt(
        Number(valueMap.get(SURREALDB_TIMEOUT_MS_KEY)),
        defaults.surrealdbTimeoutMs,
        1000,
        300000,
      ),
      chunkSize: clampInt(Number(valueMap.get(CHUNK_SIZE_KEY)), defaults.chunkSize, 200, 4000),
      chunkOverlap: clampInt(Number(valueMap.get(CHUNK_OVERLAP_KEY)), defaults.chunkOverlap, 0, 1000),
      vectorCandidates: clampInt(Number(valueMap.get(VECTOR_CANDIDATES_KEY)), defaults.vectorCandidates, 1, 200),
      keywordCandidates: clampInt(Number(valueMap.get(KEYWORD_CANDIDATES_KEY)), defaults.keywordCandidates, 1, 200),
      finalTopK: clampInt(Number(valueMap.get(FINAL_TOP_K_KEY)), defaults.finalTopK, 1, 50),
      workerPollMs: clampInt(Number(valueMap.get(WORKER_POLL_MS_KEY)), defaults.workerPollMs, 200, 60000),
      workerMaxAttempts: clampInt(Number(valueMap.get(WORKER_MAX_ATTEMPTS_KEY)), defaults.workerMaxAttempts, 1, 20),
      workerRetryBaseMs: clampInt(
        Number(valueMap.get(WORKER_RETRY_BASE_MS_KEY)),
        defaults.workerRetryBaseMs,
        1000,
        300000,
      ),
      httpTimeoutMs: clampInt(Number(valueMap.get(HTTP_TIMEOUT_MS_KEY)), defaults.httpTimeoutMs, 1000, 300000),
    }, qdrantApiKey, surrealdbPassword);
  } catch (error) {
    if (isMissingTableError(error)) {
      return applyRagRuntimeSettings({
        enabled: defaults.enabled,
        vectorStoreProvider: defaults.vectorStoreProvider,
        qdrantUrl: defaults.qdrantUrl,
        qdrantTimeoutMs: defaults.qdrantTimeoutMs,
        qdrantUpsertMaxBytes: defaults.qdrantUpsertMaxBytes,
        qdrantUpsertConcurrency: defaults.qdrantUpsertConcurrency,
        surrealdbUrl: defaults.surrealdbUrl,
        surrealdbNamespace: defaults.surrealdbNamespace,
        surrealdbDatabase: defaults.surrealdbDatabase,
        surrealdbUsername: defaults.surrealdbUsername,
        surrealdbTimeoutMs: defaults.surrealdbTimeoutMs,
        chunkSize: defaults.chunkSize,
        chunkOverlap: defaults.chunkOverlap,
        vectorCandidates: defaults.vectorCandidates,
        keywordCandidates: defaults.keywordCandidates,
        finalTopK: defaults.finalTopK,
        workerPollMs: defaults.workerPollMs,
        workerMaxAttempts: defaults.workerMaxAttempts,
        workerRetryBaseMs: defaults.workerRetryBaseMs,
        httpTimeoutMs: defaults.httpTimeoutMs,
      }, normalizeOptionalText(INITIAL_RAG_RUNTIME_DEFAULTS.qdrantApiKey) ?? "",
      normalizeOptionalText(INITIAL_RAG_RUNTIME_DEFAULTS.surrealdbPassword) ?? "");
    }
    throw error;
  }
}

export async function saveRagRuntimeSettings(
  input: RagRuntimeSettingsInput,
): Promise<SaveRagRuntimeSettingsResult> {
  const previous = await getRagRuntimeSettings();
  let existingQdrantApiKey = normalizeOptionalText(INITIAL_RAG_RUNTIME_DEFAULTS.qdrantApiKey) ?? "";
  let existingSurrealdbPassword = normalizeOptionalText(INITIAL_RAG_RUNTIME_DEFAULTS.surrealdbPassword) ?? "";

  try {
    const valueMap = await getValueMap();
    existingQdrantApiKey = normalizeOptionalText(valueMap.get(QDRANT_API_KEY_KEY)) ?? existingQdrantApiKey;
    existingSurrealdbPassword = normalizeOptionalText(valueMap.get(SURREALDB_PASSWORD_KEY))
      ?? existingSurrealdbPassword;
  } catch (error) {
    if (!isMissingTableError(error)) {
      throw error;
    }
  }

  const qdrantApiKey = input.clearQdrantApiKey
    ? ""
    : normalizeOptionalText(input.qdrantApiKey) ?? existingQdrantApiKey;
  const surrealdbPassword = input.clearSurrealdbPassword
    ? ""
    : normalizeOptionalText(input.surrealdbPassword) ?? existingSurrealdbPassword;

  const settings = applyRagRuntimeSettings({
    enabled: Boolean(input.enabled),
    vectorStoreProvider: input.vectorStoreProvider === "surrealdb" ? "surrealdb" : "qdrant",
    qdrantUrl: normalizeUrl(input.qdrantUrl, previous.qdrantUrl),
    qdrantTimeoutMs: clampInt(input.qdrantTimeoutMs, previous.qdrantTimeoutMs, 1000, 300000),
    qdrantUpsertMaxBytes: clampInt(
      input.qdrantUpsertMaxBytes,
      previous.qdrantUpsertMaxBytes,
      1024 * 1024,
      64 * 1024 * 1024,
    ),
    qdrantUpsertConcurrency: clampInt(input.qdrantUpsertConcurrency, previous.qdrantUpsertConcurrency, 1, 16),
    surrealdbUrl: normalizeUrl(input.surrealdbUrl, previous.surrealdbUrl),
    surrealdbNamespace: normalizeOptionalText(input.surrealdbNamespace) ?? previous.surrealdbNamespace,
    surrealdbDatabase: normalizeOptionalText(input.surrealdbDatabase) ?? previous.surrealdbDatabase,
    surrealdbUsername: normalizeOptionalText(input.surrealdbUsername) ?? "",
    surrealdbTimeoutMs: clampInt(input.surrealdbTimeoutMs, previous.surrealdbTimeoutMs, 1000, 300000),
    chunkSize: clampInt(input.chunkSize, previous.chunkSize, 200, 4000),
    chunkOverlap: clampInt(input.chunkOverlap, previous.chunkOverlap, 0, 1000),
    vectorCandidates: clampInt(input.vectorCandidates, previous.vectorCandidates, 1, 200),
    keywordCandidates: clampInt(input.keywordCandidates, previous.keywordCandidates, 1, 200),
    finalTopK: clampInt(input.finalTopK, previous.finalTopK, 1, 50),
    workerPollMs: clampInt(input.workerPollMs, previous.workerPollMs, 200, 60000),
    workerMaxAttempts: clampInt(input.workerMaxAttempts, previous.workerMaxAttempts, 1, 20),
    workerRetryBaseMs: clampInt(input.workerRetryBaseMs, previous.workerRetryBaseMs, 1000, 300000),
    httpTimeoutMs: clampInt(input.httpTimeoutMs, previous.httpTimeoutMs, 1000, 300000),
  }, qdrantApiKey, surrealdbPassword);

  const connectionChanged = previous.vectorStoreProvider !== settings.vectorStoreProvider
    || (settings.vectorStoreProvider === "qdrant"
      ? previous.qdrantUrl !== settings.qdrantUrl
      : previous.surrealdbUrl !== settings.surrealdbUrl
        || previous.surrealdbNamespace !== settings.surrealdbNamespace
        || previous.surrealdbDatabase !== settings.surrealdbDatabase
        || previous.surrealdbUsername !== settings.surrealdbUsername);
  const chunkingChanged = previous.chunkSize !== settings.chunkSize
    || previous.chunkOverlap !== settings.chunkOverlap;

  const writeOperations = [
    prisma.appSetting.upsert({
      where: { key: RAG_ENABLED_KEY },
      update: { value: String(settings.enabled) },
      create: { key: RAG_ENABLED_KEY, value: String(settings.enabled) },
    }),
    prisma.appSetting.upsert({
      where: { key: VECTOR_STORE_PROVIDER_KEY },
      update: { value: settings.vectorStoreProvider },
      create: { key: VECTOR_STORE_PROVIDER_KEY, value: settings.vectorStoreProvider },
    }),
    prisma.appSetting.upsert({
      where: { key: QDRANT_URL_KEY },
      update: { value: settings.qdrantUrl },
      create: { key: QDRANT_URL_KEY, value: settings.qdrantUrl },
    }),
    prisma.appSetting.upsert({
      where: { key: QDRANT_TIMEOUT_MS_KEY },
      update: { value: String(settings.qdrantTimeoutMs) },
      create: { key: QDRANT_TIMEOUT_MS_KEY, value: String(settings.qdrantTimeoutMs) },
    }),
    prisma.appSetting.upsert({
      where: { key: QDRANT_UPSERT_MAX_BYTES_KEY },
      update: { value: String(settings.qdrantUpsertMaxBytes) },
      create: { key: QDRANT_UPSERT_MAX_BYTES_KEY, value: String(settings.qdrantUpsertMaxBytes) },
    }),
    prisma.appSetting.upsert({
      where: { key: QDRANT_UPSERT_CONCURRENCY_KEY },
      update: { value: String(settings.qdrantUpsertConcurrency) },
      create: { key: QDRANT_UPSERT_CONCURRENCY_KEY, value: String(settings.qdrantUpsertConcurrency) },
    }),
    prisma.appSetting.upsert({
      where: { key: SURREALDB_URL_KEY },
      update: { value: settings.surrealdbUrl },
      create: { key: SURREALDB_URL_KEY, value: settings.surrealdbUrl },
    }),
    prisma.appSetting.upsert({
      where: { key: SURREALDB_NAMESPACE_KEY },
      update: { value: settings.surrealdbNamespace },
      create: { key: SURREALDB_NAMESPACE_KEY, value: settings.surrealdbNamespace },
    }),
    prisma.appSetting.upsert({
      where: { key: SURREALDB_DATABASE_KEY },
      update: { value: settings.surrealdbDatabase },
      create: { key: SURREALDB_DATABASE_KEY, value: settings.surrealdbDatabase },
    }),
    prisma.appSetting.upsert({
      where: { key: SURREALDB_USERNAME_KEY },
      update: { value: settings.surrealdbUsername },
      create: { key: SURREALDB_USERNAME_KEY, value: settings.surrealdbUsername },
    }),
    prisma.appSetting.upsert({
      where: { key: SURREALDB_TIMEOUT_MS_KEY },
      update: { value: String(settings.surrealdbTimeoutMs) },
      create: { key: SURREALDB_TIMEOUT_MS_KEY, value: String(settings.surrealdbTimeoutMs) },
    }),
    prisma.appSetting.upsert({
      where: { key: CHUNK_SIZE_KEY },
      update: { value: String(settings.chunkSize) },
      create: { key: CHUNK_SIZE_KEY, value: String(settings.chunkSize) },
    }),
    prisma.appSetting.upsert({
      where: { key: CHUNK_OVERLAP_KEY },
      update: { value: String(settings.chunkOverlap) },
      create: { key: CHUNK_OVERLAP_KEY, value: String(settings.chunkOverlap) },
    }),
    prisma.appSetting.upsert({
      where: { key: VECTOR_CANDIDATES_KEY },
      update: { value: String(settings.vectorCandidates) },
      create: { key: VECTOR_CANDIDATES_KEY, value: String(settings.vectorCandidates) },
    }),
    prisma.appSetting.upsert({
      where: { key: KEYWORD_CANDIDATES_KEY },
      update: { value: String(settings.keywordCandidates) },
      create: { key: KEYWORD_CANDIDATES_KEY, value: String(settings.keywordCandidates) },
    }),
    prisma.appSetting.upsert({
      where: { key: FINAL_TOP_K_KEY },
      update: { value: String(settings.finalTopK) },
      create: { key: FINAL_TOP_K_KEY, value: String(settings.finalTopK) },
    }),
    prisma.appSetting.upsert({
      where: { key: WORKER_POLL_MS_KEY },
      update: { value: String(settings.workerPollMs) },
      create: { key: WORKER_POLL_MS_KEY, value: String(settings.workerPollMs) },
    }),
    prisma.appSetting.upsert({
      where: { key: WORKER_MAX_ATTEMPTS_KEY },
      update: { value: String(settings.workerMaxAttempts) },
      create: { key: WORKER_MAX_ATTEMPTS_KEY, value: String(settings.workerMaxAttempts) },
    }),
    prisma.appSetting.upsert({
      where: { key: WORKER_RETRY_BASE_MS_KEY },
      update: { value: String(settings.workerRetryBaseMs) },
      create: { key: WORKER_RETRY_BASE_MS_KEY, value: String(settings.workerRetryBaseMs) },
    }),
    prisma.appSetting.upsert({
      where: { key: HTTP_TIMEOUT_MS_KEY },
      update: { value: String(settings.httpTimeoutMs) },
      create: { key: HTTP_TIMEOUT_MS_KEY, value: String(settings.httpTimeoutMs) },
    }),
  ];

  try {
    await prisma.$transaction([
      ...writeOperations,
      ...(qdrantApiKey
        ? [prisma.appSetting.upsert({
          where: { key: QDRANT_API_KEY_KEY },
          update: { value: qdrantApiKey },
          create: { key: QDRANT_API_KEY_KEY, value: qdrantApiKey },
        })]
        : [prisma.appSetting.deleteMany({
          where: { key: QDRANT_API_KEY_KEY },
        })]),
      ...(surrealdbPassword
        ? [prisma.appSetting.upsert({
          where: { key: SURREALDB_PASSWORD_KEY },
          update: { value: surrealdbPassword },
          create: { key: SURREALDB_PASSWORD_KEY, value: surrealdbPassword },
        })]
        : [prisma.appSetting.deleteMany({
          where: { key: SURREALDB_PASSWORD_KEY },
        })]),
    ]);
  } catch (error) {
    if (!isMissingTableError(error)) {
      throw error;
    }
  }

  return {
    settings,
    connectionChanged,
    chunkingChanged,
    shouldReindex: connectionChanged || chunkingChanged,
  };
}
