import json
import queue
import re
import sys
import threading
import time
import traceback
from datetime import datetime
from io import BytesIO
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from PIL import Image, ImageChops

sys.path.insert(0, str(Path(__file__).parent.parent / "eval_shared"))

from util import parse_flag, parse_option, echo


_HERE = Path(__file__).resolve().parent
_ROOT = _HERE.parent.parent
_URLS_FILE = _HERE / "urls.txt"
_RESULTS_DIR = _HERE / "results"
_DEFAULT_SCRIPTS = "dist.browser/is-interactive.js"
_DEFAULT_TIMEOUT = 60
_SETTLE_MS = 2000
_VIEWPORT = {
    "width": 1280,
    "height": 720
}


def _load_urls() -> list:
    path = Path(parse_option("--urls") or _URLS_FILE)

    return [ line.strip() for line in path.read_text().splitlines() if line.strip() and not line.startswith("#") ]

def _screenshot(page) -> Image.Image:
    return Image.open(BytesIO(page.screenshot(full_page=True, animations="disabled", caret="hide"))).convert("RGB")

def _diff(before: Image.Image, after: Image.Image) -> tuple:
    size = (max(before.width, after.width), max(before.height, after.height))
    padded = [ Image.new("RGB", size, (255, 0, 255)) for _ in range(2) ]
    padded[0].paste(before)
    padded[1].paste(after)
    difference = ImageChops.difference(*padded)
    changed = sum(1 for pixel in difference.convert("L").getdata() if pixel)

    return difference, changed, size[0] * size[1]

def _run_url(pw, index: int, url: str, scripts: str, out_dir: Path) -> dict:
    echo(f"({index}) {url}", always=True)

    browser = pw.chromium.launch(headless=not parse_flag("--no-headless"))
    try:
        page = browser.new_context(
            viewport=_VIEWPORT,
            device_scale_factor=1,
            bypass_csp=True
        ).new_page()
        page.goto(
            url,
            timeout=float(parse_option("--timeout") or _DEFAULT_TIMEOUT) * 1000
        )
        page.wait_for_timeout(_SETTLE_MS)

        domSnapshot_length_before = page.evaluate(
            "() => document.documentElement.outerHTML.length"
        )

        guiSnapshot_before = _screenshot(page)

        page.add_script_tag(content=scripts)

        # Move styles to head
        page.evaluate("""
            () => {
                if(!document.head || !document.body) return;

                document.head.append(
                    ...document.body.querySelectorAll(
                        "style, link[rel~='stylesheet' i]"
                    )
                );
            }
        """)

        dom_snapshot_bytes = page.evaluate(
            "() => window.IsInteractive.filterInteractive(document, undefined, undefined, document).length"
        )

        page.wait_for_timeout(_SETTLE_MS)

        domSnapshot_length_after = page.evaluate(
            "() => document.documentElement.outerHTML.length"
        )

        guiSnapshot_after = _screenshot(page)
    finally:
        browser.close()

    guiSnapshot_diff, guiSnapshot_changed_pixels, guiSnapshot_pixels = _diff(
        guiSnapshot_before, guiSnapshot_after
    )

    out_dir.mkdir(parents=True, exist_ok=True)
    guiSnapshot_before.save(out_dir / "before.png")
    guiSnapshot_after.save(out_dir / "after.png")
    guiSnapshot_diff.save(out_dir / "diff.png")

    guiSnapshot_diff_ratio = (
        guiSnapshot_changed_pixels / guiSnapshot_pixels
        if guiSnapshot_pixels else 0.0
    )

    return {
        "id": index,
        "url": url,
        "sites": [urlparse(url).netloc],
        "domSnapshotChars": dom_snapshot_bytes,
        "domLengthBefore": domSnapshot_length_before,
        "domLengthAfter": domSnapshot_length_after,
        "domLengthDifference": domSnapshot_length_after - domSnapshot_length_before,
        "domSnapshotSize": domSnapshot_length_after,
        "guiSnapshotChangedPixels": guiSnapshot_changed_pixels,
        "guiSnapshotPixels": guiSnapshot_pixels,
        "guiSnapshotDiffRatio": guiSnapshot_diff_ratio,
        "guiSnapshotSize": [
            guiSnapshot_before.width,
            guiSnapshot_before.height
        ],
        "error": False,
    }


def run_evaluation() -> None:
    script_paths = [ (_ROOT / p).resolve() for p in (parse_option("--agent") or _DEFAULT_SCRIPTS).split(",") ]
    missing = [ str(p) for p in script_paths if not p.exists() ]

    if missing:
        raise FileNotFoundError(f"Missing script(s): {', '.join(missing)} (not built yet?)")

    scripts = "\n;\n".join(p.read_text() for p in script_paths)

    date_id = "-".join(re.split(r"[^\d]+", datetime.now().isoformat())[:-3])
    results_dir = _RESULTS_DIR / date_id
    results_file = results_dir / f"{parse_option('--name') or script_paths[-1].stem}.json"
    results_dir.mkdir(parents=True, exist_ok=True)

    urls = _load_urls()
    split = (parse_option("--split") or "0").split(",")
    size = int(split[0]) if split[0] and int(split[0]) > 0 else len(urls)
    offset = int(split[1]) if len(split) > 1 and split[1] else 0
    tasks = list(enumerate(urls))[offset:offset + size]

    echo(f"Diffing '{script_paths[-1].name}' on {len(tasks)} URLs -> {results_dir}", always=True)

    t0 = time.time()

    results = []
    lock = threading.Lock()

    def work(task_queue: queue.Queue) -> None:
        with sync_playwright() as pw:
            while True:
                try:
                    index, url = task_queue.get_nowait()
                except queue.Empty:
                    return

                try:
                    result = _run_url(pw, index, url, scripts, results_dir / "diff" / str(index))
                except Exception as err:
                    print(f"[fatal] {index}: {err!r}")

                    echo(traceback.format_exc())

                    result = {
                        "id": index, "url": url, "sites": [ urlparse(url).netloc ], "guiSnapshotDiffRatio": None,
                        "error": True, "errorMessage": repr(err),
                    }

                status = "error" if result["error"] else f"{result['guiSnapshotDiffRatio']:.2%} changed"

                echo(f"  ({index}) -> {status}", always=True)

                with lock:
                    results.append(result)
                    results_file.write_text(json.dumps({
                        "scripts": [ str(p) for p in script_paths ],
                        "date": datetime.now().isoformat(),
                        "options": sys.argv[1:],
                        "results": sorted(results, key=lambda r: r["id"]),
                    }, indent=2))

    task_queue = queue.Queue()

    for task in tasks:
        task_queue.put(task)

    threads = [ threading.Thread(target=work, args=(task_queue,)) for _ in range(min(int(parse_option("--workers") or 1), len(tasks))) ]

    for thread in threads:
        thread.start()

    for thread in threads:
        thread.join()

    ratios = [ r["guiSnapshotDiffRatio"] for r in results if r["guiSnapshotDiffRatio"] is not None ]

    echo(f"...done ({round(time.time() - t0)}s): {len(ratios)}/{len(results)} diffed, "
         f"mean diff {sum(ratios) / len(ratios) if ratios else 0:.2%}" if results else "...no URLs", always=True)


if __name__ == "__main__":
    run_evaluation()