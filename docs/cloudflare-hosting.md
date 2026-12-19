# Hosting OpenFieldView on Cloudflare (openfieldview.org)

The site is a Cloudflare Worker named `openfieldview` that serves the built app from `dist/` ([`wrangler.jsonc`](../wrangler.jsonc)). It has no server code. Cloudflare's **Workers Builds** watches this repo: every push to `main` (which includes every merged pull request) runs the tests, builds, and deploys to https://openfieldview.org. Other branches and pull requests get a separate preview address and never touch the live site.

Cloudflare now steers new static sites to Workers rather than Pages; for a site like this one it works the same way and is free.

About 20 minutes of clicking. Do the steps in order.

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
   | Non-production branch deploy command | leave the default |
   | Path / root directory | leave empty (`/`) |

5. Open **Advanced settings → Build variables** (if you use Sign in with GitHub, see [docs/github-sign-in.md](github-sign-in.md)) and add the same three values you have under GitHub's **Settings → Secrets and variables → Actions → Variables** (copy them before step 5). The names change from `OFV_…` to `VITE_…`:

   | Variable name | Value |
   | --- | --- |
   | `VITE_GITHUB_CLIENT_ID` | same as `OFV_GITHUB_CLIENT_ID` |
   | `VITE_GITHUB_APP_SLUG` | same as `OFV_GITHUB_APP_SLUG` |
   | `VITE_AUTH_URL` | same as `OFV_AUTH_URL` |

   None of these are secret. Skip this if you never set up sign-in; the viewer works without it.
6. Click **Deploy**. The first build takes 1 to 2 minutes. When it finishes, the Worker opens with an address like `https://openfieldview.<your-account>.workers.dev`. Open it and load a sample job to check it.

You can change any of these later under the Worker's **Settings → Build**. Check there that **Branch control → Production branch** is `main` and **Builds for non-production branches** is on (that gives each pull request a preview link, which Cloudflare posts as a comment on the PR; turn it off if you don't want those).

## 2. Put it on openfieldview.org

1. In the Worker, open **Settings → Domains & Routes → Add → Custom domain**.
2. Type `openfieldview.org` and click **Add domain**. Cloudflare creates the DNS record and the HTTPS certificate itself. If it complains that a record already exists, go to **openfieldview.org → DNS → Records**, delete the old A/AAAA/CNAME records for `openfieldview.org` (the apex, shown as `@` or the bare name), and try again.
3. Wait until the domain shows **Active** (usually a minute or two), then open https://openfieldview.org.

## 3. Send www.openfieldview.org to openfieldview.org

1. Open **openfieldview.org → DNS → Records → Add record**: Type **AAAA**, Name `www`, IPv6 address `100::`, Proxy status **Proxied** (orange cloud). This address goes nowhere on purpose; it only lets Cloudflare answer for `www`.
2. Open **openfieldview.org → Rules → Overview → Create rule → Redirect Rule** and pick the template **Redirect from WWW to Root**. Check it targets `https://openfieldview.org` and keeps the query string, then click **Deploy**.

## 4. Point sign-in at the new address (only if you use Sign in with GitHub)

1. GitHub App settings (<https://github.com/settings/apps> → your app → **General**):
   - **Homepage URL**: `https://openfieldview.org/`
   - **Callback URL**: click **Add Callback URL** and add `https://openfieldview.org/` (remove the github.io ones after step 5).
   - **Setup URL**: `https://openfieldview.org/`
   - Click **Save changes**.
2. The sign-in Worker (`openfieldview-auth`): **Settings → Variables and Secrets**, edit `ALLOWED_ORIGINS` to
   `https://openfieldview.org,http://localhost:5173` and click **Deploy**.
3. On https://openfieldview.org, sign in once to check it.

Things saved in the browser (sign-in, remembered settings) belong to each address, so on every device you sign in once more at the new address.

## 5. Turn off GitHub Pages

Once openfieldview.org works:

1. <https://github.com/hallahan/OpenFieldView/settings/pages> → **Unpublish site** (in the box at the top that shows the live address). The old https://hallahan.github.io/OpenFieldView/ address stops working.
2. Optional tidy-up: the `OFV_…` variables under **Settings → Secrets and variables → Actions → Variables** are no longer used and can be deleted.

GitHub Actions (the **Test** workflow) still runs the tests on every pull request; it no longer deploys anything.

## Day to day

- Merge a pull request (or push to `main`): Cloudflare builds and deploys in about 2 minutes. Progress and logs: Worker → **Deployments**.
- A failed build or failed test leaves the previous version live.
- Roll back: Worker → **Deployments** → pick an earlier version → **Deploy**… (rollback).
- From a computer, `npm run deploy` deploys by hand (needs `npx wrangler login` once).
