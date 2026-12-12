export type BusinessStatus = "trial" | "active" | "paused" | "canceled";

export type Business = {
  /** Paused right away for the unpaid charge; registering the payment clears it. */
  payment_hold?: boolean;
  /** Automatic WhatsApp payment reminders (on unless the owner or the founder turns them off). */
  auto_whatsapp?: boolean;
  /** Optional modules (orders, reservations); a missing key means the plan decides. */
  modules?: Record<string, unknown> | null;
  id: string;
  slug: string;
  name: string;
  kind: string;
  logo_url: string | null;
  brand_color: string;
  /** Secondary brand color (icons and accents on the NFC page). */
  brand_accent: string | null;
  /** A sales demo: sample waiters and sample ratings, clearly marked; turned off when the venue is activated. */
  is_demo?: boolean;
  /** The waiter rating screen's backdrop (the venue drawn low-poly) and its floor ("checker" or none). */
  stage_url?: string | null;
  stage_floor?: string | null;
  /** A photo of the venue behind the table plaque page. */
  page_bg_url?: string | null;
  /** Reference tier of the contract; null = before tiers existed (everything stays on). */
  tier: "esencial" | "profesional" | "empresarial" | null;
  /** Per-business exceptions, trials and limits (see lib/features). */
  entitlements: unknown;
  /** Empresas: FiveTap Business asks for username and password instead of the code. */
  password_required: boolean;
  password_epoch: number;
  google_review_url: string;
  manager_email: string | null;
  manager_name: string | null;
  manager_phone: string | null;
  billing_name: string | null;
  billing_phone: string | null;
  /** Where payment receipts are emailed (falls back to the manager's email). */
  billing_email: string | null;
  cancel_requested_at: string | null;
  cancel_reason: string | null;
  /** Extra days given by the founder: plaques keep working until this date even if late. */
  grace_until: string | null;
  status: BusinessStatus;
  setup_fee: number;
  monthly_fee: number;
  trial_ends_at: string | null;
  notes: string | null;
  owner_token: string;
  /** Commercial plan (Star, Pro, Elite or a small plan); null for a custom price or a one-time sale. */
  plan_key: string | null;
  mode: "full" | "google";
  /** Google Place ID ("ChIJ…"), used to read the review count from Google. */
  google_place_id: string | null;
  /** FiveTap Business access codes (owner and manager), encrypted. */
  owner_code_enc: string | null;
  manager_code_enc: string | null;
  /** Wrong codes in a row, and until when the app is locked after too many. */
  access_fails: number;
  access_locked_until: string | null;
  created_at: string;
};

export type Tag = {
  id: string;
  business_id: string;
  label: string;
  /** A plaque on a table (or the counter) or a card a waiter carries. */
  kind: "table" | "waiter";
  code: string;
  active: boolean;
  /** Inventory state: created → written (on the chip) → delivered (at the venue) → retired. */
  status: "created" | "written" | "delivered" | "retired";
  written_at: string | null;
  delivered_at: string | null;
  retired_at: string | null;
  /** The founder's own note; never written on the chip. */
  note: string | null;
  /** Waiter cards: who carries it, and since when (when it changed hands). */
  staff_name?: string | null;
  staff_since?: string | null;
  /** The employee profile this waiter card belongs to (re-linked if cards get mixed up). */
  staff_id?: string | null;
  /** The branch where this piece is installed. */
  branch_id?: string | null;
  created_at: string;
};

export type Feedback = {
  id: string;
  business_id: string;
  tag_id: string | null;
  name: string | null;
  message: string;
  phone: string | null;
  notified_via: string[];
  read_at: string | null;
  resolved_at: string | null;
  /** Private stars the guest gave (1 = very bad … 5 = excellent); older messages have none. */
  rating: number | null;
  created_at: string;
};

export type Payment = {
  id: string;
  business_id: string;
  amount: number;
  kind: "setup" | "monthly" | "annual" | "pieces" | "other";
  method: "paypal" | "card" | "ach" | "yappy" | "cash" | "other";
  /** Name of a method the founder added (when method is "other"). */
  method_label: string | null;
  reference: string | null;
  paid_at: string;
};

export type BusinessStats = {
  business_id: string;
  scans_7d: number;
  scans_30d: number;
  reviews_30d: number;
  feedback_30d: number;
  last_event_at: string | null;
};

export type TagStats = { tag_id: string; scans_30d: number; reviews_30d: number };

export type Contact = {
  id: string;
  business_id: string;
  tag_id: string | null;
  name: string;
  phone: string;
  birthday_month: number | null;
  birthday_day: number | null;
  consent_at: string;
  created_at: string;
};
