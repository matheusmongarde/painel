import {
  copyFile,
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import sharp from "sharp";
import { normalizeContractIdentity } from "./visual-contract.ts";
import { generatePairingCode } from "./pairing-code.ts";
import { touchPlayerCommunication } from "./player-event-channel.ts";
import {
  defaultImageDurationSeconds,
  nearbyPlayerFreshnessMs,
  pairingLifetimeMs,
} from "./config.ts";
import {
  displayPurposes,
  fitModes,
  layoutTypes,
  orientations,
  regions,
  transitions,
  widgetTypes,
  type Display,
  type DisplayPurpose,
  type Draft,
  type DraftItem,
  type EngineState,
  type LayoutType,
  type Media,
  type MediaKind,
  type NoticeConfig,
  type Orientation,
  type Pairing,
  type PlayerOutboxRecord,
  type PlaybackCommandType,
  type PlayerStatus,
  type Publication,
  type QueueCall,
  type QueueConfig,
  type QueueMode,
  type ScreenIdentity,
  type Widget,
} from "./engine-types.ts";

export { orientations as displayOrientations };
export type DisplayOrientation = Orientation;
export type { Display, Draft, Media, Pairing, Publication };

const root = process.env.PAINEL_STORAGE_DIR
  ? path.resolve(process.env.PAINEL_STORAGE_DIR)
  : path.join(process.cwd(), "storage");
const statePath = path.join(root, "engine.json");
const mediaDirectory = path.join(root, "library");
const legacyDisplaysPath = path.join(root, "displays.json");
const idPattern = /^[a-f0-9]{12}$/;
let mutationQueue: Promise<void> = Promise.resolve();
const now = () => new Date().toISOString();
const newId = () => randomBytes(6).toString("hex");
const transitionDurations = new Set([300, 500, 1000]);
const queueModes = new Set<QueueMode>([
  "ticket",
  "ticket_counter",
  "name",
  "name_location",
  "full",
]);
export function defaultQueue(): QueueConfig {
  return {
    enabled: false,
    mode: "ticket_counter",
    historyLimit: 5,
    voiceEnabled: false,
    noShowEnabled: false,
    current: null,
    history: [],
    sequence: 0,
    prefix: "A",
    overlaySeconds: 6,
  };
}
export function defaultNotice(): NoticeConfig {
  return {
    title: "Novo aviso",
    message: "Escreva aqui a informação principal.",
    showDateTime: false,
    template: "centered",
  };
}
export function defaultIdentity(): ScreenIdentity {
  return { primaryColor: "#2563eb", supportColor: "#0f172a", font: "system", appearance: "dark" };
}
export function normalizeIdentity(value?: Partial<ScreenIdentity>): ScreenIdentity {
  return normalizeContractIdentity(value);
}
function normalizeQueue(value?: Partial<QueueConfig>): QueueConfig {
  return {
    ...defaultQueue(),
    ...value,
    mode: queueModes.has(value?.mode as QueueMode)
      ? value!.mode!
      : "ticket_counter",
    historyLimit: Math.max(1, Math.min(10, Number(value?.historyLimit) || 5)),
    sequence: Math.max(0, Number(value?.sequence) || 0),
    prefix:
      String(value?.prefix ?? "A")
        .replace(/[^A-Za-z0-9]/g, "")
        .slice(0, 4) || "A",
    overlaySeconds: Math.max(
      3,
      Math.min(15, Number(value?.overlaySeconds) || 6),
    ),
    history: Array.isArray(value?.history) ? value!.history!.slice(0, 10) : [],
    current: value?.current ?? null,
  } as QueueConfig;
}
function normalizeWidgets(value?: Widget[]): Widget[] {
  return Array.isArray(value)
    ? value
        .filter(
          (w) =>
            w &&
            typeof w.id === "string" &&
            widgetTypes.includes(w.type) &&
            regions.includes(w.region),
        )
        .slice(0, 12)
        .map((w) => ({ ...w, config: w.config ?? {} }))
    : [];
}
function normalizeItem(
  item: Partial<DraftItem> & Pick<DraftItem, "id" | "mediaId">,
  order: number,
  kind?: MediaKind,
): DraftItem {
  return {
    id: item.id,
    mediaId: item.mediaId,
    order,
    ...(kind !== "video"
      ? { durationSeconds: item.durationSeconds ?? defaultImageDurationSeconds }
      : {}),
    fitMode: fitModes.includes(item.fitMode as DraftItem["fitMode"])
      ? (item.fitMode as DraftItem["fitMode"])
      : "contain",
    transition: transitions.includes(item.transition as DraftItem["transition"])
      ? (item.transition as DraftItem["transition"])
      : "none",
    transitionDurationMs: transitionDurations.has(
      item.transitionDurationMs ?? 0,
    )
      ? item.transitionDurationMs!
      : 500,
  };
}
function normalizeState(state: EngineState) {
  state.playerOutbox = Array.isArray(state.playerOutbox) ? state.playerOutbox : [];
  state.actionReceipts = Array.isArray(state.actionReceipts) ? state.actionReceipts : [];
  const kinds = new Map(state.media.map((media) => [media.id, media.kind]));
  for (const display of state.displays) {
    display.purpose = displayPurposes.includes(display.purpose)
      ? display.purpose
      : "content";
    display.playbackControl = display.playbackControl ?? {
      sequence: 0,
      command: null,
      requestedAt: null,
    };
    display.draft.layoutType = layoutTypes.includes(
      display.draft.layoutType as LayoutType,
    )
      ? display.draft.layoutType
      : "fullscreen";
    display.draft.widgets = normalizeWidgets(display.draft.widgets);
    display.draft.queue = normalizeQueue(display.draft.queue);
    display.draft.notice = { ...defaultNotice(), ...display.draft.notice };
    display.draft.identity = normalizeIdentity(display.draft.identity);
    display.draft.items = display.draft.items.map((item, index) =>
      normalizeItem(item, index, kinds.get(item.mediaId)),
    );
    if (display.publication) {
      display.publication.purpose = displayPurposes.includes(
        display.publication.purpose,
      )
        ? display.publication.purpose
        : display.purpose;
      display.publication.notice = {
        ...defaultNotice(),
        ...display.publication.notice,
      };
      display.publication.identity = normalizeIdentity(display.publication.identity);
      display.publication.layoutType = layoutTypes.includes(
        display.publication.layoutType as LayoutType,
      )
        ? display.publication.layoutType
        : "fullscreen";
      display.publication.widgets = normalizeWidgets(
        display.publication.widgets,
      );
      display.publication.queue = normalizeQueue(display.publication.queue);
      display.publication.items = display.publication.items.map(
        (item, index) => ({
          ...normalizeItem(item, index, item.media.kind),
          media: item.media,
        }),
      );
    }
  }
}

const actionKey = (displayId: string, kind: "control" | "queue", actionId: string) => `${displayId}:${kind}:${actionId}`;
function replayedAction<T>(state: EngineState, displayId: string, kind: "control" | "queue", actionId: string, fingerprint: string) {
  const receipt = state.actionReceipts?.find((candidate) => candidate.key === actionKey(displayId, kind, actionId));
  if (!receipt) return null;
  if (receipt.fingerprint !== fingerprint) throw new Error("ACTION_ID_CONFLICT");
  return { result: receipt.result as T, outbox: state.playerOutbox?.find((entry) => entry.actionId === actionId && entry.displayId === displayId) ?? null, replayed: true };
}
function recordAction(state: EngineState, displayId: string, kind: "control" | "queue", actionId: string, fingerprint: string, result: unknown, outbox: PlayerOutboxRecord | null) {
  const pendingKeys = new Set((state.playerOutbox ?? []).filter((entry) => entry.deliveredEventId === undefined).map((entry) => `${entry.displayId}:${entry.actionId}`));
  const receipts = [...(state.actionReceipts ?? []), { key: actionKey(displayId, kind, actionId), actionId, displayId, kind, fingerprint, result, createdAt: now() }];
  const protectedReceipts = receipts.filter((receipt) => pendingKeys.has(`${receipt.displayId}:${receipt.actionId}`));
  const terminalReceipts = receipts.filter((receipt) => !pendingKeys.has(`${receipt.displayId}:${receipt.actionId}`)).slice(-2000);
  state.actionReceipts = [...protectedReceipts, ...terminalReceipts];
  if (outbox) state.playerOutbox = [...(state.playerOutbox ?? []), outbox];
}

function queue<T>(operation: () => Promise<T>): Promise<T> {
  const result = mutationQueue.then(operation, operation);
  mutationQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function classify(
  bytes: Buffer,
  declaredMime: string,
): { kind: MediaKind; mimeType: string; extension: string } | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  )
    return { kind: "image", mimeType: "image/jpeg", extension: "jpg" };
  if (
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return { kind: "image", mimeType: "image/png", extension: "png" };
  const header = bytes.subarray(0, 12).toString("ascii");
  if (header.startsWith("GIF87a") || header.startsWith("GIF89a"))
    return { kind: "gif", mimeType: "image/gif", extension: "gif" };
  if (header.startsWith("RIFF") && header.slice(8, 12) === "WEBP")
    return { kind: "image", mimeType: "image/webp", extension: "webp" };
  if (
    bytes.length >= 12 &&
    bytes.subarray(4, 8).toString("ascii") === "ftyp" &&
    declaredMime === "video/mp4"
  )
    return { kind: "video", mimeType: "video/mp4", extension: "mp4" };
  return null;
}

async function buildMedia(
  bytes: Buffer,
  originalName: string,
  declaredMime: string,
): Promise<Media> {
  const format = classify(bytes, declaredMime);
  if (!format)
    throw new Error(
      "O conteúdo do arquivo não corresponde a um formato permitido.",
    );
  if (declaredMime !== format.mimeType)
    throw new Error(
      "O MIME type informado não corresponde ao conteúdo do arquivo.",
    );
  const id = newId();
  const media: Media = {
    id,
    originalName:
      path
        .basename(originalName)
        .replace(/[\u0000-\u001f]/g, "")
        .slice(0, 180) || `media.${format.extension}`,
    storedName: `${id}.${format.extension}`,
    kind: format.kind,
    mimeType: format.mimeType,
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    createdAt: now(),
  };
  if (format.kind !== "video") {
    try {
      const data = await sharp(bytes, {
        animated: format.kind === "gif",
      }).metadata();
      media.width = data.width;
      media.height = data.height;
    } catch {
      /* optional metadata */
    }
  }
  return media;
}

async function migrateLegacy(): Promise<EngineState> {
  const state: EngineState = {
    schemaVersion: 1,
    media: [],
    displays: [],
    pairings: [],
  };
  try {
    const legacy = JSON.parse(
      await readFile(legacyDisplaysPath, "utf8"),
    ) as Array<Record<string, unknown>>;
    await mkdir(mediaDirectory, { recursive: true });
    for (const value of legacy) {
      if (
        typeof value.id !== "string" ||
        !idPattern.test(value.id) ||
        typeof value.name !== "string"
      )
        continue;
      const orientation = orientations.includes(
        value.orientation as Orientation,
      )
        ? (value.orientation as Orientation)
        : "landscape";
      const createdAt =
        typeof value.createdAt === "string" ? value.createdAt : now();
      const updatedAt =
        typeof value.updatedAt === "string" ? value.updatedAt : createdAt;
      const draft: Draft = {
        orientation,
        loop: true,
        items: [],
        layoutType: "fullscreen",
        widgets: [],
        queue: defaultQueue(),
        notice: defaultNotice(),
        identity: defaultIdentity(),
        updatedAt,
      };
      const content = value.content as {
        filename?: string;
        contentType?: string;
        originalName?: string;
      } | null;
      if (content?.filename && content.contentType) {
        try {
          const source = path.join(
            root,
            "media",
            value.id,
            path.basename(content.filename),
          );
          const bytes = await readFile(source);
          const media = await buildMedia(
            bytes,
            content.originalName ?? content.filename,
            content.contentType,
          );
          await copyFile(source, path.join(mediaDirectory, media.storedName));
          state.media.push(media);
          draft.items.push(
            normalizeItem(
              {
                id: newId(),
                mediaId: media.id,
                durationSeconds: defaultImageDurationSeconds,
              },
              0,
              media.kind,
            ),
          );
        } catch {
          /* display migration still succeeds */
        }
      }
      state.displays.push({
        id: value.id,
        name: value.name.trim().slice(0, 80),
        purpose: "content",
        createdAt,
        updatedAt,
        draft,
        publication: null,
        playbackControl: { sequence: 0, command: null, requestedAt: null },
        playerBinding: null,
        playerStatus: null,
      });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return state;
}

function isState(value: unknown): value is EngineState {
  const state = value as Partial<EngineState> | null;
  return (
    !!state &&
    state.schemaVersion === 1 &&
    Array.isArray(state.media) &&
    Array.isArray(state.displays) &&
    Array.isArray(state.pairings)
  );
}
async function readState(): Promise<EngineState> {
  try {
    const parsed: unknown = JSON.parse(await readFile(statePath, "utf8"));
    if (!isState(parsed))
      throw new Error("O estado do motor possui formato inválido.");
    const state = parsed as EngineState;
    normalizeState(state);
    for (const display of state.displays)
      if (display.playerBinding === undefined) display.playerBinding = null;
    for (const pairing of state.pairings) {
      if (pairing.playerId === undefined) pairing.playerId = "legacy";
      if (pairing.playerName === undefined)
        pairing.playerName = "Novo dispositivo";
      if (pairing.platform === undefined) pairing.platform = "Android / Player";
      if (pairing.protocolVersion === undefined) pairing.protocolVersion = 1;
      if (pairing.lastSeenAt === undefined)
        pairing.lastSeenAt = pairing.createdAt;
    }
    return state;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const state = await migrateLegacy();
    await writeState(state);
    return state;
  }
}
async function writeState(state: EngineState) {
  await mkdir(root, { recursive: true });
  const temporary = `${statePath}.${process.pid}.${randomBytes(3).toString("hex")}.tmp`;
  await writeFile(temporary, JSON.stringify(state, null, 2));
  await rename(temporary, statePath);
}

export async function inspectUpload(
  bytes: Buffer,
  name: string,
  declaredMime: string,
) {
  return buildMedia(bytes, name, declaredMime);
}
export async function addMedia(file: File): Promise<Media> {
  const bytes = Buffer.from(await file.arrayBuffer());
  const media = await buildMedia(bytes, file.name, file.type);
  return queue(async () => {
    const state = await readState();
    const existing = state.media.find(
      (item) =>
        item.sha256 === media.sha256 && item.mimeType === media.mimeType,
    );
    if (existing) return existing;
    await mkdir(mediaDirectory, { recursive: true });
    const temporary = path.join(
      mediaDirectory,
      `${media.storedName}.${process.pid}.tmp`,
    );
    await writeFile(temporary, bytes);
    await rename(temporary, path.join(mediaDirectory, media.storedName));
    state.media.push(media);
    await writeState(state);
    return media;
  });
}
export async function listMedia() {
  return (await readState()).media;
}
export async function getMedia(id: string) {
  if (!idPattern.test(id)) return null;
  return (await readState()).media.find((item) => item.id === id) ?? null;
}
export async function readMedia(id: string) {
  const media = await getMedia(id);
  if (!media) return null;
  try {
    return {
      media,
      bytes: await readFile(
        path.join(mediaDirectory, path.basename(media.storedName)),
      ),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
function usageIn(state: EngineState, id: string) {
  return state.displays
    .filter(
      (display) =>
        display.draft.items.some((item) => item.mediaId === id) ||
        display.draft.notice.imageMediaId === id ||
        display.draft.identity.logoMediaId === id ||
        display.publication?.items.some((item) => item.media.id === id) ||
        display.publication?.notice.imageMediaId === id ||
        display.publication?.identity.logoMediaId === id,
    )
    .map((display) => ({
      id: display.id,
      name: display.name,
      published: !!(
        display.publication?.items.some((item) => item.media.id === id) ||
        display.publication?.notice.imageMediaId === id ||
        display.publication?.identity.logoMediaId === id
      ),
    }));
}
export async function mediaUsage(id: string) {
  return usageIn(await readState(), id);
}
export async function deleteMedia(id: string) {
  return queue(async () => {
    const state = await readState();
    const usage = usageIn(state, id);
    if (usage.length) return { deleted: false, usage };
    const media = state.media.find((item) => item.id === id);
    if (!media) return null;
    state.media = state.media.filter((item) => item.id !== id);
    await writeState(state);
    await unlink(path.join(mediaDirectory, media.storedName)).catch(
      () => undefined,
    );
    return { deleted: true, usage: [] };
  });
}

export async function listDisplays() {
  return (await readState()).displays;
}
export async function getDisplay(id: string) {
  if (!idPattern.test(id)) return null;
  return (await readState()).displays.find((item) => item.id === id) ?? null;
}
export async function createDisplay(
  name: string,
  orientation: Orientation = "landscape",
  purpose: DisplayPurpose = "content",
): Promise<Display> {
  return queue(async () => {
    const state = await readState();
    let id = newId();
    while (state.displays.some((d) => d.id === id)) id = newId();
    const timestamp = now();
    const queueConfig = defaultQueue();
    queueConfig.enabled = purpose === "queue";
    const draft: Draft = {
      orientation,
      loop: true,
      items: [],
      layoutType:
        purpose === "queue"
          ? "queue"
          : purpose === "notice"
            ? "notice"
            : "fullscreen",
      widgets: [],
      queue: queueConfig,
      notice: defaultNotice(),
      identity: defaultIdentity(),
      updatedAt: timestamp,
    };
    const display: Display = {
      id,
      name,
      purpose,
      createdAt: timestamp,
      updatedAt: timestamp,
      draft,
      publication: null,
      playbackControl: { sequence: 0, command: null, requestedAt: null },
      playerBinding: null,
      playerStatus: null,
    };
    state.displays.push(display);
    await writeState(state);
    return display;
  });
}
export async function updateDisplay(
  id: string,
  changes: {
    name?: string;
    orientation?: Orientation;
    purpose?: DisplayPurpose;
  },
) {
  return queue(async () => {
    const state = await readState();
    const display = state.displays.find((d) => d.id === id);
    if (!display) return null;
    const timestamp = now();
    if (changes.name) display.name = changes.name;
    if (changes.orientation) display.draft.orientation = changes.orientation;
    if (changes.purpose && displayPurposes.includes(changes.purpose)) {
      display.purpose = changes.purpose;
      display.draft.layoutType =
        changes.purpose === "queue"
          ? "queue"
          : changes.purpose === "notice"
            ? "notice"
            : "fullscreen";
      if (changes.purpose === "queue") display.draft.queue.enabled = true;
    }
    display.draft.updatedAt = timestamp;
    display.updatedAt = timestamp;
    await writeState(state);
    return display;
  });
}
export async function saveDraft(
  id: string,
  draft: Pick<Draft, "orientation" | "items"> &
    Partial<Pick<Draft, "layoutType" | "widgets" | "queue" | "notice" | "identity">>,
) {
  return queue(async () => {
    const state = await readState();
    const display = state.displays.find((d) => d.id === id);
    if (!display) return null;
    if (!orientations.includes(draft.orientation))
      throw new Error("Orientação inválida.");
    const mediaById = new Map(state.media.map((m) => [m.id, m]));
    if (draft.items.some((item) => !mediaById.has(item.mediaId)))
      throw new Error("A playlist referencia uma mídia inexistente.");
    if (draft.notice?.imageMediaId && !mediaById.has(draft.notice.imageMediaId))
      throw new Error("O aviso referencia uma mídia inexistente.");
    if (draft.identity?.logoMediaId && !mediaById.has(draft.identity.logoMediaId))
      throw new Error("O logo referencia uma mídia inexistente.");
    const timestamp = now();
    display.draft = {
      orientation: draft.orientation,
      loop: true,
      layoutType: layoutTypes.includes(draft.layoutType as LayoutType)
        ? draft.layoutType!
        : display.draft.layoutType,
      widgets: normalizeWidgets(draft.widgets ?? display.draft.widgets),
      queue: normalizeQueue(draft.queue ?? display.draft.queue),
      notice: { ...display.draft.notice, ...draft.notice },
      identity: normalizeIdentity(draft.identity ?? display.draft.identity),
      updatedAt: timestamp,
      items: draft.items.map((item, index) =>
        normalizeItem(
          { ...item, id: idPattern.test(item.id) ? item.id : newId() },
          index,
          mediaById.get(item.mediaId)?.kind,
        ),
      ),
    };
    display.updatedAt = timestamp;
    await writeState(state);
    return display;
  });
}
export async function publishDisplay(id: string) {
  return queue(async () => {
    const state = await readState();
    const display = state.displays.find((d) => d.id === id);
    if (!display) return null;
    if (display.purpose === "content" && !display.draft.items.length)
      throw new Error("Adicione pelo menos uma mídia antes de aplicar.");
    const items = display.draft.items.map((item) => {
      const media = state.media.find((m) => m.id === item.mediaId);
      if (!media) throw new Error("Uma mídia da playlist não existe mais.");
      return {
        ...item,
        ...(media.kind === "video"
          ? {}
          : {
              durationSeconds:
                item.durationSeconds ?? defaultImageDurationSeconds,
            }),
        media,
      };
    });
    const previousPublication = display.publication;
    const mediaIdentity = (media: Media) => `${media.sha256}:${media.size}:${media.mimeType}`;
    const previousNoticeMedia = previousPublication?.notice.imageMediaId
      ? state.media.find((media) => media.id === previousPublication.notice.imageMediaId)
      : undefined;
    const nextNoticeMedia = display.draft.notice.imageMediaId
      ? state.media.find((media) => media.id === display.draft.notice.imageMediaId)
      : undefined;
    const previousLogoMedia = previousPublication?.identity.logoMediaId
      ? state.media.find((media) => media.id === previousPublication.identity.logoMediaId)
      : undefined;
    const nextLogoMedia = display.draft.identity.logoMediaId
      ? state.media.find((media) => media.id === display.draft.identity.logoMediaId)
      : undefined;
    const previousMedia = new Set([
      ...(previousPublication?.items.map((item) => mediaIdentity(item.media)) ?? []),
      ...(previousNoticeMedia ? [mediaIdentity(previousNoticeMedia)] : []),
      ...(previousLogoMedia ? [mediaIdentity(previousLogoMedia)] : []),
    ]);
    const nextMedia = new Set([
      ...items.map((item) => mediaIdentity(item.media)),
      ...(nextNoticeMedia ? [mediaIdentity(nextNoticeMedia)] : []),
      ...(nextLogoMedia ? [mediaIdentity(nextLogoMedia)] : []),
    ]);
    const mediaChanged = previousMedia.size !== nextMedia.size ||
      [...nextMedia].some((identity) => !previousMedia.has(identity)) ||
      (previousNoticeMedia ? mediaIdentity(previousNoticeMedia) : null) !==
        (nextNoticeMedia ? mediaIdentity(nextNoticeMedia) : null) ||
      (previousLogoMedia ? mediaIdentity(previousLogoMedia) : null) !==
        (nextLogoMedia ? mediaIdentity(nextLogoMedia) : null);
    const previousMediaRevision = previousPublication?.mediaRevision ?? previousPublication?.revision ?? 0;
    const publication: Publication = {
      revision: (display.publication?.revision ?? 0) + 1,
      mediaRevision: mediaChanged
        ? previousMediaRevision + 1
        : previousMediaRevision,
      publishedAt: now(),
      orientation: display.draft.orientation,
      loop: true,
      items,
      layoutType: display.draft.layoutType,
      widgets: display.draft.widgets,
      queue: display.draft.queue,
      purpose: display.purpose,
      notice: display.draft.notice,
      identity: display.draft.identity,
    };
    console.info("ORIENTATION_PUBLISHED", { displayId: id, revision: publication.revision, orientation: publication.orientation, at: publication.publishedAt });
    display.publication = publication;
    display.updatedAt = publication.publishedAt;
    const outbox: PlayerOutboxRecord = {
      actionId: `publication-${newId()}`,
      displayId: id,
      type: "PUBLICATION_CHANGED",
      payload: { revision: publication.revision, mediaChanged, mediaRevision: publication.mediaRevision },
      createdAt: publication.publishedAt,
    };
    state.playerOutbox = [...(state.playerOutbox ?? []), outbox];
    await writeState(state);
    return { display, outbox };
  });
}
export async function deleteDisplay(id: string) {
  return queue(async () => {
    const state = await readState();
    const size = state.displays.length;
    state.displays = state.displays.filter((d) => d.id !== id);
    if (state.displays.length === size) return false;
    await writeState(state);
    return true;
  });
}
export async function authenticatePlayer(
  displayId: string,
  playerId: string,
  bindingToken: string,
) {
  const display = await getDisplay(displayId);
  if (!display) return { code: "DISPLAY_NOT_FOUND" as const };
  if (
    !display.playerBinding ||
    display.playerBinding.playerId !== playerId ||
    display.playerBinding.token !== bindingToken
  )
    return { code: "PLAYER_UNLINKED" as const, display };
  touchPlayerCommunication(displayId);
  return { code: "OK" as const, display };
}
export async function updatePlayerStatus(
  displayId: string,
  bindingToken: string,
  status: Omit<PlayerStatus, "lastSeenAt">,
) {
  return queue(async () => {
    const state = await readState();
    const display = state.displays.find((d) => d.id === displayId);
    if (!display) return { code: "DISPLAY_NOT_FOUND" as const };
    if (
      !display.playerBinding ||
      display.playerBinding.playerId !== status.playerId ||
      display.playerBinding.token !== bindingToken
    )
      return { code: "PLAYER_UNLINKED" as const };
    display.playerStatus = { ...status, lastSeenAt: now() };
    await writeState(state);
    return { code: "OK" as const, status: display.playerStatus };
  });
}
export async function sendPlaybackCommand(
  displayId: string,
  command: PlaybackCommandType,
  actionId: string,
  fingerprint: string,
) {
  return queue(async () => {
    const state = await readState();
    const replay = replayedAction<Display["playbackControl"]>(state, displayId, "control", actionId, fingerprint);
    if (replay) return replay;
    const display = state.displays.find((d) => d.id === displayId);
    if (!display) return null;
    display.playbackControl = {
      sequence: display.playbackControl.sequence + 1,
      command,
      requestedAt: now(),
    };
    const outbox: PlayerOutboxRecord = { actionId, displayId, type: command.toUpperCase() as PlayerOutboxRecord["type"], payload: { sequence: display.playbackControl.sequence }, createdAt: now() };
    recordAction(state, displayId, "control", actionId, fingerprint, display.playbackControl, outbox);
    await writeState(state);
    return { result: display.playbackControl, outbox, replayed: false };
  });
}
export async function callQueue(
  displayId: string,
  input: { ticket?: string; name?: string; location?: string; next?: boolean },
  actionId: string,
  fingerprint: string,
) {
  return queue(async () => {
    const state = await readState();
    const replay = replayedAction<Display>(state, displayId, "queue", actionId, fingerprint);
    if (replay) return replay;
    const display = state.displays.find((d) => d.id === displayId);
    if (!display) return null;
    const queueConfig = normalizeQueue(display.draft.queue);
    if (input.next && ["name", "name_location"].includes(queueConfig.mode))
      throw new Error("Informe o nome para realizar a chamada.");
    const sequence = input.next
      ? queueConfig.sequence + 1
      : queueConfig.sequence;
    const generatedTicket =
      queueConfig.mode === "ticket"
        ? String(sequence).padStart(3, "0")
        : `${queueConfig.prefix}${String(sequence).padStart(3, "0")}`;
    const ticket = input.next
      ? generatedTicket
      : input.ticket?.trim().slice(0, 16);
    const location = input.location?.trim().slice(0, 40);
    if (queueConfig.destinationRequired && !location)
      throw new Error(
        `Informe o destino (${queueConfig.destinationLabel?.toLowerCase() || "local"}).`,
      );
    const call: QueueCall = {
      id: newId(),
      status: "called",
      ...(ticket ? { ticket } : {}),
      ...(input.name?.trim() ? { name: input.name.trim().slice(0, 80) } : {}),
      ...(location ? { location } : {}),
      calledAt: now(),
    };
    if (!call.ticket && !call.name)
      throw new Error("Informe uma senha ou um nome.");
    queueConfig.enabled = true;
    queueConfig.sequence = sequence;
    queueConfig.current = call;
    queueConfig.history = [call, ...queueConfig.history].slice(
      0,
      queueConfig.historyLimit,
    );
    display.draft.queue = queueConfig;
    if (display.publication) {
      display.publication.queue = queueConfig;
    }
    display.updatedAt = call.calledAt;
    const outbox: PlayerOutboxRecord = { actionId, displayId, type: "QUEUE_CALL", payload: { call: display.draft.queue.current }, createdAt: now() };
    recordAction(state, displayId, "queue", actionId, fingerprint, display, outbox);
    await writeState(state);
    return { result: display, outbox, replayed: false };
  });
}
function generatedQueueTicket(queueConfig: QueueConfig, sequence: number) {
  return queueConfig.mode === "ticket"
    ? String(sequence).padStart(3, "0")
    : `${queueConfig.prefix}${String(sequence).padStart(3, "0")}`;
}
export async function transitionQueue(
  displayId: string,
  action: "previous" | "repeat" | "in_service" | "completed" | "no_show",
  actionId: string,
  fingerprint: string,
) {
  return queue(async () => {
    const state = await readState();
    const replay = replayedAction<Display>(state, displayId, "queue", actionId, fingerprint);
    if (replay) return replay;
    const display = state.displays.find((d) => d.id === displayId);
    if (!display) return null;
    const queueConfig = normalizeQueue(display.draft.queue);
    if (!queueConfig.current) throw new Error("Não há uma chamada atual.");
    const currentIndex = queueConfig.history.findIndex(
      (entry) => entry.id === queueConfig.current?.id,
    );
    const previousSequence = Math.max(0, queueConfig.sequence - 1);
    const previous = action === "previous"
      ? queueConfig.history.find(
          (entry) =>
            entry.id !== queueConfig.current?.id &&
            entry.ticket === generatedQueueTicket(queueConfig, previousSequence),
        ) ?? (currentIndex >= 0
          ? queueConfig.history.slice(currentIndex + 1).find(
              (entry) => entry.id !== queueConfig.current?.id,
            )
          : undefined)
      : undefined;
    if (action === "previous" && !previous)
      throw new Error("Não há uma chamada anterior válida no histórico.");
    if (action === "no_show" && !queueConfig.noShowEnabled)
      throw new Error("A opção Ausente não está habilitada nesta fila.");
    const timestamp = now();
    const status = action === "repeat" || action === "previous" ? "called" : action;
    const call: QueueCall = {
      ...(previous ?? queueConfig.current),
      status,
      updatedAt: timestamp,
      ...(action === "in_service" ? { serviceStartedAt: timestamp } : {}),
      ...(["completed", "no_show"].includes(action)
        ? { completedAt: timestamp }
        : {}),
      ...(["repeat", "previous"].includes(action)
        ? { calledAt: timestamp, serviceStartedAt: undefined, completedAt: undefined }
        : {}),
    };
    if (
      action === "previous" &&
      previous?.ticket === generatedQueueTicket(queueConfig, previousSequence)
    ) {
      queueConfig.sequence = previousSequence;
    }
    queueConfig.current = call;
    queueConfig.history = queueConfig.history.map((entry) =>
      entry.id === call.id ? call : entry,
    );
    display.draft.queue = queueConfig;
    if (display.publication) {
      display.publication.queue = queueConfig;
    }
    display.updatedAt = timestamp;
    const outbox = action === "repeat" || action === "previous"
      ? { actionId, displayId, type: action === "repeat" ? "QUEUE_REPEAT" as const : "QUEUE_CALL" as const, payload: { call: display.draft.queue.current }, createdAt: now() }
      : null;
    recordAction(state, displayId, "queue", actionId, fingerprint, display, outbox);
    await writeState(state);
    return { result: display, outbox, replayed: false };
  });
}

export async function listPendingPlayerOutbox() {
  const state = await readState();
  return (state.playerOutbox ?? []).filter((entry) => entry.deliveredEventId === undefined);
}

export async function markPlayerOutboxDelivered(actionId: string, displayId: string, eventId: number) {
  return queue(async () => {
    const state = await readState();
    const entry = (state.playerOutbox ?? []).find((candidate) => candidate.actionId === actionId && candidate.displayId === displayId);
    if (!entry) return false;
    if (entry.deliveredEventId === undefined) {
      entry.deliveredEventId = eventId;
      const pending = (state.playerOutbox ?? []).filter((candidate) => candidate.deliveredEventId === undefined);
      const delivered = (state.playerOutbox ?? []).filter((candidate) => candidate.deliveredEventId !== undefined).slice(-2000);
      state.playerOutbox = [...pending, ...delivered];
      await writeState(state);
    }
    return true;
  });
}
export async function unlinkDisplayPlayer(displayId: string) {
  return queue(async () => {
    const state = await readState();
    const display = state.displays.find((d) => d.id === displayId);
    if (!display) return null;
    display.playerBinding = null;
    display.playerStatus = null;
    display.updatedAt = now();
    await writeState(state);
    return display;
  });
}
export async function unlinkPlayer(
  displayId: string,
  playerId: string,
  bindingToken: string,
) {
  return queue(async () => {
    const state = await readState();
    const display = state.displays.find((d) => d.id === displayId);
    if (!display) return "DISPLAY_NOT_FOUND" as const;
    if (
      !display.playerBinding ||
      display.playerBinding.playerId !== playerId ||
      display.playerBinding.token !== bindingToken
    )
      return "PLAYER_UNLINKED" as const;
    display.playerBinding = null;
    display.playerStatus = null;
    display.updatedAt = now();
    await writeState(state);
    return "OK" as const;
  });
}
function bindPlayer(display: Display, playerId: string) {
  const linkedAt = now();
  const binding = {
    playerId,
    token: randomBytes(32).toString("hex"),
    linkedAt,
  };
  display.playerBinding = binding;
  display.playerStatus = null;
  display.playbackControl = {
    sequence: display.playbackControl.sequence + 1,
    command: null,
    requestedAt: null,
  };
  display.updatedAt = linkedAt;
  return binding;
}
function unlinkPlayerFromOtherDisplays(
  state: EngineState,
  playerId: string,
  targetDisplayId: string,
) {
  for (const candidate of state.displays)
    if (
      candidate.id !== targetDisplayId &&
      candidate.playerBinding?.playerId === playerId
    ) {
      candidate.playerBinding = null;
      candidate.playerStatus = null;
      candidate.updatedAt = now();
    }
}
export async function connectPlayer(
  displayId: string,
  playerId: string,
  replace = false,
) {
  return queue(async () => {
    const state = await readState();
    const display = state.displays.find((d) => d.id === displayId);
    if (!display) return { code: "DISPLAY_NOT_FOUND" as const };
    if (
      display.playerBinding &&
      display.playerBinding.playerId !== playerId &&
      !replace
    )
      return { code: "DISPLAY_OCCUPIED" as const, display };
    unlinkPlayerFromOtherDisplays(state, playerId, display.id);
    if (display.playerBinding?.playerId === playerId) {
      await writeState(state);
      return { code: "OK" as const, display, binding: display.playerBinding };
    }
    const binding = bindPlayer(display, playerId);
    await writeState(state);
    return { code: "OK" as const, display, binding };
  });
}

export async function createPairing(
  playerId: string,
  presence: { playerName: string; platform: string; protocolVersion: 1 },
) {
  return queue(async () => {
    const state = await readState();
    const timestamp = Date.now();
    state.pairings = state.pairings.filter(
      (p) => new Date(p.expiresAt).getTime() > timestamp,
    );
    const existing = state.pairings.find(
      (p) => p.playerId === playerId && p.status === "pending",
    );
    if (existing) {
      existing.playerName = presence.playerName;
      existing.platform = presence.platform;
      existing.protocolVersion = presence.protocolVersion;
      existing.lastSeenAt = now();
      existing.expiresAt = new Date(
        timestamp + pairingLifetimeMs,
      ).toISOString();
      await writeState(state);
      return existing;
    }
    const code = generatePairingCode((candidate) =>
      state.pairings.some((pairing) => pairing.code === candidate),
    );
    const createdAt = now();
    const pairing: Pairing = {
      token: randomBytes(24).toString("hex"),
      code,
      playerId,
      playerName: presence.playerName,
      platform: presence.platform,
      protocolVersion: presence.protocolVersion,
      lastSeenAt: createdAt,
      createdAt,
      expiresAt: new Date(timestamp + pairingLifetimeMs).toISOString(),
      status: "pending",
    };
    state.pairings.push(pairing);
    await writeState(state);
    return pairing;
  });
}
export async function listPendingPairings() {
  const state = await readState();
  const threshold = Date.now() - nearbyPlayerFreshnessMs;
  return state.pairings
    .filter(
      (p) =>
        p.status === "pending" &&
        new Date(p.expiresAt).getTime() > Date.now() &&
        new Date(p.lastSeenAt).getTime() >= threshold &&
        !state.displays.some(
          (display) => display.playerBinding?.playerId === p.playerId,
        ),
    )
    .map((pairing) => ({
      code: pairing.code,
      playerId: pairing.playerId,
      playerName: pairing.playerName,
      platform: pairing.platform,
      protocolVersion: pairing.protocolVersion,
      lastSeenAt: pairing.lastSeenAt,
      expiresAt: pairing.expiresAt,
      status: pairing.status,
    }));
}
export async function getPairing(token: string) {
  return (
    (await readState()).pairings.find(
      (p) => p.token === token && new Date(p.expiresAt).getTime() > Date.now(),
    ) ?? null
  );
}
export async function claimPairing(
  code: string,
  displayId?: string,
  name?: string,
  replace = false,
  orientation: Orientation = "landscape",
) {
  return queue(async () => {
    const state = await readState();
    const pairing = state.pairings.find(
      (p) =>
        p.code === code &&
        p.status === "pending" &&
        new Date(p.expiresAt).getTime() > Date.now(),
    );
    if (!pairing) return { code: "PAIRING_NOT_FOUND" as const };
    let display = displayId
      ? state.displays.find((d) => d.id === displayId)
      : undefined;
    if (displayId && !display) return { code: "DISPLAY_NOT_FOUND" as const };
    if (
      display?.playerBinding &&
      display.playerBinding.playerId !== pairing.playerId &&
      !replace
    )
      return { code: "DISPLAY_OCCUPIED" as const, display };
    if (!display) {
      const timestamp = now();
      const id = newId();
      display = {
        id,
        name: name?.trim().slice(0, 80) || "Nova tela",
        purpose: "content",
        createdAt: timestamp,
        updatedAt: timestamp,
        draft: {
          orientation,
          loop: true,
          items: [],
          layoutType: "fullscreen",
          widgets: [],
          queue: defaultQueue(),
          notice: defaultNotice(),
          identity: defaultIdentity(),
          updatedAt: timestamp,
        },
        publication: null,
        playbackControl: { sequence: 0, command: null, requestedAt: null },
        playerBinding: null,
        playerStatus: null,
      };
      state.displays.push(display);
    }
    unlinkPlayerFromOtherDisplays(state, pairing.playerId, display.id);
    const binding = bindPlayer(display, pairing.playerId);
    pairing.status = "claimed";
    pairing.displayId = display.id;
    pairing.bindingToken = binding.token;
    await writeState(state);
    return { code: "OK" as const, display, binding };
  });
}

// Legacy global POC routes.
export const storageDirectory = path.join(root, "uploads");
const metadataPath = path.join(storageDirectory, "current.json");
export type ImageMetadata = {
  filename: string;
  contentType: string;
  updatedAt: string;
};
export async function readCurrentImage(): Promise<ImageMetadata | null> {
  try {
    return JSON.parse(await readFile(metadataPath, "utf8")) as ImageMetadata;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
export async function saveCurrentImage(file: File): Promise<ImageMetadata> {
  await mkdir(storageDirectory, { recursive: true });
  const previous = await readCurrentImage();
  const extension = file.type.split("/")[1].replace("jpeg", "jpg");
  const filename = `current.${extension}`;
  const temporary = path.join(storageDirectory, `${filename}.tmp`);
  await writeFile(temporary, Buffer.from(await file.arrayBuffer()));
  await rename(temporary, path.join(storageDirectory, filename));
  const metadata = { filename, contentType: file.type, updatedAt: now() };
  await writeFile(metadataPath, JSON.stringify(metadata, null, 2));
  if (previous && previous.filename !== filename)
    await unlink(path.join(storageDirectory, previous.filename)).catch(
      () => undefined,
    );
  return metadata;
}
export async function saveDisplayMedia(id: string, file: File) {
  const display = await getDisplay(id);
  if (!display) return null;
  const media = await addMedia(file);
  return saveDraft(id, {
    orientation: display.draft.orientation,
    items: [
      normalizeItem(
        {
          id: newId(),
          mediaId: media.id,
          durationSeconds: defaultImageDurationSeconds,
        },
        0,
        media.kind,
      ),
    ],
  });
}
export async function deleteDisplayMedia(id: string) {
  const display = await getDisplay(id);
  if (!display) return null;
  return saveDraft(id, { orientation: display.draft.orientation, items: [] });
}
export async function readDisplayMedia(id: string) {
  const display = await getDisplay(id);
  const item = display?.draft.items[0];
  if (!item) return null;
  const result = await readMedia(item.mediaId);
  return result
    ? {
        bytes: result.bytes,
        metadata: {
          filename: result.media.storedName,
          contentType: result.media.mimeType,
          originalName: result.media.originalName,
          size: result.media.size,
          updatedAt: result.media.createdAt,
        },
      }
    : null;
}
