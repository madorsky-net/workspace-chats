"""Build and verify a deterministic, allowlisted local VSIX with the standard library."""
import argparse
from datetime import date
import hashlib
import html
import json
from pathlib import Path
import re
import subprocess
from xml.sax.saxutils import escape
from xml.etree import ElementTree
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
package = json.loads((root / "package.json").read_text(encoding="utf-8"))
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("output", type=Path)
parser.add_argument("--channel", choices=("preview", "stable"))
parser.add_argument("--version")
parser.add_argument("--release-date", type=date.fromisoformat)
args = parser.parse_args()
if args.version:
    if not re.fullmatch(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)", args.version):
        parser.error("version must have three numeric components")
    package["version"] = args.version
output = args.output.resolve()
output.parent.mkdir(parents=True, exist_ok=True)
identity = package["name"]
publisher = package["publisher"]
version = package["version"]
icon = package["icon"]
runtime = ["package.json", "README.md", "CHANGELOG.md", "LICENSE.txt", "media/chats.svg", "src/activity.js", "src/chatUsage.js", "src/dailyRates.js", "src/chatHover.js", "src/catalog.js", "src/lockOwners.js", "src/lockOwners.ps1",
           "src/extension.js", "src/markers.js", "src/rpc.js", "src/views.js", "src/usage.js", "src/usageDetails.js",
           "src/sidebar.js", "src/titleEmoji.js", "src/modelCatalog.js", "media/sidebar.css", "media/sidebar.js"]
runtime.extend([icon, "src/claude.js", "src/claudeGroups.js", "src/claudeMoves.js", "src/claudeUsage.js", "src/sections.js", "src/topicTitle.js", "src/startupRecovery.js"])
readme = (root / "README.md").read_text(encoding="utf-8")
image_assets = []
# The Extensions Details webview cannot resolve relative links inside a VSIX.
# Local review builds point to the public checkout, not an unpublished gallery version.
if not args.channel:
    try:
        revision = subprocess.check_output(
            ["git", "rev-parse", "--verify", "HEAD"], cwd=root, text=True, stderr=subprocess.DEVNULL
        ).strip()
    except (OSError, subprocess.CalledProcessError):
        revision = "main"
    local_assets = f"https://raw.githubusercontent.com/madorsky-net/workspace-chats/{revision}"

gallery = f"https://{publisher}.gallery.vsassets.io/_apis/public/gallery/publisher/{publisher}/extension/{identity}/{version}/assetbyname"
for image in dict.fromkeys(re.findall(r"!\[[^\]]*\]\(([^)]+)\)", readme)):
    if not re.fullmatch(r"docs/screenshots/v\d+\.\d+\.\d+/[\w-]+\.png", image):
        raise ValueError(f"README screenshot must be a local versioned PNG: {image}")
    runtime.append(image)
    if args.channel:
        asset_type = "WorkspaceChats.Screenshots." + Path(image).stem
        image_assets.append(f'<Asset Type="{asset_type}" Path="extension/{image}" Addressable="true" />')
        url = f"{gallery}/{asset_type}"
    else:
        url = f"{local_assets}/{image}"
    width = int.from_bytes((root / image).read_bytes()[16:20], "big")
    if width > 800:
        # Settings captures contain small text. Link the reduced display to the full PNG.
        readme = re.sub(r"!\[([^\]]*)\]\(" + re.escape(image) + r"\)",
                        lambda m: f'<a href="{url}"><img src="{url}" alt="{html.escape(m[1])}" width="{width * 7 // 8}"></a>',
                        readme)
    else:
        readme = readme.replace(f"]({image})", f"]({url})")
if args.channel:
    readme = readme.replace("](CHANGELOG.md)", f"]({gallery}/Microsoft.VisualStudio.Services.Content.Changelog)")
    readme = readme.replace("](LICENSE.txt)", f"]({gallery}/Microsoft.VisualStudio.Services.Content.License)")
