# Putting Debate Tab online — step by step

No coding needed. You will create two free accounts and copy a few values between them.
Budget about 30–45 minutes the first time.

- **Supabase** stores the data (teams, ballots, results) and sends the sign-in emails.
- **Vercel** runs the website itself.
- **GitHub** (you already have it) holds the code; Vercel reads it from there.

Keep a notes file open: you will copy four values from Supabase and paste them into Vercel.

---

## Step 0 — Put the code on the `main` branch

Vercel publishes whatever is on the `main` branch of your GitHub repository
(`campus-chronicle`). Right now the code is on a work branch.

1. Open your repository on github.com.
2. Open the **Pull requests** tab. If there is a pull request for the branch
   `claude/happy-goldberg-5lj8gw`, open it and click **Merge pull request**, then
   **Confirm merge**.
   (No pull request yet? Ask Claude to open one, or click **Compare & pull request** on the
   yellow banner GitHub shows, then **Create pull request**, then merge it.)

---

## Step 1 — Create the Supabase project (the database)

1. Go to **supabase.com** → **Start your project** → sign up.
   **Use the same email address you want to sign in to the tab room with.**
   (Supabase's built-in email sender only delivers sign-in links to people in your Supabase
   team — see "Adding more tab staff" below.)
2. Click **New project**. Give it a name (e.g. `debate-tab`), choose a database password
   (save it in your notes; you won't need it day to day) and the region closest to your
   tournament. Click **Create new project** and wait a minute or two until it is ready.

### 1a. Create the tables (run four files, in order)

1. In the left sidebar open **SQL Editor**, then **New query**.
2. In another browser tab, open your GitHub repository and go to `supabase/migrations/`.
3. Open **`0001_init.sql`** → click the **Copy raw file** button (two overlapping squares).
   Paste into the Supabase SQL editor and click **Run**. You should see "Success. No rows
   returned".
4. Clear the editor (or start a **New query**) and do the same for **`0002_import.sql`**.
5. Then the same for **`0003_rounds_ballots.sql`**.
6. And finally **`0004_grants.sql`** (gives the app permission to use the tables).

Run them only once, and in this order. If one shows an error, stop and send the error text
to Claude.

### 1b. Copy the keys

Open **Project Settings** (gear icon at the bottom of the sidebar):

- **Project URL** — looks like `https://abcdefgh.supabase.co`
  (under **Data API** or **API**, depending on the dashboard version).
- Under **API Keys**: the **anon / public** key and the **service_role** key.
  If you see a tab called **Legacy API keys**, use the keys there.
  (The newer *publishable* key works in place of *anon*, and the *secret* key in place of
  *service_role*.)

> The **service_role / secret** key is a master key. Paste it only into Vercel (next step).
> Never put it in a chat, an email or a public file.

---

## Step 2 — Create the website on Vercel

1. Go to **vercel.com** → **Sign up** → **Continue with GitHub**.
2. Click **Add New… → Project**, find `campus-chronicle` and click **Import**.
   (If it isn't listed, click **Adjust GitHub App Permissions** and allow Vercel to see it.)
3. **Before you click Deploy**, open **Environment Variables** and add these four:

   | Name | Value |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | the Project URL from step 1b |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the anon / public key |
   | `SUPABASE_SERVICE_ROLE_KEY` | the service_role / secret key |
   | `NEXT_PUBLIC_SITE_URL` | leave out for now — added in step 3 |

4. Click **Deploy**. After 1–3 minutes you get a web address like
   `https://campus-chronicle-xyz.vercel.app`. That is your app.

---

## Step 3 — Connect the two (sign-in links and judge links)

1. Back in **Supabase → Authentication → URL Configuration**:
   - **Site URL**: your Vercel address, e.g. `https://campus-chronicle-xyz.vercel.app`
   - **Redirect URLs** → **Add URL**: `https://campus-chronicle-xyz.vercel.app/**`
   - Save.
2. In **Vercel → your project → Settings → Environment Variables**, add
   `NEXT_PUBLIC_SITE_URL` = your Vercel address (no slash at the end). This is the address
   printed in judge links and QR codes.
3. In **Vercel → Deployments**, open the menu (⋯) on the latest one → **Redeploy**.
   (Settings starting with `NEXT_PUBLIC_` only take effect after a redeploy.)

---

## Step 4 — First sign-in and a test tournament

1. **Create your login** (no email needed): in **Supabase → Authentication → Users** click
   **Add user → Create new user**. Enter your email and a password, tick
   **Auto Confirm User**, click **Create user**.
   (If your email is already in the list from an earlier attempt, delete that user first —
   ⋯ → **Delete user** — then create it again with a password.)
   Open `https://<your-address>/admin`, enter the same email and password, click **Log in**.
   You can change your password later at the bottom of the tab room page.
2. Under **New tournament**, enter a name, a short name (it becomes the web address, e.g.
   `/t/uni-open-2027`) and the format (Asian Parliamentary is the default). Click **Create tournament**.
3. **Settings**: check number of preliminary rounds, break size, silent rounds, score ranges
   and judges per room (1 or 3).
4. **Import**: upload, in this order — **teams**, **judges**, **rooms**, **conflicts**.
   Each tab has a **Download template** link. Fill the template in Excel or Google Sheets,
   save as **CSV**, upload. The app checks every row and shows mistakes with line numbers;
   nothing is saved until the file is clean. Samples: `docs/samples/` in GitHub.
5. **Participants**: check judge ratings (higher = stronger; strongest judges chair the top
   rooms). Click **Print QR cards for judges**, print, cut, hand out. Or use **copy link** and
   send each judge their link privately. Judges need no password.

Tip: do a full practice run with a test tournament (a few fake teams and judges, with your
own phone as the judge) before the real event. Delete it afterwards under
**Settings → Danger zone**.

---

## Running a round (on the day)

On the **Dashboard**:

1. **Generate Round 1 draw** (later rounds are generated automatically when you confirm the
   previous round).
2. Open the round. Check the draw. Fix anything by **dragging** a team or judge onto another
   to swap them (on a tablet: tap one, then tap the other). Warnings (e.g. a judge conflict)
   appear next to the room. Click **Save changes**.
3. **Release draw** — judges and the public now see their rooms.
4. Type the motion → **Save motion** → **Release motion** when it is announced.
5. Judges fill in the ballot on their phones, check the summary screen and submit. Watch
   the board: rooms turn from *pending* to *partial* to *submitted*. If a judge has a
   problem, enter or correct their ballot yourself from the round page (every change is
   kept in the **Audit log**).
6. When all rooms are in, click **Confirm results**. Standings update and the next round's
   draft is generated. If the panel disagreed about who spoke, the room shows **conflict** —
   correct the ballot first.

**Silent rounds** (usually the last prelims): results stay hidden from the public until you
reveal them (**Settings → Silent rounds → Reveal silent round results**).

**Break**: on the **Break** page click **Generate break**, check it, then click
**Create … draw** for each elimination round in turn. They run like normal rounds; the winner moves on.

**Exports**: Results page → **CSV** (opens in Excel) or **PDF** for team standings, speaker
tab, reply tab, break and any round's draw.

Public site: `https://<your-address>/t/<short-name>` — put it on a slide or a QR code.

---

## Adding more tab staff

1. Create their login in **Supabase → Authentication → Users → Add user → Create new user**
   (email + a temporary password, tick **Auto Confirm User**). Send them the password
   privately; they can change it after logging in.
2. In the tournament's **Settings → Tab room team**, add their email as **Tab director** or
   **Tab assistant** (assistants can enter ballots only).

---

## If something goes wrong

| Problem | What to do |
|---|---|
| Can't log in | Check the email and password. Make sure the user exists in Supabase → Authentication → Users and is confirmed. |
| Sign-in email never arrives | Log in with the password instead. (Emails only reach your Supabase team's addresses and are limited to a few per hour.) |
| Sign-in link says "link expired / invalid" | Log in with the password, or request a new link and open it on the same device and browser. |
| Page says "Missing environment variable" | A variable in Vercel is missing or misspelled. Fix it, then **Redeploy**. |
| Judge says "link not valid" | Copy their link again from **Participants** (or click **new link** if it leaked — the old one stops working). |
| Judge has bad signal | They can keep scoring offline; the ballot is saved on the phone and sent when the signal returns. Their screen says when it has been received. |
| A judge submitted the wrong ballot | Ballots lock once sent. Correct it from the round page; the audit log keeps both versions. |

Free plans are enough for a tournament of this size. Supabase pauses free projects after a
week without use — open the dashboard and click **Restore** if that happens. Do a test
sign-in the day before the event.
