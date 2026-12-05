/* Supabase settings for accounts, friends and parties.
   Leave the placeholders as they are and the map stays read-only:
   social controls stay hidden, with a short "Accounts not configured" note.
   Steps: SETUP.md

   The anon key is meant to be public — it ships in the browser, and
   Row Level Security is what protects the data. Never put the
   service-role key in this file or anywhere in the repo. */
window.TRAVEL_CONFIG = {
  supabaseUrl: "https://YOUR_PROJECT.supabase.co",
  supabaseAnonKey: "YOUR_ANON_KEY",
  // Optional. After enabling a provider in Supabase, add "google" or "github".
  oauth: []
};
