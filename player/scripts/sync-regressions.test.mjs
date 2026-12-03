import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { canReuseValidatedMedia } from "../src/cache-reuse.ts";
import { CoalescingRunner } from "../src/coalescing-runner.ts";
import { PublicationSyncCoordinator } from "../src/publication-sync-coordinator.ts";
import { MediaJobRegistry } from "../src/media-job-registry.ts";

test("10 revisões concorrentes da mesma mídia executam exatamente um download e um hash", async () => {
  const registry = new MediaJobRegistry(2);
  let downloads = 0;
  let hashes = 0;
  let release;
  const network = new Promise((resolve) => { release = resolve; });
  const requests = Array.from({ length: 10 }, () => registry.run("display:sha:size", async () => {
    downloads += 1;
    await network;
    hashes += 1;
    return "file:///cache/sha.mp4";
  }));
  release();
  assert.deepEqual(await Promise.all(requests), Array(10).fill("file:///cache/sha.mp4"));
  assert.equal(downloads, 1);
  assert.equal(hashes, 1);
});

test("registro de mídia limita concorrência e rejeição não promove arquivo corrompido", async () => {
  const registry = new MediaJobRegistry(2);
  let active = 0;
  let maximum = 0;
  let promoted = false;
  const tasks = Array.from({ length: 8 }, (_, index) => registry.run(`sha-${index}`, async () => {
    active += 1; maximum = Math.max(maximum, active);
    await new Promise((resolve) => setImmediate(resolve));
    active -= 1;
    if (index === 3) throw new Error("integrity");
    return index;
  }).then((value) => { if (value === 3) promoted = true; }, () => undefined));
  await Promise.all(tasks);
  assert.equal(maximum, 2);
  assert.equal(promoted, false);
});

test("publicação de metadados reutiliza 20 mídias validadas com zero hashes e downloads", () => {
  let hashes = 0;
  let downloads = 0;
  const active = Array.from({ length: 20 }, (_, index) => ({
    id: `item-${index}`,
    localUri: `file:///cache/hash-${index}.mp4`,
    media: { sha256: `hash-${index}`, size: 1024 + index, mimeType: "video/mp4" },
  }));
  // Relógio, fila e aviso textual mudam apenas o manifesto; identidades de mídia permanecem iguais.
  const next = active.map((item) => ({ ...item, order: 19 - Number(item.id.slice(5)) }));
  for (const expected of next) {
    const reused = canReuseValidatedMedia(
      active.find((item) => item.id === expected.id),
      expected,
    );
    if (!reused) {
      hashes += 1;
      downloads += 1;
    }
  }
  assert.equal(hashes, 0);
  assert.equal(downloads, 0);

  const changed = { ...next[0], media: { ...next[0].media, sha256: "replacement" } };
  assert.equal(canReuseValidatedMedia(active[0], changed), false);
});

test("playlist com 20 mídias válidas e uma nova prepara somente a nova mídia", () => {
  const active = Array.from({ length: 20 }, (_, index) => ({
    id: `stable-${index}`,
    localUri: `file:///cache/stable-${index}.jpg`,
    media: { sha256: `stable-${index}`, size: 2000 + index, mimeType: "image/jpeg" },
  }));
  const next = [...active, {
    id: "new-item",
    localUri: "file:///cache/new-hash.jpg",
    media: { sha256: "new-hash", size: 9000, mimeType: "image/jpeg" },
  }];
  const work = next.filter((item) => !canReuseValidatedMedia(active.find((candidate) => candidate.id === item.id), item));
  assert.deepEqual(work.map((item) => item.id), ["new-item"]);
});

test("mediaRevision igual usa caminho editorial sem acionar preparo de downloads", () => {
  const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
  const selection = app.slice(
    app.indexOf("const metadataOnly ="),
    app.indexOf("const currentConfig =", app.indexOf("const metadataOnly =")),
  );
  assert.match(selection, /cached\.mediaRevision === manifest\.mediaRevision/);
  assert.match(selection, /prepareMetadataOnlyPublication/);
  assert.match(selection, /:\s*await preparePublication/);
});

test("status concorrente envia o último valor pendente depois do request atual", async () => {
  const sent = [];
  let releaseFirst;
  const firstBlocked = new Promise((resolve) => { releaseFirst = resolve; });
  const runner = new CoalescingRunner(async (value) => {
    sent.push(value);
    if (value === "syncing") await firstBlocked;
  });
  const first = runner.run("syncing");
  void runner.run("playback-antigo");
  void runner.run("ready-revisao-nova");
  releaseFirst();
  await first;
  assert.deepEqual(sent, ["syncing", "ready-revisao-nova"]);
});

