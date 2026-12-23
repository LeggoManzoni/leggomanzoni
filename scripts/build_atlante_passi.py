"""Map every Quarantana illustration to its place in the text, for the Atlante.

Each <figure> in quarantana/*.xml points to its FICLIT item with
@corresp=".../api/items/<id>", the same id the Atlante uses for its plates
(properties.id in assets/atlante/data/atlante_manzoni.geojson). For each
figure this script finds the first <w> that follows it in the chapter (the
preceding one if the figure closes the chapter) and writes the reader deep
link parameters:

    assets/atlante/data/passi.json
    { "<FICLIT id>": { "cap": "cap19", "word": "1910702" }, ... }

"cap" is the chapter file stem (what /reader?cap= expects) and "word" is the
<w> xml:id reduced to its digits, as chapter_with_images.xslt renders it into
span[data-id] (what /reader?word= and the concordance use).

Run from the repository root:
    scripts/venv/bin/python scripts/build_atlante_passi.py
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
OUT = ROOT / "assets" / "atlante" / "data" / "passi.json"
ITEM_RE = re.compile(r"/items/(\d+)$")


def local(tag):
    """Return an element tag without its namespace."""
    return tag.split("}", 1)[-1]


def chapter_files():
    """The reader's chapters: intro.xml and cap1..cap38.xml, in order."""
    caps = sorted(QUARANTANA.glob("cap*.xml"), key=lambda p: int(p.stem[3:]))
    return [QUARANTANA / "intro.xml"] + caps


def word_key(xml_id):
    """The word id as the reader renders it: digits only."""
    return re.sub(r"\D", "", xml_id)


def passages(path):
    """Return ([(FICLIT id, word key)], {word key: count}) for one chapter file."""
    pairs, pending, last_word = [], [], None
    word_counts = {}
    for el in ET.parse(path).getroot().iter():
        name = local(el.tag)
        if name == "figure":
            m = ITEM_RE.search(el.get("corresp", ""))
            if m:
                pending.append(m.group(1))
        elif name == "w" and el.get(XML_ID):
            key = word_key(el.get(XML_ID))
            word_counts[key] = word_counts.get(key, 0) + 1
            last_word = key
            pairs.extend((item, key) for item in pending)
            pending = []
    pairs.extend((item, last_word) for item in pending)  # figure after the last word
    return pairs, word_counts


def main():
    """Build passi.json and report anything that would not resolve."""
    result, problems = {}, []
    for path in chapter_files():
        pairs, word_counts = passages(path)
        for item, key in pairs:
            if key is None:
                problems.append(f"{path.name}: item {item} has no word to point to")
            elif word_counts.get(key, 0) != 1:
                problems.append(f"{path.name}: word key {key} for item {item} is not unique")
            elif item in result:
                problems.append(f"{path.name}: item {item} appears twice")
            else:
                result[item] = {"cap": path.stem, "word": key}

    OUT.write_text(json.dumps(result, ensure_ascii=False, indent=1, sort_keys=True) + "\n",
                   encoding="utf-8")
    print(f"{len(result)} illustrations mapped -> {OUT.relative_to(ROOT)}")
    # A figure listed here gets no link. Ambiguous keys come from ids such as
    # c14_12869 / c14_12869b, which the reader renders with the same data-id.
    for p in problems:
        print("WARNING (no link)", p, file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
