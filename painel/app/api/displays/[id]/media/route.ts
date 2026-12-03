import { deleteDisplayMedia, saveDisplayMedia } from "@/lib/storage";
import { multipartOverheadBytes, rejectOversizedBody } from "@/lib/upload-guard";

export const runtime = "nodejs";
const acceptedTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const maximumSize = 10 * 1024 * 1024;

export async function POST(request: Request, context: RouteContext<"/api/displays/[id]/media">) {
  const rejected = rejectOversizedBody(request, maximumSize + multipartOverheadBytes);
  if (rejected) return rejected;
  const { id } = await context.params;
  const image = (await request.formData()).get("image");
  if (!(image instanceof File) || image.size === 0) return Response.json({ error: "Selecione uma imagem." }, { status: 400 });
  if (!acceptedTypes.has(image.type)) return Response.json({ error: "Formato inválido. Use JPEG, PNG, WebP ou GIF." }, { status: 400 });
  if (image.size > maximumSize) return Response.json({ error: "A imagem deve ter no máximo 10 MB." }, { status: 400 });
  const display = await saveDisplayMedia(id, image);
  if (!display) return Response.json({ error: "Tela não encontrada." }, { status: 404 });
  return Response.json({ display });
}

export async function DELETE(_request: Request, context: RouteContext<"/api/displays/[id]/media">) {
  const { id } = await context.params;
  const display = await deleteDisplayMedia(id);
  if (!display) return Response.json({ error: "Tela não encontrada." }, { status: 404 });
  return Response.json({ display });
}
