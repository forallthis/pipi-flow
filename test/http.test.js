import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { requestJson } from "../src/forge/http.js";

test("requestJson includes HTTP status and plain-text error bodies", async () => {
  const { url, close } = await createTextServer(503, "Service Unavailable", "forge is down");
  try {
    await assert.rejects(() => requestJson(url), /503 Service Unavailable: forge is down/);
  } finally {
    await close();
  }
});

async function createTextServer(statusCode, statusMessage, body) {
  const server = http.createServer((request, response) => {
    response.writeHead(statusCode, statusMessage, { "Content-Type": "text/plain" });
    response.end(body);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  };
}
