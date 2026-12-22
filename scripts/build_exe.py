"""Build the Windows launcher, dist/EV-Tariff-Navigator.exe, and the zip it is handed out in.

    python3 scripts/build_exe.py            # build the .exe (needs Go 1.22+; go-winres if the .syso is missing), then the zip
    python3 scripts/build_exe.py --full     # the private full edition (private/, no zip), for your own use only

The zip holds the .exe, the same tool as one web page (for PCs that block unsigned programs) and a plain-text
note (launcher/READ-ME-FIRST.txt). Hand out the zip, not the bare .exe: browsers and chat apps often refuse to
download an .exe on its own.

The .exe embeds dist/ev-tariff-navigator.html (run scripts/bundle.py first), writes it to the user's local
app-data folder and opens it in an Edge or Chrome app window, else the default browser. See launcher/main.go.
Builds are reproducible: -trimpath, no VCS stamp, no build ID, fixed version string, so the same Go version and
the same inputs give the same bytes.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LAUNCHER = ROOT / "launcher"
PAGE = ROOT / "dist" / "ev-tariff-navigator.html"
EXE = ROOT / "dist" / "EV-Tariff-Navigator.exe"
ICON = LAUNCHER / "winres" / "icon.png"
SYSO = LAUNCHER / "rsrc_windows_amd64.syso"
ZIP = ROOT / "dist" / "EV-Tariff-Navigator-Windows.zip"
NOTE = LAUNCHER / "READ-ME-FIRST.txt"


def version() -> str:
    return json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]


def snapshot() -> dict:
    idx = json.loads((ROOT / "data" / "snapshots" / "index.json").read_text(encoding="utf-8"))
    return next(s for s in idx["snapshots"] if s["snapshot_id"] == idx["latest"])


def zip_members() -> list[tuple[str, bytes]]:
    """The hand-out zip's entries, in order. The note is ASCII with CRLF line ends, for Notepad."""
    note = NOTE.read_text(encoding="utf-8").format(version=version(), snapshot=snapshot()["snapshot_id"])
    return [("READ ME FIRST.txt", note.replace("\r\n", "\n").replace("\n", "\r\n").encode("ascii")),
            (EXE.name, EXE.read_bytes()),
            (PAGE.name, PAGE.read_bytes())]


def package() -> None:
    """Write dist/EV-Tariff-Navigator-Windows.zip. Entries carry no folder and are dated to the snapshot's build time,
    so the same inputs give the same entries (the compressed bytes can still differ between zlib versions)."""
    stamp = time.strptime(snapshot()["built_at"], "%Y-%m-%dT%H:%M:%SZ")[:6]
    with zipfile.ZipFile(ZIP, "w") as z:
        for name, data in zip_members():
            info = zipfile.ZipInfo(name, date_time=stamp)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = (0o755 if name.endswith(".exe") else 0o644) << 16
            z.writestr(info, data, compresslevel=9)


def make_icon(path: Path) -> None:
    """The app's mark (stacked layers) on the dark brand square, 256 px. Needs Pillow; the PNG is committed."""
    from PIL import Image, ImageDraw
    s = 256
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((8, 8, s - 8, s - 8), radius=52, fill=(16, 34, 58, 255))
    k = (s - 64) / 24.0  # the 24-unit "layers" icon, scaled with a 32 px margin

    def pt(x, y):
        return (32 + x * k, 32 + y * k)
    d.polygon([pt(12, 2), pt(22, 8), pt(12, 14), pt(2, 8)], fill=(79, 179, 232, 255))
    d.line([pt(2, 16), pt(12, 22), pt(22, 16)], fill=(255, 122, 26, 255), width=int(2.4 * k), joint="curve")
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path)


def winres(go_bin: Path | None) -> None:
    """Icon, version and manifest resources (rsrc_windows_amd64.syso), made with go-winres."""
    tool = shutil.which("go-winres") or str(Path.home() / "go" / "bin" / "go-winres")
    if not Path(tool).exists():
        raise SystemExit("build_exe: go-winres is needed to make the icon resource: go install github.com/tc-hib/go-winres@v0.3.3")
    v = version() + ".0"
    subprocess.run([tool, "simply", "--arch", "amd64", "--manifest", "gui", "--icon", str(ICON), "--product-version", v, "--file-version", v,
                    "--product-name", "EV Tariff Navigator", "--file-description", "EV Tariff Navigator - tariff and sourcing tool for EV supply managers",
                    "--original-filename", EXE.name], cwd=LAUNCHER, check=True)


def build(out: Path) -> None:
    go = shutil.which("go") or "/usr/local/go/bin/go"
    env = dict(os.environ, GOOS="windows", GOARCH="amd64", CGO_ENABLED="0", GOFLAGS="-buildvcs=false")
    ldflags = f"-H=windowsgui -s -w -buildid= -X main.version={version()}"
    subprocess.run([go, "build", "-trimpath", "-ldflags", ldflags, "-o", str(out), "."], cwd=LAUNCHER, env=env, check=True)


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--full", action="store_true", help="the private full edition (private/), for your own use only")
    ap.add_argument("--winres", action="store_true", help="remake the icon and version resources")
    args = ap.parse_args(argv)
    page, exe = (ROOT / "private" / PAGE.name, ROOT / "private" / EXE.name) if args.full else (PAGE, EXE)
    if not page.exists():
        raise SystemExit(f"build_exe: {page.relative_to(ROOT)} is missing; run python3 scripts/bundle.py{' --full' if args.full else ''} first")
    (LAUNCHER / "app").mkdir(exist_ok=True)
    shutil.copyfile(page, LAUNCHER / "app" / PAGE.name)
    if not ICON.exists():
        make_icon(ICON)
    if args.winres or not SYSO.exists():
        winres(None)
    go = shutil.which("go") or "/usr/local/go/bin/go"
    subprocess.run([go, "vet", "./..."], cwd=LAUNCHER, check=True)
    subprocess.run([go, "test", "./..."], cwd=LAUNCHER, check=True)
    build(exe)
    print(f"build_exe: wrote {exe.relative_to(ROOT)} ({exe.stat().st_size // 1024} KiB, sha256 {sha(exe)[:12]}, version {version()})")
    if not args.full:
        package()
        print(f"build_exe: wrote {ZIP.relative_to(ROOT)} ({ZIP.stat().st_size // 1024} KiB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
