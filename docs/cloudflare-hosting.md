# Hosting OpenFieldView on Cloudflare (openfieldview.org)

The site is one Cloudflare Worker named `openfieldview` ([`wrangler.jsonc`](../wrangler.jsonc)). It serves the built app from `dist/` and answers `/api` with the code in [`worker/`](../worker). Accounts, field books and the list of files are in a **D1** database, and the uploaded files are in an **R2** bucket, both named `openfieldview`.

Cloudflare's **Workers Builds** watches this repo: every push to `main` (which includes every merged pull request) runs the tests, builds, and deploys to https://openfieldview.org. Other branches and pull requests get a separate preview address and never replace the live site (see [Preview links](#preview-links)).

Steps 1 to 4 put the site on the domain (about 20 minutes). Step 5 switches on accounts and field books (about 15 minutes). Do them in order.

## 1. Create the Worker from the GitHub repo

1. Sign in at <https://dash.cloudflare.com>.
2. Left sidebar: **Workers & Pages** → **Create application**. Stay on the **Workers** side (not Pages).
3. Pick the option to start from a Git repository (labelled **Import a repository** or **Connect GitHub**; Cloudflare renames it now and then). The first time, Cloudflare sends you to GitHub to install its app: choose **Only select repositories → hallahan/OpenFieldView** and click **Install & Authorize**. Back in Cloudflare, pick `OpenFieldView` in the list.
4. Fill in the settings:

   | Field | Value |
   | --- | --- |
   | Project name | `openfieldview` (must match `name` in `wrangler.jsonc`, or the build fails) |
   | Build command | `npm test && npm run build` |
   | Deploy command | `npx wrangler deploy` (the default) |
   | Non-production branch deploy command | leave the default (`npx wrangler preview`) |
   | Path / root directory | leave empty (`/`) |

5. Click **Deploy**. The first build takes a few minutes. It fails until step 5 is done, because the Worker needs its database.

You can change any of these later under the Worker's **Settings → Build**. Check there that **Branch control → Production branch** is `main` and **Builds for non-production branches** is on (that gives each pull request a preview link, which Cloudflare posts as a comment on the PR; turn it off if you don't want those).

## 2. Put it on openfieldview.org

1. In the Worker, open **Settings → Domains & Routes → Add → Custom domain**.
2. Type `openfieldview.org` and click **Add domain**. Cloudflare creates the DNS record and the HTTPS certificate itself. If it complains that a record already exists, go to **openfieldview.org → DNS → Records**, delete the old A/AAAA/CNAME records for `openfieldview.org` (the apex, shown as `@` or the bare name), and try again.
3. Wait until the domain shows **Active** (usually a minute or two), then open https://openfieldview.org.

## 3. Send www.openfieldview.org to openfieldview.org

1. Open **openfieldview.org → DNS → Records → Add record**: Type **AAAA**, Name `www`, IPv6 address `100::`, Proxy status **Proxied** (orange cloud). This address goes nowhere on purpose; it only lets Cloudflare answer for `www`.
2. Open **openfieldview.org → Rules → Overview → Create rule → Redirect Rule** and pick the template **Redirect from WWW to Root**. Check it targets `https://openfieldview.org` and keeps the query string, then click **Deploy**.

## 4. Turn off GitHub Pages

Once openfieldview.org works:

1. <https://github.com/hallahan/OpenFieldView/settings/pages> → **Unpublish site** (in the box at the top that shows the live address). The old https://hallahan.github.io/OpenFieldView/ address stops working.

GitHub Actions (the **Test** workflow) still runs the tests on every pull request; it no longer deploys anything.

## 5. Accounts and field books

### 5a. Let the build create the database

The build makes the D1 database and the R2 bucket itself the first time it deploys, but the access token Cloudflare gave it can't touch D1 yet.

1. In the Worker, open **Settings → Build** and note the name under **API token**.
2. Click your profile icon (top right) → **My Profile** → **API Tokens**. Find that token → **⋯** → **Edit**.
3. Under **Permissions**, click **Add more** and choose **Account** · **D1** · **Edit**. Then **Continue to summary** → **Update token**.

