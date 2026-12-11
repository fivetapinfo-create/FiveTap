import { sendWhatsAppTemplate, whatsappReminderReady } from "@/lib/whatsapp";
import { RETENTION } from "@/lib/legal";
import { safeEqual } from "@/lib/admin-session";
import { addDays, agenda, billingAll, cheerOfTheWeek, renewalWhat, todayPanama } from "@/lib/agenda";
import { sendPushOnce } from "@/lib/push";
import { successLine } from "@/lib/report-copy";
import { snapshotFromGoogle } from "@/lib/data";
import { placesReady } from "@/lib/places";
import { db } from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Every morning (~7 a.m. Panamá, Vercel cron): the founder's to-do list, payment
// reminders for owners, and a good-morning summary for every venue. Each message
// is logged, so a repeated run never sends it twice. Also keeps Supabase awake.

const DAY = 86_400_000;
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

const MORNINGS = [
  "¡Que hoy se llene tu local de buenas mesas!",
  "Hoy es un gran día para sumar estrellas.",
  "Recuerda invitar a tus clientes felices a tocar la placa.",
  "Cada cliente bien atendido vale una reseña de 5 estrellas.",
  "¡Éxitos hoy a ti y a tu equipo!",
  "Un detalle pequeño hoy es una gran reseña mañana.",
  "¡Vamos por un día lleno de clientes contentos!",
];

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const startOf = (iso: string) => `${iso}T05:00:00Z`; // Midnight in Panamá (UTC-5).

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  // Closed unless the caller knows CRON_SECRET (only the scheduler does). Open only in local development.
  if ((secret || process.env.NODE_ENV === "production") && (!secret || !safeEqual(req.headers.get("authorization") ?? "", `Bearer ${secret}`))) return new Response("No autorizado", { status: 401 });

  const today = todayPanama();
  const yesterday = shift(today, -1);
  const sent = { founder: 0, payments: 0, mornings: 0, months: 0, counts: 0, whatsapp: 0 };

  const [tasks, billing] = await Promise.all([agenda(today, today), billingAll(today)]);
  const open = billing.filter((r) => r.business.status === "trial" || r.business.status === "active");
  const tokenOf = new Map(open.map((r) => [r.business.id, r.business.owner_token]));
  // Paused for a late payment: they get the payment notices, not the daily summary or the report.
  const businesses = open.filter((r) => !r.billing.blocked).map((r) => r.business);

  // 1. Founder: today's to-do list.
  if (tasks.length) {
    const list = tasks.slice(0, 3).map((t) => t.title).join(" · ");
    sent.founder += await sendPushOnce(`founder-${today}`, { role: "founder" }, {
      title: `Hoy tienes ${tasks.length} pendiente${tasks.length === 1 ? "" : "s"}`,
      body: tasks.length > 3 ? `${list} y ${tasks.length - 3} más` : list,
      url: "/admin/agenda",
    });
  }

  // 1b. Founder, on Mondays and only when there is something: the week's collections
  // (owed, due in the next 7 days, FiveTap Test ending or ended).
  if (new Date(`${today}T12:00:00Z`).getUTCDay() === 1) {
    const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
    const late = billing.filter((r) => r.billing.kind === "late" || r.billing.kind === "suspended");
    const soon = billing.filter((r) => r.billing.charge && !r.billing.blocked && r.billing.daysLate >= -6 && r.billing.daysLate <= 0);
    const tests = billing.filter((r) => (r.billing.kind === "trial" && r.billing.daysLate >= -6) || r.billing.kind === "ended");
    const due = [...late, ...soon];
    const total = due.reduce((n, r) => n + Number(r.billing.charge?.amount ?? 0), 0);
    if (due.length || tests.length) {
      const parts = [
        late.length ? `${late.length} atrasado${late.length === 1 ? "" : "s"} (${late.map((r) => r.business.name).slice(0, 3).join(", ")})` : "",
        soon.length ? `${soon.length} vence${soon.length === 1 ? "" : "n"} esta semana` : "",
        tests.length ? `${tests.length} FiveTap Test por cerrar` : "",
      ].filter(Boolean);
      sent.founder += await sendPushOnce(`founder-week-${today}`, { role: "founder" }, {
        title: due.length ? `Cobros de la semana: ${usd(total)}` : "Cobros de la semana",
        body: parts.join(" · "),
        url: "/admin/cobros",
      });
    }
  }

  // 2. Whoever pays: reminders, due day, renewals, the final notice and the pause.
  // The agenda only attaches a notification on the days it has to go out.
  for (const t of tasks) {
    if (!t.push || !t.businessId || !tokenOf.has(t.businessId)) continue;
    let key = t.id;
    if (t.kind === "cobro" && t.due && t.due < today) {
      const late = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${t.due}T12:00:00Z`)) / DAY);
      key = `${t.id}-late${late}`;
    }
    sent.payments += await sendPushOnce(`owner-${key}`, { role: "owner", businessId: t.businessId }, {
      ...t.push,
      // Payment notices open the renewal screen inside FiveTap Business.
      url: t.push.url.startsWith("/pagar") ? `/mi/${tokenOf.get(t.businessId)}/renovar` : t.push.url || `/mi/${tokenOf.get(t.businessId)}`,
    });
  }

  // 2a. Automatic WhatsApp payment reminders (Meta Cloud API), the same days as the app notice:
  // 3 days before, the due day, day 3 late and weekly while paused. Only when the Meta account
  // and its approved template are configured, and only for businesses that keep them on.
  // The unique key in whatsapp_log stops a second send of the same reminder.
  if (whatsappReminderReady()) {
    const due = tasks.filter((t) => t.remind && t.push && t.businessId && tokenOf.has(t.businessId));
    const ids = [...new Set(due.map((t) => t.businessId!))];
    const off = new Set(ids.length ? ((await db().from("businesses").select("id").in("id", ids).eq("auto_whatsapp", false)).data ?? []).map((x: { id: string }) => x.id) : []);
    for (const t of due) {
      if (off.has(t.businessId!)) continue;
      const r = t.remind!;
      const to = r.phone.replace(/\D/g, "");
      if (to.length < 8) continue;
      const key = `wa-${t.id}-${today}`;
      const { error: dup } = await db().from("whatsapp_log").insert({ key, business_id: t.businessId, to_phone: to, status: "sending" });
      if (dup) continue; // already sent (or being sent) today
      const res = await sendWhatsAppTemplate(to, [r.name, r.what, r.amount, r.due, r.link], process.env.WHATSAPP_REMINDER_TEMPLATE);
      await db().from("whatsapp_log").update({ status: res.status, detail: res.detail.slice(0, 300) }).eq("key", key);
      if (res.status === "sent") sent.whatsapp++;
    }
  }

  // 2b. The day before a manual payment is due: "your plan expires tomorrow", with Renovar.
  const tomorrow = addDays(today, 1);
  const reported = new Set(((await db().from("payment_claims").select("business_id").eq("status", "pending")).data ?? []).map((x: { business_id: string }) => x.business_id));
  for (const r of billing) {
    if (reported.has(r.business.id)) continue; // already said they paid: no reminder while it is checked
    const c = r.billing.charge;
    if (!c || c.auto || c.due !== tomorrow || r.billing.blocked || !tokenOf.has(r.business.id)) continue;
    sent.payments += await sendPushOnce(`renew-${r.business.id}-${c.due}`, { role: "owner", businessId: r.business.id }, {
      title: `Mañana vence ${renewalWhat(r.plaques, false)} · ${r.business.name}`,
      body: `Renueva ${renewalWhat(r.plaques)} ($${Number(c.amount).toLocaleString("en-US", { maximumFractionDigits: 2 })}): efectivo, Yappy o transferencia. Toca para renovar.`,
      url: `/mi/${tokenOf.get(r.business.id)}/renovar`,
    });
  }

  // 3. Venues: monthly summary on the 1st, otherwise good morning with yesterday's numbers.
  if (today.endsWith("-01")) {
    const [y, m] = today.split("-").map(Number);
    const prevMonth = new Date(Date.UTC(y!, m! - 2, 1)).toISOString().slice(0, 10);
    const monthName = MONTHS[Number(prevMonth.slice(5, 7)) - 1]!;
    const res = await db().from("events").select("business_id, type").in("type", ["scan", "review_click"]).gte("created_at", startOf(prevMonth)).lt("created_at", startOf(today)).limit(50_000);
    const rows = (res.data ?? []) as { business_id: string; type: string }[];
    const scans = count(rows.filter((r) => r.type === "scan"));
    const reviews = count(rows.filter((r) => r.type === "review_click"));
    for (const b of businesses) {
      const period = { key: "prev", label: monthName, scans: scans.get(b.id) ?? 0, nfc: 0, qr: 0, reviews: reviews.get(b.id) ?? 0, feedback: 0, club: 0, top: null } as const;
      sent.months += await sendPushOnce(`month-${b.id}-${today.slice(0, 7)}`, { role: ["owner", "manager"], businessId: b.id }, {
        title: `Tu reporte de ${monthName} está listo`,
        body: successLine({ ...period }, b.name),
        url: `/mi/${b.owner_token}/reporte`,
      });
    }
  } else {
    const res = await db().from("events").select("business_id, type").in("type", ["scan", "review_click"]).gte("created_at", startOf(yesterday)).lt("created_at", startOf(today)).limit(50_000);
    const rows = (res.data ?? []) as { business_id: string; type: string }[];
    const scans = count(rows.filter((r) => r.type === "scan"));
    const reviews = count(rows.filter((r) => r.type === "review_click"));
    const greeting = new Date(`${today}T12:00:00Z`).getUTCDay() === 1 ? cheerOfTheWeek(today) : MORNINGS[Math.floor(Date.parse(`${today}T12:00:00Z`) / DAY) % MORNINGS.length]!;
    for (const b of businesses) {
      const s = scans.get(b.id) ?? 0;
      const r = reviews.get(b.id) ?? 0;
      sent.mornings += await sendPushOnce(`morning-${b.id}-${today}`, { role: ["owner", "manager"], businessId: b.id }, {
        title: `Buenos días, ${b.name}`,
        body: s
          ? `Ayer ${s} ${s === 1 ? "cliente tocó" : "clientes tocaron"} tus placas y ${r} ${r === 1 ? "fue" : "fueron"} a dejarte reseña en Google. ¡Éxitos hoy!`
          : greeting,
        url: `/mi/${b.owner_token}`,
      });
    }
  }

  // 4. Mondays: each venue's review count and stars, read from Google (needs the API key and
  // the venue's Place ID). The owner sees "before → now" in the app and the report.
  if (placesReady() && new Date(`${today}T12:00:00Z`).getUTCDay() === 1) {
    for (const r of open) {
      const placeId = r.business.google_place_id;
      if (!placeId) continue;
      try {
        await snapshotFromGoogle(r.business.id, placeId, today);
        sent.counts++;
      } catch (e) {
        console.error("google count", r.business.id, e);
      }
    }
  }

  // Old log rows are no longer needed to avoid repeats.
  await db().from("push_log").delete().lt("sent_at", new Date(Date.now() - 120 * DAY).toISOString());
  // 5. Retention promised in the privacy policy: guest activity older than 24 months and
  // reservations 12 months after their date are deleted. Never payments, contracts or receipts.
  const purged = await purgeOldGuestData(today).catch((e) => { console.error("[retention]", e); return null; });

  return Response.json({ ok: true, today, sent, purged });
}

function count(rows: { business_id: string }[] | null) {
  const m = new Map<string, number>();
  for (const r of rows ?? []) m.set(r.business_id, (m.get(r.business_id) ?? 0) + 1);
  return m;
}

async function purgeOldGuestData(today: string) {
  const months = (n: number) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString(); };
  const activity = months(RETENTION.activityMonths);
  const out: Record<string, number> = {};
  for (const table of ["events", "feedback", "service_ratings", "guest_orders"] as const) {
    const { count, error } = await db().from(table).delete({ count: "exact" }).lt("created_at", activity);
    if (error) throw new Error(`${table}: ${error.message}`);
    out[table] = count ?? 0;
  }
  const { count, error } = await db().from("reservations").delete({ count: "exact" }).lt("reserved_on", months(RETENTION.reservationsMonths).slice(0, 10));
  if (error) throw new Error(`reservations: ${error.message}`);
  out.reservations = count ?? 0;
  return out;
}
