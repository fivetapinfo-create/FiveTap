"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertAdmin } from "@/lib/admin-guard";
import { db } from "@/lib/supabase";

/** Founder: automatic WhatsApp payment reminders on or off for one business. */
export async function setAutoWhatsapp(f: FormData) {
  await assertAdmin();
  const id = String(f.get("business_id") ?? "");
  if (/^[0-9a-f-]{36}$/i.test(id)) await db().from("businesses").update({ auto_whatsapp: f.get("on") === "1" }).eq("id", id);
  revalidatePath("/admin/cobros");
  redirect("/admin/cobros?ok=whatsapp#whatsapp-auto");
}
