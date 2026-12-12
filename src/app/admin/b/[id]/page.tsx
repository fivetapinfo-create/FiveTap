import { Phone } from "@/components/Icons";
import Link from "next/link";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { BusinessLogo } from "@/components/BusinessLogo";
import { ClubPanel } from "@/components/ClubPanel";
import { CopyButton } from "@/components/CopyButton";
import { LinksHub } from "@/components/LinksHub";
import { NoticeComposer } from "@/components/NoticeComposer";
import { noticeTemplates, noticesFor } from "@/lib/notices";
import { sendNoticeAction } from "./avisos";
import { setPaymentHold } from "./pausa";
import { linkGroups } from "@/lib/links";
import { MessageActions } from "@/components/MessageActions";
import { SubmitButton } from "@/components/SubmitButton";
import { BILLING_LABEL, addDays, billingState, human, planLabel, todayPanama } from "@/lib/agenda";
import { businessDetail, contactsFor, markRead, reportData, reviewSnapshots } from "@/lib/data";
import { placesReady } from "@/lib/places";
import { PIECE_LABEL, nextStep, pieceState } from "@/lib/pieces";
import { accessCodes } from "@/lib/access";
import { countSubscriptions } from "@/lib/push";
import { getPlans, planOf } from "@/lib/plans";
import { agreementsFor } from "@/lib/agreements-db";
import { longDay, money2 } from "@/lib/agreement";
import { KIND_LABEL, METHOD_LABEL, customMethods, methodName, receiptsForBusiness } from "@/lib/receipts";
import { SITE_URL, pieceUrl } from "@/lib/site";
import { AvatarPicture } from "@/components/AvatarPicture";
import { adminAddWaiters, adminWaiterOp } from "./meseros";
import { clearTestData, deleteTestItem } from "./limpiar";
import { branchStats } from "@/lib/branch-stats";
import { adminSaveBranch } from "./sucursales";
import { BranchStats } from "@/components/BranchStats";
import { verticalByKey } from "@/lib/verticals";
import { branchesFor, staffFor } from "@/lib/staff";
import { moduleOn } from "@/lib/orders";
import { db } from "@/lib/supabase";
import { ticketsFor } from "@/lib/support";
import { guidesFor } from "@/lib/training";
import { setTagStatus } from "../../actions";
import { addSnapshot, addTags, countFromGoogle, renewAccessCode, emitReceipt, extendGrace, resetOwnerLink, deleteBusiness, recordPayment, resendReceipt, sendReceiptWhatsApp, setStaff, voidPayment, removeContact, removeSnapshot, renameTag, setTagActive, testOwnerPush, updateBusiness } from "../../actions";
import { EssentialFields, OptionFields } from "../../BusinessFields";
import { Report } from "./Report";
import { Permisos } from "./Permisos";
import { BusinessOptions } from "../../BusinessOptions";
import { TeamRanking } from "@/components/TeamRanking";
import { teamPeriod, teamRanking } from "@/lib/team";
import { Flash } from "../../Flash";
import { STATUS_LABEL, dateTime, pct, usd } from "../../format";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string; r?: string; equipo?: string; p?: string }> };


