"use client";

import { useState } from "react";
import type { NoticeTemplate } from "@/lib/notices";
import { SubmitButton } from "./SubmitButton";

/** Pick a ready message (with this business's name and amount), adjust it if needed, send it to their app. */
export function NoticeComposer({ businessId, templates, action }: { businessId: string; templates: NoticeTemplate[]; action: (f: FormData) => Promise<void> }) {
  const [t, setT] = useState(templates[0]!);
  const [title, setTitle] = useState(t.title);
  const [body, setBody] = useState(t.body);
  return (
    <form action={action} className="notice-form">
      <input type="hidden" name="business_id" value={businessId} />
      <input type="hidden" name="kind" value={t.kind} />
      <div className="chips-pick" role="radiogroup" aria-label="Tipo de mensaje">
        {templates.map((x) => (
          <label key={x.key} className="pick">
            <input type="radio" name="tpl" value={x.key} checked={x.key === t.key} onChange={() => { setT(x); setTitle(x.title); setBody(x.body); }} />
            {x.label}
          </label>
        ))}
      </div>
      <label className="field"><span>Título</span><input className="input" name="title" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} required /></label>
      <label className="field"><span>Mensaje (puedes cambiarlo)</span><textarea className="textarea" name="body" rows={5} value={body} maxLength={600} onChange={(e) => setBody(e.target.value)} required /></label>
      <SubmitButton className="btn btn-dark" pending="Enviando…">Enviar a su app Fivetap Business</SubmitButton>
    </form>
  );
}
