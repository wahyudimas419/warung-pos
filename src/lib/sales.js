// Sale write operations and DB→app data transformation.
// All money is integer Rupiah — no floats anywhere.

import { supabase } from './supabase'

// Normalize a DB sale row (+ nested sale_items) into the app's sale shape.
// This is the single place that maps DB column names → app field names.
export function transformSale(dbSale) {
  const items = (dbSale.sale_items || []).map((i) => ({
    id: i.menu_item_id,
    name: i.name,
    qty: i.qty,
    price: i.price,  // integer Rupiah — snapshot at sale time
    cost: i.cost,    // integer Rupiah — snapshot at sale time
  }))
  return {
    id: dbSale.id,
    ts: new Date(dbSale.sold_at).getTime(),
    warungId: dbSale.warung_id,
    businessDayId: dbSale.business_day_id,
    cashSessionId: dbSale.cash_session_id,
    type: dbSale.order_type,
    method: dbSale.method,
    items,
    subtotal: dbSale.subtotal,
    discount: dbSale.discount,
    tax: dbSale.tax,
    taxRate: Number(dbSale.tax_rate),
    rounding: dbSale.rounding,
    total: dbSale.total,
    cashGiven: dbSale.cash_given,
    // Derived — not stored separately; computed from snapshots.
    cost: items.reduce((s, i) => s + i.cost * i.qty, 0),
    voided: dbSale.voided,
    voidReason: dbSale.void_reason,
    voidedAt: dbSale.voided_at ? new Date(dbSale.voided_at).getTime() : null,
  }
}

// Atomically insert a sale + its line items via the record_sale Postgres function.
// Returns { data: saleId, error }.
export async function recordSale({
  warungId, businessDayId, cashSessionId,
  orderType, method,
  subtotal, discount, tax, taxRate, rounding, total, cashGiven,
  items,
}) {
  return supabase.rpc('record_sale', {
    p_warung_id:       warungId,
    p_business_day_id: businessDayId,
    p_cash_session_id: cashSessionId,
    p_order_type:      orderType,
    p_method:          method,
    p_subtotal:        subtotal,
    p_discount:        discount,
    p_tax:             tax,
    p_tax_rate:        taxRate,
    p_rounding:        rounding,
    p_total:           total,
    p_cash_given:      cashGiven,
    p_items: items.map((it) => ({
      menu_item_id: it.id,
      name:         it.name,
      qty:          it.qty,
      price:        it.price,
      cost:         it.cost,
    })),
  })
}

// Mark a sale as voided. Voids are never deleted — they stay visible for audit.
// Voided sales are excluded from all revenue/cost/profit/cash reconciliation totals.
export async function voidSale(saleId, reason) {
  return supabase
    .from('sales')
    .update({
      voided: true,
      void_reason: reason,
      voided_at: new Date().toISOString(),
    })
    .eq('id', saleId)
}

// Fetch all sales (+ line items) for a business day, newest first.
// Returns them in app format via transformSale.
export async function fetchBusinessDaySales(businessDayId) {
  const { data, error } = await supabase
    .from('sales')
    .select(`
      id, warung_id, business_day_id, cash_session_id,
      sold_at, order_type, method,
      subtotal, discount, tax, tax_rate, rounding, total, cash_given,
      voided, void_reason, voided_at,
      sale_items (id, menu_item_id, name, qty, price, cost)
    `)
    .eq('business_day_id', businessDayId)
    .order('sold_at', { ascending: false })

  if (error) return { data: null, error }
  return { data: data.map(transformSale), error: null }
}