If you'd rather not change the token, create the database by hand instead: **Storage & Databases → D1 SQL Database → Create**, name it `openfieldview`, then copy its **Database ID** into `wrangler.jsonc` as `"database_id"` next to `"database_name"`. The ID isn't a secret. The Worker creates its own tables the first time it runs; there's no migration step.

### 5b. Switch on R2

1. Left sidebar: **Storage & Databases → R2 Object Storage**. If Cloudflare asks you to add R2 to the account, do that; it needs a payment method on file but the free allowance applies.
2. A bucket named `openfieldview` is made on the first deploy. If you already made one with that name, it's used as it is.

### 5c. Make a Turnstile widget

Turnstile is the check that keeps robots from signing up. Usually nobody sees it.

1. Left sidebar: **Turnstile** → **Add widget**.
2. Name it `OpenFieldView signup`. Under hostnames add `openfieldview.org`, and your `workers.dev` address (`<your-account>.workers.dev`) so preview links work too. Widget mode **Managed**. Click **Create**.
3. Keep the page open: it shows a **Site Key** and a **Secret Key** for the next step.

### 5d. Add the secrets

In the Worker, open **Settings** and find **Runtime variables and secrets**, with its switch on **Production**. Click **Add variable** and add these four, each with the type **Secret**, then **Deploy**:

| Name | Value |
| --- | --- |
| `ADMIN_EMAIL` | the email address the admin signs in with |
| `ADMIN_PASSWORD` | a setup password, used once in step 5e |
| `TURNSTILE_SITE_KEY` | the Site Key from step 5c |
| `TURNSTILE_SECRET` | the Secret Key from step 5c |

Further down the same page, the **Builds** section has a list of its own called **Variables and secrets**. That one is the wrong place: only the build can read it, the running site can't. If the secrets end up there, signing in as the admin fails and the sign-in page says the Worker can't see `ADMIN_EMAIL` or `ADMIN_PASSWORD`.

Without the Turnstile pair, signup still works but has no robot check, and the Admin page says so. To check the pair arrived, open `https://openfieldview.org/api/session`: `turnstileSiteKey` should show your Site Key, not `null`.

### 5e. Deploy and become the admin

