import assert from "node:assert/strict";
import test from "node:test";

import {
  generatePairingCode,
  pairingCodeMaximum,
  pairingCodeMinimum,
} from "../lib/pairing-code.ts";

test("código de pareamento é sempre numérico de 6 dígitos", () => {
  for (let index = 0; index < 500; index += 1) {
    const code = generatePairingCode();
    assert.match(code, /^\d{6}$/);
    const value = Number(code);
    assert.ok(value >= pairingCodeMinimum && value <= pairingCodeMaximum);
  }
});

test("fonte de entropia injetada define o código dentro do intervalo esperado", () => {
  const ranges = [];
  const code = generatePairingCode(() => false, (minimum, maximum) => {
    ranges.push([minimum, maximum]);
    return 42;
  });

  assert.deepEqual(ranges, [[pairingCodeMinimum, pairingCodeMaximum + 1]]);
  assert.equal(code, "000042");
});

test("código já pendente é descartado antes de vincular o Player", () => {
  const taken = new Set(["123456"]);
  const drawn = [123456, 654321];
  const code = generatePairingCode(
    (candidate) => taken.has(candidate),
    () => drawn.shift() ?? 654321,
  );

  assert.equal(code, "654321");
  assert.deepEqual(drawn, []);
});

test("esgotamento de tentativas falha em vez de repetir para sempre", () => {
  assert.throws(
    () => generatePairingCode(() => true, () => 123456),
    /PAIRING_CODE_UNAVAILABLE/,
  );
});
