<div align="center">

# MESA

### Menu, Electronic Ordering, Service, and Analytics

**Order from your table. Pay with a scan. Run the restaurant on real numbers.**

[![React](https://img.shields.io/badge/React-19-111111?style=flat-square&logo=react&logoColor=61DAFB)](https://react.dev)
[![Vite](https://img.shields.io/badge/Vite-8-111111?style=flat-square&logo=vite&logoColor=FFD62E)](https://vite.dev)
[![Node.js](https://img.shields.io/badge/Node.js-Express_5-111111?style=flat-square&logo=nodedotjs&logoColor=5FA04E)](https://expressjs.com)
[![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL-111111?style=flat-square&logo=supabase&logoColor=3FCF8E)](https://supabase.com)
[![Gemini](https://img.shields.io/badge/Gemini-AI_insights-111111?style=flat-square&logo=googlegemini&logoColor=8E75B2)](https://ai.google.dev)
[![Course](https://img.shields.io/badge/IT_314-Business_Analytics-B08D57?style=flat-square)](#academic-context)

<br />

<img src="docs/screenshots/owner-dashboard.png" alt="MESA owner dashboard with KPI cards, sales trend, peak hours and top items" width="860" />

</div>

---

## Contents

- [Overview](#overview)
- [Screens](#screens)
- [How it works](#how-it-works)
- [Features](#features)
- [AI insights](#ai-insights)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Project structure](#project-structure)
- [Documentation](#documentation)
- [Academic context](#academic-context)
- [Team](#team)

---

## Overview

Long ordering queues slow customers down and overload cashiers. Customers read the menu at the counter, cashiers type each order by hand, and mistakes happen. Owners also lack an easy way to understand their sales and profit.

MESA solves both problems:

| | Problem | MESA's answer |
| --- | --- | --- |
| **Ordering** | Long lines, manual entry, wrong orders | Customers order from a **table QR code**. The cashier only scans the **order QR** and confirms payment. |
| **Intelligence** | Owners can't see what sells or what earns | Every order feeds an **owner dashboard** with gross profit, peak hours, menu engineering, forecasts, and **AI insights**. |

---

## Screens

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/cashier-pos.png" alt="Cashier POS with order details and cash payment panel" />
      <p align="center"><b>Cashier POS</b><br /><sub>Scan the order QR, take cash or GCash, confirm.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/kitchen-display.png" alt="Kitchen display with New, Preparing and Ready columns" />
      <p align="center"><b>Kitchen Display</b><br /><sub>Paid orders only, with timers and late flags.</sub></p>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td align="center" valign="top" width="33%">
      <img src="docs/screenshots/customer-menu.png" alt="Customer table menu on a phone" width="240" />
      <p><b>Table menu</b><br /><sub>Scan, browse, add to cart.</sub></p>
    </td>
    <td align="center" valign="top" width="33%">
      <img src="docs/screenshots/customer-tracking.png" alt="Customer order tracking on a phone" width="240" />
      <p><b>Live tracking</b><br /><sub>Placed, paid, preparing, ready, served.</sub></p>
    </td>
    <td valign="top" width="34%">
      <p><b>Designed per device</b></p>
      <ul>
        <li><b>Customer:</b> mobile-first, no login</li>
        <li><b>Cashier:</b> tablet or laptop</li>
        <li><b>Kitchen:</b> dark, high-contrast screen</li>
        <li><b>Owner:</b> desktop editorial dashboard</li>
      </ul>
      <p><sub>Design rules live in <a href="docs/DESIGN_SYSTEM.md">DESIGN_SYSTEM.md</a>.</sub></p>
    </td>
  </tr>
</table>

> Screenshots were captured from the development build with sample data.

---

## How it works

```mermaid
flowchart LR
    A["Customer scans<br/>table QR"] --> B["Builds cart and<br/>submits order"]
    B --> C["Order QR shown<br/>Pending · Unpaid"]
    C --> D["Cashier scans QR<br/>Cash or GCash"]
    D --> E["Confirmed · Paid<br/>sent to kitchen"]
    E --> F["Kitchen<br/>Preparing → Ready"]
    F --> G["Served ·<br/>Completed"]
    G --> H[("Dashboard,<br/>analytics, AI")]
    C -. "not paid in time" .-> X["Auto-expires"]
```

### Business rules

- Totals are **calculated on the server**. Prices from the phone are never trusted.
- **Payment status** and **order status** are tracked separately, and **unpaid orders never reach the kitchen**.
- Unpaid orders **auto-expire** after a set time.
- Duplicate submissions are prevented with idempotency keys.
- Only **cashier** and **admin** roles can confirm payments.
- Every status change and payment is **timestamped**.
- Each order item stores its **price and cost at order time**, so historical profit stays accurate.
- The dashboard and the AI read from the **same backend analytics functions**.

---

## Features

<table>
  <tr>
    <td valign="top" width="50%">

**Customer** · phone, no login
- Menu with categories, search, photos and sold-out badges
- Cart with quantities and special instructions
- Order QR with reference number
- Live status tracking with estimated wait

**Cashier** · login
- Camera QR scanner with manual reference search
- Cash (tendered and change) or GCash (reference number)
- Awaiting-payment queue with expiry timers
- Handling time tracked from scan to payment

</td>
    <td valign="top" width="50%">

**Kitchen** · login
- New, Preparing and Ready columns
- Waiting timers and late flags
- Preparation time recorded per order

**Owner** · login
- KPI dashboard: gross sales, gross profit, margin, average order
- Analytics and reports with comparisons and CSV export
- Menu engineering matrix
- Menu, table (printable QR), and staff management
- AI Advisor and inventory planning
- Quick PIN staff switching and auto-lock

</td>
  </tr>
</table>

---

## AI insights

The backend computes every number. Gemini only explains verified results, and each response keeps **data** separate from **AI interpretation**.

| Insight | What it does |
| --- | --- |
| **Daily briefing** | Yesterday's results and what to watch today |
| **Alerts** | Unusual sales drops, cancellation spikes, slow prep times |
| **Forecast** | Expected orders, revenue, gross profit, and peak hours |
| **Menu engineering** | Classifies items as Stars, Workhorses, Puzzles, and Dogs |
| **Recommendations** | Promos for slow hours, price tweaks, bundle ideas |
| **Ask a question** | "Why did profit drop this week?" with follow-ups |

|                     | High margin                   | Low margin                        |
| ------------------- | ----------------------------- | --------------------------------- |
| **High popularity** | ⭐ **Star:** protect and feature | 🐴 **Workhorse:** small price increase |
| **Low popularity**  | 🧩 **Puzzle:** promote or reposition | 🐕 **Dog:** reconsider or remove |

**Guardrails:** the API key stays on the server, the advisor falls back to deterministic insights if Gemini is unavailable, and MESA reports **gross** profit and margin only, since rent, labor and utilities are not tracked.

---

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, Vite, Recharts, `qrcode`, `jsqr` |
| Backend | Node.js, Express 5, `express-rate-limit` |
| Database and auth | Supabase (PostgreSQL, Auth, Storage, Realtime) |
| AI | Google Gemini API, called from the server only |
| Tooling | `node --test`, oxlint |

---

## Getting started

### Prerequisites

- Node.js 20 or later
- A Supabase project
- A Gemini API key (optional, the AI Advisor has a fallback mode)

### 1. Install

```bash
git clone https://github.com/ChadBojelador/mesa-ai.git
cd mesa-ai
npm install --prefix server
npm install --prefix client
```

### 2. Configure environment

Copy `server/.env.example` to `server/.env` and `client/.env.example` to `client/.env`, then fill in your Supabase project values.

`server/.env`

```env
PORT=5000
CLIENT_URL=http://localhost:5173
SUPABASE_URL=
SUPABASE_SECRET_KEY=
SUPABASE_PUBLISHABLE_KEY=
GEMINI_API_KEY=
GEMINI_MODEL=gemini-2.5-flash
ORDER_EXPIRY_MINUTES=20
```

The AI Advisor tries `GEMINI_MODEL`, then the optional backup provider (`AI_BACKUP_API_KEY`, OpenRouter by default, or any other OpenAI-compatible API), then `GEMINI_FALLBACK_MODEL` (default `gemini-3.5-flash-lite`). If none answers in time, it shows a summary built from verified data. See `server/.env.example` for the backup and traffic-limit settings.

`client/.env`

```env
VITE_API_URL=http://localhost:5000
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=   # publishable key only, for live order updates
```

### 3. Set up the database

Apply the SQL files in [`supabase/migrations/`](supabase/migrations) in order, then the development seeds in [`supabase/seed/`](supabase/seed). Run [`supabase/checks/migration_status.sql`](supabase/checks/migration_status.sql) to confirm every migration is applied. See [DATABASE.md](docs/DATABASE.md) for details.

Create staff accounts in Supabase Auth for your own environment and set each one's PIN from the owner Staff page. Never commit passwords or PINs.

### 4. Run

```bash
npm run dev --prefix server   # API
npm run dev --prefix client   # web app at http://localhost:5173
```

| Route | Who | Screen |
| --- | --- | --- |
| `/t/:tableCode` | Customer | Table menu, cart, order QR and tracking |
| `/login` | Staff | Sign in |
| `/cashier` | Cashier, admin | POS and payment queue |
| `/kitchen` | Kitchen, admin | Kitchen display |
| `/owner` | Admin | Dashboard, management, reports, AI |

### Tests

```bash
cd server
npm test                   # every server unit test (no Supabase needed)
npm run test:critical      # order and payment rules only

cd ../client
npm run lint
node --test tests/analytics.test.mjs
```

`server/tests/menu.test.js`, `staff.test.js` and `tables.test.js` are live API scripts, not unit tests. They change real data and need `TEST_*` logins in `server/.env`; run them only against a development project.

---

## Project structure

```
mesa-ai/
├── client/                 React + Vite app
│   └── src/
│       ├── features/       customer · cashier · kitchen · owner · auth
│       └── shared/         API clients and shared components
├── server/                 Express API
│   ├── src/modules/        orders · payments · kitchen · analytics · ai · menu · tables · staff · inventory
│   └── tests/              node:test suites
├── supabase/
│   ├── migrations/         schema, RLS and RPC functions
│   └── seed/               development data
└── docs/                   API, database, design system and progress
```

---

## Documentation

| Document | Contents |
| --- | --- |
| [Scope](docs/SCOPE.md) | Original requirements, use cases and business rules |
| [API](docs/API.md) | Endpoints, request and response shapes, error codes |
| [Database](docs/DATABASE.md) | Schema, migrations and functions |
| [Design system](docs/DESIGN_SYSTEM.md) | Colors, type, spacing and UI rules |
| [Structure](docs/STRUCTURE.md) | Folder conventions |
| [Ownership](docs/OWNERSHIP.md) | Who owns which folders |
| [Progress](docs/PROGRESS.md) | Checklist and changelog |
| [Deployment](docs/DEPLOYMENT_CHECKLIST.md) | Release steps |

---

## Academic context

Built for **IT 314** under the **Business Analytics** track, with System Management as a secondary fit.

| Criteria | Points | How MESA addresses it |
| --- | :---: | --- |
| Website functionality | 30 | Working ordering, payment, kitchen, dashboard and AI, with error handling |
| Design, usability, responsiveness | 20 | Mobile-first customer UI, tablet POS and kitchen, desktop owner pages |
| Creativity and innovation | 15 | QR ordering plus AI insights and forecasting |
| Relevance to track | 15 | KPIs, profit analysis, forecasting and menu engineering |
| Technical implementation | 10 | React, Node/Express, PostgreSQL, documented repository |
| Presentation and demo | 10 | Live QR scan, cashier confirmation, kitchen update, AI insight |

<details>
<summary><b>Scope and future work</b></summary>

<br />

| In scope | Phase 2 |
| --- | --- |
| Table QR menu, cart, order QR | Online payment gateway (e.g. PayMongo) |
| Cashier POS (cash and counter GCash) | Supplier and ingredient costing |
| Kitchen display | Multi-branch support |
| Real-time order tracking | Offline mode |
| Owner dashboard and analytics | Voice and image input |
| AI insights and forecasting | |
| Item cost and gross profit | |
| Menu, table, and staff management | |
| Seed data for demo | |

</details>

---

## Team

<table>
  <tr>
    <td align="center" width="33%">
      <a href="https://github.com/ChadBojelador"><img src="https://github.com/ChadBojelador.png?size=160" width="96" alt="Chad Bojelador" /></a>
      <br /><b>Chad Bojelador</b>
      <br /><sub>Full Stack &amp; AI Engineer</sub>
      <br /><a href="https://github.com/ChadBojelador">@ChadBojelador</a>
    </td>
    <td align="center" width="33%">
      <a href="https://github.com/BensonRicohermoso"><img src="https://github.com/BensonRicohermoso.png?size=160" width="96" alt="Benson Ricohermoso" /></a>
      <br /><b>Benson Ricohermoso</b>
      <br /><sub>Full Stack &amp; AI Engineer</sub>
      <br /><a href="https://github.com/BensonRicohermoso">@BensonRicohermoso</a>
    </td>
    <td align="center" width="33%">
      <a href="https://github.com/dnfrln"><img src="https://github.com/dnfrln.png?size=160" width="96" alt="Dan Fajarda" /></a>
      <br /><b>Dan Fajarda</b>
      <br /><sub>UI/UX &amp; Business Analyst</sub>
      <br /><a href="https://github.com/dnfrln">@dnfrln</a>
    </td>
  </tr>
</table>

<div align="center">
<br />
<sub>MESA · Menu, Electronic Ordering, Service, and Analytics · 2026</sub>
</div>
