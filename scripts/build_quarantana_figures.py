"""Index the Quarantana illustrations for the reader's "show images" view.

Every <figure> in quarantana/*.xml points with @facs to a zone of
quarantana/facsimile.xml; the zone gives the illustration's box on a page
whose surface carries the FICLIT IIIF image. The reader shows each figure as
a IIIF region of that page, so no image is stored or harvested.

    data/quarantana_figures.json
    { "<FICLIT id>": { "iiif": "https://dl.ficlit.unibo.it/iiif/2/232414",
                       "region": [215, 991, 841, 678],  # x, y, w, h
                       "page": "363",
                       "type": "altre_illustrazioni",    # or capolettera, intestazione, ""
                       "tavola": "Il banchetto del conte zio" }, ... }

"tavola" (the Atlante title) is present only for the plates of the Atlante
(assets/atlante/data/atlante_manzoni.geojson); the reader links those to
/atlante#tavola=<id>.

Run from the repository root:
    scripts/venv/bin/python scripts/build_quarantana_figures.py
"""

import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

TEI = "{http://www.tei-c.org/ns/1.0}"
XML_ID = "{http://www.w3.org/XML/1998/namespace}id"
ROOT = Path(__file__).resolve().parent.parent
QUARANTANA = ROOT / "quarantana"
ATLANTE = ROOT / "assets" / "atlante" / "data" / "atlante_manzoni.geojson"
OUT = ROOT / "data" / "quarantana_figures.json"
ITEM_RE = re.compile(r"/items/(\d+)$")
FULL_RE = re.compile(r"^(https://.+/iiif/2/\d+)/full/full/0/default\.jpg$")


def chapter_figures():
    """Yield (FICLIT id, zone id, type) for every figure in the text files."""
    files = [QUARANTANA / "header.xml", QUARANTANA / "intro.xml"]
    files += sorted(QUARANTANA.glob("cap*.xml"), key=lambda p: int(p.stem[3:]))
    for path in files:
        root = ET.parse(path).getroot()
        parent = {child: el for el in root.iter() for child in el}
        # chapter files are <div> fragments without the TEI namespace; header.xml has it
        figures = [el for el in root.iter() if local(el.tag) == "figure"]
        for fig in figures:
            item = ITEM_RE.search(fig.get("corresp", ""))
            zone = fig.get("facs", "").partition("#")[2]
            yield (item.group(1) if item else None), zone, figure_type(fig, parent), path.name


def local(tag):
    """Return an element tag without its namespace."""
    return tag.split("}", 1)[-1]


def figure_type(fig, parent):
    """The figure's @type; else its paragraph's (<p type="capolettera">, intro and
    cap1); else "intestazione" for a figure standing before the chapter <head>."""
    if fig.get("type"):
        return fig.get("type")
    up = parent.get(fig)
    if up is not None and local(up.tag) == "p" and up.get("type"):
        return up.get("type")
    if up is not None and fig in list(up):
        siblings = list(up)
        if any(local(s.tag) == "head" for s in siblings[siblings.index(fig) + 1:]):
            return "intestazione"
    return ""


def facsimile_zones():
    """Return {zone id: (zone element, surface element)} for illustration zones."""
    zones = {}
    for surface in ET.parse(QUARANTANA / "facsimile.xml").getroot().iter(f"{TEI}surface"):
        for zone in surface.iter(f"{TEI}zone"):
            if zone.get("type") == "illustration":
                zones[zone.get(XML_ID)] = (zone, surface)
    return zones


def atlante_titles():
    """Return {FICLIT id: Atlante title} for the plates of the Atlante."""
    features = json.loads(ATLANTE.read_text(encoding="utf-8"))["features"]
    return {str(f["properties"]["id"]): f["properties"]["titolo"] for f in features}


def main():
    """Build quarantana_figures.json and report figures that cannot be shown."""
    zones, titles = facsimile_zones(), atlante_titles()
    result, problems = {}, []
    for item, zone_id, ftype, fname in chapter_figures():
        if item is None or zone_id not in zones:
            problems.append(f"{fname}: figure {item or '?'} -> zone {zone_id or '?'} not found")
            continue
        zone, surface = zones[zone_id]
        graphic = surface.find(f"{TEI}graphic")
        full = FULL_RE.match(graphic.get("url", "")) if graphic is not None else None
        zone_item = ITEM_RE.search(zone.get("corresp", ""))
        if not full:
            problems.append(f"{fname}: figure {item}: page image is not a IIIF full image")
            continue
        if zone_item and zone_item.group(1) != item:
            problems.append(f"{fname}: figure {item} points to zone {zone_id} of item {zone_item.group(1)}")
            continue
        x, y = int(zone.get("ulx")), int(zone.get("uly"))
        w, h = int(zone.get("lrx")) - x, int(zone.get("lry")) - y
        page_w = int(graphic.get("width", "0").rstrip("px") or 0)
        page_h = int(graphic.get("height", "0").rstrip("px") or 0)
        if w <= 0 or h <= 0 or (page_w and x + w > page_w) or (page_h and y + h > page_h):
            problems.append(f"{fname}: figure {item}: zone {zone_id} is outside its page")
            continue
        entry = {"iiif": full.group(1), "region": [x, y, w, h],
                 "page": surface.get("n", ""), "type": ftype}
        if item in titles:
            entry["tavola"] = titles[item]
        result[item] = entry

    OUT.write_text(json.dumps(result, ensure_ascii=False, indent=1, sort_keys=True) + "\n",
                   encoding="utf-8")
    plates = sum(1 for e in result.values() if "tavola" in e)
    print(f"{len(result)} figures ({plates} Atlante plates) -> {OUT.relative_to(ROOT)}")
    for p in problems:
        print("WARNING (not shown)", p, file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
