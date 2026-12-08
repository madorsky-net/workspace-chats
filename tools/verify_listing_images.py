"""Check the signed-out Marketplace overview against this checkout's README screenshots."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path
import re
from urllib.request import urlopen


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
    version = parser.parse_args().version
    root = Path(__file__).resolve().parents[1]
    images = re.findall(r"!\[[^\]]*\]\((docs/screenshots/[^)]+)\)", (root / "README.md").read_text(encoding="utf-8"))
    listing = "https://marketplace.visualstudio.com/items?itemName=madorsky-net.workspace-chats"
    html = ListingImages()
    with urlopen(listing, timeout=30) as response:
        html.feed(response.read().decode("utf-8"))
    prefix = f"https://madorsky-net.gallery.vsassets.io/_apis/public/gallery/publisher/madorsky-net/extension/workspace-chats/{version}/assetbyname/WorkspaceChats.Screenshots."
    urls = [prefix + Path(image).stem for image in images]
    if not urls or any(html.sources.count(url) != urls.count(url) for url in set(urls)):
        raise SystemExit(f"The public overview does not contain all expected screenshot links for {version}.")

    def verify(entry):
        url, image = entry
        with urlopen(url, timeout=30) as response:
            data = response.read()
        if not data.startswith(b"\x89PNG\r\n\x1a\n") or data != (root / image).read_bytes():
            raise ValueError(f"Public screenshot differs from {image}")

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(verify, dict(zip(urls, images)).items()))
    print(f"Verified {len(urls)} rendered image links and {len(set(urls))} distinct PNGs on the public overview for {version}.")


if __name__ == "__main__":
    main()
