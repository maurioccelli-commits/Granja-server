#!/usr/bin/env python3
"""Import openly licensed images from Wikimedia Commons with attribution. Standard library only."""
from __future__ import annotations
import argparse, csv, hashlib, json, re, sys, time
from urllib.error import HTTPError, URLError
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

API = "https://commons.wikimedia.org/w/api.php"
UA = "MiniGranjaWikimediaImporter/1.1 (https://github.com/maurioccelli-commits/Granja-server; Wikimedia Commons reusable asset importer)"
class StripHTML(HTMLParser):
    def __init__(self): super().__init__(); self.parts=[]
    def handle_data(self, data): self.parts.append(data)
    def text(self, value):
        self.parts=[]; self.feed(value or ""); return " ".join(" ".join(self.parts).split())
def clean(value, limit=500): return StripHTML().text(value)[:limit]
def slug(value):
    value=re.sub(r"[^a-zA-Z0-9]+","-",value.lower()).strip("-")
    return value[:70] or "wikimedia-image"
def request(params):
    req=Request(API+"?"+urlencode(params),headers={"User-Agent":UA,"Accept":"application/json"})
    for attempt in range(6):
        try:
            with urlopen(req,timeout=60) as response:
                return json.loads(response.read().decode("utf-8"))
        except HTTPError as exc:
            if exc.code not in (429,500,502,503,504) or attempt == 5: raise
            retry=exc.headers.get("Retry-After")
            delay=max(float(retry), 10 * (attempt + 1)) if retry else 10 * (attempt + 1)
            print(f"Wikimedia API throttled (HTTP {exc.code}); waiting {delay:.0f}s",file=sys.stderr,flush=True)
            time.sleep(delay)
        except URLError:
            if attempt == 5: raise
            time.sleep(10 * (attempt + 1))
def search(query, limit):
    # One generator request returns search results and image metadata together.
    # This avoids one API request per image, which triggered Commons HTTP 429.
    data=request({"action":"query","format":"json","formatversion":2,"generator":"search",
        "gsrsearch":query,"gsrnamespace":6,"gsrlimit":min(max(limit*4,12),30),
        "prop":"imageinfo","iiprop":"url|extmetadata","iiurlwidth":1400})
    found=[]
    for page in data.get("query",{}).get("pages",[]):
        info=(page.get("imageinfo") or [{}])[0]; ext=info.get("extmetadata",{})
        license_id=clean(ext.get("LicenseShortName",{}).get("value",""),100)
        normalized=license_id.upper().replace(" ","-")
        if not any(x in normalized for x in ("CC0","CC-BY","CC-BY-SA","PUBLIC-DOMAIN")): continue
        if any(x in normalized for x in ("NC","ND","GFDL")): continue
        artist=clean(ext.get("Artist",{}).get("value",""),500)
        credit=clean(ext.get("Credit",{}).get("value",""),500)
        source=info.get("descriptionurl",""); image_url=info.get("thumburl") or info.get("url")
        if not image_url or not source: continue
        found.append({"title":page.get("title",""),"image_url":image_url,"source_url":source,
            "artist":artist or credit or "Autor no indicado","license":license_id,
            "license_url":clean(ext.get("LicenseUrl",{}).get("value",""),300)})
        if len(found)>=limit: break
    return found
def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--query"); p.add_argument("--limit",type=int,default=5); p.add_argument("--out",default="assets/wikimedia")
    p.add_argument("--config",help="JSON list of objects with name and query")
    a=p.parse_args()
    if not a.query and not a.config: p.error("provide --query or --config")
    jobs=[{"name":a.query,"query":a.query}]
    if a.config:
        jobs=json.loads(Path(a.config).read_text(encoding="utf-8"))
        if not isinstance(jobs,list): p.error("config must be a JSON list")
    out=Path(a.out); out.mkdir(parents=True,exist_ok=True); records=[]; seen=set()
    # Keep the existing catalog and its license records across repeated imports.
    attribution=out/"ATTRIBUTION.csv"
    if attribution.exists():
        with attribution.open(newline="",encoding="utf-8") as existing:
            records=list(csv.DictReader(existing))
        seen.update(r.get("sha256","") for r in records if r.get("sha256"))
    for job in jobs:
        print(f"Searching Commons: {job['query']}",flush=True)
        try:
            candidates=search(job["query"],a.limit)
        except Exception as exc:
            print(f"Search failed for {job['query']}: {type(exc).__name__}: {exc}",file=sys.stderr,flush=True)
            continue
        for item in candidates:
            try:
                req=Request(item["image_url"],headers={"User-Agent":UA})
                with urlopen(req,timeout=45) as response: payload=response.read()
            except Exception as exc:
                print(f"Skip {item['title']}: {exc}",file=sys.stderr); continue
            digest=hashlib.sha256(payload).hexdigest()
            if digest in seen: continue
            seen.add(digest); suffix=Path(item["image_url"].split("?")[0]).suffix.lower()
            if suffix not in {".jpg",".jpeg",".png",".webp",".gif",".tif",".tiff"}: suffix=".jpg"
            filename=f"{slug(job.get('name',job['query']))}-{slug(item['title'].replace('File:',''))[:48]}{suffix}"
            (out/filename).write_bytes(payload)
            records.append({"category":job.get("name",job["query"]),"file":filename,"commons_title":item["title"],
                "author":item["artist"],"license":item["license"],"license_url":item["license_url"],
                "source_url":item["source_url"],"sha256":digest})
            print("Downloaded "+filename); time.sleep(1.2)
    fields=["category","file","commons_title","author","license","license_url","source_url","sha256"]
    with (out/"ATTRIBUTION.csv").open("w",newline="",encoding="utf-8") as f:
        w=csv.DictWriter(f,fieldnames=fields); w.writeheader(); w.writerows(records)
    lines=["# Wikimedia Commons attribution","","Each image retains its source page, author, and license. Review license obligations before reuse.",""]
    for r in records:
        lines.append(f"- **{r['file']}** — {r['commons_title']}; author: {r['author']}; license: {r['license']} ({r['license_url']}); source: {r['source_url']}")
    (out/"ATTRIBUTION.md").write_text("\n".join(lines)+"\n",encoding="utf-8")
    print(f"Imported {len(records)} images. Attribution saved.",flush=True)
    if not records: print("WARNING: no eligible images were downloaded; check Commons connectivity, search terms, and license metadata.",file=sys.stderr,flush=True)
if __name__=="__main__": main()
