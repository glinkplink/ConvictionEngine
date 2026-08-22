import assert from "node:assert/strict";
import test from "node:test";

test("renders the v4 human-readable home and review metadata", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  const response = await worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );

  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-type") ?? "",
    /^text\/html\b/i,
  );
  const html = await response.text();
  assert.match(html, /<title>Conviction Engine V4<\/title>/i);
  assert.match(html, /<meta property="og:image" content="\/og\.png"/i);
  assert.doesNotMatch(html, /codex-preview/i);
  assert.match(html, /WHERE WE ARE/i);
  assert.match(html, /CURRENT PORTFOLIO POSTURE/i);
  assert.match(html, /RISK-ON · SELECTIVE ADDS/i);
  assert.match(html, /WHAT CHANGES THE REGIME/i);
  assert.match(html, /EVIDENCE CONFIDENCE/i);
  assert.match(html, /WHAT CHANGED/i);
  assert.doesNotMatch(html, /CURRENT ACTION/i);
  assert.doesNotMatch(html, /command center/i);
  assert.doesNotMatch(html, /WHERE ARE WE\?|WHAT WOULD CHANGE THE REGIME\?|CAN I TRUST THE ANSWER\?|WHAT CHANGED\?/i);
});
