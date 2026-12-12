import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { BILLING_LABEL, billingAll, human, planLabel, todayPanama, type BillingKind } from "@/lib/agenda";
import { getPlans } from "@/lib/plans";
import { SITE_URL } from "@/lib/site";
import { decideClaim, extendGrace } from "../actions";
import { CLAIM_METHOD, pendingClaims } from "@/lib/claims";
import { dateTime } from "../format";
import { Flash } from "../Flash";
import { usd } from "../format";
import { db } from "@/lib/supabase";
import { whatsappMissing, whatsappReminderReady } from "@/lib/whatsapp";
import { setAutoWhatsapp } from "./whatsapp";

export const dynamic = "force-dynamic";

const ORDER: BillingKind[] = ["suspended", "late", "soon", "ended", "trial", "paused", "ok"];
const HINT: Partial<Record<BillingKind, string>> = {
  suspended: "Placas y app pausadas. Se reactivan solas al registrar el pago.",
  late: "En los 5 días de gracia: todo sigue funcionando hasta la fecha de pausa.",
  soon: "Vencen en 3 días o menos.",
  paused: "Pausados a mano en Editar datos. No reciben recordatorios.",
  trial: "FiveTap Test: válido 30 días, se cierra solo el día 29. Luego se pausan hasta que elijan un plan.",
  ended: "Terminó su FiveTap Test: ofréceles un plan.",
  ok: "Al día.",
};

