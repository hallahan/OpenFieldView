# Running OpenFieldView on your own server

OpenFieldView's home is Cloudflare ([cloudflare-hosting.md](cloudflare-hosting.md)), but the same site runs on a computer of your own: an office server, or the laptop in the truck. Windows is the system this is built and tested for. The server itself is plain Node.js, so macOS and Linux start it with `npm run server`.

## Start it

1. Install [Node.js](https://nodejs.org) 22.19 or later (the current LTS version is fine), and get the code: `git clone https://github.com/hallahan/OpenFieldView`.
2. Double-click **OpenFieldView Server.cmd** in the folder you cloned.

That's all. The first start takes a minute or two: it installs what the site runs on and builds the app. Then a window says where the site is, and the site opens in your browser:

```
OpenFieldView is running.

  On this computer:   http://localhost:3210
  On your network:    http://192.168.1.28:3210

  Admin sign-in:      admin@openfieldview.local
  Password:           k7m2-xq9d-4hjw   (until you set your own on the Account page)

  Files:              C:\ProgramData\OpenFieldView\files   (change it on the Admin page)
  Database:           C:\ProgramData\OpenFieldView\database
  Settings:           C:\ProgramData\OpenFieldView\server.json
```

Leave the window open. Closing it, or pressing Ctrl+C in it, stops the server. Nothing is lost: start it again and everything is as it was.

Sign in with the admin email and password from the window to get the **Admin** page. The password was made up at the first start and is kept in the settings file. Once you set a password of your own on the **Account** page, the one in the window stops working.

The first time, Windows asks whether to let the server accept connections from the network. Allow it if other computers should open the site. Without it the site still works on the server itself.

### After an update

`git pull`, then start it again. It sees that the code changed and installs and builds what is needed before it starts.

## Where everything is

One folder holds everything the server keeps. On Windows that is `C:\ProgramData\OpenFieldView`, which is where programs keep data that belongs to the computer, not to one person. (Explorer hides `ProgramData`: type the path into its address bar.) On macOS it is `~/Library/Application Support/OpenFieldView`, and on Linux `~/.local/share/openfieldview`.

| In the data folder | What it is |
| --- | --- |
| `files\` | The uploaded files, until the admin chooses another place (below). |
| `database\` | Accounts, field books and the list of files. |
| `server.json` | The server's settings. |

To keep it somewhere else, start with `--data D:\OpenFieldView`, or set the `OPENFIELDVIEW_DATA` environment variable. None of this is in the folder you cloned, so updating the code never touches it.

**To back up**, stop the server and copy the data folder (and the files, if you moved them: see below). To move the server to another computer, copy the same folder there.

## Where the files are kept

On Cloudflare, uploaded files are in the R2 bucket `wrangler.jsonc` names. A server of your own has no such bucket, so its admin chooses, under **Where files are kept** on the Admin page:

- **A folder on this server.** This is how it starts, in `files\` in the data folder. Any folder the server can write to will do: another drive, or a network share. It is made if it isn't there.
- **A Cloudflare R2 bucket.** The server sends the files to R2 with an API token. In the Cloudflare dashboard, open **R2**, then **Manage API tokens**, and create a token with **Object Read & Write**. The page shows an access key ID and a secret access key once: enter them with the account ID (on the R2 page) and the bucket's name. **List the account's buckets** fills in the names when the token is allowed to see them. A token made for one bucket can't, so type that bucket's name.

Before a place is used, the server tries it: it writes a small file there, reads it back and removes it. If that fails, nothing changes and the page says why.

Either way the files are laid out to be read by a person, the same as on Cloudflare:

```
<email>\<book code>-<book name>\<upload time, UTC>\<file>
```

In a folder, a character Windows doesn't allow in a name is written as `%` and its code: a file uploaded as `Job: 4?.jxl` is `Job%3A 4%3F.jxl` on disk, and downloads under its own name.

**Changing the place moves nothing.** New files go to the new place. Files already uploaded stay where they are and still open, because the server goes on reading from the places it used before, listed under **Still read from**. Deleting a file removes it wherever it is. **Stop reading** drops a place from that list: nothing in it is deleted, but files that are only there no longer open until you choose that place again. So to retire a place for good, copy its contents into the new one first (the layout is the same in both), then stop reading from it.

The bucket's secret access key is kept in the server's database, on the server's own disk, and is never sent back to a browser.

## The database

On Cloudflare the accounts, field books and list of files are in a D1 database. Here they are in the same kind of database, run on this computer: OpenFieldView is started by [workerd](https://github.com/cloudflare/workerd), the open-source program that runs Workers, and workerd's D1 is an SQLite file. It is in `database\` in the data folder (under `v3\d1`), and the site creates and updates its tables itself, as it does on Cloudflare. There is nothing to install or to run beside the server, and nothing leaves the computer.

The server's database is its own. It doesn't share accounts or field books with a copy of the site on Cloudflare.

## Uploading from a data collector

A data collector on the same Wi-Fi as the server uploads straight to it. Nothing goes over the internet, and it works where there is none: only the basemap is missing then.

1. On the server's computer, open the field book and press **Share**. Its link and QR code have the computer's address on the network, such as `http://192.168.1.28:3210/b/k7m2xq`, also when you opened the book at `localhost`.
2. On the data collector, point the camera at the code, or type the address in Chrome or Edge.
3. If the book has a password, type it. Nobody has to sign in, as long as **Others can add files** is on under the book's **Settings**, as it is to begin with.
4. Tap **Add a folder** and pick the job's folder, or **Add files** for some of it. On Trimble Access the jobs are in `Trimble Data/Projects`. Add the same folder again each day: only what's new is sent.

Save the page as a bookmark on the collector. The computer's address can change when it joins another network or the router starts again; a reserved address in the router's settings keeps it the same. If the page doesn't open, see that both are on the same Wi-Fi, that Windows lets the server accept connections (it asks at the first start), and that the Wi-Fi doesn't keep its devices apart, as guest networks do.

## Other computers, and https

Anyone on the same network opens the site at the **On your network** address from the window. To keep it to the server itself, set `"host": "127.0.0.1"` in `server.json`.

Over plain http from another computer, a browser holds back a few things it only allows on https: showing your position on the map, remembering a folder for **Add again**, and copying to the clipboard. Opening files, uploading (a folder at a time too) and everything else works. To have those too, or to put the server on the internet, serve https: get a certificate for the server's name, and give the paths of the certificate and its key (PEM files) as `httpsCertPath` and `httpsKeyPath` in `server.json`.

## Starting with Windows

To have the server start when you sign in, put a shortcut to **OpenFieldView Server.cmd** in the Startup folder (press Win+R and type `shell:startup`). Add ` --no-browser` to the shortcut's target if it shouldn't open a browser each time.

To have it run with nobody signed in, make a task in Task Scheduler that runs at startup "whether user is logged on or not": the program is `cmd`, and the arguments are `/c "C:\path\to\OpenFieldView Server.cmd" --no-browser`.

## Settings

`server.json` is written at the first start. Restart the server after changing it.

| Setting | What it does |
| --- | --- |
| `port` | The port the site is on: 3210 unless you change it. If something else is using it, the server takes the next free one and says so. |
| `host` | `0.0.0.0` lets other computers open the site. `127.0.0.1` keeps it to this one. |
| `adminEmail`, `adminPassword` | The admin account is made the first time someone signs in with these. |
| `openBrowser` | `false` stops the browser opening at each start. |
| `httpsCertPath`, `httpsKeyPath` | A certificate and its key, to serve https. |
| `env` | More settings for the site, by the names they have on Cloudflare: `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET` for the robot check on signup, `GITHUB_TOKEN` and `GITHUB_REPO` to file problem reports as issues. |

The same things can be given when starting: `--port 9000`, `--data <folder>`, `--no-browser`, and `--verbose` to see every request in the window.

## How it differs from Cloudflare

It is the same code: `worker/index.ts`, run by workerd instead of by Cloudflare. The differences are all in what stands behind it.

| | On Cloudflare | On your own server |
| --- | --- | --- |
| Files | The R2 bucket in `wrangler.jsonc` | A folder, or an R2 bucket reached with a token: the admin chooses |
| Database | D1 | workerd's D1: an SQLite file in the data folder |
| Settings and secrets | The Worker's variables and secrets | `server.json` in the data folder |
| Started by | A push to `main` | Double-clicking **OpenFieldView Server.cmd** |

The code for the server is in `server/`: `start.mjs` starts it, and `files.mjs` is the folder the site keeps files in. `worker/storage.ts` is where the site decides between the bucket, a folder and a bucket reached with a token, and `worker/r2s3.ts` talks to R2 with a token.
