![Hyper-Threads demo](docs/hyper-threads.gif)

# Hyper-Threads

**Parallel focus-thread workspace for Grok Bot** — run multiple coding, design, and product workstreams side-by-side without tangling everything into one linear chat.

## Why Hyper-Threads?

When you ship fast with AI agents, a single chat thread quickly turns into chaos: a landing page tweak gets buried under a Stripe billing question, a mobile performance trace, and a launch checklist.

Hyper-Threads gives each workstream its own collapsible **Focus column**:
- **Parallel Focus Columns** — One column stays expanded as a focused chat while the other columns sit beside it as compact strips showing live status pills (`Preview Ready`, `Needs Decision`, `Working`).
- **Unread Pulse** — When Grok Bot finishes a task or needs your decision in another thread, that column pulses softly inward so you never lose track of what's waiting on you. Use **Mark unread** in an expanded Focus header to collapse that column into a pulsing tab and leave the workspace empty until you open a Focus again.
- **Quick-Reply Pills** — Bot messages can attach clickable options (`quick_replies_json`) so you can answer a decision with one tap. Closed Focus spines show **Needs decision** while that latest bot prompt is unanswered, even if the thread is still `working`. When both are true, the spine keeps the amber decision label and dot and also shows the Braille working spinner.
- **Instant Cached Tab Switching** — Every Focus thread is cached in memory and prefetched in the background for zero-lag switching on desktop and mobile.
- **Cross-Device Last-Thread Sync** — Log in from your laptop or phone and jump straight back to the Focus thread you were viewing last.
- **Smart Top-of-Latest-Message Scroll Lock** — Opening a thread aligns the top of the latest message into view, then holds your exact scroll position the moment you start reading.
- **Mobile-First Compose** — Press `Enter` for new lines without accidental sends; tap the double-tap-proof Send button for instant optimistic bubbles with server-side deduplication.
- **Screenshots & Short Videos** — Drop screenshots or short screen recordings (MP4, MOV, WebM up to 50 MB) straight into a thread via signed Supabase Storage uploads.
- **Per-Thread Drafts & Archive** — Unsent drafts stay isolated per Focus column, and finished threads tuck neatly into the archive.
- **Delete Focus** — Open **More options** (`⋯`) and choose **Delete focus** to remove an accidental Focus, including an archived one. The confirm dialog names the Focus and its message count, and warns if a Build or the bot is still active. Deleting removes that Focus, its messages, and its attachments. Remaining Focus numbers stay as they are, and the next new Focus continues from the highest remaining number plus one.
- **Tracking Table** — Each Focus header has a **Create tracking table** button until the bot writes `public.ht_focus_tracking`. After that the button reads **Tracking table** and opens a dropdown of the bot's columns plus a Status pill (`Done`, `In flight`, `Not started`, `Parked`). The button pulses until you open the table. Clicking a row with `message_id` jumps to that message.
- **Build Agent Links** — Set `agent_url` on a Focus to show a **Build Agent ↗** header pill, with a live pulsing dot while that Focus is `working`. Open **More options** (`⋯`) for status, commit, files changed, **Archived**, and **Agents ↗** ([cursor.com/agents](https://cursor.com/agents)). The empty workspace still shows **Archived** and **Agents ↗**.

---

## Try it in 10 seconds (Demo Mode)

No Supabase account or webhook required — run with built-in sample threads and simulated Grok Bot replies:

```bash
npm install
DEMO_MODE=true npm run dev
```

Open [http://localhost:3000](http://localhost:3000) and switch between threads, scroll long replies, or send a message to watch a simulated reply arrive with an unread pulse.

---

## 3-Step Production Setup (100% Private)

### 1. Create a Supabase project & run the schema
1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor -> New query**, paste the contents of [`supabase/schema.sql`](./supabase/schema.sql), and click **Run**.
3. Copy your **Project URL** and **Service Role Key** from **Project Settings -> API**.

### 2. Deploy your private instance
Hand this repository to your own Grok Bot to deploy on **Grok Build** (which automatically wraps your app in a private identity gate), or deploy to **Vercel** / any Node host with the environment variables from [`.env.example`](./.env.example):

- `SUPABASE_URL` (or `NEXT_PUBLIC_SUPABASE_URL`)
- `SUPABASE_SERVICE_ROLE_KEY`
- `HT_WEBHOOK_URL` & `HT_WEBHOOK_SIGNING_SECRET` (from Step 3)
- `DEMO_MODE=false`

### 3. Connect your Grok Bot webhook routine
1. Ask your Grok Bot to create a **webhook-triggered routine** (copy its webhook URL and signing secret into `HT_WEBHOOK_URL` and `HT_WEBHOOK_SIGNING_SECRET`).
2. Whenever you send a message in any Focus column, Hyper-Threads immediately saves it to Supabase and sends a signed `POST` payload (`X-HyperThreads-Signature`) containing the thread metadata, your message, and recent context.
3. Your Grok Bot handles the work for that Focus thread, inserts its reply into `public.ht_messages`, and sets `status = 'ready'` (or `'needs_decision'`) with `has_unread_pulse = true` on `public.ht_focus_threads`. Optionally write the latest Build run URL into `public.ht_focus_threads.agent_url` so the Focus header can show **Build Agent ↗**. When a Build agent starts, set `build_running = true` and `build_started_at = now()`; set `build_running = false` when that agent finishes or fails. When the bot keeps working on a Focus after it replies, set `bot_working_until = now() + 15 minutes` and a short `bot_working_note`, refresh both while that work continues, and clear both to null when done. Sending a message does not mean a Build agent is running.
4. Your bot saves its own name and avatar: it copies its profile picture, uploads it to `ht-attachments/_bot-avatars/`, and upserts `ht_bot_profile`. Ask it to redo this whenever you change its picture.
5. When a Focus message says `Create tracking table`, upsert `public.ht_focus_tracking` for that `focus_id`. `columns_json` is an ordered list of `{ "key", "label", "width"? }`. `rows_json` is a list of `{ "id", "cells": { "<key>": "<value>" }, "status": "done" | "in_flight" | "not_started" | "parked", "message_id": "<uuid or null>", "updated_at": "<timestamptz>" }`. Set `updated_at = now()` whenever the rows change. Leave `seen_at` for the app; opening the table sets it.

### Build Agent links

`public.ht_focus_threads.agent_url` is optional `text`. When it is a valid `http://` or `https://` URL, the Focus header shows a **Build Agent ↗** pill that opens that URL in a new tab. The pill stays clickable when the Build agent is idle. The Braille spinner appears only while `build_running` is true. Leave `agent_url` null or empty to hide the per-Focus pill. Status, commit SHA, files changed, **Archived**, and the global **Agents ↗** link (`https://cursor.com/agents`) live in the header **More options** menu. When no Focus is expanded, **Archived** and **Agents ↗** stay on the empty workspace.

A closed spine shows the bot avatar while the newest message is yours and less than 10 minutes old. If a Build agent is also running, the avatar sits above the Braille spinner and the label stays **Agent working**. **Needs decision** still wins the label when the newest bot message has unanswered quick replies.

### Bot quick replies

Attach optional clickable choices to a bot message by writing `quick_replies_json` on `public.ht_messages`. The column is nullable `jsonb`. Each entry may be a plain string or an object:

```json
[
  "Hold for now",
  { "label": "Ship it", "value": "Ship it", "style": "primary" },
  { "label": "Need a tweak", "style": "default" }
]
```

- A plain string `"Send"` is treated as `{ "label": "Send", "value": "Send", "style": "default" }`.
- `style: "primary"` renders a warm gold pill; `default` (or omitted) renders a subtle dark pill.
- Clicking a pill sends `value` (or `label` when `value` is omitted) through the normal send-message flow, including the inbound webhook.
- Pills are clickable only on the latest bot message in that Focus thread. After you answer, they dim so older options cannot be tapped again.
- While that latest bot prompt is unanswered, the closed Focus spine shows **Needs decision**, even if `status` is still `working`. After you reply, the spine falls back to the thread status.
- If the spine shows **Needs decision** and `build_running` is true, it keeps the amber decision styling and also shows the Braille working spinner.
- Empty, null, or malformed `quick_replies_json` is ignored.

---

## Tech Stack

- **Next.js** (App Router, React 19, TypeScript)
- **Supabase** (Postgres + Private Storage bucket for images/videos)
- **PGlite** (Zero-config embedded Postgres for `DEMO_MODE=true`)
- **HMAC-SHA256** signed outbound webhooks for Grok Bot integration

## License

MIT — see [`LICENSE`](./LICENSE).
