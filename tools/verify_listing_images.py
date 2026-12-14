"""Check the signed-out Marketplace overview against this checkout's README screenshots."""
import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path
import re
from urllib.request import urlopen
from zipfile import ZipFile


class ListingImages(HTMLParser):
    def __init__(self):
        super().__init__()
        self.sources = []

    def handle_starttag(self, tag, attrs):
        if tag == "img":
            self.sources.append(dict(attrs).get("src", ""))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version", help="Marketplace version shown on the overview page")
    parser.add_argument("--vsix", type=Path, help="Check the packaged README before publication")
    args = parser.parse_args()
    version = args.version
    root = Path(__file__).resolve().parents[1]
    images = re.findall(r"!\[[^\]]*\]\((docs/screenshots/[^)]+)\)", (root / "README.md").read_text(encoding="utf-8"))
    listing = "https://marketplace.visualstudio.com/items?itemName=madorsky-net.workspace-chats"
    if args.vsix:
        with ZipFile(args.vsix) as archive:
            if json.loads(archive.read("extension/package.json"))["version"] != version:
                raise SystemExit("Unexpected VSIX version")
            text = archive.read("extension/README.md").decode("utf-8")
        sources = re.findall(r'!\[[^\]]*\]\(([^)]+)\)|<img src="([^"]+)"', text)
        sources = [a or b for a, b in sources]
        target = "packaged README"
    else:
        html = ListingImages()
        with urlopen(listing, timeout=30) as response:
            html.feed(response.read().decode("utf-8"))
        sources = html.sources
        target = "public overview"
    base = "https://raw.githubusercontent.com/madorsky-net/workspace-chats/"
    pinned = [src for src in sources if src.startswith(base)]
    if pinned:
        revision = pinned[0][len(base):].split("/")[0]
        if not re.fullmatch(r"[0-9a-f]{40}", revision):
            raise SystemExit("Screenshot URLs must use a full Git commit")
        urls = [f"{base}{revision}/{image}" for image in images]
    else:
        # Older published versions used individually addressable gallery assets.
        prefix = f"https://madorsky-net.gallery.vsassets.io/_apis/public/gallery/publisher/madorsky-net/extension/workspace-chats/{version}/assetbyname/WorkspaceChats.Screenshots."
        urls = [prefix + Path(image).stem for image in images]
    if not urls or any(sources.count(url) != urls.count(url) for url in set(urls)):
        raise SystemExit(f"The {target} does not contain all expected screenshot links for {version}.")

    def verify(entry):
        url, image = entry
        with urlopen(url, timeout=30) as response:
            data = response.read()
        if not data.startswith(b"\x89PNG\r\n\x1a\n") or data != (root / image).read_bytes():
            raise ValueError(f"Public screenshot differs from {image}")

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(verify, dict(zip(urls, images)).items()))
    print(f"Verified {len(urls)} rendered image links and {len(set(urls))} distinct PNGs in the {target} for {version}.")


if __name__ == "__main__":
    main()
