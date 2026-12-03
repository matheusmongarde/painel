import assert from "node:assert/strict";
import test from "node:test";

import { multipartOverheadBytes, rejectOversizedBody } from "../lib/upload-guard.ts";

const limit = 10 * 1024 * 1024 + multipartOverheadBytes;
const requestWith = (contentLength) =>
  new Request("http://127.0.0.1/api/image", {
    method: "POST",
    headers: contentLength === undefined ? undefined : { "content-length": contentLength },
  });

test("corpo acima do limite é recusado com 413 antes do parse", async () => {
  const response = rejectOversizedBody(requestWith(String(limit + 1)), limit);
  assert.ok(response instanceof Response);
  assert.equal(response.status, 413);
  assert.match(String((await response.json()).error), /excede o limite de 11 MB/);
});

test("corpo no limite ou abaixo segue para o parse", () => {
  assert.equal(rejectOversizedBody(requestWith(String(limit)), limit), null);
  assert.equal(rejectOversizedBody(requestWith("1024"), limit), null);
});

test("requisição sem Content-Length não é bloqueada (verificação por arquivo na rota)", () => {
  assert.equal(rejectOversizedBody(requestWith(), limit), null);
});

test("Content-Length inválido é recusado com 400", () => {
  const response = rejectOversizedBody(requestWith("12abc"), limit);
  assert.ok(response instanceof Response);
  assert.equal(response.status, 400);
  assert.equal(rejectOversizedBody(requestWith("-1"), limit)?.status, 400);
});
