import { addMedia, listMedia, mediaUsage } from "@/lib/storage";
import { uploadLimits } from "@/lib/config";
import { multipartOverheadBytes, rejectOversizedBody } from "@/lib/upload-guard";
export const runtime = "nodejs";
// Maior arquivo aceito (vídeo) mais a folga multipart: o corpo nunca precisa ser maior que isso.
const maximumBodyBytes = uploadLimits.video + multipartOverheadBytes;

export async function GET() {
  const media = await Promise.all((await listMedia()).map(async (item) => ({ ...item, usage: await mediaUsage(item.id) })));
  return Response.json({ media }, { headers: { "Cache-Control": "no-store" } });
}
export async function POST(request: Request) {
  const rejected = rejectOversizedBody(request, maximumBodyBytes);
  if (rejected) return rejected;
  let file: FormDataEntryValue | null;
  try { file = (await request.formData()).get("file"); } catch { return Response.json({ error: "Upload inválido." }, { status: 400 }); }
  if (!(file instanceof File) || !file.size) return Response.json({ error: "Selecione um arquivo." }, { status: 400 });
  if (!["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4"].includes(file.type)) return Response.json({ error: "Formato inválido. Use JPEG, PNG, WebP, GIF ou MP4." }, { status: 415 });
  const limit = file.type === "video/mp4" ? uploadLimits.video : file.type === "image/gif" ? uploadLimits.gif : uploadLimits.image;
  if (file.size > limit) return Response.json({ error: `Arquivo excede o limite de ${Math.round(limit / 1024 / 1024)} MB.` }, { status: 413 });
  try { return Response.json({ media: await addMedia(file) }, { status: 201 }); }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Arquivo inválido." }, { status: 415 }); }
}
