// All Supabase read queries used across the app.
// Each function returns { data, error } from the supabase client directly,
// or throws — callers decide how to handle errors.

import { supabase } from './supabase'

// ---- Master data -------------------------------------------------------

export async function fetchWarungs() {
  return supabase
    .from('warungs')
    .select('id, name, tax_enabled, tax_rate, cash_rounding')
    .order('id')
}

// Returns menu items with their price/cost for the given warung.
// Items that have no price row for this warung are excluded (not offered here).
// Each row: { id, name, category, track_stock, price, cost }
export async function fetchMenuWithPrices(warungId) {
  const { data, error } = await supabase
    .from('prices')
    .select(`
      price,
      cost,
      menu_items (
        id,
        name,
        category,
        track_stock,
        active
      )
    `)
    .eq('warung_id', warungId)

  if (error) return { data: null, error }

  // Flatten: one object per menu item, active only.
  const flat = data
    .filter((row) => row.menu_items?.active)
    .map((row) => ({
      id: row.menu_items.id,
      name: row.menu_items.name,
      category: row.menu_items.category,
      track_stock: row.menu_items.track_stock,
      price: row.price,
      cost: row.cost,
    }))

  return { data: flat, error: null }
}

export async function fetchEmployees(warungId) {
  const query = supabase
    .from('employees')
    .select('id, name, warung_id, shift')
    .eq('active', true)
    .order('name')

  if (warungId) query.eq('warung_id', warungId)

  return query
}

export async function fetchAllMenuItems() {
  return supabase
    .from('menu_items')
    .select('id, name, category, track_stock, active')
    .order('category')
    .order('name')
}

export async function fetchAllPrices() {
  return supabase
    .from('prices')
    .select('id, warung_id, menu_item_id, price, cost')
}
