"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertAdmin } from "@/lib/admin-guard";
import { audit } from "@/lib/receipts";
import { db } from "@/lib/supabase";

/**
 * Founder: pause a business right now for its unpaid charge (plaques and app closed), or undo it.
 * Registering the payment (or approving the one they reported) clears it by itself.
 */
export async function setPaymentHold(f: FormData) {
  await assertAdmin();
  const id = String(f.get("business_id") ?? "");
  const back = `/admin/b/${/^[0-9a-f-]{36}$/i.test(id) ? id : ""}`;
  const on = f.get("on") === "1";
  if (on && f.get("confirm") !== "1") redirect(`${back}?error=${encodeURIComponent("Marca la casilla para confirmar la pausa.")}#cobro`);
  if (/^[0-9a-f-]{36}$/i.test(id)) {
    await db().from("businesses").update({ payment_hold: on }).eq("id", id);
    await audit(on ? "business.payment_hold" : "business.payment_hold_removed", { businessId: id, entity: "business", entityId: id }).catch(() => {});
  }
  revalidatePath(back);
  revalidatePath("/admin/cobros");
  redirect(`${back}?ok=${on ? "pausa" : "sin-pausa"}#cobro`);
}
