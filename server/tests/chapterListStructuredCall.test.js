const test = require("node:test");
const assert = require("node:assert/strict");

const {
  runChapterListStructuredCall,
} = require("../dist/services/novel/volume/chapterListStructuredCall.js");
const {
  StructuredOutputError,
} = require("../dist/llm/structuredOutput.js");

function budgetError(category, response) {
  return new StructuredOutputError({
    message: `[novel.volume.chapter_list@v10] ${category}`,
    category,
    diagnostics: { response },
  });
}

function stubRoute(routeMaxTokens, endpointMaxTokens, reasoningReserveTokens) {
  return async () => ({ routeMaxTokens, endpointMaxTokens, reasoningReserveTokens });
}

test("chapter list call keeps first attempt options untouched", async () => {
  const seen = [];
  const result = await runChapterListStructuredCall(
    {
      asset: { id: "novel.volume.chapter_list", version: "v10" },
      promptInput: { beat: "A" },
      options: { provider: "deepseek", model: "deepseek-chat", automaticMaxTokens: 16384 },
    },
    {
      invoke: async (input) => {
        seen.push(input.options);
        return { output: { chapters: [] } };
      },
      resolveRoute: stubRoute(),
    },
  );
  assert.deepEqual(result.output, { chapters: [] });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].reasoningEnabled, undefined);
  assert.equal(seen[0].automaticMaxTokens, 16384);
});

test("chapter list call retries once with doubled budget when output is truncated", async () => {
  const seen = [];
  let calls = 0;
  const result = await runChapterListStructuredCall(
    {
      asset: { id: "novel.volume.chapter_list", version: "v10" },
      promptInput: { beat: "A" },
      options: { provider: "deepseek", model: "deepseek-chat", automaticMaxTokens: 16384 },
    },
    {
      invoke: async (input) => {
        seen.push(input.options);
        calls += 1;
        if (calls === 1) {
          throw budgetError("output_budget_exhausted", { maxTokens: 16384, tokenUsage: { completionTokens: 16384 } });
        }
        return { output: { chapters: [1] } };
      },
      resolveRoute: stubRoute(),
    },
  );
  assert.deepEqual(result.output, { chapters: [1] });
  assert.equal(seen.length, 2);
  assert.equal(seen[1].reasoningEnabled, false);
  assert.equal(seen[1].automaticMaxTokens, 32768);
});

test("chapter list call accepts length finish reason as truncation signal", async () => {
  let calls = 0;
  const result = await runChapterListStructuredCall(
    {
      asset: { id: "novel.volume.chapter_list", version: "v10" },
      promptInput: { beat: "A" },
      options: { provider: "gemini", model: "gemini-2.5-flash", automaticMaxTokens: 16384 },
    },
    {
      invoke: async () => {
        calls += 1;
        if (calls === 1) {
          throw budgetError("output_budget_exhausted", { finishReason: "length" });
        }
        return { output: { chapters: [1] } };
      },
      resolveRoute: stubRoute(),
    },
  );
  assert.deepEqual(result.output, { chapters: [1] });
  assert.equal(calls, 2);
});

test("chapter list call does not bypass a configured route output cap", async () => {
  let calls = 0;
  await assert.rejects(runChapterListStructuredCall(
    {
      asset: { id: "novel.volume.chapter_list", version: "v10" },
      promptInput: { beat: "A" },
      options: { provider: "deepseek", model: "deepseek-chat", automaticMaxTokens: 16384 },
    },
    {
      invoke: async () => {
        calls += 1;
        throw budgetError("output_budget_exhausted", { maxTokens: 8192, tokenUsage: { completionTokens: 8192 } });
      },
      resolveRoute: stubRoute(8192),
    },
  ), /output_budget_exhausted/);
  assert.equal(calls, 1);
});

test("chapter list retry budget stays under endpoint limit", async () => {
  const seen = [];
  let calls = 0;
  await runChapterListStructuredCall(
    {
      asset: { id: "novel.volume.chapter_list", version: "v10" },
      promptInput: { beat: "A" },
      options: { automaticMaxTokens: 16384 },
    },
    {
      invoke: async (input) => {
        seen.push(input.options);
        calls += 1;
        if (calls === 1) {
          throw budgetError("output_budget_exhausted", { maxTokens: 16384, tokenUsage: { completionTokens: 16384 } });
        }
        return { output: { chapters: [1] } };
      },
      resolveRoute: stubRoute(undefined, 20000, 0),
    },
  );
  assert.equal(seen[1].automaticMaxTokens, 20000);
});
