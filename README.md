# 🍽️ Rotterdam Lunch Roulette

A modern web app to **rank lunch spots in Rotterdam** with your colleagues and **randomly pick** where to eat when no one can decide.

No build tools, no Node.js, no install — it's plain HTML, CSS and JavaScript.

## Features

- ➕ **Add spots** — name, cuisine, price (€/€€/€€€), area and notes
- 👤 **Rate as yourself** — set your name once, then each colleague rates under their own name; every card shows **who rated it and what they gave**
- ⭐ **Rank** — spots are ranked by team average score, and the leader gets a 🏆 badge (each person gets one editable vote per spot)
- 🎲 **Lunch roulette** — spin an animated wheel to pick a spot (from all spots, your current filter, or only top-rated ones), with confetti on the reveal
- ⚖️ **Weighted odds** — bias the roulette by how often you've been: *favour less-visited* (frequent spots become less likely, but never 0%) or *favour more-visited* (frequent spots become more likely, but never 100%). Accepting a pick counts as a visit; each card shows its visit count.
- 🔍 **Search, sort & filter** by name, cuisine, price, votes or recency
- 🌗 **Light / dark mode**
- � **Live shared mode (optional)** — connect Firebase to give the whole team one shared, real-time list with lightweight name-based accounts (no passwords, remembered per device). Until you add keys it runs as a single-device app.
- 💾 **Auto-saved** — in your browser by default, or in the cloud when shared mode is on
- 📤 **Export / 📥 Import** — move your list as a JSON file (handy to seed the shared list)

## Run it

**Option A — just open it**

Double-click `index.html` (or open it in your browser).

**Option B — serve locally (recommended, you already have Python)**

```bash
cd lunch_app
python3 -m http.server 8000
```

Then visit http://localhost:8000

## Share live with your team (one shared list)

By default the app stores data only in your own browser. To give everyone **one shared, always-in-sync list** with lightweight accounts, connect a free Firebase project — no servers to run, no passwords for users.

### 1. Create the Firebase backend (~5 min, free)

1. Go to <https://console.firebase.google.com> → **Add project** (any name, Google Analytics optional).
2. **Build → Firestore Database → Create database** → *Start in production mode* → choose a location (e.g. `eur3`).
3. Open the **Rules** tab, paste the contents of [`firestore.rules`](firestore.rules), and click **Publish**.
4. **Build → Authentication → Get started → Sign-in method →** enable **Anonymous** → Save. (This is what lets people be "remembered" with no password.)
5. **Project settings** (⚙️ gear) **→ Your apps → Web** (`</>`), register an app, and copy the `firebaseConfig` values into [`config.js`](config.js).

That's it — open the app and you'll see *"🟢 Live-shared with your team"* in the footer. The shared list starts empty; add spots (or use **Import** to seed it from a JSON file you exported in single-device mode).

> The Firebase web keys in `config.js` are **not secrets** and are safe to commit — access is controlled by the rules above plus the Authorized domains list (step below).

### 2. Host it for free — GitHub Pages

1. Push this folder to a GitHub repo (`git init`, commit, and push, or drag it into a new repo on github.com).
2. Repo **Settings → Pages → Build and deployment → Source: Deploy from a branch**, pick `main` / `/root`, **Save**.
3. After ~1 minute your site is live at `https://<your-username>.github.io/<repo>/`.
4. Back in Firebase, **Authentication → Settings → Authorized domains → Add domain** and enter your `…github.io` domain (and `localhost` for testing).

Prefer drag-and-drop? **Netlify** (<https://app.netlify.com/drop>) or **Cloudflare Pages** also host this static folder for free — just add that domain to Firebase Authorized domains too.

### No-backend option

Don't want a backend at all? Skip Firebase and share by hand: one person clicks **Export** (download icon), sends the JSON file, and others click **Import** (upload icon) — matching spots merge each person's vote, new ones are added. On a shared screen, click your name (top-right) to switch the active rater.

## Files

| File | Purpose |
|------|---------|
| `index.html` | Page structure |
| `styles.css` | Modern responsive styling, themes, animations |
| `app.js` | App logic: data, persistence, rating, filtering, roulette, storage backends |
| `config.js` | Your Firebase keys (empty = single-device mode) |
| `firestore.rules` | Security rules to paste into Firebase |
