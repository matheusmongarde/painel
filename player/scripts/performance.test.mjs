import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
const cache = readFileSync(new URL("../src/cache.ts", import.meta.url), "utf8");
const events = readFileSync(new URL("../src/event-connection.ts", import.meta.url), "utf8");
const diagnostics = readFileSync(new URL("../src/diagnostics.ts", import.meta.url), "utf8");
// player/android/ é saída de `npx expo prebuild` e está no .gitignore: sem ele,
// as asserções nativas são puladas em vez de falhar em um clone limpo.
const nativeUrl = new URL("../android/app/src/main/java/com/korely/paineldigitalplayer/PlayerSystemModule.kt", import.meta.url);
const native = existsSync(nativeUrl) ? readFileSync(nativeUrl, "utf8") : null;
const prebuildHint = "player/android/ ausente (prebuild não versionado); asserções nativas puladas.";

test("SHA-256 de Android roda fora da thread JS e mantém fallback cooperativo", (t) => {
  assert.match(cache, /nativeHasher\?\.sha256File/);
  assert.match(cache, /await nextJsTurn\(\)/);
  assert.doesNotMatch(cache, /readAsString|ArrayBuffer|base64/i);
  if (!native) return t.skip(prebuildHint);
  assert.match(native, /hashExecutor\.execute/);
  assert.match(native, /MessageDigest\.getInstance\("SHA-256"\)/);
});

test("QUEUE_CALL altera somente estado operacional, sem sync, publicação ou playlist", () => {
  const handler = app.slice(app.indexOf('if ((command.type === "QUEUE_CALL"'), app.indexOf("      },\n    });", app.indexOf('if ((command.type === "QUEUE_CALL"')));
  assert.match(handler, /setOperationalCall/);
  assert.doesNotMatch(handler, /sync\(|synchronize|setActive|playlist|inspectFile|hashFile/);
});

test("overlay não participa da identidade do player e existe um único VideoView", () => {
  assert.match(app, /const VideoItem = memo/);
  assert.match(app, /key={`\$\{item\.id}:\$\{playbackEpoch}`}/);
  assert.equal((app.match(/<VideoView\b/g) ?? []).length, 1);
  assert.doesNotMatch(app, /key=.*(?:queue|operationalCall|queueCurrent)/);
});

test("instrumentação cobre a cadeia operacional solicitada", () => {
  for (const event of [
    "OP_EVENT_RECEIVED", "OP_EVENT_HANDLED", "MEDIA_JOB_START", "MEDIA_JOB_END", "QUEUE_RENDER",
    "VIDEO_MOUNT", "VIDEO_UNMOUNT", "VIDEO_PLAYER_CREATE", "VIDEO_PLAYER_RELEASE",
    "MEDIA_HASH_START", "MEDIA_HASH_END", "MEDIA_DOWNLOAD_START", "MEDIA_DOWNLOAD_END",
    "CURSOR_PERSISTED", "ACK_ENQUEUED", "ACK_SENT", "PRESENCE_REFRESH", "MANIFEST_SYNC_START", "MANIFEST_SYNC_END",
  ]) assert.match(`${app}\n${cache}\n${events}\n${diagnostics}`, new RegExp(event));
});

test("TTS substitui fila anterior sem bloquear a renderização do overlay", () => {
  assert.ok(app.indexOf("setOverlay(true)") < app.indexOf("Speech.stop()"));
  assert.match(app, /Speech\.stop\(\)\.finally/);
  assert.match(app, /generation !== speechGeneration\.current/);
});
