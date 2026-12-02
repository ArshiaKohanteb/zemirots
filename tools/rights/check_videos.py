"""Check every linked YouTube video through YouTube's public oEmbed endpoint.

200 = the video exists and its uploader allows embedding (we record the
channel name as evidence); 401 = embedding disabled; 404 = gone or private.

    python3 tools/rights/check_videos.py   -> data/rights/videos.json
"""
import concurrent.futures as cf
import glob
import json
import os
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, "data", "rights", "videos.json")


def check(vid):
    url = "https://www.youtube.com/oembed?format=json&url=" + urllib.parse.quote(f"https://www.youtube.com/watch?v={vid}", safe="")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "zemirots-rights-check/1.0"})
        with urllib.request.urlopen(req, timeout=20) as r:
            d = json.loads(r.read().decode())
        return vid, dict(status=200, embeddable=True, title=d.get("title"), channel=d.get("author_name"), channelUrl=d.get("author_url"))
    except urllib.error.HTTPError as e:
        return vid, dict(status=e.code, embeddable=False)
    except Exception as e:
        return vid, dict(status="error", embeddable=False, error=str(e))


def main():
    ids = {}
    for f in glob.glob(os.path.join(ROOT, "assets", "db", "songs", "*.json")):
        d = json.load(open(f, encoding="utf-8"))
        for v in d.get("video") or []:
            ids.setdefault(v["yt"], []).append(d["id"])
    with cf.ThreadPoolExecutor(8) as ex:
        res = dict(ex.map(check, ids))
    for vid, r in res.items():
        r["songs"] = ids[vid]
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(res, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    from collections import Counter
    print(len(res), "videos", Counter(r["status"] for r in res.values()))


if __name__ == "__main__":
    main()
