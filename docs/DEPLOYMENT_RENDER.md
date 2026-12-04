# Deploying to Render

MESA-AI runs on Render as two services, both defined in [`render.yaml`](../render.yaml):

| Service | What it is | URL |
| --- | --- | --- |
| `mesa-ai-api` | Express API from `server/` (Node web service, Singapore region) | `https://mesa-ai-api.onrender.com` |
| `mesa-ai-client` | React app from `client/` (static site on Render's CDN) | `https://mesa-ai-client.onrender.com` |

Render adds a suffix to the subdomain if the name is taken, so use the URLs the dashboard shows. Supabase stays where it is; only the API holds its secret key.

The general release checklist is in [DEPLOYMENT_CHECKLIST.md](DEPLOYMENT_CHECKLIST.md). This page covers the Render-specific steps.

## 1. Prepare Supabase

1. In the SQL Editor, apply every migration whose status in [DATABASE.md](DATABASE.md) is Pending or Unconfirmed, in filename order. The last one, `20261202100000_schedule_expire_unpaid_orders.sql`, enables pg_cron and expires unpaid orders every minute, even while the API sleeps.
2. Run `supabase/checks/migration_status.sql`. Every row must be `true`.
3. Run the check queries in the header of the pg_cron migration. You should see one active `expire-unpaid-orders` job, and its runs should show `succeeded`.
4. Under **Realtime settings**, keep "Allow public access" on, so customer phones get live order status.
5. Under **Authentication > URL Configuration**, set **Site URL** to the client URL from step 3.

## 2. Create the services from the Blueprint

1. Push this branch and merge it into the branch Render will deploy (normally `main`).
2. In Render, go to **New > Blueprint** and connect the GitHub repository. Render reads `render.yaml` and lists both services.
3. Render then asks for each value marked `sync: false`. You don't know the services' URLs yet, so fill in what you have:

   **mesa-ai-api**

   | Variable | Value |
   | --- | --- |
   | `SUPABASE_URL` | Supabase > Project Settings > API |
   | `SUPABASE_SECRET_KEY` | The secret key (`sb_secret_...`) or the legacy service-role key |
   | `SUPABASE_PUBLISHABLE_KEY` | The publishable key (`sb_publishable_...`) or the legacy anon key |
   | `GEMINI_API_KEY` | Optional. Without it, the AI Advisor shows fallback text |
   | `AI_BACKUP_API_KEY` | Optional. OpenRouter key (`sk-or-v1-...`) for the backup AI. See [AI Advisor](#ai-advisor) |
   | `CLIENT_URL` | Temporarily `https://mesa-ai-client.onrender.com`. Fix it in step 3 |
   | `ERROR_MONITOR_WEBHOOK_URL` | Optional. Leave it blank if you have none |

   **mesa-ai-client**

   | Variable | Value |
   | --- | --- |
   | `VITE_API_URL` | Temporarily `https://mesa-ai-api.onrender.com`, with no `/api` and no trailing slash |
   | `VITE_SUPABASE_URL` | The same value as `SUPABASE_URL` |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | The publishable key only. **Never the secret key**: everything here ships to the browser |

4. Click **Apply**. Render builds both services.

## 3. Connect the two URLs

1. Copy the real URL of each service from the dashboard.
2. On `mesa-ai-api`, set `CLIENT_URL` to the client's URL, exactly. Use `https://`, no trailing slash, and no path. CORS accepts only this one origin. While `NODE_ENV=production`, the API won't start without an HTTPS value here.
3. On `mesa-ai-client`, set `VITE_API_URL` to the API's URL. Vite bakes this value in at build time, so run **Manual Deploy > Clear build cache & deploy** on the client afterwards.

## 4. Verify

- Open `https://<api>/api/health`. It should return `{"status":"ok",...}`.
- Open the client and sign in as an admin. If the browser console shows a CORS error, `CLIENT_URL` doesn't exactly match the address bar's origin.
- Open `/owner`, `/cashier` and `/kitchen` directly and refresh each page. If you get a Render 404, the rewrite rule in `render.yaml` didn't apply.
- Print a table QR code from the owner workspace and scan it with a phone. Place an order, confirm payment on the cashier screen, and move the order through the kitchen. Camera scanning works because both URLs are HTTPS.
- Leave an unpaid test order alone for `ORDER_EXPIRY_MINUTES`. It should change to expired even if the API was asleep.

## AI Advisor

The API answers AI questions with `GEMINI_MODEL`, then the OpenRouter backup, then `GEMINI_FALLBACK_MODEL`. When none answers in time, owners get a summary built from verified data instead of an error. The model names and the OpenRouter address are set in `render.yaml`; only the two keys are secrets.

**Add the keys to an existing deployment.** Render asks for `sync: false` values only when the Blueprint is first created, so add new ones yourself:

1. In the Render dashboard, open **mesa-ai-api > Environment**.
2. Click **Add Environment Variable**, set the key to `AI_BACKUP_API_KEY` and paste the OpenRouter key as the value. Check that `GEMINI_API_KEY` is there too.
3. Click **Save, rebuild, and deploy** (or **Save changes**, then **Manual Deploy > Deploy latest commit**).
4. Open **Blueprints > (this Blueprint)** and click **Manual sync** if the new model settings from `render.yaml` are not listed under Environment yet.

Only `mesa-ai-api` needs these. Never add an AI key to `mesa-ai-client`: its variables ship to the browser.

**Check it works.** Sign in as an admin, open **Owner > AI Advisor**, and ask "What are our peak hours?". The reply label shows which provider answered (`Gemini Live`, `Backup AI`, or `Fallback Mode` with a reason). In **mesa-ai-api > Logs**, lines starting with `[ai]` show each provider failure and how long it is skipped. `GET /api/ai/status` (admin token required) reports each provider's cooldown and token use.

**Limits.** Gemini's free tier allows a few requests per minute per model, and OpenRouter's free models about 50 requests a day until the account buys credits. The cooldowns, cache, and counters live in the API's memory, so a free-plan restart after sleeping resets them.

## Free plan limits

- **Cold starts.** The free API sleeps after 15 minutes with no requests. The next request then waits about 30 to 60 seconds while the API wakes up. For demo day, open `/api/health` a minute beforehand. For real service, either upgrade `mesa-ai-api` to the Starter plan (set `plan: starter` in `render.yaml`) or have an external uptime monitor ping `/api/health` every 10 minutes. The monitor also covers the checklist's health alert.
- **Order expiry while asleep** is handled by Supabase Cron (step 1). The API's own timer resumes when it wakes up. The two can run at the same time without harm.
- **Logs** are kept only briefly on the free plan. Set `ERROR_MONITOR_WEBHOOK_URL` if you need lasting error alerts.

## Later deploys

`autoDeploy` is on for both services, so every push to the deployed branch rebuilds them. When a release adds a migration, apply it in Supabase **before** merging. Server code that calls a new or changed RPC fails until the database has it.
