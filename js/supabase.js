// Copy js/config.example.js to js/config.js and add your project's URL and publishable key.
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./config.js";
if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
  throw new Error("Supabase configuration missing. Create js/config.js from js/config.example.js.");
}
export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);