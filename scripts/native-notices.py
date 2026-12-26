"""Collect native dependency notices from Cargo's resolved source packages."""
import json
import pathlib
import subprocess
import sys

target = sys.argv[1]
metadata = json.loads(subprocess.check_output(
    ["cargo", "metadata", "--locked", "--format-version", "1", "--filter-platform", target,
     "--manifest-path", "src-tauri/Cargo.toml"], text=True, encoding="utf-8"))
out = pathlib.Path("dist/NATIVE-LICENSES.txt")
with out.open("w", encoding="utf-8") as f:
    f.write("AnimaleseMemeHub native dependencies\nThird-party components retain their original licenses.\n")
    for p in sorted(metadata["packages"], key=lambda x: (x["name"], x["version"])):
        if not p.get("source"):
            continue
        f.write(f"\n{'='*70}\n{p['name']} {p['version']} | {p.get('license') or 'See license file'}\n{p.get('repository') or p['source']}\n")
        root = pathlib.Path(p["manifest_path"]).parent
        files = {x for x in root.iterdir() if x.is_file() and x.name.lower().startswith(("license", "licence", "copying", "notice", "copyright"))}
        if p.get("license_file"):
            license_path = root / p["license_file"]
            if license_path.is_file():
                files.add(license_path)
        for file in sorted(files):
            if file.stat().st_size < 1024 * 1024:
                f.write(f"\n--- {file.name} ---\n{file.read_text(encoding='utf-8', errors='replace')}\n")
print(out, out.stat().st_size, "bytes")
