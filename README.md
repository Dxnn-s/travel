# World Travel Map

A static map of places saved from Instagram reels (travel, nature, Chicago, urbex, Asia and cooking collections). Plain HTML, CSS and JavaScript with no build step. It is served by GitHub Pages at https://dxnn-s.github.io/travel/ (Settings → Pages → Deploy from a branch → `main` / root).

What it does:

- Leaflet map on OpenStreetMap tiles, with clustered markers colored by category group. A popup shows the name, place, category, verification, notes, a Google Maps link and the source reel links.
- Filters for country, city, category, tag and verification, plus a search box and quick buttons: Near home (the `Atlanta metro` tag), GA day trips (the `Atlanta day trip` tag or region Georgia outside the metro), Chicago, Free, Urbex and Anime.
- Counts by country and category (click a bar to filter), and a sortable table that follows the filters.
- An itinerary generator: pick a city, region, country or the current filters plus a number of days. Pinned places are grouped into days by proximity (k-means) and ordered by nearest neighbour. Opening hours, closures and transit are not checked.
- Travel tips by country and topic, each linked to its source reel.
- Optional accounts, once Supabase is configured (see [SETUP.md](SETUP.md)): sign up with email and a password or an email link, save places and mark them visited, add friends by username, and plan a trip as a party. With the placeholders left in `js/config.js`, none of that is shown and the map stays read-only.

## Files

```
index.html
css/style.css
js/config.js                # Supabase URL and anon key; placeholders keep the map read-only
js/app.js
js/social.js                # accounts, friends and parties
data/world_places.json      # the site reads this
data/world_tips.json        # the site reads this
data/world_places.geojson   # download copy (points with lat/lon only)
data/world_places.csv       # download copy
supabase/schema.sql         # tables, Row Level Security, invite-by-code
SETUP.md                    # how to turn accounts on
.nojekyll                   # tells GitHub Pages to serve files as-is
```

Leaflet 1.9.4 and Leaflet.markercluster 1.5.3 load from unpkg with SRI hashes. All paths are relative, so the site also works from a project subpath like `/travel/`.

## Updating

Replace the four files in `data/` with new exports of the same names from the master database, then commit. Nothing needs to be rebuilt. To preview locally, run `python3 -m http.server 8000` in this folder and open http://localhost:8000. Opening `index.html` straight from disk will not work, because browsers block `fetch()` on `file://`.

## Schema summary (`world_places.json`)

An array of place objects. The site uses these fields:

| Field | Meaning |
|---|---|
| `id` | Stable id, e.g. `jp-…` |
| `name`, `native_name` | Display name, and the local-script name when there is one |
| `continent`, `country`, `region`, `city`, `neighborhood`, `address` | Location text |
| `lat`, `lon` | WGS84 coordinates, or `null` when there is no reliable pin (the place still shows in the table) |
| `geo_confidence`, `geo_match` | How the pin was found |
| `category` | One of: food, cafe/dessert, nightlife, sight/landmark, temple/shrine, museum, nature/hike, beach, viewpoint, shopping, stay, activity/experience, transport, anime pilgrimage, urbex, city, neighborhood, region/area |
| `subcategory` | Free text |
| `what_to_do`, `price`, `hours`, `best_time`, `how_to_get_there`, `tips` | Notes from the reel and its comments |
| `verification` | `verified` (named in caption, speech, on-screen text or by the creator), `likely`, `unverified` or `disputed` |
| `verification_note` | Why |
| `sources` | Instagram reel URLs |
| `source_collection` | Which saved collections it came from |
| `maps_link` | Google Maps search URL |
| `tags` | e.g. `Atlanta metro`, `Atlanta day trip`, `Southeast drive`, `Chicago`, `free`, `night`, `anime`, `urbex`, `hike`… |
| `km_from_home` | Straight-line km from home (Duluth, GA) when known. The site computes it from `lat`/`lon` otherwise. |
| `added_date` | ISO date it was added |
| `needs_review`, `review_reasons` | Open questions |

`world_tips.json` is an object: `{ country: { topic: [ { tip, source } ] } }`.
