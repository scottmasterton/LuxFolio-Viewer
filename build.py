#!/usr/bin/env python3
"""Join the parts of LuxFolio Viewer into one offline HTML file, and make the web version from it.

    python build.py           build dist/LuxFolio Viewer.html, and the web version in docs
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
WEB = ROOT / "docs"   # GitHub Pages serves this folder

# placeholder in src/app.html -> the file that replaces it
PARTS = {
    "STYLE": "src/style.css",
    "PDFJS": "vendor/pdf.min.mjs",
    "PAGEFLIP": "vendor/page-flip.browser.js",
    "PDFJS_WORKER": "vendor/pdf.worker.min.mjs",
    "APP_JS": "src/app.js",
}
SITE = ["open.jpg", "hardback.jpg", "thumbnails.jpg", "jost.ttf", "jost-licence.txt"]   # the website's pictures and lettering
# decoders PDF.js loads only when a PDF needs them (JPEG 2000 and JBIG2 pictures, common in scans)
WASM = ["vendor/wasm/openjpeg.wasm", "vendor/wasm/jbig2.wasm"]
# colour management for print PDFs (CMYK and colour profiles): PDF.js's worker downloads these itself, which a page opened
# from disk cannot do, so they are put inside the worker
WORKER_FILES = {"qcms_bg.wasm": "vendor/wasm/qcms_bg.wasm", "CGATS001Compat-v2-micro.icc": "vendor/iccs/CGATS001Compat-v2-micro.icc"}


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
    # its colour management: files from inside, and on even though the worker does not fetch files for itself
    swaps = [
        ("function fetchSync(e){const t=new XMLHttpRequest;",
         "function fetchSync(e){const i=self.__lux&&Object.prototype.hasOwnProperty.call(self.__lux,String(e).split(\"/\").pop())&&self.__lux[String(e).split(\"/\").pop()];"
         "if(i){const s=atob(i),b=new Uint8Array(s.length);for(let k=0;k<s.length;k++)b[k]=s.charCodeAt(k);return b.buffer}const t=new XMLHttpRequest;"),
        ("static setOptions({useWasm:e,useWorkerFetch:t,wasmUrl:n}){if(t){this.#T=e;this.#_=n}else this.#T=!1}",
         "static setOptions({useWasm:e,useWorkerFetch:t,wasmUrl:n}){this.#T=e;this.#_=n||\"inside/\"}"),
    ]
    for a, b in swaps:
        if body.count(a) != 1:
            sys.exit("vendor/pdf.worker.min.mjs: its colour management is not where LuxFolio expects. Check after updating PDF.js: " + a[:50])
        body = body.replace(a, b)
    files = json.dumps({k: base64.b64encode((ROOT / v).read_bytes()).decode("ascii") for k, v in WORKER_FILES.items()})
    return '"use strict";self.__lux=' + files + ';' + body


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


def web(page):
    """The same viewer for a web address, which can be installed as an app and opens without internet.
    Neither tag gets into shareable copies: app.js leaves out linked files."""
    text, app = page.decode("utf-8"), WEB / "app"
    for tag in ("</head>", "</body>"):
        if text.count(tag) < 1:
            sys.exit("src/app.html: no " + tag)
    at = text.index("</head>")
    text = text[:at] + '<link rel="manifest" href="manifest.webmanifest">\n' + text[at:]
    at = text.rindex("</body>")
    text = text[:at] + '<script src="web.js"></script>\n' + text[at:]
    return {
        WEB / ".nojekyll": b"",
        # the website, with the single file to download
        WEB / "index.html": read("src/web/site/index.html").encode("utf-8"),
        WEB / "logo.svg": read("assets/LuxFolio logo for dark backgrounds.svg").encode("utf-8"),
        **{WEB / n: (ROOT / "src/web/site" / n).read_bytes() for n in SITE},
        WEB / "LuxFolio Viewer.html": page,
        app / "index.html": text.encode("utf-8"),
        app / "web.js": read("src/web/web.js").encode("utf-8"),
        app / "sw.js": read("src/web/sw.js").replace("{{VERSION}}", read("VERSION").strip()).encode("utf-8"),
        app / "manifest.webmanifest": read("src/web/manifest.webmanifest").encode("utf-8"),
        app / "icon.png": (ROOT / "assets/LuxFolio icon.png").read_bytes(),
        app / "icon.svg": read("assets/LuxFolio icon.svg").encode("utf-8"),
    }


def main():
    result = build()
    files = {OUT: result, **web(result)}
    if "--check" in sys.argv[1:]:
        old = [str(f.relative_to(ROOT)) for f, b in files.items() if not f.exists() or f.read_bytes() != b]
        if not old:
            print("Up to date:", OUT.relative_to(ROOT), "and the web version")
            return
        sys.exit("Out of date: " + ", ".join(old) + ". Run: python build.py")
    for f, b in files.items():
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(b)
    print("Built %s  (version %s, %.1f MB)" % (OUT.relative_to(ROOT), read("VERSION").strip(), len(result) / 1048576))


if __name__ == "__main__":
    main()
