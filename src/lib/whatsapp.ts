import "server-only";

// WhatsApp for receipts. Two ways, never pretending one is the other:
//  · Official WhatsApp Cloud API (Meta), when WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID and
//    WHATSAPP_RECEIPT_TEMPLATE are set: the message goes out from the panel and Meta answers
//    with a message id ("sent"). The template must be approved in Meta with 4 body variables:
//    {{1}} name, {{2}} receipt number, {{3}} amount, {{4}} receipt link.
//  · Otherwise a wa.me link opens WhatsApp with the text ready; the founder taps Send there,
//    so the panel records it as "opened", not as sent.

export const whatsappApiReady = () =>
  Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_RECEIPT_TEMPLATE);

/**
 * Automatic payment reminders: the same Meta account plus an approved template named in
 * WHATSAPP_REMINDER_TEMPLATE, with 5 body variables: {{1}} name, {{2}} what is due
 * (e.g. "la mensualidad de Fivetap"), {{3}} amount, {{4}} due date, {{5}} payment link.
 */
export const whatsappReminderReady = () =>
  Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_REMINDER_TEMPLATE);

/** What is missing to send automatically, in plain words (for the founder's panel). */
export function whatsappMissing(): string[] {
  const m: string[] = [];
  if (!process.env.WHATSAPP_TOKEN) m.push("WHATSAPP_TOKEN (token permanente de la app de Meta)");
  if (!process.env.WHATSAPP_PHONE_NUMBER_ID) m.push("WHATSAPP_PHONE_NUMBER_ID (ID del número de WhatsApp Business)");
  if (!process.env.WHATSAPP_REMINDER_TEMPLATE) m.push("WHATSAPP_REMINDER_TEMPLATE (nombre de la plantilla aprobada)");
  return m;
}

/** Panamá numbers are saved as digits with the country code (507…). */
export async function sendWhatsAppTemplate(to: string, params: string[], template = process.env.WHATSAPP_RECEIPT_TEMPLATE): Promise<{ status: "sent" | "failed"; detail: string }> {
  const token = process.env.WHATSAPP_TOKEN!;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID!;
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to,
        type: "template",
        template: {
          name: template,
          language: { code: process.env.WHATSAPP_TEMPLATE_LANG || "es" },
          components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }],
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
    if (res.ok && body.messages?.[0]?.id) return { status: "sent", detail: `Meta aceptó el mensaje (${body.messages[0].id})` };
    return { status: "failed", detail: body.error?.message ?? `WhatsApp respondió ${res.status}` };
  } catch (e) {
    return { status: "failed", detail: e instanceof Error ? e.message : "No se pudo conectar con WhatsApp" };
  }
}
