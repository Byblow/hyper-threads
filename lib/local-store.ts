import { PGlite } from "@electric-sql/pglite";

type SeedThread = {
  id: string;
  number: number;
  title: string;
  branch: string;
  status: "idle" | "working" | "ready" | "needs_decision" | "merged";
  previewUrl: string | null;
  agentUrl: string | null;
  commitSha: string | null;
  filesChanged: number | null;
  hasUnreadPulse: boolean;
  lastViewedOffsetMins: number | null;
};

type SeedMessage = {
  id: string;
  focusId: string;
  sender: "user" | "bot";
  content: string;
  commitSha?: string | null;
  previewUrl?: string | null;
  quickReplies?: Array<string | { label: string; value?: string; style?: "primary" | "default" }>;
  offsetMins: number;
};

const SEED_THREADS: SeedThread[] = [
  {
    id: "11111111-1111-4111-8111-111111111101",
    number: 1,
    title: "Landing Page Redesign",
    branch: "feat/landing-redesign",
    status: "ready",
    previewUrl: "https://preview.example.com/landing",
    agentUrl: "https://cursor.com/agents",
    commitSha: "a4f82c1",
    filesChanged: 6,
    hasUnreadPulse: false,
    lastViewedOffsetMins: 2,
  },
  {
    id: "11111111-1111-4111-8111-111111111102",
    number: 2,
    title: "Stripe Billing & Checkout",
    branch: "feat/stripe-billing",
    status: "needs_decision",
    previewUrl: null,
    agentUrl: "https://cursor.com/agents",
    commitSha: "7b2e91d",
    filesChanged: 4,
    hasUnreadPulse: true,
    lastViewedOffsetMins: 28,
  },
  {
    id: "11111111-1111-4111-8111-111111111103",
    number: 3,
    title: "Mobile Performance",
    branch: "perf/mobile-tabs",
    status: "working",
    previewUrl: "https://preview.example.com/perf",
    agentUrl: "https://cursor.com/agents",
    commitSha: "3e91a04",
    filesChanged: 5,
    hasUnreadPulse: false,
    lastViewedOffsetMins: 40,
  },
  {
    id: "11111111-1111-4111-8111-111111111104",
    number: 4,
    title: "Launch Checklist",
    branch: "ops/launch-checklist",
    status: "ready",
    previewUrl: "https://preview.example.com/status",
    agentUrl: null,
    commitSha: "e91d04b",
    filesChanged: 3,
    hasUnreadPulse: true,
    lastViewedOffsetMins: 55,
  },
];

