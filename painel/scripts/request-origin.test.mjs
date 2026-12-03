import { test } from "node:test";
import assert from "node:assert/strict";

import { expectedOrigin, isCrossSiteWrite } from "../lib/request-origin.ts";

const base = { host: "192.168.1.10:3000" };

test("POST com Origin de outro site é recusado (CSRF via text/plain)", () => {
  assert.equal(
    isCrossSiteWrite({
      ...base,
      method: "POST",
      origin: "https://evil.example",
      secFetchSite: "cross-site",
    }),
    true,
  );
});

test("POST com Sec-Fetch-Site cross-site é recusado mesmo sem Origin", () => {
  assert.equal(
    isCrossSiteWrite({ ...base, method: "POST", secFetchSite: "cross-site" }),
    true,
  );
});

test("POST da mesma origem passa", () => {
  assert.equal(
    isCrossSiteWrite({
      ...base,
      method: "POST",
      origin: expectedOrigin(base.host),
      secFetchSite: "same-origin",
    }),
    false,
  );
});

test("POST atrás de proxy https compara host, não protocolo", () => {
  assert.equal(
    isCrossSiteWrite({
      ...base,
      method: "POST",
      origin: "https://192.168.1.10:3000",
      forwardedProto: "https",
    }),
    false,
  );
});

test("cliente que não é navegador (Player, curl) continua passando", () => {
  assert.equal(isCrossSiteWrite({ ...base, method: "POST" }), false);
  assert.equal(
    isCrossSiteWrite({ ...base, method: "POST", secFetchSite: "same-origin" }),
    false,
  );
});

test("Origin: null (sandbox/iframe) é recusado em escrita", () => {
  assert.equal(isCrossSiteWrite({ ...base, method: "POST", origin: "null" }), true);
});

test("leitura (GET/HEAD/OPTIONS) nunca é bloqueada", () => {
  for (const method of ["GET", "HEAD", "OPTIONS"]) {
    assert.equal(
      isCrossSiteWrite({ ...base, method, origin: "https://evil.example" }),
      false,
    );
  }
});

test("subdomínio ou porta diferente não conta como mesma origem", () => {
  assert.equal(
    isCrossSiteWrite({ ...base, method: "DELETE", origin: "http://192.168.1.10:3001" }),
    true,
  );
});

test("Host ausente com Origin presente é recusado", () => {
  assert.equal(
    isCrossSiteWrite({ host: null, method: "PATCH", origin: "https://evil.example" }),
    true,
  );
});