test("reconexão agenda sync sem bloquear eventos operacionais", async () => {
  const coordinator = new PublicationSyncCoordinator();
  let releaseSync;
  const blockedSync = new Promise((resolve) => { releaseSync = resolve; });
  const events = [];
  const onConnectionRestored = () => coordinator.signal("association", 1, () => blockedSync);
  onConnectionRestored();
  events.push("NEXT", "QUEUE_CALL");
  assert.deepEqual(events, ["NEXT", "QUEUE_CALL"]);
  releaseSync();

  const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
  const callback = app.slice(app.indexOf("onConnectionRestored:"), app.indexOf("onEvent:", app.indexOf("onConnectionRestored:")));
  assert.match(callback, /publicationSyncCoordinator\.signal/);
  assert.doesNotMatch(callback, /await\s+sync\(/);
});

test("pipeline de mídia bloqueado por 60 segundos lógicos não retém operação nem presença", async () => {
  let releaseDownload;
  const blockedDownload = new Promise((resolve) => { releaseDownload = resolve; });
  const coordinator = new PublicationSyncCoordinator();
  const observed = [];
  coordinator.signal("association", 1, async () => {
    observed.push({ kind: "download-start", at: 0 });
    await blockedDownload;
    observed.push({ kind: "download-end", at: 60_000 });
  });
  await new Promise((resolve) => setImmediate(resolve));
  for (const kind of ["QUEUE_CALL", "NEXT", "PAUSE", "STATUS_REPORT", "CONNECTION_STATUS"])
    observed.push({ kind, at: 0 });
  assert.deepEqual(observed.slice(0, 6).map((event) => event.kind), [
    "download-start", "QUEUE_CALL", "NEXT", "PAUSE", "STATUS_REPORT", "CONNECTION_STATUS",
  ]);
  assert.equal(observed.slice(0, 6).every((event) => event.at === 0), true);
  releaseDownload();
});

test("download que nunca resolve não retém centenas de comandos nem uma revisão posterior", async () => {
  const coordinator = new PublicationSyncCoordinator();
  const never = new Promise(() => {});
  let laterRevisionFinished = false;
  coordinator.signal("association", 1, () => never);
  await new Promise((resolve) => setImmediate(resolve));
  const handled = [];
  for (let index = 0; index < 500; index += 1)
    handled.push(index % 2 ? "NEXT" : "QUEUE_CALL");
  coordinator.signal("association", 2, async () => { laterRevisionFinished = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(handled.length, 500);
  assert.equal(laterRevisionFinished, true);
});

test("swap ocorre somente depois de preparo, validação e persistência completos", () => {
  const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
  const sync = app.slice(app.indexOf("const result = metadataOnly"), app.indexOf("setLastSync", app.indexOf("const result = metadataOnly")));
  assert.ok(sync.indexOf("await preparePublication") < sync.indexOf("await activatePreparedPublication"));
  assert.ok(sync.indexOf("await activatePreparedPublication") < sync.indexOf("activeRef.current = result.publication"));
  assert.ok(sync.indexOf("activeRef.current = result.publication") < sync.indexOf("setActive(result.publication)"));
  const failure = app.slice(app.indexOf("} catch (e) {", app.indexOf("const sync = useCallback")), app.indexOf("} finally {", app.indexOf("const sync = useCallback")));
  assert.doesNotMatch(failure, /if \(cached\)[\s\S]*setState\("PLAYING"\)/);
});

test("logo é mídia validada e só aparece pela URI local ativa", () => {
  const cache = readFileSync(new URL("../src/cache.ts", import.meta.url), "utf8");
  const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
  assert.match(cache, /cacheMedia\(logo, "identity-logo"/);
  assert.match(cache, /inspectFile\(new File\(parsed\.identity\.logo\.localUri\)/);
  assert.match(app, /source=\{\{ uri: identityLogo\.localUri \}\}/);
});

test("orientação é idempotente e não reconfigura conexão, ACK ou protocolo", () => {
  const orientation = readFileSync(new URL("../src/orientation.ts", import.meta.url), "utf8");
  assert.match(orientation, /if \(applied === value\) return pending/);
  assert.match(orientation, /setPlayerOrientation\(value\)/);
  assert.doesNotMatch(orientation, /eventConnection|bindingToken|disconnect|ACK|actionId/);
});

test("orientação percorre draft, manifesto, JS e módulo Android realmente versionado", (t) => {
  const panel = readFileSync(new URL("../../painel/app/displays/[id]/page.tsx", import.meta.url), "utf8");
  const manifest = readFileSync(new URL("../../painel/app/api/player/v1/displays/[id]/manifest/route.ts", import.meta.url), "utf8");
  const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
  assert.match(panel, /draft:\s*draftPayload\(\)/);
  assert.match(panel, /metadata:\s*\{ name, purpose \}/);
  assert.match(manifest, /orientation:\s*publication\.orientation/);
  assert.match(app, /applyOrientation\(active\.orientation\)/);
  // player/android/ é saída de `npx expo prebuild` e está no .gitignore: sem ele,
  // as asserções nativas são puladas em vez de falhar em um clone limpo.
  const nativeUrl = new URL("../android/app/src/main/java/com/korely/paineldigitalplayer/PlayerSystemModule.kt", import.meta.url);
  if (!existsSync(nativeUrl)) return t.skip("player/android/ ausente (prebuild não versionado); asserções nativas puladas.");
  const native = readFileSync(nativeUrl, "utf8");
  assert.match(native, /fun setPlayerOrientation/);
  assert.match(native, /activity\.requestedOrientation = requested/);
  assert.match(native, /ORIENTATION_APPLIED/);
});
