// Single shared Supabase client for the whole app.
//
// The URL and the anon (public) key are read from environment variables, never
// hard-coded. Vite only exposes variables that start with VITE_ to the browser.
// These two values live in `.env.local` (which is gitignored) — see README.
//
// NOTE: the anon key is designed to be used in the browser; your data is
// protected by Row Level Security in the database, not by hiding this key.
// The SERVICE ROLE key is different — it must NEVER appear in this app.

import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!supabaseUrl || !supabaseAnonKey) {
  // A clear, early error beats a confusing blank screen later.
  throw new Error(
    'Missing Supabase config. Create warung-pos/.env.local with ' +
      'VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY, then restart `npm run dev`.'
  )
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey)