const SEED_MESSAGES: SeedMessage[] = [
  {
    id: "21111111-1111-4111-8111-111111111101",
    focusId: "11111111-1111-4111-8111-111111111101",
    sender: "user",
    content:
      "Tighten the hero layout, improve responsive typography on mobile, and cut above-the-fold layout shift to zero.",
    offsetMins: 95,
  },
  {
    id: "21111111-1111-4111-8111-111111111102",
    focusId: "11111111-1111-4111-8111-111111111101",
    sender: "bot",
    content: [
      "Hero redesign is live on preview (`a4f82c1`) with all checks passing.",
      "",
      "### What changed",
      "- **Hero grid & spacing:** Switched to a balanced 12-column split with fixed aspect-ratio media slots so CLS drops from `0.14` to `0.00`.",
      "- **Responsive typography:** Fluid `clamp()` display scale from `2.25rem` on iPhone SE up to `4.25rem` on desktop, keeping the primary CTA above the fold at every breakpoint.",
      "- **Contrast & hierarchy:** Raised secondary subcopy contrast to WCAG AAA (`7.4:1`) and trimmed header chrome to 3 links + primary CTA.",
      "",
      "### Lighthouse snapshot (mobile)",
      "| Metric | Before | After |",
      "| --- | --- | --- |",
      "| Largest Contentful Paint | 2.9 s | **1.1 s** |",
      "| Cumulative Layout Shift | 0.14 | **0.00** |",
      "| Total Blocking Time | 180 ms | **35 ms** |",
      "",
      "### Next up",
      "1. Open the preview link below and sanity-check the hero fold on desktop & mobile.",
      "2. Confirm whether you want the social-proof logo strip directly under the CTA or below the feature cards.",
      "3. Say **ship it** when ready and I will merge `feat/landing-redesign` into `main`.",
    ].join("\n"),
    commitSha: "a4f82c1",
    previewUrl: "https://preview.example.com/landing",
    offsetMins: 6,
  },
  {
    id: "21111111-1111-4111-8111-111111111103",
    focusId: "11111111-1111-4111-8111-111111111102",
    sender: "user",
    content:
      "Wire up Stripe Checkout + customer portal and make sure webhook retries can never double-grant seats.",
    offsetMins: 62,
  },
  {
    id: "21111111-1111-4111-8111-111111111104",
    focusId: "11111111-1111-4111-8111-111111111102",
    sender: "bot",
    content: [
      "Webhook idempotency is wired and tested (`7b2e91d`) using a unique `stripe_events(event_id)` table so retries are guaranteed no-ops.",
      "",
      "**One quick decision needed before I lock the checkout session:**",
      "1. **Simple flat Pro tier ($29/mo)** — fastest checkout, one price ID, annual toggle at $290/yr.",
      "2. **Tiered seats ($19/seat/mo)** — adds quantity picker and proration rules on upgrades.",
      "",
      "Which pricing model should I wire into Checkout?",
    ].join("\n"),
    commitSha: "7b2e91d",
    quickReplies: [
      { label: "Simple Pro ($29/mo)", value: "Go with the simple flat Pro tier at $29/mo", style: "primary" },
      { label: "Tiered seats", value: "Go with tiered seats at $19/seat/mo", style: "default" },
    ],
    offsetMins: 4,
  },
  {
    id: "21111111-1111-4111-8111-111111111105",
    focusId: "11111111-1111-4111-8111-111111111103",
    sender: "user",
    content:
      "Tab switching on mobile still feels slightly sluggish — can we cache active views and trim the client bundle?",
    offsetMins: 35,
  },
  {
    id: "21111111-1111-4111-8111-111111111106",
    focusId: "11111111-1111-4111-8111-111111111103",
    sender: "bot",
    content: [
      "Client tab cache and background prefetching are in place (`3e91a04`):",
      "",
      "- **Tab switch latency:** `420 ms` -> **8 ms** (instant memory swap + quiet background sync).",
      "- **Client JS bundle:** trimmed `38%` by lazy-loading heavy chart & markdown extras.",
      "- Running the final mobile touch-target and 60fps scroll pass now.",
    ].join("\n"),
    commitSha: "3e91a04",
    previewUrl: "https://preview.example.com/perf",
    quickReplies: [
      { label: "Keep going", value: "Keep going", style: "primary" },
      { label: "Pause here", value: "Pause here", style: "default" },
    ],
    offsetMins: 2,
  },
  {
    id: "21111111-1111-4111-8111-111111111107",
    focusId: "11111111-1111-4111-8111-111111111104",
    sender: "bot",
    content: [
      "Pre-launch checklist is **4 / 4 green** (`e91d04b`):",
      "",
      "- [x] **DNS & TLS:** Apex + `www` records propagated, HSTS enabled.",
      "- [x] **Auth & RLS:** Row-level security verified across every public table.",
      "- [x] **Smoke tests:** 48 / 48 Playwright + API checks passing on staging.",
      "- [x] **Error monitoring:** Alerts routed with zero unhandled rejections.",
      "",
      "Ready for your final green light whenever you want to cut over.",
    ].join("\n"),
    commitSha: "e91d04b",
    previewUrl: "https://preview.example.com/status",
    quickReplies: [
      { label: "Ship it", value: "Ship it", style: "primary" },
      "Hold for now",
    ],
    offsetMins: 1,
  },
];

const cache = globalThis as unknown as { htLocal?: Promise<PGlite> };

async function localDb(): Promise<PGlite> {
  cache.htLocal ??= startLocal().catch((error: unknown) => {
    cache.htLocal = undefined;
    throw error;
  });
  return cache.htLocal;
}

export async function localSql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  return (await (await localDb()).query<T>(text, params)).rows;
}

export async function localTransaction(
  statements: { text: string; params?: unknown[] }[],
): Promise<void> {
  const db = await localDb();
  await db.transaction(async (tx) => {
    for (const statement of statements) {
      await tx.query(statement.text, statement.params ?? []);
    }
  });
}

