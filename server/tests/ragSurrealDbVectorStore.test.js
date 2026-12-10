const test = require("node:test");
const assert = require("node:assert/strict");
const { SurrealDbVectorStore } = require("../dist/services/rag/vectorStores/SurrealDbVectorStore");
const { ragConfig } = require("../dist/config/rag");

function response(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

test("SurrealDB vector store creates a dimensioned HNSW index and preserves payloads", async (t) => {
  const original = structuredClone(ragConfig);
  const originalFetch = global.fetch;
  t.after(() => {
    Object.assign(ragConfig, original);
    global.fetch = originalFetch;
  });
  Object.assign(ragConfig, {
    vectorStoreProvider: "surrealdb",
    surrealdbUrl: "http://surreal.test",
    surrealdbNamespace: "novel",
    surrealdbDatabase: "rag",
    surrealdbUsername: "root",
    surrealdbPassword: "secret",
    surrealdbTimeoutMs: 1000,
    qdrantCollection: "novel_vectors",
  });

  const requests = [];
  global.fetch = async (url, init) => {
    requests.push({ url, body: init.body, headers: init.headers });
    if (requests.length === 1) {
      return response([{ status: "OK", result: null }, { status: "OK", result: [] }]);
    }
    return response([
      { status: "OK", result: [] },
      { status: "OK", result: [] },
    ]);
  };

  const store = new SurrealDbVectorStore();
  await store.ensureCollection(3);
  await store.upsertPoints([{
    id: "point-1",
    vector: [0.1, 0.2, 0.3],
    payload: {
      tenantId: "default",
      ownerType: "knowledge_document",
      ownerId: "doc-1",
      chunkText: "正文",
      chunkHash: "hash",
      chunkOrder: 0,
    },
  }]);

  assert.equal(requests[0].headers["surreal-ns"], "novel");
  assert.equal(requests[0].headers["surreal-db"], "rag");
  assert.match(requests[0].headers.Authorization, /^Basic /);
  assert.match(requests[2].body, /HNSW DIMENSION 3 DIST COSINE/);
  assert.match(requests[3].body, /UPSERT type::record\("novel_vectors", "point-1"\)/);
  assert.match(requests[3].body, /"chunkText":"正文"/);
});

test("SurrealDB vector search applies tenant filters and maps SQL rows to vector results", async (t) => {
  const original = structuredClone(ragConfig);
  const originalFetch = global.fetch;
  t.after(() => {
    Object.assign(ragConfig, original);
    global.fetch = originalFetch;
  });
  Object.assign(ragConfig, {
    surrealdbUrl: "http://surreal.test",
    surrealdbNamespace: "novel",
    surrealdbDatabase: "rag",
    surrealdbUsername: "",
    surrealdbPassword: "",
    surrealdbTimeoutMs: 1000,
    qdrantCollection: "novel_vectors",
  });
  let query = "";
  global.fetch = async (_url, init) => {
    query = init.body;
    return response([{
      status: "OK",
      result: [{
        id: "novel_vectors:point-1",
        pointId: "point-1",
        vector: [1, 0],
        score: 0.98,
        tenantId: "tenant-1",
        ownerType: "knowledge_document",
        ownerId: "doc-1",
        chunkText: "命中正文",
        chunkHash: "hash",
        chunkOrder: 0,
        _ragPoint: true,
      }],
    }]);
  };

  const results = await new SurrealDbVectorStore().search([1, 0], 5, {
    tenantId: "tenant-1",
    ownerTypes: ["knowledge_document"],
    ownerIds: ["doc-1"],
    facets: { genreTags: ["玄幻"] },
  });

  assert.match(query, /tenantId = "tenant-1"/);
  assert.match(query, /vector <\|5,COSINE\|> \[1,0\]/);
  assert.match(query, /genreTags CONTAINSANY \["玄幻"\]/);
  assert.equal(results[0].id, "point-1");
  assert.equal(results[0].payload.chunkText, "命中正文");
});

test("SurrealDB upsert retries HTTP 413 by halving the SQL batch", async (t) => {
  const original = structuredClone(ragConfig);
  const originalFetch = global.fetch;
  t.after(() => {
    Object.assign(ragConfig, original);
    global.fetch = originalFetch;
  });
  Object.assign(ragConfig, {
    surrealdbUrl: "http://surreal.test",
    surrealdbNamespace: "novel",
    surrealdbDatabase: "rag",
    surrealdbUsername: "",
    surrealdbPassword: "",
    surrealdbTimeoutMs: 1000,
    qdrantCollection: "novel_vectors",
    qdrantUpsertConcurrency: 1,
  });

  const requests = [];
  let rejectedCombinedBatch = false;
  global.fetch = async (_url, init) => {
    requests.push(init.body);
    const count = (init.body.match(/UPSERT /g) ?? []).length;
    if (count > 1 && !rejectedCombinedBatch) {
      rejectedCombinedBatch = true;
      return new Response("length limit exceeded", { status: 413 });
    }
    return response(Array.from({ length: count }, () => ({ status: "OK", result: [] })));
  };

  const point = (id) => ({
    id,
    vector: [0.1, 0.2],
    payload: {
      tenantId: "default",
      ownerType: "knowledge_document",
      ownerId: "doc-1",
      chunkText: "正文",
      chunkHash: `hash-${id}`,
      chunkOrder: 0,
    },
  });
  await new SurrealDbVectorStore().upsertPoints([point("one"), point("two")]);

  assert.equal(rejectedCombinedBatch, true);
  assert.equal(requests.length, 3);
  assert.equal((requests[0].match(/UPSERT /g) ?? []).length, 2);
  assert.ok(requests.slice(1).every((body) => (body.match(/UPSERT /g) ?? []).length === 1));
});