preview_property = '<Property Id="Microsoft.VisualStudio.Code.PreRelease" Value="true" />' if args.channel == "preview" else ""
gallery_flags = "<GalleryFlags>Public</GalleryFlags>" if args.channel else ""
repository = package["repository"]["url"]
links = {"Source": repository, "Getstarted": repository, "GitHub": repository,
         "Support": package["bugs"]["url"], "Learn": package["homepage"]}
link_properties = [f'<Property Id="Microsoft.VisualStudio.Services.Links.{key}" Value="{escape(url)}" />'
                   for key, url in links.items()]
manifest = f"""<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="{identity}" Version="{version}" Publisher="{publisher}" />
    <DisplayName>{escape(package['displayName'])}</DisplayName>
    <Icon>extension/{icon}</Icon>
    <License>extension/LICENSE.txt</License>
    <Description xml:space="preserve">{escape(package['description'])}</Description>
    <Tags>{escape(','.join(package['keywords']))}</Tags>
    <Categories>Other</Categories>
    {gallery_flags}
    <Properties>
      {preview_property}
      {chr(10).join(link_properties)}
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="{package['engines']['vscode']}" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui" />
    </Properties>
  </Metadata>
  <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code" /></Installation>
  <Dependencies />
  <Assets>
    {chr(10).join(image_assets)}
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/{icon}" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Changelog" Path="extension/CHANGELOG.md" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE.txt" Addressable="true" />
  </Assets>
</PackageManifest>
"""
types = {"vsixmanifest": "text/xml", "js": "application/javascript", "json": "application/json",
         "css": "text/css", "svg": "image/svg+xml", "md": "text/markdown", "png": "image/png", "txt": "text/plain", "ps1": "text/plain"}
content_types = ('<?xml version="1.0" encoding="utf-8"?>\n'
                 '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n'
                 + "".join(f'  <Default Extension="{key}" ContentType="{mime}" />\n' for key, mime in types.items())
                 + "</Types>\n")
entries = {"[Content_Types].xml": content_types.encode(), "extension.vsixmanifest": manifest.encode()}
entries.update({"extension/" + p: (root / p).read_bytes() for p in runtime})
if args.channel:
    changelog = (root / "CHANGELOG.md").read_text(encoding="utf-8")
    heading = f"## {version} — {args.channel.title()}"
    if args.release_date:
        heading += f" — {args.release_date}"
    changelog, count = re.subn(r"^## Unreleased$", heading, changelog, flags=re.MULTILINE)
    if count != 1:
        raise ValueError("The changelog must have exactly one Unreleased section")
    entries["extension/CHANGELOG.md"] = changelog.encode()
if args.channel or args.version:
    entries["extension/package.json"] = (json.dumps(package, ensure_ascii=False, indent=2) + "\n").encode()
entries["extension/README.md"] = readme.encode()
if re.search(r'!\[[^\]]*\]\((?!https://)|<img src="(?!https://)', readme):
    raise ValueError("Packaged README images must have absolute HTTPS URLs")
with ZipFile(output, "w") as archive:
    for name, data in entries.items():
        entry = ZipInfo(name, (2020, 1, 1, 0, 0, 0))
        entry.compress_type = ZIP_DEFLATED
        entry.create_system = 3
        entry.external_attr = 0o100644 << 16
        archive.writestr(entry, data)
with ZipFile(output) as archive:
    assert archive.testzip() is None
    assert archive.namelist() == list(entries)
    assert all(archive.read(name) == data for name, data in entries.items())
    if args.channel:
        metadata = ElementTree.fromstring(archive.read("extension.vsixmanifest"))
        assert metadata.findtext("{*}Metadata/{*}GalleryFlags") == "Public"
        assert metadata.findtext("{*}Metadata/{*}Tags").split(",") == package["keywords"]
print(f"{output.name}  {output.stat().st_size} bytes  SHA-256 {hashlib.sha256(output.read_bytes()).hexdigest()}")
