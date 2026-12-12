import "server-only";
import { human, type Billing } from "./agenda";
import { sendPush } from "./push";
import { db } from "./supabase";

export type NoticeTemplate = { key: string; label: string; kind: "billing" | "general"; title: string; body: string };
export type OwnerNotice = { id: string; kind: "billing" | "general"; title: string; body: string; created_at: string; read_at: string | null };

const money = (n: number) => `$${Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

/**
 * Ready messages for one business, with its own name, its own amount and its own due date
 * (from its billing). The founder can still edit the text before sending.
 */
export function noticeTemplates(b: { name: string; monthly_fee: number | string }, billing: Billing): NoticeTemplate[] {
  const amount = money(Number(billing.charge?.amount ?? b.monthly_fee ?? 0));
  const due = billing.charge?.due ? human(billing.charge.due) : "la fecha acordada";
  return [
    { key: "tomorrow", label: "Recordatorio: vence mañana", kind: "billing", title: "Tu mensualidad vence mañana",
      body: `Hola, te saluda Fivetap 👋 Te recordamos que mañana vence la mensualidad de ${b.name} por ${amount}. Puedes pagar por Yappy, transferencia o efectivo. Cuando pagues, envíanos el comprobante y te mandamos tu recibo. ¡Gracias por confiar en Fivetap!` },
    { key: "today", label: "Hoy vence", kind: "billing", title: "Hoy vence tu mensualidad",
      body: `Hola, te saluda Fivetap 👋 Hoy vence la mensualidad de ${b.name} por ${amount}. Puedes pagar por Yappy, transferencia o efectivo, o desde esta app en Renovar. ¡Gracias!` },
    { key: "soon", label: "Recordatorio con fecha", kind: "billing", title: "Recordatorio de tu mensualidad",
      body: `Hola, te saluda Fivetap 👋 Te recordamos que el ${due} vence la mensualidad de ${b.name} por ${amount}. Puedes pagar por Yappy, transferencia o efectivo. ¡Que tengas un excelente día!` },
    { key: "late", label: "Pago atrasado", kind: "billing", title: "Tu mensualidad está pendiente",
      body: `Hola, te saluda Fivetap 👋 La mensualidad de ${b.name} por ${amount}, con fecha ${due}, aún está pendiente. Puedes ponerte al día por Yappy, transferencia o efectivo. Si ya pagaste, envíanos el comprobante y lo registramos. ¡Gracias!` },
    { key: "paid", label: "Pago recibido", kind: "billing", title: "Recibimos tu pago",
      body: `Hola, te saluda Fivetap 👋 Recibimos el pago de la mensualidad de ${b.name} por ${amount}. ¡Muchas gracias! Tu servicio sigue activo con normalidad.` },
    { key: "free", label: "Mensaje libre", kind: "general", title: "Mensaje de Fivetap", body: `Hola, te saluda Fivetap 👋 ` },
  ];
}

/** Saves the notice in the business's app and notifies the owner's phones (when they turned notifications on). */
export async function sendOwnerNotice(b: { id: string; owner_token: string }, n: { kind: "billing" | "general"; title: string; body: string }) {
  const title = n.title.replace(/\s+/g, " ").trim().slice(0, 80);
  const body = n.body.trim().slice(0, 600);
  if (!title || body.length < 5) throw new Error("Escribe el título y el mensaje.");
  const { data, error } = await db().from("owner_notices").insert({ business_id: b.id, kind: n.kind, title, body }).select("id").single();
  if (error) throw new Error(error.message);
  const pushed = await sendPush({ role: "owner", businessId: b.id }, { title, body: body.length > 160 ? `${body.slice(0, 157)}…` : body, url: `/mi/${b.owner_token}` }).catch(() => 0);
  await db().from("owner_notices").update({ pushed }).eq("id", data.id);
  return { pushed };
}

export async function noticesFor(businessId: string, opts: { unreadOnly?: boolean; limit?: number } = {}): Promise<OwnerNotice[]> {
  let q = db().from("owner_notices").select("id, kind, title, body, created_at, read_at").eq("business_id", businessId).order("created_at", { ascending: false }).limit(opts.limit ?? 10);
  if (opts.unreadOnly) q = q.is("read_at", null);
  const { data } = await q;
  return (data ?? []) as OwnerNotice[];
}
