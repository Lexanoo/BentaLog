# BentaLog

Sales, inventory and reports for small shops. Owners and staff sign in with email or Google through **Firebase Authentication**; shops, sales, products and photos live in **Supabase** (Postgres) and sync live between devices. Both run on free plans, with no billing account needed: Firebase's free Spark plan for sign-in, Supabase's free plan for everything else.

## What it does

- **Sell**: tap products into a sale, take cash, e-wallet, card or pay-later, or charge online through **HitPay** (QR Ph or a payment link) and have the sale marked paid by itself. Scan barcodes with the phone camera or a USB/Bluetooth scanner.
- **Dashboard**: one day, 7 or 30 days, each compared with the period before (today is compared with yesterday *up to the same time*). Insights point at what to do next: restock, collect pay-later sales, save the day's closing.
- **History**: sales for any date range, grouped by day, with search and filters (payment, unpaid, late, voided, staff), plus the **stock log** (deliveries and corrections). Export to CSV.
- **Inventory**: stock on hand, stock value, and when each product will run out at the recent pace. Tap a product for its **stock card**: every sale, void, delivery and correction with the running balance.
- **Restocking** (owners): **Receive stock** enters a whole delivery at once (supplier, invoice no., cost per unit). **Add what's running low** fills in suggested amounts that last *N* days (Settings). **Adjust stock** removes damaged or lost items, adds found ones, or sets a counted amount.
- **Reports**: a **Sales report** (totals, trend, payment methods, categories, products, profit, busiest times, staff, voids) and an **Inventory report** (stock value, movement in the period, reorder list, products that aren't selling). Export CSV, or Print / Save as PDF.
- **Search everything**: press **Ctrl K** (⌘K on a Mac) or **/** to jump to a screen, run an action, add a product to the sale or open a receipt.
- Light and dark mode (My account → Appearance), a bottom tab bar on phones, and charts you can hover or step through with the arrow keys.

Products can have a **cost price** (for profit and stock value) and their own **low-stock alert level**. Cost and profit are shown to owners only.

**Product photos**: add a picture when adding or editing a product. Tap the photo box to take one with the phone camera or pick one, drop a file on the form, or paste an image (Ctrl V / ⌘V). Photos show on the Sell tiles, in the cart, Inventory, stock cards, Receive stock and Search; products without a photo get a coloured tile with their initials. Pictures are shrunk on the device to about 800 px (usually under 100 KB) before uploading, which also removes hidden camera details such as location.

**Adding products quickly**: the form asks for the photo, name and price first; barcode, unit, sold-in steps and the alert level sit under **More details**. **Save & add another** keeps the category, unit and step for the next product. Tap an existing category to reuse it. When an owner scans a barcode that no product has, BentaLog offers to add it as a new product with the barcode filled in.

## 1. Set up (once, free)

### Firebase: sign-in

1. In your project at [console.firebase.google.com](https://console.firebase.google.com) (the free **Spark** plan is enough), open **Build → Authentication → Sign-in method** and turn on **Email/Password** and **Google**. Firebase creates the Google sign-in client itself.
2. **Authentication → Settings → Authorized domains**: `localhost` is there already. Add your real address later (e.g. `yourshop.netlify.app`).
3. **Project settings (gear icon) → General → Your apps → Web (`</>`)**: copy `apiKey`, `authDomain`, `projectId` and `appId` into `firebase: {…}` in `js/config.js` (copy [js/config.example.js](js/config.example.js) first if it isn't there).

### Supabase: data, photos, live updates

1. Create a free project at [supabase.com/dashboard](https://supabase.com/dashboard). Pick a region near your shop (e.g. Singapore).
2. **Authentication → Sign In / Providers → Third-Party Auth → Add provider → Firebase**, and enter your Firebase **Project ID** (e.g. `bentalog-c934e`). Supabase then accepts your Firebase sign-ins and refuses tokens from any other Firebase project.
3. Open [supabase/schema.sql](supabase/schema.sql). If your Firebase project ID isn't `bentalog-c934e`, change it in `firebase_project()` near the top.
   Then **SQL Editor → New query**: paste the whole file and click **Run**. It creates the tables, the security rules, the live-update setup and the `product-photos` bucket. It's safe to run again after updating BentaLog, and it upgrades a project that has tables from an earlier version (see **Moving data in**).
4. **Project Settings → API**: copy the **Project URL** and the **publishable** key (or the older *anon public* key) into `supabaseUrl` and `supabaseAnonKey` in `js/config.js`.
   These keys are meant for browsers; the rules protect the data. **Never** put the `service_role` key in `js/config.js`.

Supabase usually expects a `role: authenticated` tag on Firebase users, which only Firebase Cloud Functions (Blaze plan) can add. BentaLog doesn't need it: signed-in requests arrive as Supabase's `anon` role carrying the verified Firebase token, and every rule checks the Firebase user id from that token (`uid()` in `schema.sql`). Someone who isn't signed in has no token and gets nothing.

### Product photos

Nothing extra to set up: `schema.sql` creates the `product-photos` bucket (pictures only, up to 2 MB each) and its rules. Supabase's free plan includes 1 GB of file storage, roughly 10,000 product photos.

## 2. Run it

The app must be opened through a web address, not by double-clicking `index.html`, because sign-in needs one.

- In a terminal in this folder: `npm start`, then open `http://localhost:5500`.
- **Or** VS Code's *Live Server* extension (right-click `index.html` → **Open with Live Server**). The app's security policy blocks Live Server's auto-reload script, so reload by hand after changes.

To put it online, upload the folder to any free static host (Netlify, Vercel, GitHub Pages, Cloudflare Pages), then add that address under **Authentication → Settings → Authorized domains** in Firebase.

Free Supabase projects **pause after a week without use**; open the dashboard and click **Restore** if that happens. A shop that sells daily keeps it awake.

## 3. Online payments with HitPay (optional)

Customers pay with **QR Ph** (any GCash, Maya or bank app) or a **payment link** (QR Ph, GCash, card and the other methods turned on in HitPay). The money goes to the shop's own HitPay account, and BentaLog marks the sale paid as soon as HitPay confirms it. Staff no longer have to check screenshots.

The HitPay API key must never be in the browser, so this part runs on **Supabase Edge Functions** ([supabase/functions/](supabase/functions/)), which are free:

1. Install the [Supabase CLI](https://supabase.com/docs/guides/cli) or use it through `npx`, and sign in and link this folder to your project (the project ref is in your Project URL, `https://<ref>.supabase.co`):
   ```
   npx supabase login
   npx supabase link --project-ref <ref>
   ```
2. Tell the functions your Firebase project ID, then deploy them (once, and again after updating BentaLog):
   ```
   npx supabase secrets set FIREBASE_PROJECT_ID=bentalog-c934e
   npx supabase functions deploy hitpay --no-verify-jwt
   npx supabase functions deploy hitpay-webhook --no-verify-jwt
   ```
   Both functions check callers themselves, so Supabase's own sign-in check is off for them: `hitpay` accepts only valid Firebase sign-ins for your project (checked against Google's public keys), and `hitpay-webhook` never trusts what it receives: it only asks HitPay's API whether that payment was really made.
3. Make a HitPay account at [hitpayapp.com](https://www.hitpayapp.com) as a Philippine business. To try first without real money, make a separate [sandbox account](https://dashboard.sandbox.hit-pay.com/register).
   In HitPay, open **Settings → API Keys** and copy the **API key**. (BentaLog doesn't need the salt.)
4. In HitPay, **Settings → Payment Methods**: turn on **QRPH** (and any others you want on payment links).
5. In BentaLog, as an owner: **Settings → Online payments (HitPay)**, paste the key and **Connect HitPay**.
   BentaLog checks the key, tells whether it's a live or a sandbox key, and adds a **QR Ph (HitPay)** payment method.
6. Optional: in the same card, copy the **webhook address** and add it in HitPay → **Developers → Webhook Endpoints** with the event `payment_request.completed`. Without it, sales still turn **Paid** while the payment screen is open, since that screen asks HitPay every few seconds.
7. Try it: in the sandbox, QR Ph isn't available, so sell something with **QR Ph (HitPay)**, pick **Payment link**, open it and pay with the test card `4242 4242 4242 4242`. The sale turns to **Paid**.
8. **Go live**: once HitPay approves your account, paste the **live** API key in the same card.

How it works on the Sell screen:

- **QR Ph on screen**: the dialog shows a QR Ph code for the exact amount. **Customer didn't pay** cancels it.
- **Payment link**: copy or share a HitPay checkout link (Messenger, SMS), for orders taken by chat.
- The sale is recorded first (receipt number, stock taken out), then waits for payment. It shows **Awaiting payment** in History, and the Dashboard lists any that are still waiting. Opening it again checks HitPay.
- **Customer didn't pay**: anyone can cancel it from the dialog or the receipt. That voids the sale and puts the items back in stock (refused if HitPay says it was paid after all).
- HitPay takes its fee from each payment; owners see the fee and what they get on the receipt.
- **Refunds** are made in the HitPay dashboard. Voiding a paid online sale in BentaLog doesn't send money back.

If something goes wrong: Supabase → **Edge Functions → hitpay → Logs** shows the server's errors. **"The payment server isn't set up yet"** means step 2 hasn't been done. In the HitPay sandbox, **Developers → Request Logs** shows each call BentaLog made.

## How people get in

- **Owner**: create an account, then **Set up a new shop**. You become its owner, with one business tab and four payment methods (Cash, E-wallet, Card, Pay later). Connecting HitPay adds a fifth, **QR Ph (HitPay)**.
- **Staff**: create an account (or use Google), then **Join a shop** with the owner's 6-character invite code. Opening the owner's invite link fills the code in. The owner approves them under **Users**.
- Owners can change roles, deactivate or remove people, and make a new invite code. Staff can sell and view the dashboard, history, inventory and reports; only owners can void sales, save closings, receive or adjust stock, or change products, businesses, settings and users. The database's security policies enforce this, not just the screens.
- Staff don't see cost prices or profit in the app. The database can't hide single columns from members, though, so someone technical could still read a product's cost.

## Security

- **Sign-in** is Firebase Authentication. Supabase checks every Firebase ID token's signature and refuses tokens from other Firebase projects; the database rules read the Firebase user id from the token (`uid()`), and the HitPay function checks the token against Google's public keys.
- **Confirmed emails only**: new email accounts get a confirmation link and stay on "Check your email" until it's opened. The database and the HitPay function also refuse any token whose email isn't confirmed (Google sign-ins always are), so an account made with someone else's address gets nothing.
- **One account per email**: people who sign in with Google set a password right after, so the same account also signs in with email and password. In Firebase, keep **Authentication → Settings → User account linking** on **Link accounts that use the same email** (the default), so an address can't get a second, separate account.
- **Row-level security** ([supabase/schema.sql](supabase/schema.sql)): every table is closed by default. Members of a shop read its data; only owners change setup, products, stock and users. People who aren't signed in get nothing.
- **Sales and stock go through the database**: `record_sale` assigns the receipt number, checks and lowers stock, works out the total and copies each product's cost in one transaction; staff can't add or edit sales any other way. `void_sale` and `move_stock` are owner-only.
- **Checks on what records hold**: units and receipt numbers can't contain markup, a product photo must be a file in this project's `product-photos` bucket under that product, a payment method's QR must be an inline PNG or JPEG, and sizes are limited.
- **Photos**: only owners upload (pictures up to 2 MB, file names the app makes) or delete them. Photo links are public but random and only shop members ever see them, so don't use product photos for anything private.
- **On screen**: text people type is escaped before it's shown, and the app strips markup characters from fields any member can write, so a crafted value can't run code on someone else's screen.
- **Content Security Policy** (in `index.html`): scripts load only from this site, Firebase/Google and the Supabase library's CDN, and data goes only to Firebase sign-in and Supabase.
- **HitPay**: API keys sit in a table no app user can read; a sale is only marked paid on HitPay's own word (the server asks HitPay's API, never trusting a notification's contents) and only when the payment covers its total; only the server can write a sale's `pay` field.

## Managing users

- **In the app** (owners): **Users** shows join requests, roles and access for your shop.
- **In Firebase**: **Authentication → Users** lists every account and lets you disable or delete one, or send a password reset.
- **In Supabase**: **Table Editor** shows `profiles` (one per person, keyed by Firebase user id) and each shop's `members`.
- Forgot password: the app sends Firebase's reset email; the link opens a Firebase page where the new password is set.

## Moving data in

**From the old browser-only version** ([legacy/BentaLog.html](legacy/BentaLog.html)) or **the Firebase version**: open the old app, go to **Settings → Download backup**, then in this app, as an owner, **Settings → Restore from backup** and pick that file. Businesses, payment methods, products, sales, stock history and closings are added to your shop; anything that already exists is skipped, so restoring twice does no harm. Product photos aren't in backups; add them again.

**From an earlier Supabase setup**: running `schema.sql` keeps the earlier data (old tables become `old_*`, or their user ids switch to text) and copies it into the new tables. Shops belonged to the earlier accounts, so access moves over by email: when someone signs in with Firebase using a **verified** email (Google sign-ins always are), they get the shop access their earlier account with that email had.
For an email-and-password Firebase account (its email isn't verified), give access in **SQL Editor** after that person has signed in to BentaLog once:
```sql
-- moves the earlier account's shop access to the Firebase account with the same email
update members m set user_id = p_new.id
from profiles p_new, profiles p_old
where lower(p_new.email) = lower('owner@example.com') and lower(p_old.email) = lower(p_new.email)
  and p_old.id <> p_new.id and m.user_id = p_old.id;
```
Check the shops in the app, then delete the `old_*` tables in Table Editor when you no longer need them.

The Firebase-only version's rules and server code are kept in [legacy/firebase/](legacy/firebase/) for reference; nothing uses them.

## Project layout

```
index.html              page shell; loads Firebase sign-in, the Supabase library and the scripts below in order
css/styles.css          all styles
js/config.js            your Firebase web config and Supabase URL/key (public values, committed so hosted copies work; format in config.example.js)
js/core/
  constants.js          fixed lists: payment types, units, number formats, roles, date ranges, icons
  utils.js              money/date/number formatting, toast, error messages, attempt(), theme, CSV download
  state.js              db (loaded shop data), me (signed-in user), state (screen state), selectors
  stats.js              sales and stock math: date ranges, totals, profit, sales pace, run-out days, reorder amounts
  charts.js             line, column, heat-grid and sparkline charts, with hover and keyboard tooltips
js/data/
  api.js                Firebase sign-in, and every Supabase call (tables, database actions, photos, live updates, HitPay)
  sample.js             sample sales, backup download and restore
js/features/            one file per screen: its view and its actions
  (sell.js also holds the online payment dialog; settings.js the HitPay connection)
  auth.js  onboarding.js  sell.js  dashboard.js  history.js  close.js  users.js  settings.js  account.js
  inventory.js          stock list, value, run-out forecast, stock card
  restock.js            Receive stock, Adjust stock, one stock movement
  products.js           the add / edit product form
  photos.js             product photos: shrinking, the photo box, thumbnails everywhere
  reports.js            Sales report and Inventory report, CSV export
  palette.js            Search everything (Ctrl K)
  scan.js               barcode scanning (camera and scanner guns)
js/app/
  render.js             draws the current screen (top tabs on computers, bottom tab bar on phones)
  motion.js             animations: sliding tabs, dialogs, numbers counting up
  events.js             ACTIONS table: data-act="name" on a button -> the function that runs; keyboard shortcuts
  main.js               startup, sign-in/out flow, opening a shop, live updates
supabase/
  schema.sql            tables, security policies, database actions, live updates, the photo bucket
  functions/_shared/hitpay.ts   HitPay API calls and the "was it paid?" check, used by both functions
  functions/hitpay/            server code the app calls: HitPay connect, charge (QR Ph / link), check, cancel
  functions/hitpay-webhook/    HitPay calls this when a payment is made; it asks HitPay to confirm
  config.toml           Supabase CLI settings: Firebase as third-party sign-in; the functions check callers themselves
legacy/                 the old browser-only version, and the Firebase version's rules and server code
```

## Data layout (Postgres)

```
profiles          id (= Firebase user id), name, email, avatar, provider, last_login
workspaces        id, name, settings, join_code, created_by, hitpay {connected, live, since}
members           workspace_id + user_id, role, status, name, email, avatar, last_seen
stores            id, workspace_id, name, prefix, seq (last receipt number)
payment_methods   id, workspace_id, name, kind (cash | digital | online | credit), active, qr, account
products          id, workspace_id, store_id, name, category, sku, price, cost, unit, step, stock, reorder, active, photo, photo_path
sales             id, workspace_id, store_id, receipt_no, ts, items [{pid, name, price, cost, qty, unit}], total, method_id, …, unpaid,
                  pay {mode, status (awaiting | paid | failed | cancelled), qr, url, channel, fee, net, paymentId}
stock_moves       id, workspace_id, store_id, kind (restock | adjust | count), ts, items [{pid, name, unit, qty, cost, before, after}],
                  total, supplier, ref, note, reason, by_name, by_user
closings          id (storeId_day), workspace_id, store_id, day, expected, counted, diff
hitpay_keys       the shop's HitPay API key, live or sandbox (server only)
hitpay_refs       which sale a HitPay payment request belongs to (server only)
paymongo_keys/refs  from the earlier PayMongo version; unused
storage: product-photos/{shop}/{product}/{random}.webp
```

Times are milliseconds since 1970 (JavaScript's `Date.now()`).
`cost` on a sale line is the product's cost price when it was sold, so profit stays right after cost prices change.
`reorder` is a product's own low-stock alert level; blank uses the shop's default from Settings.

## Debugging tips

- **What does this button do?** Find its `data-act` value in [js/app/events.js](js/app/events.js). The `ACTIONS` table names the function it runs.
- **What's loaded?** In the browser DevTools console, type `db`, `me` or `state`.
- **A save failed?** The error shows on screen in plain words, and the full error is in the console (`console.error`).
- **"You don't have permission"** means a security policy refused it: the user isn't an active member or owner of that shop. **"The database isn't set up yet"** means `schema.sql` hasn't been run.
- **Receipt numbers and stock** are handled by `record_sale` in [supabase/schema.sql](supabase/schema.sql), in one transaction, so two phones can't use the same receipt number or sell stock that isn't there. Recording a sale needs an internet connection.
- **Live updates** come from Supabase Realtime (`watchShop` in [js/data/api.js](js/data/api.js)). After a dropped connection the app reloads the shop to catch up.
- **Sales loaded at start**: the last 180 days (`salesDays` in [js/config.js](js/config.js)) plus all unpaid pay-later sales, and stock history for the same days. Older days load when History or Reports reach them.
- **"Runs out in ~N days"** divides stock on hand by the average sold per day over the last 30 days (`velocity` and `daysLeft` in [js/core/stats.js](js/core/stats.js)).
