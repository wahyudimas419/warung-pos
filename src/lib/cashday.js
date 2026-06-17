// Business-day and shift-session operations.
// One business day = Buka Kas → (Summarize) → Tutup Kas. Can span midnight.
// The schema enforces at most one open day per warung (partial unique index).

import { supabase } from './supabase'

// Get the currently open business day + its active session for a warung.
// Returns { data: { day, session } | null, error }.
export async function fetchOpenDay(warungId) {
  const { data: days, error: dayErr } = await supabase
    .from('business_days')
    .select('*')
    .eq('warung_id', warungId)
    .eq('status', 'open')
    .limit(1)

  if (dayErr) return { data: null, error: dayErr }
  if (!days || days.length === 0) return { data: null, error: null }

  const day = days[0]

  const { data: sessions, error: sessionErr } = await supabase
    .from('cash_sessions')
    .select('*')
    .eq('business_day_id', day.id)
    .eq('status', 'active')
    .limit(1)

  if (sessionErr) return { data: null, error: sessionErr }

  return { data: { day, session: sessions?.[0] || null }, error: null }
}

// Open a new business day (siang session).
// opening_float: counted cash in the drawer; defaults to Rp 200,000 but is editable.
export async function bukaKas(warungId, openingFloat) {
  const { data: day, error: dayErr } = await supabase
    .from('business_days')
    .insert({ warung_id: warungId, opening_float: openingFloat, status: 'open' })
    .select()
    .single()

  if (dayErr) return { data: null, error: dayErr }

  const { data: session, error: sessionErr } = await supabase
    .from('cash_sessions')
    .insert({
      business_day_id: day.id,
      warung_id: warungId,
      shift: 'siang',
      status: 'active',
      starting_cash: openingFloat,
    })
    .select()
    .single()

  if (sessionErr) return { data: null, error: sessionErr }

  return { data: { day, session }, error: null }
}

// Summarize the siang session and open the malam session (siang → malam handover).
// counted_cash: the drawer count at handover; it becomes the malam starting float.
// The business day stays OPEN — only the session changes.
export async function summarize(sessionId, businessDayId, warungId, countedCash) {
  const now = new Date().toISOString()

  const { error: closeErr } = await supabase
    .from('cash_sessions')
    .update({ status: 'summarized', summarized_at: now, counted_cash: countedCash ?? null })
    .eq('id', sessionId)

  if (closeErr) return { data: null, error: closeErr }

  const startingCash = countedCash ?? 0
  const { data: session, error: openErr } = await supabase
    .from('cash_sessions')
    .insert({
      business_day_id: businessDayId,
      warung_id: warungId,
      shift: 'malam',
      status: 'active',
      starting_cash: startingCash,
    })
    .select()
    .single()

  if (openErr) return { data: null, error: openErr }

  return { data: session, error: null }
}

// Close the malam session and the business day (Tutup Kas).
// After this, fetchOpenDay returns null for this warung until the next Buka Kas.
export async function tutupKas(sessionId, dayId, countedCash) {
  const now = new Date().toISOString()

  const { error: sessionErr } = await supabase
    .from('cash_sessions')
    .update({ status: 'summarized', summarized_at: now, counted_cash: countedCash ?? null })
    .eq('id', sessionId)

  if (sessionErr) return { error: sessionErr }

  const { error: dayErr } = await supabase
    .from('business_days')
    .update({ status: 'closed', closed_at: now, closing_cash: countedCash ?? null })
    .eq('id', dayId)

  return { error: dayErr || null }
}