/** Who owes what: suspended, late (in grace), due soon, paused and up to date. */
export default async function Collections({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const [rows, sp, plans, claims] = await Promise.all([billingAll(), searchParams, getPlans(), pendingClaims()]);
  const today = todayPanama();
  const owed = (k: BillingKind[]) => rows.filter((r) => k.includes(r.billing.kind));
  const sum = (list: typeof rows) => list.reduce((n, r) => n + Number(r.billing.charge?.amount ?? 0), 0);
  const unpaid = owed(["late", "suspended"]);
  // Automatic WhatsApp reminders: who has them on, and the last ones sent.
  const ready = whatsappReminderReady();
  const missing = whatsappMissing();
  const monthly = rows.filter((r) => r.business.mode === "full" && r.business.status !== "canceled" && Number(r.business.monthly_fee) > 0);
  const [autoRes, logRes] = await Promise.all([
    monthly.length ? db().from("businesses").select("id, auto_whatsapp, billing_phone, manager_phone").in("id", monthly.map((r) => r.business.id)) : Promise.resolve({ data: [] }),
    db().from("whatsapp_log").select("created_at, status, detail, to_phone, business_id").order("created_at", { ascending: false }).limit(10),
  ]);
  const autoOf = new Map(((autoRes.data ?? []) as { id: string; auto_whatsapp: boolean; billing_phone: string | null; manager_phone: string | null }[]).map((x) => [x.id, x]));
  const nameOf = new Map(rows.map((r) => [r.business.id, r.business.name]));

  return (
    <main className="container admin-main">
      <div className="admin-head">
        <div>
          <h1>Cobros</h1>
          <p>Gracia de 5 días después del vencimiento; al día 6 las placas se pausan solas.</p>
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />

      {/* Automatic WhatsApp payment reminders: on/off per business, status and what went out. */}
      <section className="panel" id="whatsapp-auto">
        <div className="panel-head">
          <h2>Recordatorios automáticos por WhatsApp</h2>
          <span className={`chip ${ready ? "ok" : "warn"}`}>{ready ? "Activo" : "Falta conectar WhatsApp"}</span>
        </div>
        <div className="msg">
          {ready ? (
            <p>Salen solos desde el WhatsApp de Fivetap: <b>3 días antes</b> del pago, <b>el día del pago</b>, al <b>3.er día de atraso</b> y <b>cada semana</b> si las placas están pausadas. Llegan al WhatsApp de cobros del negocio (o al del encargado si no hay otro). En Fivetap Business también le llega el aviso a su celular.</p>
          ) : (
            <>
              <p>Ya está todo listo en Fivetap; solo falta conectar tu cuenta de <b>WhatsApp Business de Meta</b> para que salgan solos. Mientras tanto, usa el botón <b>WhatsApp</b> de cada negocio abajo (abre el mensaje escrito y tú tocas Enviar), y Fivetap Business sigue enviando el aviso al celular del dueño.</p>
              <details>
                <summary>Cómo activarlo (una sola vez)</summary>
                <ol style={{ margin: "8px 0", paddingLeft: 20, display: "grid", gap: 6 }}>
                  <li>En <b>business.facebook.com</b> → WhatsApp Manager, agrega el número de Fivetap (uno que no tenga WhatsApp personal).</li>
                  <li>Crea la plantilla <b>recordatorio_pago</b> (categoría Utilidad, español) con este texto: <span className="code">Hola {"{{1}}"}, te escribe Fivetap. Te recordamos tu {"{{2}}"} de {"{{3}}"}, con fecha {"{{4}}"}. Puedes pagar por Yappy, transferencia o efectivo aquí: {"{{5}}"}. ¡Gracias!</span></li>
                  <li>Cuando Meta la apruebe, agrega en Vercel → Settings → Environment Variables: {missing.map((m, i) => <span key={m}>{i ? ", " : ""}<b>{m}</b></span>)}.</li>
                  <li>Vuelve a publicar y aquí dirá <b>Activo</b>.</li>
                </ol>
              </details>
            </>
          )}
        </div>
        {monthly.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Negocio</th><th>WhatsApp de cobro</th><th className="right">Automático</th></tr></thead>
              <tbody>
                {monthly.map((r) => {
                  const a = autoOf.get(r.business.id);
                  const on = a?.auto_whatsapp !== false;
                  const phone = a?.billing_phone || a?.manager_phone;
                  return (
                    <tr key={r.business.id}>
                      <td><Link href={`/admin/b/${r.business.id}`}>{r.business.name}</Link></td>
                      <td className="num">{phone ?? <span className="muted">Falta el número</span>}</td>
                      <td className="right">
                        <form action={setAutoWhatsapp} style={{ display: "inline" }}>
                          <input type="hidden" name="business_id" value={r.business.id} />
                          <input type="hidden" name="on" value={on ? "0" : "1"} />
                          <button className={`btn btn-sm ${on ? "btn-dark" : "btn-ghost"}`} type="submit" aria-pressed={on}>{on ? "Encendido" : "Apagado"}</button>
                        </form>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {(logRes.data ?? []).length > 0 && (
          <details className="msg">
            <summary>Últimos enviados</summary>
            <ul style={{ margin: "8px 0 0", paddingLeft: 18, display: "grid", gap: 4, fontSize: 14 }}>
              {((logRes.data ?? []) as { created_at: string; status: string; detail: string | null; business_id: string | null }[]).map((l) => (
                <li key={l.created_at + (l.business_id ?? "")}>{dateTime(l.created_at)} · {nameOf.get(l.business_id ?? "") ?? "Negocio"} · {l.status === "sent" ? "Enviado ✓" : l.status === "failed" ? `No se envió: ${l.detail ?? ""}` : "Enviando"}</li>
              ))}
            </ul>
          </details>
        )}
      </section>

      <section className="panel" id="por-confirmar">
        <div className="panel-head">
          <h2>Pagos por confirmar {claims.length > 0 && <span className="badge num">{claims.length}</span>}</h2>
          <span className="muted">Lo que tus clientes avisan desde su app. Nada se registra hasta que confirmes que el dinero llegó.</span>
        </div>
        {claims.length === 0 ? (
          <div className="empty"><p>No hay avisos de pago pendientes.</p></div>
        ) : (
          <ul className="claim-list">
            {claims.map((c) => (
              <li key={c.id} className="claim">
                <div className="claim-main">
                  <b>{c.business?.name ?? "Negocio"}</b>
                  <span className="num claim-amount">{usd(Number(c.amount))}</span>
                  <small className="muted">{CLAIM_METHOD[c.method]}{c.reference ? ` · ref. ${c.reference}` : ""} · avisó {dateTime(c.created_at)}{c.due_on ? ` · vencía ${human(c.due_on)}` : ""}</small>
                </div>
                <form action={decideClaim} className="claim-ok">
                  <input type="hidden" name="claim_id" value={c.id} />
                  <label className="check"><input type="checkbox" name="confirm" value="1" required /><span>El dinero ya llegó</span></label>
                  <SubmitButton className="btn btn-dark btn-sm" pending="Confirmando…">Confirmar y emitir recibo</SubmitButton>
                </form>
                <details className="claim-no">
                  <summary>No llegó</summary>
                  <form action={decideClaim} className="row">
                    <input type="hidden" name="claim_id" value={c.id} />
                    <input type="hidden" name="decision" value="reject" />
                    <input className="input" name="reason" required minLength={3} maxLength={300} placeholder="Ej. No vemos el Yappy; revisa el número" />
                    <SubmitButton className="btn btn-ghost btn-sm" pending="…">Rechazar aviso</SubmitButton>
                  </form>
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="kpis">
        <div className="kpi"><span>Pendiente de cobro</span><b className="num">{usd(sum(unpaid))}</b><small className="muted">{unpaid.length} moroso{unpaid.length === 1 ? "" : "s"}</small></div>
        <div className="kpi"><span>Suspendidos</span><b className="num">{owed(["suspended"]).length}</b></div>
        <div className="kpi"><span>Vencidos en gracia</span><b className="num">{owed(["late"]).length}</b></div>
        <div className="kpi"><span>Por vencer · 3 días</span><b className="num">{usd(sum(owed(["soon"])))}</b></div>
      </div>

      {ORDER.map((kind) => {
        const list = owed([kind]).sort((a, z) => (a.billing.charge?.due ?? "").localeCompare(z.billing.charge?.due ?? ""));
        if (!list.length) return null;
        return (
          <section className="panel" key={kind}>
            <div className="panel-head">
              <h2><span className={`pill bill-${kind}`}>{BILLING_LABEL[kind]}</span> {list.length}</h2>
              <span className="muted">{HINT[kind]}</span>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Negocio</th>
                    <th>Plan</th>
                    <th>Vence</th>
                    <th className="right">Monto</th>
                    <th>{kind === "late" ? "Se pausa" : kind === "suspended" ? "Pausado desde" : ""}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map(({ business: b, billing, plaques }) => {
                    const c = billing.charge;
                    const phone = b.billing_phone || b.manager_phone;
                    const text = `Hola, te escribe FiveTap. ${kind === "suspended" ? `Las placas de ${b.name} están pausadas por tu pago pendiente` : `Tu pago de ${b.name}`} de ${usd(c?.amount ?? 0)} ${c ? `(vence${c.due < today ? "ió" : ""} el ${human(c.due)})` : ""}. Puedes pagar por Yappy o transferencia aquí: ${SITE_URL}/pagar?n=${encodeURIComponent(b.name)} ¡Gracias! 🙏`;
                    return (
                      <tr key={b.id}>
                        <td><Link href={`/admin/b/${b.id}`}><b>{b.name}</b></Link></td>
                        <td className="muted">{planLabel(b, c, plaques, plans)}</td>
                        <td>{c ? `${human(c.due)}${billing.daysLate > 0 ? ` · ${billing.daysLate} d de atraso` : ""}` : "—"}</td>
                        <td className="right num"><b>{c ? usd(c.amount) : "—"}</b></td>
                        <td>{billing.suspendsOn && (kind === "late" || kind === "suspended") ? human(billing.suspendsOn) : ""}</td>
                        <td>
                          <div className="row" style={{ justifyContent: "flex-end" }}>
                            {phone && kind !== "ok" && <a className="btn btn-ghost btn-sm" href={`https://wa.me/${phone}?text=${encodeURIComponent(text)}`}>WhatsApp</a>}
                            {b.mode === "full" && <Link className="btn btn-ghost btn-sm" href={`/admin/b/${b.id}#aviso`}>Avisar en su app</Link>}
                            {(kind === "late" || kind === "suspended") && (
                              <form action={extendGrace}>
                                <input type="hidden" name="business_id" value={b.id} />
                                <input type="hidden" name="days" value="7" />
                                <input type="hidden" name="back" value="/admin/cobros" />
                                <SubmitButton className="btn btn-ghost btn-sm" pending="Guardando…">Dar 7 días más</SubmitButton>
                              </form>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
      {!rows.some((r) => r.billing.charge) && <div className="panel"><div className="empty"><p>Todavía no hay clientes con plan. Aquí verás quién está al día, por vencer, vencido o suspendido.</p></div></div>}
    </main>
  );
}
