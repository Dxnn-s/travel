/* Supabase settings for accounts, friends and parties.
   Leave the placeholders as they are and the map stays read-only:
   social controls stay hidden, with a short "Accounts not configured" note.
   Steps: SETUP.md

   The anon key is meant to be public — it ships in the browser, and
   Row Level Security is what protects the data. Never put the
   service-role key in this file or anywhere in the repo. */
window.TRAVEL_CONFIG = {
  supabaseUrl: "https://wjimmhjfiljadwfipefo.supabase.co",
  supabaseAnonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndqaW1taGpmaWxqYWR3ZmlwZWZvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY0MjQ1MTksImV4cCI6MjExMjAwMDUxOX0.SDllO37U2fuYW5hnh-DUyIJ9KN3XeY6Z6UbnBSFPRUc",
  // Optional. After enabling a provider in Supabase, add "google" or "github".
  oauth: []
};
