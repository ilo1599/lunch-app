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
- 💾 **Auto-saved** in your browser (localStorage)
- 📤 **Export / 📥 Import** — share a JSON file with the team; imports merge ratings for spots you both have

## Run it

**Option A — just open it**

Double-click `index.html` (or open it in your browser).

**Option B — serve locally (recommended, you already have Python)**

```bash
cd lunch_app
python3 -m http.server 8000
```

Then visit http://localhost:8000

## Share with colleagues

Each person's data lives in their own browser. To combine the team's spots and ratings:

1. One person clicks **Export** (download icon) to save a JSON file.
2. Share the file (Slack, email, drive…).
3. Others click **Import** (upload icon) and choose the file — matching spots merge each person's rating (by name), new ones are added.

> Tip: sharing one screen? Click your name pill (top right) to switch the active rater, so several colleagues can add their opinion on the same device.

> Want a real shared, always-in-sync version (one live list for everyone)? That needs a small backend/database — let me know and I can add one and help you deploy it.

## Files

| File | Purpose |
|------|---------|
| `index.html` | Page structure |
| `styles.css` | Modern responsive styling, themes, animations |
| `app.js` | App logic: data, persistence, rating, filtering, roulette |