export default async function BusinessPage({ params, searchParams }: Props) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  // All queries start together: one round trip for the whole page.
  const detail = businessDetail(id);
  const [d, report, contacts, snapshots, phonesOwner, phonesManager, receipts, methods, plans, agreements] = await Promise.all([
    detail,
    reportData(id, detail.then((x) => x?.tags ?? [])),
    contactsFor(id),
    reviewSnapshots(id),
    countSubscriptions({ role: "owner", businessId: id }),
    countSubscriptions({ role: "manager", businessId: id }),
    receiptsForBusiness(id),
    customMethods(),
    getPlans(),
    agreementsFor(id),
  ]);
  if (!d) notFound();
  const { business: b, tags, stats, tagStats, feedback, payments } = d;
  const periods = report.periods;
  const ownerLink = `${SITE_URL}/mi/${b.owner_token}`;
  const [codes, training, tickets] = await Promise.all([
    accessCodes(b),
    db().from("training_progress").select("guide, role").eq("business_id", b.id).then((r) => (r.data ?? []) as { guide: string; role: string }[]),
    ticketsFor(b.id),
  ]);
  const guides = guidesFor({ orders: moduleOn(b, "orders"), reservations: moduleOn(b, "reservations") });
  const readBy = (role: string) => guides.filter((g) => training.some((t) => t.role === role && t.guide === g.key)).length;
  const v = verticalByKey(b.kind);
  const firstActive = tags.find((t) => t.active);
  const preview = firstActive ? `/t/${firstActive.code}?preview=1` : null;
  const payLink = `${SITE_URL}/pagar?n=${encodeURIComponent(b.name)}`;
  const access = (name: string | null, rol: "dueno" | "gerente") =>
    `Hola${name ? ` ${name.split(" ")[0]}` : ""}. Este es tu acceso privado a FiveTap de *${b.name}*:\n${ownerLink}?instalar=1&rol=${rol}\n\nAhí ves en tiempo real cuántos clientes tocan tus placas y van a dejarte reseña en Google, tus mensajes privados y tu club.\n\n Para tenerlo como app: ábrelo en Safari (iPhone) o Chrome (Android) y sigue los 3 pasos que salen arriba. Al final toca “Activar avisos”.\n\n Es privado: la primera vez te pide tu código de acceso, que te envío en el siguiente mensaje. Sin el código nadie más puede entrar. — FiveTap`;
  const codeText = (name: string | null, rol: "dueno" | "gerente") =>
    `${name ? `${name.split(" ")[0]}, este` : "Este"} es tu código de acceso a FiveTap Business de *${b.name}* (${rol === "dueno" ? "dueño/a" : "gerente"}):\n\n*${rol === "dueno" ? codes.owner : codes.manager}*\n\nNo lo compartas: es solo para ti. — FiveTap`;
  const accessFor = [
    b.billing_phone && { who: b.billing_name ? b.billing_name.split(" ")[0]! : "quien paga", phone: b.billing_phone, name: b.billing_name, rol: "dueno" as const },
    b.manager_phone && { who: b.manager_name ? b.manager_name.split(" ")[0]! : "el gerente", phone: b.manager_phone, name: b.manager_name, rol: b.billing_phone ? ("gerente" as const) : ("dueno" as const) },
  ]
    .filter((x): x is { who: string; phone: string; name: string | null; rol: "dueno" | "gerente" } => Boolean(x))
    .filter((x, i, all) => all.findIndex((y) => y.phone === x.phone) === i)
    .map((x) => ({ ...x, href: `https://wa.me/${x.phone}?text=${encodeURIComponent(access(x.name, x.rol))}`, codeHref: `https://wa.me/${x.phone}?text=${encodeURIComponent(codeText(x.name, x.rol))}` }));
  const isNew = sp.ok === "creado" || !stats?.scans_30d;
  const billing = billingState(b, payments);
  const sentNotices = await noticesFor(b.id, { limit: 8 });
  const plan = planLabel(b, billing.charge, tags.filter((t) => t.active).length, plans);
  const currentPlan = planOf(b, plans);
  // Older plaques have no kind: a waiter-like name means a waiter card.
  const isWaiter = (t: { kind?: string; label: string }) => t.kind === "waiter" || (!t.kind && /meser|camarer|tarjeta/i.test(t.label));
  const tables = tags.filter((t) => !isWaiter(t));
  const waiters = tags.filter(isWaiter);
  const crew = await staffFor(b.id);
  const staffName = new Map(crew.map((s) => [s.id, s]));
  const [branches, bStats] = await Promise.all([branchesFor(b.id), branchStats(b.id)]);
  // Test data the founder can clear: latest ratings and how many taps are recorded.
  const [testRatings, tapCount] = await Promise.all([
    db().from("service_ratings").select("id, rating, comment, created_at, staff_id").eq("business_id", b.id).order("created_at", { ascending: false }).limit(30).then((r) => (r.data ?? []) as { id: string; rating: number; comment: string | null; created_at: string; staff_id: string | null }[]),
    db().from("events").select("id", { count: "exact", head: true }).eq("business_id", b.id).then((r) => r.count ?? 0),
  ]);
  const period = teamPeriod(sp.equipo);
  const team = await teamRanking(tags, period);
  const receiptByPayment = new Map(receipts.filter((r) => r.payment_id).map((r) => [r.payment_id!, r]));
  const receiptEmail = b.billing_email || b.manager_email;
  if (feedback.some((f) => !f.read_at)) after(() => markRead({ businessId: b.id }));

  return (
    <main className="container admin-main">
      <div>
        <Link className="crumb" href="/admin">← Negocios</Link>
        <div className="admin-head" style={{ marginTop: 8 }}>
          <div className="biz">
            <BusinessLogo name={b.name} logoUrl={b.logo_url} color={b.brand_color} className="biz-logo" />
            <div>
              <h1>{b.name}</h1>
              <p>
                {v.label} · <span className={`pill ${b.status}`}>{STATUS_LABEL[b.status]}</span>
                {(billing.kind === "soon" || billing.kind === "late" || billing.kind === "suspended" || billing.kind === "trial" || billing.kind === "ended") && <> <span className={`pill bill-${billing.kind}`}>{BILLING_LABEL[billing.kind]}</span></>}
                {b.status === "trial" && b.trial_ends_at ? ` hasta ${b.trial_ends_at}` : ""}
              </p>
            </div>
          </div>
          <div className="row">
            {preview && <a className="btn btn-ghost btn-sm" href={preview} target="_blank" rel="noreferrer">Ver página del cliente</a>}
            <a className="btn btn-dark btn-sm" href="#pagos">Registrar pago</a>
            <BusinessOptions
              id={b.id}
              name={b.name}
              delivered={tags.filter((t) => t.status === "delivered").length}
              counts={{ pieces: tags.length, contacts: contacts.length, payments: payments.length, receipts: receipts.length }}
              action={deleteBusiness}
            />
          </div>
        </div>
      </div>

      {/* Unpaid charge: pause right now (instead of waiting for the grace days), reactivates on payment. */}
      {(b.payment_hold || (billing.charge && billing.charge.due <= todayPanama() && b.status !== "canceled" && b.status !== "paused")) && (
        <section className="panel" id="cobro">
          <div className="panel-head">
            <h2>Pago pendiente · {usd(Number(billing.charge?.amount ?? b.monthly_fee))}</h2>
            <span className={`pill bill-${billing.kind}`}>{b.payment_hold ? "Pausado por falta de pago" : BILLING_LABEL[billing.kind]}</span>
          </div>
          {sp.ok === "pausa" && <p className="alert alert-ok" style={{ margin: "0 16px" }}>Listo: sus placas y su app quedaron pausadas. Al registrar su pago se reactivan solas.</p>}
          {sp.ok === "sin-pausa" && <p className="alert alert-ok" style={{ margin: "0 16px" }}>Pausa quitada: sus placas y su app funcionan otra vez.</p>}
          <div className="msg">
            {b.payment_hold ? (
              <>
                <p>Sus placas y su app <b>están pausadas</b> por el pago del {billing.charge ? human(billing.charge.due) : "mes"}. Cuando pague, toca <a className="link-u" href="#pagos">Registrar pago</a> y <b>se reactivan solas</b> en ese momento.</p>
                <form action={setPaymentHold}>
                  <input type="hidden" name="business_id" value={b.id} />
                  <input type="hidden" name="on" value="0" />
                  <button className="btn btn-ghost btn-sm" type="submit">Quitar la pausa sin registrar pago</button>
                </form>
              </>
            ) : (
              <>
                <p>Venció el {billing.charge ? human(billing.charge.due) : ""}. {billing.suspendsOn ? <>Si no paga, se pausa solo el <b>{human(billing.suspendsOn)}</b> (días de gracia de tus términos).</> : null} Si prefieres pausarlo ya, sus placas y su app se cierran ahora y <b>se reactivan solas al registrar su pago</b>.</p>
                <form action={setPaymentHold} className="row" style={{ flexWrap: "wrap", gap: 8 }}>
                  <input type="hidden" name="business_id" value={b.id} />
                  <input type="hidden" name="on" value="1" />
                  <label className="check"><input type="checkbox" name="confirm" value="1" /> <span>Sí, pausar {b.name} ahora por falta de pago</span></label>
                  <button className="btn btn-danger btn-sm" type="submit">Pausar ya</button>
                </form>
              </>
            )}
          </div>
        </section>
      )}

      {/* Notices to the business's app: payment reminders with its own name and amount, or a free message. */}
      <section className="panel" id="aviso">
        <div className="panel-head">
          <h2>Enviar aviso a su app</h2>
          <span className="muted">Le llega a Fivetap Business y como notificación al celular del dueño</span>
        </div>
        {sp.ok === "aviso" && <p className="alert alert-ok" style={{ margin: "0 16px" }}>Aviso enviado a su app.{Number(sp.p ?? 0) > 0 ? ` También llegó como notificación a ${sp.p} ${Number(sp.p) === 1 ? "celular" : "celulares"}.` : " No tiene notificaciones activas en su celular: lo verá al abrir la app."}</p>}
        <NoticeComposer businessId={b.id} templates={noticeTemplates(b, billing)} action={sendNoticeAction} />
        {sentNotices.length > 0 && (
          <details className="msg">
            <summary>Últimos avisos enviados ({sentNotices.length})</summary>
            <ul style={{ margin: "8px 0 0", paddingLeft: 18, display: "grid", gap: 4, fontSize: 14 }}>
              {sentNotices.map((n) => <li key={n.id}>{dateTime(n.created_at)} · <b>{n.title}</b>{n.read_at ? " · visto ✓" : " · sin ver"}</li>)}
            </ul>
          </details>
        )}
      </section>

      {/* Links hub: every link of this business in one place, with Copy · Share · Open, and quick creation. */}
      <section className="panel" id="enlaces">
        <div className="panel-head">
          <h2>Enlaces</h2>
          <span className="muted">Mesas, meseros, reseñas y la app</span>
        </div>
        <div className="lk-quick">
          <form action={addTags}>
            <input type="hidden" name="business_id" value={b.id} />
            <input type="hidden" name="count" value="1" />
            <input type="hidden" name="kind" value="table" />
            <input className="input" name="label" placeholder={`${v.spot} (nombre)`} aria-label="Nombre de la mesa" maxLength={30} />
            <button className="btn btn-dark btn-sm" type="submit">+ Mesa</button>
          </form>
          {b.mode === "full" && <a className="btn btn-ghost btn-sm" href="#meseros-panel">+ Mesero</a>}
        </div>
        <LinksHub groups={linkGroups(b, tags, { ownerApp: true, isWaiter })} />
      </section>

      {/* What the plaques open, in one place: easy to find. */}
      <section className="panel biz-setup">
        <div className="panel-head"><h2>Configurar lo que abren las placas</h2></div>
        <div className="biz-setup-grid">
          <Link href={`/admin/b/${b.id}/experiencia#perfil`}><b>Página de la mesa</b><small>Portada, frase, menú, Wi-Fi</small></Link>
          <Link href={`/admin/b/${b.id}/experiencia#redes`}><b>Redes sociales</b><small>Instagram, TikTok, Facebook, WhatsApp, web</small></Link>
          <Link href={`/admin/b/${b.id}/experiencia#fondo`}><b>Fondo con foto del local</b><small>Detrás de la página de la mesa</small></Link>
          <Link href={`/admin/b/${b.id}/experiencia#escenario`}><b>Escenario del mesero</b><small>El local en low-poly detrás del avatar</small></Link>
          <a href="#meseros-panel"><b>Meseros y tarjetas</b><small>Crear meseros con avatar y su enlace</small></a>
        </div>
        <p className="muted biz-setup-note">Enlaces para grabar en el chip: las <b>placas de mesa</b> usan <span className="code">/t/código</span> (el local) y las <b>tarjetas de mesero</b> usan <span className="code">/m/código</span> (el servicio de esa persona). Los encuentras en Placas.</p>
      </section>

      {/* Branches: one business, several locations, each with its own Google listing and pieces. */}
      <details className="panel more" id="sucursales-admin" open={branches.length > 0 || sp.ok === "sucursal"}>
        <summary><span>Sucursales</span><small className="muted">{branches.length ? `${branches.filter((x) => x.active).length} activas de ${branches.length}` : "Para cadenas: una cuenta, varias ubicaciones"}</small></summary>
        <div className="br-list">
          {branches.map((x) => (
            <div key={x.id} className={`br-item${x.active ? "" : " off"}`}>
              <form action={adminSaveBranch} className="br-form">
                <input type="hidden" name="business_id" value={b.id} /><input type="hidden" name="id" value={x.id} />
                <input className="input" name="name" defaultValue={x.name} required maxLength={60} aria-label="Nombre de la sucursal" />
                <input className="input" name="address" defaultValue={x.address ?? ""} placeholder="Dirección" maxLength={160} aria-label="Dirección" />
                <input className="input" name="review" defaultValue={x.google_review_url ?? ""} placeholder="Enlace de reseñas de Google de esta sucursal" aria-label="Google" />
                <button className="btn btn-ghost btn-sm" type="submit">Guardar</button>
              </form>
              <form action={adminSaveBranch}>
                <input type="hidden" name="business_id" value={b.id} /><input type="hidden" name="id" value={x.id} /><input type="hidden" name="op" value="toggle" /><input type="hidden" name="active" value={x.active ? "0" : "1"} />
                <button className={`btn btn-sm ${x.active ? "btn-ghost" : "btn-dark"}`} type="submit">{x.active ? "Desactivar sucursal" : "Activar sucursal"}</button>
              </form>
              {!x.active && <small className="muted">Desactivada: sus placas y tarjetas no abren; las demás sucursales siguen igual.</small>}
            </div>
          ))}
          <form action={adminSaveBranch} className="br-form br-new">
            <input type="hidden" name="business_id" value={b.id} />
            <input className="input" name="name" required maxLength={60} placeholder="Nueva sucursal (ej. Costa del Este)" aria-label="Nueva sucursal" />
            <input className="input" name="address" placeholder="Dirección" maxLength={160} aria-label="Dirección" />
            <input className="input" name="review" placeholder="Enlace de reseñas de Google (opcional)" aria-label="Google" />
            <button className="btn btn-dark btn-sm" type="submit">Agregar sucursal</button>
          </form>
          <small className="muted">Después asigna placas y meseros a cada sucursal: al agregar piezas elige su sucursal, y cada placa usa el enlace de Google de su sucursal.</small>
        </div>
      </details>

      {branches.length > 0 && <BranchStats rows={bStats.rows} total={bStats.total} />}

      {/* Waiters: their cards (links for the chips), who has each one, and their status, all in one place. */}
      {b.mode === "full" ? (
        <section className="panel" id="meseros-panel">
          <div className="panel-head">
            <h2>Meseros y sus tarjetas</h2>
            <span className="muted">{crew.length} {crew.length === 1 ? "mesero" : "meseros"} · {waiters.filter((t) => !t.staff_id && t.active).length} tarjetas libres</span>
          </div>
          {/* 1. Create: a name and man or woman. The avatar (logo on shirt and apron) and its link come out on their own. */}
          <form action={adminAddWaiters} className="mz-new">
            <input type="hidden" name="business_id" value={b.id} />
            <label className="field mz-new-name"><span>Nuevo mesero</span><input className="input" name="name" required maxLength={50} placeholder="Nombre (ej. Carlos)" autoComplete="off" /></label>
            <div className="chips-pick mz-sex" role="radiogroup" aria-label="Hombre o mujer">
              <label className="pick"><input type="radio" name="body" value="m" defaultChecked /> Hombre</label>
              <label className="pick"><input type="radio" name="body" value="f" /> Mujer</label>
            </div>
            {branches.length > 0 && (
              <select className="select" name="branch_id" defaultValue="" aria-label="Sucursal">
                <option value="">Todas / sin sucursal</option>
                {branches.map((br) => <option key={br.id} value={br.id}>{br.name}</option>)}
              </select>
            )}
            <button className="btn btn-dark" type="submit">Crear mesero</button>
            <small className="muted mz-new-note">Sale con su avatar y el logo del local en la camisa y el delantal, y con su enlace listo para grabar en el chip.</small>
          </form>
          <details className="mz-many">
            <summary>Agregar varios a la vez</summary>
            <form action={adminAddWaiters} className="mz-add">
              <input type="hidden" name="business_id" value={b.id} />
              <label className="field"><span>Hombres (uno por línea)</span><textarea className="textarea" name="names_m" rows={3} placeholder={"Carlos\nLuis"} /></label>
              <label className="field"><span>Mujeres (una por línea)</span><textarea className="textarea" name="names_f" rows={3} placeholder={"Ana\nSofía"} /></label>
              {branches.length > 0 && (
                <label className="field"><span>Sucursal</span>
                  <select className="select" name="branch_id" defaultValue="">
                    <option value="">Todas / sin sucursal</option>
                    {branches.map((br) => <option key={br.id} value={br.id}>{br.name}</option>)}
                  </select>
                </label>
              )}
              <button className="btn btn-dark" type="submit">Agregar todos</button>
            </form>
          </details>

          {/* 2. One card per waiter: avatar, its chip link, and the two looks buttons. The rest under "Más opciones". */}
          {crew.length > 0 && (
            <ul className="mz-list">
              {crew.map((s) => {
                const card = waiters.find((t) => t.staff_id === s.id);
                const status = !s.active ? "Desactivado" : !s.approved ? "Pendiente de aprobar" : card && card.active ? "Publicado" : "Sin tarjeta activa";
                const url = card ? pieceUrl(card.code, "waiter") : null;
                const hid = (op: string) => (<><input type="hidden" name="business_id" value={b.id} /><input type="hidden" name="id" value={s.id} /><input type="hidden" name="op" value={op} /></>);
                return (
                  <li key={s.id} id={`mz-${s.id}`} className="mz-item">
                    <div className="mz-pic"><AvatarPicture config={s.avatar} logoUrl={b.logo_url} alt={`Avatar de ${s.name}`} /></div>
                    <div className="mz-info">
                      <div className="mz-top">
                        <b>{s.name}{s.is_demo ? " · demo" : ""}</b>
                        <em className={`chip ${status === "Publicado" ? "ok" : status === "Pendiente de aprobar" ? "warn" : "off"}`}>{status}</em>
                      </div>
                      <small className="muted">{s.avatar.body === "f" ? "Mujer" : "Hombre"}{card ? ` · ${card.label}` : " · sin tarjeta"}{s.branch_id ? ` · ${branches.find((br) => br.id === s.branch_id)?.name ?? ""}` : ""}</small>
                      {url ? (
                        <div className="mz-chip-link">
                          <span className="muted">Enlace para el chip NFC</span>
                          <span className="code mz-url">{url}</span>
                          <div className="mz-actions">
                            <CopyButton value={url} label="Copiar enlace" />
                            {card?.active && s.active && s.approved && <a className="btn btn-ghost btn-sm" href={url} target="_blank" rel="noreferrer">Ver como cliente</a>}
                          </div>
                        </div>
                      ) : (
                        <form action={adminWaiterOp} className="mz-chip-link">
                          {hid("newcard")}
                          <span className="muted">Aún no tiene tarjeta ni enlace para el chip.</span>
                          <button className="btn btn-dark btn-sm" type="submit" style={{ width: "fit-content" }}>Darle su tarjeta</button>
                        </form>
                      )}
                      <div className="mz-actions">
                        <form action={adminWaiterOp}>{hid("regenerate")}<button className="btn btn-ghost btn-sm" type="submit">Otro look</button></form>
                        <form action={adminWaiterOp}>{hid("body")}<input type="hidden" name="body" value={s.avatar.body === "f" ? "m" : "f"} /><button className="btn btn-ghost btn-sm" type="submit">Cambiar a {s.avatar.body === "f" ? "hombre" : "mujer"}</button></form>
                        {!s.approved && <form action={adminWaiterOp}>{hid("approve")}<button className="btn btn-dark btn-sm" type="submit">Aprobar</button></form>}
                      </div>
                      <details className="mz-more">
                        <summary>Más opciones</summary>
                        <form action={adminWaiterOp} className="mz-card-pick">
                          {hid("rename")}
                          <input className="input" name="name" defaultValue={s.name} maxLength={50} aria-label={`Nombre de ${s.name}`} />
                          <button className="btn btn-ghost btn-sm" type="submit">Guardar nombre</button>
                        </form>
                        <form action={adminWaiterOp} className="mz-card-pick">
                          {hid("card")}
                          <select className="select" name="tag" defaultValue={card?.id ?? ""} aria-label={`Tarjeta de ${s.name}`}>
                            <option value="">Sin tarjeta</option>
                            {waiters.filter((t) => !t.staff_id || t.staff_id === s.id).map((t) => <option key={t.id} value={t.id}>{t.label}{t.active ? "" : " (apagada)"}</option>)}
                          </select>
                          <button className="btn btn-ghost btn-sm" type="submit">Cambiar tarjeta</button>
                        </form>
                        {branches.length > 0 && (
                          <form action={adminWaiterOp} className="mz-card-pick">
                            {hid("branch")}
                            <select className="select" name="branch_id" defaultValue={s.branch_id ?? ""} aria-label={`Sucursal de ${s.name}`}>
                              <option value="">Todas las sucursales</option>
                              {branches.map((br) => <option key={br.id} value={br.id}>{br.name}</option>)}
                            </select>
                            <button className="btn btn-ghost btn-sm" type="submit">Cambiar sucursal</button>
                          </form>
                        )}
                        <form action={adminWaiterOp}>{hid(s.active ? "deactivate" : "activate")}<button className="btn btn-ghost btn-sm" type="submit">{s.active ? "Desactivar" : "Activar"}</button></form>
                        <details className="mz-del">
                          <summary>Eliminar</summary>
                          <form action={adminWaiterOp}>{hid("delete")}<label className="check"><input type="checkbox" name="confirm" value="1" /> <span>Sí, eliminar a {s.name}. Su tarjeta queda libre y su historial se guarda.</span></label><button className="btn btn-danger btn-sm" type="submit">Eliminar mesero</button></form>
                        </details>
                      </details>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {/* 3. Cards nobody carries yet: their links, to record chips in advance. */}
          {waiters.some((t) => !t.staff_id) && (
            <details className="mz-free">
              <summary>Tarjetas libres ({waiters.filter((t) => !t.staff_id).length})</summary>
              <ul>
                {waiters.filter((t) => !t.staff_id).map((t) => (
                  <li key={t.id}>
                    <b>{t.label}</b>{!t.active && <small className="muted"> · apagada</small>}
                    <span className="code mz-url">{pieceUrl(t.code, "waiter")}</span>
                    <CopyButton value={pieceUrl(t.code, "waiter")} label="Copiar" />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      ) : null}

      {/* Every section of the venue, one tap away; stays at the top while scrolling. */}
      <nav className="biz-tabs" aria-label="Secciones del negocio">
        <Link href={`/admin/b/${b.id}/experiencia`} className="biz-tab-strong">Experiencia NFC →</Link>
        <a href="#mensajes">Mensajes{feedback.some((f) => !f.read_at) ? " •" : ""}</a>
        <a href="#pagos">Pagos</a>
        <a href="#resenas">Reseñas</a>
        <a href="#permisos">Permisos</a>
        <a href="#aviso">Aviso</a>
        <a href="#enlaces">Enlaces</a>
        <a href="#meseros-panel">Meseros</a>
        <a href="#app">Accesos</a>
        {waiters.length > 0 && <a href="#equipo">Equipo</a>}
        <a href="#placas">Placas</a>
        <a href="#contrato">Contrato</a>
        <a href="#club">Club</a>
        <a href="#prueba">Prueba</a>
        <a href="#datos">Datos</a>
      </nav>

      <Flash ok={sp.ok} error={sp.error} />

      {b.cancel_requested_at && b.status !== "canceled" && (
        <p className="alert alert-warn" role="status">
          <b>Pidió cancelar desde su app</b> el {dateTime(b.cancel_requested_at)}
          {b.cancel_reason ? ` · Motivo: “${b.cancel_reason}”` : ""}. Cuando retires las placas, cámbialo a <b>Cancelado</b> en Editar datos.
        </p>
      )}

      {(billing.kind === "trial" || billing.kind === "ended") && billing.suspendsOn && (
        <p className={`alert ${billing.kind === "ended" ? "alert-error" : "alert-warn"}`} role="status">
          <b>{billing.kind === "ended" ? "Terminó su FiveTap Test" : "FiveTap Test · válido 30 días"}</b>
          {" "}· {billing.kind === "ended" ? `Sus placas están pausadas desde el ${human(billing.suspendsOn)}.` : `Último día: ${human(addDays(billing.suspendsOn, -1))}. Al día siguiente se pausa sola.`}
          {" "}Cuando elija su plan, cámbialo en <b>Editar datos → Plan</b> y registra su primer pago descontando <b>lo que pagó por el Test</b> ($40 por placa, $30 por tarjeta).
        </p>
      )}

      {(billing.kind === "late" || billing.kind === "suspended") && billing.charge && (
        <div className={`alert ${billing.kind === "suspended" ? "alert-error" : "alert-warn"}`} role="status">
          <p>
            <b>{billing.kind === "suspended" ? "Suspendido por falta de pago" : `Pago atrasado ${billing.daysLate} ${billing.daysLate === 1 ? "día" : "días"}`}</b>
            {" "}· {plan} · {usd(billing.charge.amount)} vencido el {human(billing.charge.due)}.{" "}
            {billing.kind === "suspended"
              ? `Placas y app pausadas desde el ${human(billing.suspendsOn!)}. Al registrar el pago se reactivan solas y se le avisa al dueño.`
              : `Si no registras el pago, se pausa el ${human(billing.suspendsOn!)}.`}
          </p>
          <form action={extendGrace} className="row" style={{ marginTop: 8 }}>
            <input type="hidden" name="business_id" value={b.id} />
            <input type="hidden" name="days" value="7" />
            <a className="btn btn-dark btn-sm" href="#pagos">Registrar pago</a>
            <SubmitButton className="btn btn-ghost btn-sm" pending="Guardando…">Dar 7 días más</SubmitButton>
          </form>
        </div>
      )}

      {isNew && (
        <section className="panel">
          <div className="panel-head"><h2>Siguientes pasos</h2></div>
          <div className="next-steps">
            <div>
              <b>1. Graba las placas NFC</b>
              <p>Con la app gratis NFC Tools: Escribir → URL → pega el enlace de cada placa (abajo) y acerca la placa.</p>
              <a className="btn btn-dark btn-sm" style={{ width: "fit-content" }} href="#placas">Ver enlaces</a>
            </div>
            <div>
              <b>2. Pruébalo</b>
              <p>Abre la página como la verá el cliente. No cuenta en las estadísticas.</p>
              {preview && <a className="btn btn-ghost btn-sm" style={{ width: "fit-content" }} href={preview} target="_blank" rel="noreferrer">Abrir página</a>}
            </div>
            <div>
              <b>3. Instala la app del dueño</b>
              <p>FiveTap Business en su celular: el dueño escanea el código desde tu pantalla.</p>
              <a className="btn btn-ghost btn-sm" style={{ width: "fit-content" }} href="#app">App del dueño</a>
            </div>
          </div>
        </section>
      )}

      <div className="kpis">
        <div className="kpi"><span>Toques · 30 días</span><b className="num">{stats?.scans_30d ?? 0}</b></div>
        <div className="kpi"><span>Fueron a Google</span><b className="num">{stats?.reviews_30d ?? 0}</b></div>
        <div className="kpi"><span>Conversión</span><b className="num">{pct(stats?.reviews_30d, stats?.scans_30d)}</b></div>
        <div className="kpi"><span>Mensajes privados</span><b className="num">{stats?.feedback_30d ?? 0}</b></div>
      </div>

      <section className="panel" id="mensajes">
        <div className="panel-head">
          <h2>Mensajes privados</h2>
        </div>
        {feedback.length === 0 ? (
          <div className="empty"><p>Sin mensajes todavía.</p></div>
        ) : (
          feedback.map((f) => (
            <div key={f.id} className={`msg${f.read_at ? "" : " unread"}`}>
              <div className="msg-meta">
                <b style={{ color: "var(--ink)" }}>{f.name || "Sin nombre"}</b>
                {f.rating ? <span className="msg-stars" aria-label={`${f.rating} de 5 estrellas`}>{"★".repeat(f.rating)}<i>{"★".repeat(5 - f.rating)}</i></span> : null}
                <span>{tags.find((t) => t.id === f.tag_id)?.label ?? "—"}</span>
                <span>{dateTime(f.created_at)}</span>
                <span>{f.notified_via.includes("email") ? "Enviado por email" : "Solo en el panel"}</span>
                <span className={`msg-state ${f.resolved_at ? "done" : f.read_at ? "seen" : "new"}`}>{f.resolved_at ? "Resuelto por el local" : f.read_at ? "Visto" : "Nuevo"}</span>
              </div>
              <p>{f.message}</p>
              <MessageActions
                business={b.name}
                spot={tags.find((t) => t.id === f.tag_id)?.label ?? null}
                guestName={f.name}
                guestPhone={f.phone}
                message={f.message}
                managerPhone={b.manager_phone}
              />
            </div>
          ))
        )}
      </section>

      <section className="panel" id="pagos">
        <div className="panel-head">
          <h2>Pagos y comprobantes</h2>
          <CopyButton value={payLink} label="Copiar link de pago" />
        </div>
        {sp.r && sp.ok?.startsWith("comprobante") && (() => {
          const r = receipts.find((x) => x.number === sp.r);
          return r ? (
            <div className="msg">
              <p>Comprobante <b>{r.number}</b> emitido · {usd(Number(r.amount).toFixed(2))} · {r.method}</p>
              <div className="row">
                <a className="btn btn-ghost btn-sm" href={`/recibo/${r.token}`} target="_blank" rel="noreferrer">Ver comprobante</a>
                <a className="btn btn-ghost btn-sm" href={`/recibo/${r.token}/pdf?dl=1`}>Descargar PDF</a>
                {(b.billing_phone || b.manager_phone) && (
                  <form action={sendReceiptWhatsApp}>
                    <input type="hidden" name="receipt_id" value={r.id} />
                    <input type="hidden" name="back" value={`/admin/b/${b.id}#pagos`} />
                    <SubmitButton className="btn btn-ghost btn-sm" pending="Abriendo…">Enviar por WhatsApp</SubmitButton>
                  </form>
                )}
              </div>
            </div>
          ) : null;
        })()}
        <form action={recordPayment} className="form-section">
          <input type="hidden" name="business_id" value={b.id} />
          <input type="hidden" name="idempotency_key" value={crypto.randomUUID()} />
          <div className="grid-2">
            <label className="field">
              <span>Monto recibido (USD)</span>
              <input className="input" type="number" step="0.01" min={1} name="amount" defaultValue={billing.charge?.amount ?? b.monthly_fee} required />
            </label>
            <label className="field">
              <span>Concepto</span>
              <select className="select" name="kind" defaultValue={billing.charge?.kind === "annual" ? "annual" : "monthly"}>
                {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Método de pago</span>
              <select className="select" name="method" defaultValue="yappy">
                {(["yappy", "cash", "ach", "paypal", "card"] as const).map((k) => <option key={k} value={k}>{METHOD_LABEL[k]}</option>)}
                {methods.map((m) => <option key={m.id} value={`m:${m.label}`}>{m.label}</option>)}
                <option value="other">Otro (escríbelo abajo)</option>
              </select>
            </label>
            <label className="field">
              <span>Referencia (opcional)</span>
              <input className="input" name="reference" placeholder="Nº de transacción Yappy o transferencia" />
            </label>
            <label className="field">
              <span>Si elegiste Otro: ¿cuál?</span>
              <input className="input" name="method_other" maxLength={40} placeholder="Ej. Cheque" />
            </label>
          </div>
          <label className="check">
            <input type="checkbox" name="confirm" value="1" required />
            <span>Confirmo que el pago ya llegó y revisé el monto y el método.</span>
          </label>
          <label className="check">
            <input type="checkbox" name="send" value="1" defaultChecked />
            <span>
              Enviar el comprobante al dueño: {receiptEmail ? <>por correo a <b>{receiptEmail}</b> y </> : <>sin correo registrado, solo </>}a su app FiveTap Business.
            </span>
          </label>
          <SubmitButton className="btn btn-dark" pending="Registrando…">Registrar pago y emitir comprobante</SubmitButton>
        </form>
        {(payments.length > 0 || receipts.length > 0) && (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Fecha</th><th>Concepto</th><th>Método</th><th className="right">Monto</th><th>Comprobante</th><th /></tr>
              </thead>
              <tbody>
                {payments.map((p) => {
                  const r = receiptByPayment.get(p.id);
                  return (
                    <tr key={p.id}>
                      <td>{human(p.paid_at.slice(0, 10))}</td>
                      <td>{KIND_LABEL[p.kind]}</td>
                      <td>{methodName(p)}{p.reference ? <span className="muted"> · {p.reference}</span> : null}</td>
                      <td className="right num"><b>{usd(Number(p.amount).toFixed(2))}</b></td>
                      <td>{r ? <a href={`/recibo/${r.token}`} target="_blank" rel="noreferrer" style={{ textDecoration: "underline" }}>{r.number}</a> : <span className="muted">—</span>}</td>
                      <td>
                        <div className="row" style={{ justifyContent: "flex-end" }}>
                          {r ? (
                            <>
                              <a className="btn btn-ghost btn-sm" href={`/recibo/${r.token}/pdf?dl=1`}>PDF</a>
                              <form action={resendReceipt}>
                                <input type="hidden" name="receipt_id" value={r.id} />
                                <input type="hidden" name="back" value={`/admin/b/${b.id}#pagos`} />
                                <SubmitButton className="btn btn-ghost btn-sm" pending="Enviando…">Reenviar</SubmitButton>
                              </form>
                              {(b.billing_phone || b.manager_phone) && (
                                <form action={sendReceiptWhatsApp}>
                                  <input type="hidden" name="receipt_id" value={r.id} />
                                  <input type="hidden" name="back" value={`/admin/b/${b.id}#pagos`} />
                                  <SubmitButton className="btn btn-ghost btn-sm" pending="…">WhatsApp</SubmitButton>
                                </form>
                              )}
                            </>
                          ) : (
                            <form action={emitReceipt}>
                              <input type="hidden" name="business_id" value={b.id} />
                              <input type="hidden" name="payment_id" value={p.id} />
                              <SubmitButton className="btn btn-ghost btn-sm" pending="Emitiendo…">Emitir comprobante</SubmitButton>
                            </form>
                          )}
                          <details className="void-box">
                            <summary className="btn btn-ghost btn-sm">Anular</summary>
                            <form action={voidPayment} className="void-form">
                              <input type="hidden" name="business_id" value={b.id} />
                              <input type="hidden" name="payment_id" value={p.id} />
                              <input className="input" name="reason" required minLength={4} maxLength={200} placeholder="Motivo (ej. monto equivocado)" />
                              <SubmitButton className="btn btn-danger btn-sm" pending="Anulando…">Anular pago</SubmitButton>
                              <small className="muted">El comprobante queda marcado como anulado y el cambio se guarda en el historial.</small>
                            </form>
                          </details>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {receipts.filter((r) => r.status === "void").map((r) => (
                  <tr key={r.id} className="muted">
                    <td>{human(r.paid_on)}</td>
                    <td>{r.concept}</td>
                    <td>{r.method}</td>
                    <td className="right num"><s>{usd(Number(r.amount).toFixed(2))}</s></td>
                    <td><a href={`/recibo/${r.token}`} target="_blank" rel="noreferrer" style={{ textDecoration: "underline" }}>{r.number}</a></td>
                    <td className="right"><span className="pill canceled">Anulado</span> {r.void_reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" id="resenas">
        <div className="panel-head">
          <h2>Reseñas en Google · antes y después</h2>
        </div>
        <div className="msg">
          <p className="muted">
            {snapshots.length
              ? "El primer conteo es el de antes de FiveTap. Agrega uno nuevo cada fin de mes: el dueño lo ve en su app y sale en el reporte."
              : "Antes de instalar, mira en Google Maps cuántas reseñas y estrellas tiene el local y anótalo aquí. Es tu “antes” para mostrarle el crecimiento."}
          </p>
          {snapshots.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Fecha</th><th className="right">Reseñas</th><th className="right">Estrellas</th><th className="right">Cambio</th><th /></tr></thead>
                <tbody>
                  {snapshots.map((s, i) => (
                    <tr key={s.id}>
                      <td>{s.taken_on}{i === 0 && <span className="muted"> · antes de FiveTap</span>}{s.source === "google" && <span className="muted"> · leído de Google</span>}</td>
                      <td className="right num">{s.reviews}</td>
                      <td className="right num">{s.rating?.toFixed(1) ?? "—"}</td>
                      <td className="right num">{i === 0 ? "—" : `${s.reviews - snapshots[0]!.reviews >= 0 ? "+" : ""}${s.reviews - snapshots[0]!.reviews}`}</td>
                      <td className="right">
                        <form action={removeSnapshot}>
                          <input type="hidden" name="business_id" value={b.id} />
                          <input type="hidden" name="snapshot_id" value={s.id} />
                          <button className="btn btn-ghost btn-sm" type="submit" aria-label={`Borrar conteo del ${s.taken_on}`}>Borrar</button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {b.google_place_id && placesReady() ? (
            <form action={countFromGoogle} className="row">
              <input type="hidden" name="business_id" value={b.id} />
              <SubmitButton className="btn btn-dark btn-sm" pending="Leyendo Google…">Contar ahora desde Google</SubmitButton>
              <small className="muted">También se cuenta solo cada lunes.</small>
            </form>
          ) : (
            <small className="muted">
              {b.google_place_id
                ? "Para contarlas solas cada semana, falta configurar GOOGLE_PLACES_API_KEY. Mientras, anótalas aquí."
                : "Agrega el Place ID en Editar datos y FiveTap podrá contarlas solo cada semana. Mientras, anótalas aquí."}
            </small>
          )}
          <form action={addSnapshot} className="snapshot-form">
            <input type="hidden" name="business_id" value={b.id} />
            <label className="field">
              <span>Fecha</span>
              <input className="input" type="date" name="taken_on" defaultValue={new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10)} required />
            </label>
            <label className="field">
              <span>Reseñas</span>
              <input className="input" name="reviews" inputMode="numeric" placeholder="120" required />
            </label>
            <label className="field">
              <span>Estrellas</span>
              <input className="input" name="rating" inputMode="decimal" placeholder="4.5" />
            </label>
            <SubmitButton className="btn btn-dark btn-sm" pending="Guardando…">{snapshots.length ? "Agregar conteo" : "Guardar el “antes”"}</SubmitButton>
          </form>
        </div>
      </section>

      <Report business={b.name} periods={periods} snapshots={snapshots} />

      <Permisos b={b} />

      <section className="panel" id="app">
        <div className="panel-head">
          <h2>App del dueño</h2>
          <span className="muted">{phonesOwner + phonesManager ? `${phonesOwner} dueño · ${phonesManager} gerente con avisos` : "Ningún celular con avisos todavía"}</span>
        </div>
        <div className="msg">
          <p className="muted">Es su FiveTap: reseñas en tiempo real, el antes y después, sus placas, los mensajes privados, el club y su plan. Se instala como app y le llegan los avisos. Envíale el acceso y, el día de la instalación, actívalo con él en su celular.</p>
          <div className="row msg-actions">
            <Link className="btn btn-dark btn-sm" href={`/admin/b/${b.id}/instalar`}><Phone className="btn-ic" /> Instalar en persona (QR)</Link>
            {accessFor.map((a) => (
              <span key={a.phone} className="row" style={{ gap: 6 }}>
                <a className="btn btn-ghost btn-sm" href={a.href} target="_blank" rel="noopener noreferrer">1 · Enviar enlace a {a.who}</a>
                <a className="btn btn-ghost btn-sm" href={a.codeHref} target="_blank" rel="noopener noreferrer">2 · Enviar su código</a>
              </span>
            ))}
            <CopyButton value={ownerLink} label="Copiar enlace" />
            <a className="btn btn-ghost btn-sm" href={ownerLink} target="_blank" rel="noreferrer">Ver como el dueño</a>
            {phonesOwner + phonesManager > 0 && (
              <form action={testOwnerPush}>
                <input type="hidden" name="business_id" value={b.id} />
                <SubmitButton className="btn btn-ghost btn-sm" pending="Enviando…">Enviar notificación de prueba</SubmitButton>
              </form>
            )}
          </div>
          {!accessFor.length && <small className="muted">Agrega el WhatsApp del gerente o de quien paga (Editar datos) para enviarle el acceso con un toque.</small>}
          <div className="access-codes">
            <div>
              <small className="muted">Código del dueño/a</small>
              <b className="num">{codes.owner}</b>
              <form action={renewAccessCode}>
                <input type="hidden" name="business_id" value={b.id} />
                <input type="hidden" name="role" value="owner" />
                <SubmitButton className="btn btn-ghost btn-sm" pending="Cambiando…">Cambiar</SubmitButton>
              </form>
            </div>
            <div>
              <small className="muted">Código del gerente</small>
              <b className="num">{codes.manager}</b>
              <form action={renewAccessCode}>
                <input type="hidden" name="business_id" value={b.id} />
                <input type="hidden" name="role" value="manager" />
                <SubmitButton className="btn btn-ghost btn-sm" pending="Cambiando…">Cambiar</SubmitButton>
              </form>
            </div>
          </div>
          <small className="muted">FiveTap Business pide uno de estos códigos la primera vez en cada celular: el enlace solo no basta. El del gerente no ve pagos ni la suscripción. Si cambias un código, los celulares que lo usaban lo vuelven a pedir.</small>
          <form action={resetOwnerLink} className="row">
            <input type="hidden" name="business_id" value={b.id} />
            <SubmitButton className="btn btn-ghost btn-sm" pending="Cambiando…">Cambiar enlace privado</SubmitButton>
            <small className="muted">Si alguien que tenía acceso ya no trabaja ahí: el enlace viejo deja de funcionar y se borran los avisos de todos los celulares del local. Luego reenvía el acceso.</small>
          </form>
          <div className="row" style={{ gap: 16 }}>
            <span><small className="muted">Capacitación</small> <b className="num">Dueño {readBy("owner")}/{guides.length}</b> · <b className="num">Gerente {readBy("manager")}/{guides.length}</b> guías leídas</span>
            <span>
              <small className="muted">Soporte</small>{" "}
              {tickets.length === 0 ? <b>sin solicitudes</b> : <Link href={`/admin/soporte/${tickets[0]!.id}`}><b className="num">{tickets.filter((t) => t.status === "open").length} esperando · {tickets.length} en total</b> →</Link>}
            </span>
          </div>
        </div>
      </section>

      {team.length > 0 && <TeamRanking rows={team} period={period} base={`/admin/b/${b.id}`} edit={{ action: setStaff, hidden: { business_id: b.id }, cardLabel: true }} />}

      <section className="panel" id="placas">
        <div className="panel-head">
          <h2>Placas y tarjetas · {tables.length} de mesa · {waiters.length} de meseros <Link className="muted" href={`/admin/placas?b=${b.id}&estado=todas`} style={{ fontSize: 14, fontWeight: 500 }}>· Ver en inventario →</Link></h2>
          <form action={addTags} className="row">
            <input type="hidden" name="business_id" value={b.id} />
            <input className="input" name="count" type="number" min={1} max={80} defaultValue={1} style={{ width: 70, minHeight: 36, padding: "6px 10px" }} aria-label="Cantidad" />
            <select className="select" name="kind" defaultValue="table" style={{ minHeight: 36, padding: "6px 10px", width: "auto" }} aria-label="Tipo">
              <option value="table">Placas de mesa</option>
              <option value="waiter">Tarjetas de meseros</option>
            </select>
            <input className="input" name="label" placeholder={`${v.spot} / Mesero`} style={{ width: 120, minHeight: 36, padding: "6px 10px" }} aria-label="Nombre" />
            {branches.length > 0 && (
              <select className="select" name="branch_id" defaultValue="" style={{ minHeight: 36, padding: "6px 10px", width: "auto" }} aria-label="Sucursal">
                <option value="">Sin sucursal</option>
                {branches.map((br) => <option key={br.id} value={br.id}>{br.name}</option>)}
              </select>
            )}
            <SubmitButton className="btn btn-ghost btn-sm" pending="…">+ Agregar</SubmitButton>
          </form>
        </div>
        {currentPlan && (
          <div className="msg">
            <p className="muted">
              {currentPlan.flex_pieces
                ? `${currentPlan.name} incluye ${currentPlan.plaques} ${currentPlan.plaques === 1 ? "pieza" : "piezas"} a su elección (placas o tarjetas). Hoy tiene ${tables.length} placas y ${waiters.length} tarjetas.`
                : <>{currentPlan.name} incluye {currentPlan.plaques} placas de mesa, {currentPlan.cards} tarjetas de meseros y {currentPlan.lanyards} cordones.
              {tables.length !== currentPlan.plaques || waiters.length !== currentPlan.cards ? ` Hoy tiene ${tables.length} placas y ${waiters.length} tarjetas.` : " Ya tiene todo lo del plan."}</>}
            </p>
          </div>
        )}
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Placa</th>
                <th>Estado</th>
                <th>Enlace para grabar en el NFC</th>
                <th className="right">Toques</th>
                <th className="right">A Google</th>
                <th />
              </tr>
            </thead>
            {[{ title: "Placas de mesa", list: tables }, { title: "Tarjetas de meseros", list: waiters }].filter((g) => g.list.length).map((g) => (
            <tbody key={g.title}>
              <tr className="group-row"><th colSpan={6}>{g.title} · {g.list.length}</th></tr>
              {g.list.map((t) => {
                const ts = tagStats.get(t.id);
                return (
                  <tr key={t.id} style={t.active ? undefined : { opacity: 0.45 }}>
                    <td>
                      <form action={renameTag} className="rename">
                        <input type="hidden" name="business_id" value={b.id} />
                        <input type="hidden" name="tag_id" value={t.id} />
                        <input className="input" name="label" defaultValue={t.label} maxLength={40} aria-label="Nombre de la placa" />
                        <SubmitButton className="btn btn-ghost btn-sm" pending="…">✓</SubmitButton>
                      </form>
                    </td>
                    <td><span className={`piece-state ${pieceState(t)}`}>{PIECE_LABEL[pieceState(t)]}</span></td>
                    <td>
                      <div className="row">
                        <span className="code muted">{pieceUrl(t.code, t.kind)}</span>
                        <CopyButton value={pieceUrl(t.code, t.kind)} />
                      </div>
                    </td>
                    <td className="right num">{ts?.scans_30d ?? 0}</td>
                    <td className="right num">{ts?.reviews_30d ?? 0}</td>
                    <td>
                      {nextStep(pieceState(t)) ? (
                        <form action={setTagStatus}>
                          <input type="hidden" name="tag_id" value={t.id} />
                          <input type="hidden" name="status" value={nextStep(pieceState(t))!.to} />
                          <input type="hidden" name="back" value={`/admin/b/${b.id}#placas`} />
                          <SubmitButton className="btn btn-dark btn-sm" pending="…">{nextStep(pieceState(t))!.label}</SubmitButton>
                        </form>
                      ) : t.status === "delivered" ? (
                        <Link className="btn btn-ghost btn-sm" href={`/admin/placas?q=${t.code}&estado=todas`}>Retirar…</Link>
                      ) : (
                        <form action={setTagActive}>
                          <input type="hidden" name="business_id" value={b.id} />
                          <input type="hidden" name="tag_id" value={t.id} />
                          <input type="hidden" name="active" value={t.active ? "0" : "1"} />
                          <SubmitButton className="btn btn-ghost btn-sm">{t.active ? "Desactivar" : "Activar"}</SubmitButton>
                        </form>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            ))}
          </table>
        </div>
      </section>

      <section className="panel" id="contrato">
        <div className="panel-head">
          <h2>Contrato</h2>
          <Link className="btn btn-ghost btn-sm" href={`/admin/contratos?b=${b.id}#nuevo`}>{agreements.length ? "Nuevo contrato" : "Crear contrato de 3 meses"}</Link>
        </div>
        {agreements.length === 0 ? (
          <div className="msg"><p className="muted">Sin contrato todavía. Créalo antes de la instalación para firmarlo ese día.</p></div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <tbody>
                {agreements.map((a) => (
                  <tr key={a.id}>
                    <td><b>{a.number}</b><br /><small className="muted">{a.plan_name} · {money2(a.monthly_fee)}/mes</small></td>
                    <td>{longDay(a.start_date)} al {longDay(a.end_date)}<br /><small className="muted">Firma: {a.signer_name}</small></td>
                    <td className="right">
                      <div className="row" style={{ justifyContent: "flex-end" }}>
                        <a className="btn btn-ghost btn-sm" href={`/admin/contratos/${a.id}/pdf`} target="_blank" rel="noreferrer">Ver</a>
                        <a className="btn btn-ghost btn-sm" href={`/admin/contratos/${a.id}/pdf?dl=1`}>PDF</a>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ClubPanel contacts={contacts} tags={tags} csvHref={`/admin/b/${b.id}/clientes.csv`} remove={removeContact} />

      {/* Test data: ratings, private messages and taps left by demos, cleared here (never payments or contracts). */}
      <details className="panel more" id="prueba" open={Boolean(sp.ok?.startsWith("prueba"))}>
        <summary><span>Datos de prueba</span><small className="muted">{testRatings.length} calificaciones · {feedback.length} mensajes · {tapCount} toques</small></summary>
        <p className="muted" style={{ padding: "0 20px" }}>Borra lo que dejaste al probar o en una demo, para que la app del dueño quede limpia. No toca pagos, recibos, contratos, placas ni meseros.</p>
        {testRatings.length > 0 && (
          <ul className="test-list">
            {testRatings.map((r) => (
              <li key={r.id}>
                <span><b>{"★".repeat(r.rating)}{"☆".repeat(Math.max(0, 5 - r.rating))}</b> {r.staff_id ? staffName.get(r.staff_id)?.name ?? "Mesero" : "Mesero"}{r.comment ? ` · “${r.comment.slice(0, 80)}”` : ""}<small className="muted"> · {dateTime(r.created_at)}</small></span>
                <form action={deleteTestItem}><input type="hidden" name="business_id" value={b.id} /><input type="hidden" name="kind" value="rating" /><input type="hidden" name="id" value={r.id} /><button className="btn btn-ghost btn-sm" type="submit">Borrar</button></form>
              </li>
            ))}
          </ul>
        )}
        {feedback.length > 0 && (
          <ul className="test-list">
            {feedback.slice(0, 30).map((m) => (
              <li key={m.id}>
                <span><b>Mensaje</b> · {m.name || "Sin nombre"}: “{m.message.slice(0, 80)}”<small className="muted"> · {dateTime(m.created_at)}</small></span>
                <form action={deleteTestItem}><input type="hidden" name="business_id" value={b.id} /><input type="hidden" name="kind" value="message" /><input type="hidden" name="id" value={m.id} /><button className="btn btn-ghost btn-sm" type="submit">Borrar</button></form>
              </li>
            ))}
          </ul>
        )}
        <form action={clearTestData} className="test-clear">
          <input type="hidden" name="business_id" value={b.id} />
          <b>Borrar todo de una vez</b>
          <label className="check"><input type="checkbox" name="ratings" value="1" defaultChecked /> <span>Calificaciones de meseros ({testRatings.length})</span></label>
          <label className="check"><input type="checkbox" name="messages" value="1" defaultChecked /> <span>Mensajes privados ({feedback.length})</span></label>
          <label className="check"><input type="checkbox" name="taps" value="1" defaultChecked /> <span>Toques en las placas ({tapCount})</span></label>
          <label className="check"><input type="checkbox" name="confirm" value="1" /> <span>Sí, son de prueba. Borrar lo marcado de {b.name} (no se puede deshacer).</span></label>
          <button className="btn btn-danger btn-sm" type="submit">Borrar datos de prueba</button>
        </form>
      </details>

      <details className="panel more" id="datos" style={{ borderTop: "1px solid var(--line)" }}>
        <summary>Editar datos del negocio</summary>
        <form action={updateBusiness}>
          <input type="hidden" name="id" value={b.id} />
          <EssentialFields b={b} />
          <OptionFields b={b} plans={plans} />
          <div className="form-section">
            <div className="grid-2">
              <label className="field">
                <span>Estado</span>
                <select className="select" name="status" defaultValue={b.status}>
                  {Object.entries(STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </label>
              <label className="field">
                <span>Fin de la prueba</span>
                <input className="input" type="date" name="trial_ends_at" defaultValue={b.trial_ends_at ?? ""} />
              </label>
            </div>
            <label className="field">
              <span>Notas internas</span>
              <textarea className="textarea" name="notes" defaultValue={b.notes ?? ""} style={{ minHeight: 90 }} />
            </label>
            <SubmitButton className="btn btn-dark" pending="Guardando…">Guardar cambios</SubmitButton>
          </div>
        </form>
      </details>
    </main>
  );
}
