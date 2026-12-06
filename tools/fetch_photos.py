#!/usr/bin/env python3
"""Match each place in world_places.json to a freely licensed Wikimedia Commons photo.
Conservative: needs a Wikipedia article whose title matches the place AND whose coordinates are near it.
Output: place_photos.json keyed by place id. Cache in cache.json so reruns are cheap.
Usage: fetch_photos.py <places.json> <out.json>
"""
import json, sys, re, time, math, unicodedata, difflib, html, os, statistics, urllib.request, urllib.parse

UA = "WorldTravelMap/1.0 (personal project https://github.com/Dxnn-s/travel; contact via GitHub Dxnn-s)"
HERE = os.path.dirname(os.path.abspath(__file__))
CACHE_F = os.path.join(HERE, ".photo_cache.json")
CACHE = json.load(open(CACHE_F)) if os.path.exists(CACHE_F) else {}

def api(host, params):
    params = dict(params, format="json", formatversion="2")
    url = "https://%s/w/api.php?%s" % (host, urllib.parse.urlencode(params))
    if url in CACHE: return CACHE[url]
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=30) as r:
                data = json.load(r)
            CACHE[url] = data
            time.sleep(0.15)
            return data
        except Exception as e:
            time.sleep(1 + attempt * 2)
    return {}

DENY = json.load(open(os.path.join(HERE, 'photo_deny.json'))) if os.path.exists(os.path.join(HERE, 'photo_deny.json')) else {}

def norm(s):
    s = unicodedata.normalize("NFKD", s or "").lower()
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r"[^\w\s]", " ", s)
    s = re.sub(r"\b(the|of|de|la|le|el|at|in)\b", " ", s)
    return re.sub(r"\s+", " ", s).strip()

def variants(p):
    out = []
    for raw in (p["name"], p.get("native_name") or ""):
        raw = raw.strip()
        if not raw: continue
        base = re.sub(r"\s*[\(（].*?[\)）]", "", raw).strip()
        inner = re.findall(r"[\(（](.*?)[\)）]", raw)
        for v in [base] + ([x for x in inner if len(x) > 3 and not re.search(r"also|branch|near|abandoned|view|spot|walk", x, re.I)] if False else []):
            if v and v not in out: out.append(v)
    return out

BADX = set("station line railway railroad train bus airport exit city battle school university high hotel restaurant cafe shop store lawson".split())

def sim(a, b):
    na, nb = norm(a), norm(b)
    if not na or not nb: return 0
    if na == nb: return 1.0
    ta, tb = set(na.split()), set(nb.split())
    small, big = (ta, tb) if len(ta) <= len(tb) else (tb, ta)
    extra = big - small
    # one title is the other plus a single extra word (e.g. "Kanda Myojin Shrine" / "Kanda Shrine"), never a different kind of place
    if len(small) >= 2 and small < big and len(extra) == 1 and not (extra & BADX) and len(small) / len(big) >= 0.66: return 0.85
    return len(ta & tb) / len(ta | tb) if len(ta & tb) / len(ta | tb) >= 0.75 else 0

def hav(a, b):
    R = 6371; r = math.pi / 180
    dl = (b[0] - a[0]) * r; dn = (b[1] - a[1]) * r
    h = math.sin(dl / 2) ** 2 + math.cos(a[0] * r) * math.cos(b[0] * r) * math.sin(dn / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))

def pages_of(d):
    return (d.get("query") or {}).get("pages") or []

PROP = {"action": "query", "prop": "pageimages|coordinates|description|pageprops|extracts",
        "piprop": "name", "exintro": 1, "explaintext": 1, "exchars": 400, "exlimit": "max",
        "colimit": "max", "ppprop": "disambiguation"}

def candidates(host, p, names):
    c = {}
    if isinstance(p.get("lat"), (int, float)):
        d = api(host, dict(PROP, generator="geosearch", ggscoord="%s|%s" % (p["lat"], p["lon"]), ggsradius=10000, ggslimit=40))
        for pg in pages_of(d): c[pg["pageid"]] = pg
    for n in names[:2]:
        d = api(host, dict(PROP, generator="search", gsrsearch=n, gsrlimit=6, gsrnamespace=0))
        for pg in pages_of(d): c.setdefault(pg["pageid"], pg)
    return list(c.values())

