#!/usr/bin/env python3
"""Join the parts of LuxFolio Viewer into one offline HTML file.

    python build.py           build dist/LuxFolio Viewer.html
    python build.py --check   only check that the built file is up to date

Needs Python 3.8 or newer and nothing else.
"""
import base64
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "dist" / "LuxFolio Viewer.html"

# placeholder in src/app.html -> the file that replaces it
PARTS = {
    "STYLE": "src/style.css",
    "PDFJS": "vendor/pdf.min.mjs",
    "PAGEFLIP": "vendor/page-flip.browser.js",
    "PDFJS_WORKER": "vendor/pdf.worker.min.mjs",
    "APP_JS": "src/app.js",
}
# decoders PDF.js loads only when a PDF needs them (JPEG 2000 and JBIG2 pictures, common in scans)
WASM = ["vendor/wasm/openjpeg.wasm", "vendor/wasm/jbig2.wasm"]


def classic(src):
    """PDF.js comes as a module. Make it an ordinary script that sets window.pdfjsLib, so that it runs
    before LuxFolio's own script, works from a file on disk, and is copied into shareable copies."""
    m = re.search(r"export\s*\{([^}]*)\};?\s*$", src)
    if not m:
        sys.exit("vendor/pdf.min.mjs: could not find its list of exports")
    pairs = []
    for part in m.group(1).split(","):
        bits = part.strip().split(" as ")
        pairs.append("%s:%s" % (bits[-1].strip(), bits[0].strip()))
    body = src[:m.start()].replace("import.meta.url", "location.href")
    if re.search(r"(^|[;}])\s*(import|export)\b[\s{*]", body):
        sys.exit("vendor/pdf.min.mjs: still has import or export statements")
    return '(function(){"use strict";' + body + "\nglobalThis.pdfjsLib={" + ",".join(pairs) + "};})();"


def classic_worker(src):
    """The same for the PDF.js worker: a page opened from disk may only start ordinary workers."""
    m = re.search(r"export\s*\{([^}]*)\};?\s*$", src)
    if not m:
        sys.exit("vendor/pdf.worker.min.mjs: could not find its list of exports")
    body = src[:m.start()].replace("import.meta.url", "self.location.href")
    if re.search(r"(^|[;}])\s*(import|export)\b[\s{*]", body):
        sys.exit("vendor/pdf.worker.min.mjs: still has import or export statements")
    return '"use strict";' + body


def read(name):
    # bytes, then tidy line endings, so Windows and Mac builds come out the same
    return (ROOT / name).read_bytes().decode("utf-8").replace("\r\n", "\n")


def build():
    page = read("src/app.html")
    parts = {key: read(name) for key, name in PARTS.items()}
    parts["PDFJS"] = classic(parts["PDFJS"])
    parts["PDFJS_WORKER"] = classic_worker(parts["PDFJS_WORKER"])
    parts["WASM"] = json.dumps({Path(n).name: base64.b64encode((ROOT / n).read_bytes()).decode("ascii") for n in WASM})
    parts["GUIDE"] = base64.b64encode((ROOT / "src/guide.pdf").read_bytes()).decode("ascii")
    parts["VERSION"] = read("VERSION").strip()
    found = re.findall(r"\{\{([A-Z_]+)\}\}", page)
    if sorted(found) != sorted(parts):
        sys.exit("src/app.html must contain each placeholder once.\n  expected: %s\n  found:    %s"
                 % (sorted(parts), sorted(found)))
    if "</style" in parts["STYLE"].lower():
        sys.exit("src/style.css contains '</style', which would end the styles early.")
    for key in ("PDFJS", "PAGEFLIP", "PDFJS_WORKER", "APP_JS"):
        if "</script" in parts[key].lower():
            sys.exit("%s contains '</script', which would end the page early. Write it as '<\\/script'." % PARTS[key])
    return re.sub(r"\{\{([A-Z_]+)\}\}", lambda m: parts[m.group(1)], page).encode("utf-8")


def main():
    result = build()
    if "--check" in sys.argv[1:]:
        if OUT.exists() and OUT.read_bytes() == result:
            print("Up to date:", OUT.relative_to(ROOT))
            return
        sys.exit("Out of date. Run: python build.py")
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_bytes(result)
    print("Built %s  (version %s, %.1f MB)" % (OUT.relative_to(ROOT), read("VERSION").strip(), len(result) / 1048576))


if __name__ == "__main__":
    main()
