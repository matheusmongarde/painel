import { createDisplay, displayOrientations, listDisplays, type DisplayOrientation } from "@/lib/storage";
import { displayPurposes, type DisplayPurpose } from "@/lib/engine-types";
import { isPlayerEventChannelConnected } from "@/lib/player-event-channel";

export const runtime = "nodejs";

export async function GET() {
  const displays = await listDisplays();
  return Response.json({ displays: displays.map((display) => ({
    ...display,
    // O binding token autentica o Player; o painel só precisa do vínculo visível.
    playerBinding: display.playerBinding
      ? { playerId: display.playerBinding.playerId, linkedAt: display.playerBinding.linkedAt }
      : null,
    eventChannelConnected:
      isPlayerEventChannelConnected(display.id) ||
      (!!display.playerStatus && Date.now() - Date.parse(display.playerStatus.lastSeenAt) <= 90_000),
  })) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Envie um JSON válido." }, { status: 400 });
  }
  const name = typeof (body as { name?: unknown })?.name === "string" ? (body as { name: string }).name.trim() : "";
  const orientation = (body as { orientation?: unknown })?.orientation ?? "landscape";
  const purpose = (body as { purpose?: unknown })?.purpose ?? "content";
  if (!name) return Response.json({ error: "Informe o nome da tela." }, { status: 400 });
  if (name.length > 80) return Response.json({ error: "O nome deve ter no máximo 80 caracteres." }, { status: 400 });
  if (!displayOrientations.includes(orientation as DisplayOrientation)) return Response.json({ error: "Orientação inválida." }, { status: 400 });
  if (!displayPurposes.includes(purpose as DisplayPurpose)) return Response.json({ error: "Finalidade inválida." }, { status: 400 });
  return Response.json({ display: await createDisplay(name, orientation as DisplayOrientation, purpose as DisplayPurpose) }, { status: 201 });
}