def main(src, dst):
    places = json.load(open(src))
    # proxy coords for places without own coordinates: median of same city+country
    byc = {}
    for p in places:
        if isinstance(p.get("lat"), (int, float)) and p.get("city"):
            byc.setdefault((p["city"], p["country"]), []).append((p["lat"], p["lon"]))
    results, rejected = {}, {}
    for idx, p in enumerate(places):
        own = (p["lat"], p["lon"]) if isinstance(p.get("lat"), (int, float)) else None
        proxy = None
        if not own and (p.get("city"), p["country"]) in byc:
            pts = byc[(p["city"], p["country"])]
            proxy = (statistics.median(x[0] for x in pts), statistics.median(x[1] for x in pts))
        ref = own or proxy
        names = variants(p)
        if p['id'] in DENY: continue
        langs = ["en.wikipedia.org"]
        if p["country"] == "Japan": langs.append("ja.wikipedia.org")
        if p["country"] in ("China", "Taiwan"): langs.append("zh.wikipedia.org")
        best = None
        for host in langs:
            for pg in candidates(host, p, names):
                if (pg.get("pageprops") or {}).get("disambiguation") is not None: continue
                if not pg.get("pageimage"): continue
                title = re.sub(r"\s*[\(（].*?[\)）]$", "", pg["title"])
                s = max([sim(title, n) for n in names] or [0])
                if s < 0.75: continue
                co = (pg.get("coordinates") or [None])[0]
                if co:
                    if not ref: continue
                    dist = hav(ref, (co["lat"], co["lon"]))
                    lim = (15 if own else 50)
                    if p["category"] in ("nature/hike", "city", "region/area", "neighborhood", "beach", "viewpoint", "urbex") : lim = (30 if own else 60)
                    if dist > lim: continue
                    if not own and s < 1.0: continue
                else:
                    # no coordinates on the article: only accept exact title + country/city named in intro
                    if s < 1.0: continue
                    if re.search(r"[\(（]", pg["title"]) and not any(x and x.lower() in pg["title"].lower() for x in (p.get("city"), p.get("region"), p["country"])): continue
                    if p["category"] in ("shopping", "food", "cafe/dessert", "nightlife", "stay"): continue
                    ex = (pg.get("extract") or "") + " " + (pg.get("description") or "")
                    if not (p["country"].lower() in ex.lower() or (p.get("city") and p["city"].lower() in ex.lower())): continue
                    dist = None
                score = s - (dist or 0) / 1000
                if not best or score > best[0]: best = (score, host, pg, s, dist)
        if not best:
            continue
        results[p["id"]] = {"_best": best[2]["title"], "_host": best[1], "_file": best[2]["pageimage"], "_sim": round(best[3], 2), "_dist": None if best[4] is None else round(best[4], 1), "_pageid": best[2]["pageid"]}
        if idx % 25 == 0:
            print(idx, len(results), flush=True); json.dump(CACHE, open(CACHE_F, "w"))
    json.dump(CACHE, open(CACHE_F, "w"))
    # Commons license lookup
    out = {}
    BAD = re.compile(r"flag|map|logo|coat of arms|locator|seal of|\.svg|diagram|plan\b|sign\b", re.I)
    OK = re.compile(r"^(CC BY|CC0|Public domain|PD|Attribution|GFDL|Copyrighted free use|FAL|Free Art)", re.I)
    for pid, r in results.items():
        f = r["_file"]
        if BAD.search(f): rejected[pid] = ("bad-file", f); continue
        d = api("commons.wikimedia.org", {"action": "query", "titles": "File:" + f, "prop": "imageinfo",
                "iiprop": "url|size|extmetadata|mime", "iiurlwidth": 960, "iiextmetadatafilter": "Artist|LicenseShortName|LicenseUrl|Credit|UsageTerms|Copyrighted|ImageDescription"})
        pgs = pages_of(d)
        if not pgs or pgs[0].get("missing") or not pgs[0].get("imageinfo"): rejected[pid] = ("not-on-commons", f); continue
        ii = pgs[0]["imageinfo"][0]; em = ii.get("extmetadata") or {}
        lic = (em.get("LicenseShortName") or {}).get("value", "")
        if not OK.match(lic): rejected[pid] = ("license", lic); continue
        if not str(ii.get("mime", "")).startswith("image/") or ii.get("mime") == "image/svg+xml": rejected[pid] = ("mime", ii.get("mime")); continue
        if (ii.get("width") or 0) < 400: rejected[pid] = ("small", ii.get("width")); continue
        orig = (ii.get("url") or "").split("?")[0]
        m = re.match(r"^https://upload\.wikimedia\.org/wikipedia/commons/([0-9a-f]/[0-9a-f]{2})/([^/]+)$", orig)
        if not m or not re.search(r"\.(jpe?g|png|webp|gif)$", orig, re.I): rejected[pid] = ("url", orig); continue
        W, H = ii.get("width") or 0, ii.get("height") or 0
        def thumb_url(w):
            if W <= w: return orig, W, H
            return "https://upload.wikimedia.org/wikipedia/commons/thumb/%s/%s/%dpx-%s" % (m.group(1), m.group(2), w, m.group(2)), w, round(H * w / W)
        # Wikimedia only serves standard thumbnail widths to hotlinkers: 250 for small cards, 960 for the hero.
        hero_u, hw, hh = thumb_url(960 if W >= 960 else 500 if W >= 500 else W)
        small_u, sw, sh = thumb_url(250)
        artist = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", (em.get("Artist") or {}).get("value", "")))).strip()
        out[pid] = {
            "url": hero_u, "w": hw, "h": hh, "thumb": small_u,
            "title": r["_best"], "artist": artist[:120], "license": lic,
            "license_url": (em.get("LicenseUrl") or {}).get("value", ""),
            "page": ii.get("descriptionurl", ""),
            "article": "https://%s/wiki/%s" % (r["_host"].replace(".wikipedia.org", ".wikipedia.org"), urllib.parse.quote(r["_best"].replace(" ", "_")))
        }
    json.dump(CACHE, open(CACHE_F, "w"))
    json.dump(out, open(dst, "w"), ensure_ascii=False, indent=1, sort_keys=True)
    json.dump({k: v for k, v in rejected.items()}, open(os.path.join(HERE, "photo_rejected.json"), "w"), ensure_ascii=False, indent=1)
    print("matched", len(results), "kept", len(out), "of", len(places), "rejected", len(rejected))

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
