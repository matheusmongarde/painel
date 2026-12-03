import { randomInt } from "node:crypto";

/**
 * Código de pareamento é um segredo: quem conhece o código vincula um Player a
 * uma tela. Por isso ele vem de uma fonte criptográfica (CWE-338).
 *
 * `Math.random()` não serve aqui: o estado do PRNG do V8 é recuperável a partir
 * de saídas observadas, e um atacante na mesma LAN pode solicitar pareamentos
 * próprios e usar os códigos recebidos para prever os códigos de outros
 * dispositivos.
 */
export const pairingCodeMinimum = 100000;
export const pairingCodeMaximum = 999999;

/** Códigos de 6 dígitos têm 900 mil valores; 256 tentativas é folga suficiente. */
const maximumAttempts = 256;

export type PairingRandomInt = (minimum: number, maximum: number) => number;

export function generatePairingCode(
  isTaken: (code: string) => boolean = () => false,
  randomIntSource: PairingRandomInt = randomInt,
): string {
  for (let attempt = 0; attempt < maximumAttempts; attempt += 1) {
    const code = String(
      randomIntSource(pairingCodeMinimum, pairingCodeMaximum + 1),
    ).padStart(6, "0");
    if (/^\d{6}$/.test(code) && !isTaken(code)) return code;
  }
  throw new Error("PAIRING_CODE_UNAVAILABLE");
}
