import { getDisplay, unlinkDisplayPlayer } from "@/lib/storage";
import { isPlayerEventChannelConnected } from "@/lib/player-event-channel";

export const runtime = "nodejs";

export async function GET(_request: Request, context: RouteContext<"/api/displays/[id]/player">) {
  const { id } = await context.params;
  const display = await getDisplay(id);
  if (!display) return Response.json({ error: "Tela não encontrada." }, { status: 404 });
  return Response.json({
    // Token fica só com o Player: /api/displays/[id]/player é aberto na LAN.
    playerBinding: display.playerBinding
      ? { playerId: display.playerBinding.playerId, linkedAt: display.playerBinding.linkedAt }
      : null,
    playerStatus: display.playerStatus,
    publicationRevision: display.publication?.revision ?? null,
    controlSequence: display.playbackControl.sequence,
    eventChannelConnected:
      isPlayerEventChannelConnected(id) ||
      (!!display.playerStatus && Date.now() - Date.parse(display.playerStatus.lastSeenAt) <= 90_000),
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(_request: Request, context: RouteContext<"/api/displays/[id]/player">) {
  const { id } = await context.params;
  const display = await unlinkDisplayPlayer(id);
  if (!display) return Response.json({ error: "Tela não encontrada.", code: "DISPLAY_NOT_FOUND" }, { status: 404 });
  return Response.json({ display });
}
