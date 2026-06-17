# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev        # start dev server at http://localhost:5173 (hot-reload)
npm run build      # production build → dist/
npm run preview    # serve the production build locally
npm run lint       # ESLint check
```

No test runner is configured yet (added in Phase 6 hardening).

## Architecture

**Stack:** Vite + React 19 (JS, no TypeScript), `@supabase/supabase-js` v2, `lucide-react` icons. No router — view state is a single `useState` in `App.jsx`.

**Data flow:** All state lives in `App.jsx`. Master data (warungs, menu+prices, employees) is fetched from Supabase on mount/warung-change via `src/lib/queries.js`. Through Phase 1, sales are in-memory `useState`; Phase 2 will persist them to Supabase.

**Key source files:**

| File | Purpose |
|---|---|
| `src/lib/supabase.js` | Single shared `supabase` client — reads `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY` from `.env.local`; throws early if missing |
| `src/lib/queries.js` | All read queries — `fetchWarungs`, `fetchMenuWithPrices(warungId)`, `fetchEmployees(warungId)` |
| `src/App.jsx` | Entire UI — root + all screen components (POSScreen, Dashboard, Reconcile, AdminPanel, modals) + all inline styles |

**Database (Supabase — already live):**

- `warungs` — 2 rows; tax/rounding settings per warung
- `menu_items` — shared across warungs; `track_stock` boolean added by migration\_002
- `prices` — per-warung price + cost; a missing row means the item is not offered there
- `business_days` / `cash_sessions` — cash-day/shift lifecycle (Phase 2)
- `sales` / `sale_items` — `sale_items` snapshots name/price/cost at sale time (never re-derive from current master data)
- `stock_days` / `stock_movements` — per-item stock tracking (Phase 3)
- Views: `daily_summary` (revenue/cost/profit by business day), `stock_opname` (expected vs counted)

**Critical invariants — must never be broken:**

1. **Money is integer Rupiah.** `22000` not `22000.0`. No floats/decimals on any amount anywhere.
2. **Money identity:** `total = subtotal − discount + tax + rounding`. Rounding is negative when rounded down (e.g. `−200`). All components stored on every sale.
3. **Profit ≠ revenue.** `profit = sales_pretax − cost`. Tax is held for the govt; rounding comes out of sales, not tax.
4. **Business day, not calendar date.** Sales link `business_day_id` (which spans midnight). Reports always group by business day. A 02:00 malam sale belongs to the day that opened the previous morning.
5. **Menu is shared; pricing is per-warung.** Item names/categories come from `menu_items`; price+cost come from `prices` joined by `(warung_id, menu_item_id)`.
6. **Stock identity:** `expected = initial + topups + transfers_in − transfers_out − sold − meals`. Employee meals are free stock movements, never sales (no revenue/profit impact). Transfers are auto two-sided (one action updates both warungs atomically).

**Shifts:** `siang` and `malam` (the schema enums) — not "Pagi/Sore" from the prototype.

**RLS note (dev only):** Until Phase 5 adds real auth, all tables have `using (true)` policies allowing anonymous access. Phase 5 will replace these with `auth.role() = 'authenticated'` + warung-scoped policies.

**Build phases (current: Phase 1):**
- Phase 0 ✅ — toolchain + DB connection smoke test
- Phase 1 ✅ — live master data in cashier UI; sales in-memory
- Phase 2 — persist sales + `business_days`/`cash_sessions` + Buka Kas/Summarize/Tutup Kas
- Phase 3 — stock tracking + opname
- Phase 4 — live dashboard (reads DB) + Supabase Realtime
- Phase 5 — real Supabase Auth + RLS lockdown
- Phase 6 — hardening + 58mm print + PRD §10.8 money/stock test cases
- Phase 7 — Vercel deploy
