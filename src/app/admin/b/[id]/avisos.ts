"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertAdmin } from "@/lib/admin-guard";
import { sendOwnerNotice } from "@/lib/notices";
import { db } from "@/lib/supabase";

/** Founder: sends a notice (payment reminder or a free message) to one business's Fivetap Business app. */
export async function sendNoticeAction(f: FormData) {
  await assertAdmin();
  const id = String(f.get("business_id") ?? "");
  const back = `/admin/b/${/^[0-9a-f-]{36}$/i.test(id) ? id : ""}`;
  let q = "";
  try {
    const { data: b } = await db().from("businesses").select("id, owner_token").eq("id", id).maybeSingle();
    if (!b) throw new Error("Negocio no encontrado.");
    const r = await sendOwnerNotice(b, { kind: f.get("kind") === "general" ? "general" : "billing", title: String(f.get("title") ?? ""), body: String(f.get("body") ?? "") });
    q = `ok=aviso&p=${r.pushed}`;
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e) throw e;
    q = `error=${encodeURIComponent(e instanceof Error ? e.message : "No se pudo enviar.")}`;
  }
  revalidatePath(back);
  redirect(`${back}?${q}#aviso`);
}