1. Start a build: merge the pull request, or in the Worker open **Deployments** and retry the last build.
2. Open https://openfieldview.org, tap **Sign in**, and sign in with `ADMIN_EMAIL` and `ADMIN_PASSWORD`. That makes the admin account. Nobody else can sign up with that email.
3. Open **Account** and change the password to your real one. The setup password stops working for good once the admin account exists, so you can delete the `ADMIN_PASSWORD` secret.
4. Open **Admin**. From there: every account and what it uses, a per-account upload limit, set a password for someone who forgot theirs (there's no email, so that's how resets work), keep original photos for an account, disable or delete an account, **Pause signups**, the cap on what the whole site may store, and **Feature libraries for everyone**: add the `.fxl` libraries your crews code with (an agency's, or the one that came with the data collector) and every job coded with one is drawn with it, for anyone who opens it. They go into the bucket, not the repository.

### 5f. Let problem reports become GitHub issues

**Report a problem** in the app files an issue on this repository. For that the Worker needs a GitHub token that may open issues and nothing else:

1. On GitHub, open your **Settings → Developer settings → Personal access tokens → Fine-grained tokens** and click **Generate new token**.
2. Name it `OpenFieldView problem reports`. Pick an **Expiration**: a token that expires has to be replaced on that day, and until it is, reports are kept on the Admin page instead of becoming issues.
3. **Repository access → Only select repositories**, and choose `OpenFieldView`.
4. **Permissions → Repository permissions → Issues → Read and write**. Leave everything else as it is (GitHub adds read-only Metadata by itself).
5. **Generate token** and copy it.
6. In the Worker, under **Runtime variables and secrets** (Production, as in step 5d), add `GITHUB_TOKEN` with the type **Secret** and the token as its value, then **Deploy**.

The Admin page's **Problem reports** card says whether the token arrived. The issues are opened by the account that made the token and get the label `user report`.

Without the token nothing is lost: reports are kept on the Admin page, where **File on GitHub** files one later. A fork that wants its issues elsewhere sets `GITHUB_REPO` to `owner/name`. Previews never file issues, even with a token.

A report never carries the reporter's name or email, the file's name or a field book's address, because the issue is public. A file sent with a report stays in the bucket under `reports/` and is downloaded from the Admin page. The limits: five reports an hour from one network, sixty a day for the whole site, 50 MB a file, and the files count toward the site's storage cap. **Switch reports off** on the Admin page closes the form and points people to GitHub instead.

## Preview links

For every branch but `main`, Workers Builds runs `npx wrangler preview`, and Cloudflare posts the preview's address on the pull request. A preview gets only what the `previews` block in [`wrangler.jsonc`](../wrangler.jsonc) gives it; it doesn't share the live site's database, bucket or secrets. That's deliberate: the Worker creates and changes its own tables, so a preview on the live database could alter it before the change is merged.

The block is empty in the repository and gets filled in during the build, so there's nothing to set up by hand. `npm run build` first runs [`scripts/preview-storage.mjs`](../scripts/preview-storage.mjs). In Cloudflare's build of any branch but `main`, that script finds or creates a D1 database and an R2 bucket, both named `openfieldview-preview`, and writes them into the build's own copy of `wrangler.jsonc`. It uses the build's API token, the same one that made the live site's database and bucket (step 5a), and it does nothing on `main` or on your own computer.

All previews share that one database and bucket. Everything in them is test data, and it counts toward the same R2 allowance as the live site. You can delete both whenever you like; the next preview build makes them again.

If the script can't set them up, the preview is still built, with accounts switched off, and its front page says why.

Previews have their own secrets too. To sign in as the admin on a preview, set `ADMIN_EMAIL` and `ADMIN_PASSWORD` for previews: under **Runtime variables and secrets**, switch from **Production** to **Previews Base** and add them there, or run `npx wrangler preview base-config secret put ADMIN_EMAIL` (and the same for `ADMIN_PASSWORD`). A preview picks them up when it's first created, so add them before opening the pull request. Without them a preview still has signup and field books, just no admin.

## Keeping the bill small

Everything but file storage fits Cloudflare's free allowances, and the app has limits on the rest:

- **Storage (R2).** The first 10 GB are free; after that it's about 2 cents per GB a month ($0.0185 from January 2027). The site stops taking uploads at 100 GB in total, so the most storage can cost is about $1.70 a month. Change that cap on the Admin page: at 10 GB or less the bill stays at zero. Each account has its own limit, 100 MB by default.
- **Uploads and downloads (R2 operations).** 1 million writes and 10 million reads a month are free. An account can add at most 3,000 files a day.
- **Database (D1) and the Worker.** On the free plan these stop for the day when the allowance runs out; they don't bill. The Worker's allowance is 100,000 requests a day, which only counts the API and field book pages, not the app's own files.
- **Signup.** Turnstile, and ten signups an hour from one network. **Pause signups** on the Admin page closes the door if something gets through.

R2 is the only part that can cost money. To hear when it starts to, set a budget alert: **Manage Account → Billing → Billable Usage → Create budget alert**, with a threshold of 1 dollar and your email. It sends an email when the month's charges pass that amount; it doesn't stop anything.

Passwords are hashed with PBKDF2 at 10,000 rounds, a light setting chosen to fit the free plan's 10 ms of processor time per request. On the Workers Paid plan (5 dollars a month), raise `ITERATIONS` in [`worker/crypto.ts`](../worker/crypto.ts); each account moves to the stronger hash the next time it signs in.

## Day to day

- Merge a pull request (or push to `main`): Cloudflare builds and deploys in a few minutes. Progress and logs: Worker → **Deployments**.
- A failed build or failed test leaves the previous version live.
- Roll back: Worker → **Deployments** → pick an earlier version → **Deploy**… (rollback). The database and the files aren't rolled back.
- To look at what's stored: **Storage & Databases → R2 Object Storage → openfieldview** is laid out as `<email>/<book code>-<book name>/<upload time>/<file>`, with the shared feature libraries in `shared/feature-libraries/`.
- From a computer, `npm run deploy` deploys by hand (needs `npx wrangler login` once).
