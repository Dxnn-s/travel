# Turn on accounts

The map works with nothing set up. Social features stay hidden until `js/config.js` has a real Supabase URL and anon key. Do these steps in order. Use the **anon public** key only. Never put the service-role key in `js/config.js`, in git, or in the browser.

1. Create a free project at [supabase.com](https://supabase.com). Pick a region close to you. Wait until the project finishes starting.

2. Open **SQL Editor → New query**, paste the whole of `supabase/schema.sql`, and run it. You should see success, not an error. Running it again updates the policies and functions and does not delete data.

3. Open **Authentication → Sign In / Providers** (sometimes labeled **Providers**) and leave **Email** enabled. That one provider covers both password sign-in and email links. Leave **Confirm email** on so a person proves they own the address. For a quick private test you can turn it off; turn it back on before anyone else signs up.

4. Open **Authentication → URL Configuration**.
   - **Site URL:** `https://dxnn-s.github.io/travel/`
   - **Redirect URLs:** add `https://dxnn-s.github.io/travel/**`
   - If you try sign-in on your own computer, also add `http://localhost:8000/**` and `http://127.0.0.1:8000/**`. Remove those before you rely on the public site.

5. Open **Authentication → Emails** (or **SMTP Settings**) and set a custom SMTP provider before you invite friends. Supabase’s built-in mailer is only for trying the flow: it is heavily rate-limited and often delivers only to the addresses on the project. A free mailbox from your own provider is enough. The default templates work; they use the Site URL from step 4.

6. Open **Project Settings → API**. Copy the **Project URL** and the **anon public** key. Do not copy the service-role key.

7. In `js/config.js`, replace the two placeholders:

   ```js
   window.TRAVEL_CONFIG = {
     supabaseUrl: "https://YOUR_PROJECT.supabase.co",
     supabaseAnonKey: "YOUR_ANON_KEY",
     oauth: []
   };
   ```

   `supabaseUrl` is the Project URL (no path after `.co`). `supabaseAnonKey` is the anon public key, a long JWT with three parts. Leave `oauth` as `[]` unless you do the optional step below.

8. Commit `js/config.js` and push to `main`. GitHub Pages serves the repository root, so the live site picks it up on the next deploy. Reload `https://dxnn-s.github.io/travel/`. The header should say **Sign in** instead of “Accounts not configured”.

9. Create your account on the site (display name, username, email, password — or an email link). Usernames are 3–20 characters: lowercase letters, numbers and underscore. Friends add you by that username. Then send them the site link so they can do the same.

## Optional: Google or GitHub

Password and email link are enough. To add a provider:

1. In Supabase, open **Authentication → Sign In / Providers**, enable **Google** or **GitHub**, and fill in the client id and secret from that provider. The callback URL Supabase shows (`https://<project-ref>.supabase.co/auth/v1/callback`) has to be listed in the provider’s console.
2. In `js/config.js`, set `oauth` to `["google"]`, `["github"]`, or both, and push to `main`.

The buttons appear on the sign-in sheet only after that array lists them. If a provider is not actually enabled, Supabase returns an error on the sheet and the rest of the site keeps working.

## What the database allows

- A person can read and change their own profile, saved places and visited places.
- Accepted friends can read each other’s saved and visited places. Pending requests cannot.
- A person can read a party only when they are invited or have joined. They can propose activities, join one, and mark it done only after they have joined.
- Invite codes are 12 hex characters. `join_party_by_code` is the only way to join with a code. The anon key can preview a party name from a code and look up a username; it cannot read anyone’s places or parties.

Keep **API → Exposed schemas** at the default (`public` only). The `private` schema is triggers and helpers and must stay off that list.

## Try it locally

From this folder:

```bash
python3 -m http.server 8000
```

Open `http://localhost:8000`. Opening `index.html` from disk will not load the place data. Add the localhost redirect URL from step 4 before using an email link locally.