async function startLocal(): Promise<PGlite> {
  const demoMode = process.env.DEMO_MODE?.trim().toLowerCase() === "true";
  const published = (process.env.CURSOR_APP_ID?.trim() ?? "") !== "";
  const dataDir = process.env.HT_PGLITE_DIR?.trim();
  const db = new PGlite(
    dataDir || (demoMode || published || process.env.NODE_ENV === "production" ? undefined : ".pglite"),
  );
  await db.exec(`
    create table if not exists ht_focus_threads (
      id uuid primary key,
      number integer not null unique,
      title text not null,
      branch text not null default '',
      status text not null default 'idle',
      preview_url text,
      agent_url text,
      commit_sha text,
      files_changed integer,
      has_unread_pulse boolean not null default false,
      build_running boolean not null default false,
      build_started_at timestamptz,
      bot_working_until timestamptz,
      bot_working_note text,
      archived boolean not null default false,
      last_viewed_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    alter table ht_focus_threads add column if not exists last_viewed_at timestamptz;
    alter table ht_focus_threads add column if not exists agent_url text;
    alter table ht_focus_threads add column if not exists build_running boolean not null default false;
    alter table ht_focus_threads add column if not exists build_started_at timestamptz;
    alter table ht_focus_threads add column if not exists bot_working_until timestamptz;
    alter table ht_focus_threads add column if not exists bot_working_note text;
    create table if not exists ht_bot_profile (
      id smallint primary key default 1 check (id = 1),
      bot_name text,
      avatar_path text,
      updated_at timestamptz default now()
    );
    create table if not exists ht_messages (
      id uuid primary key,
      focus_id uuid not null references ht_focus_threads(id),
      sender text not null,
      content text not null default '',
      images_json jsonb not null default '[]'::jsonb,
      commit_sha text,
      preview_url text,
      client_message_id text,
      quick_replies_json jsonb,
      created_at timestamptz not null default now()
    );
    alter table ht_messages add column if not exists client_message_id text;
    alter table ht_messages add column if not exists quick_replies_json jsonb;
    create unique index if not exists ht_messages_client_message_id_uidx
      on ht_messages (client_message_id)
      where client_message_id is not null;
    create table if not exists ht_focus_tracking (
      focus_id uuid primary key references ht_focus_threads(id) on delete cascade,
      title text,
      columns_json jsonb not null default '[]'::jsonb,
      rows_json jsonb not null default '[]'::jsonb,
      updated_at timestamptz not null default now(),
      seen_at timestamptz,
      created_at timestamptz not null default now()
    );
  `);

  const now = Date.now();
  for (const t of SEED_THREADS) {
    const lastViewed = t.lastViewedOffsetMins != null
      ? new Date(now - t.lastViewedOffsetMins * 60_000).toISOString()
      : null;
    await db.query(
      `insert into ht_focus_threads (id, number, title, branch, status, preview_url, agent_url, commit_sha, files_changed, has_unread_pulse, last_viewed_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       on conflict (id) do nothing`,
      [
        t.id,
        t.number,
        t.title,
        t.branch,
        t.status,
        t.previewUrl,
        t.agentUrl,
        t.commitSha,
        t.filesChanged,
        t.hasUnreadPulse,
        lastViewed,
      ],
    );
    await db.query(`update ht_focus_threads set agent_url = $2 where id = $1`, [t.id, t.agentUrl]);
  }
  for (const m of SEED_MESSAGES) {
    const createdAt = new Date(now - m.offsetMins * 60_000).toISOString();
    const quickRepliesJson = m.quickReplies?.length ? JSON.stringify(m.quickReplies) : null;
    await db.query(
      `insert into ht_messages (id, focus_id, sender, content, commit_sha, preview_url, quick_replies_json, created_at)
       values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
       on conflict (id) do nothing`,
      [
        m.id,
        m.focusId,
        m.sender,
        m.content,
        m.commitSha ?? null,
        m.previewUrl ?? null,
        quickRepliesJson,
        createdAt,
      ],
    );
    if (quickRepliesJson) {
      await db.query(`update ht_messages set quick_replies_json = $2::jsonb where id = $1`, [
        m.id,
        quickRepliesJson,
      ]);
    }
  }
  await db.query(
    `insert into ht_focus_tracking (focus_id, title, columns_json, rows_json, updated_at, seen_at)
     values ($1, $2, $3::jsonb, $4::jsonb, now(), null)
     on conflict (focus_id) do update
       set title = excluded.title,
           columns_json = excluded.columns_json,
           rows_json = excluded.rows_json`,
    [
      "11111111-1111-4111-8111-111111111101",
      "Landing Page Redesign",
      JSON.stringify([
        { key: "n", label: "#" },
        { key: "item", label: "Item", width: 180 },
        { key: "from", label: "From", width: 120 },
        { key: "updated", label: "Updated" },
      ]),
      JSON.stringify([
        {
          id: "row-hero",
          cells: { n: "1", item: "Hero copy across the landing page header and the first screen", from: "You", updated: "" },
          status: "in_flight",
          message_id: "21111111-1111-4111-8111-111111111101",
          updated_at: new Date().toISOString(),
        },
        {
          id: "row-nav",
          cells: { n: "2", item: "Nav links", from: "Bot", updated: "" },
          status: "done",
          message_id: null,
          updated_at: new Date().toISOString(),
        },
        {
          id: "row-footer",
          cells: { n: "3", item: "Footer", from: "You", updated: "" },
          status: "not_started",
          message_id: null,
          updated_at: new Date().toISOString(),
        },
        {
          id: "row-later",
          cells: { n: "4", item: "Later pass", from: "Bot", updated: "" },
          status: "parked",
          message_id: null,
          updated_at: null,
        },
      ]),
    ],
  );
  return db;
}
