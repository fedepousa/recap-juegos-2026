import json
import time
import urllib.request

with open("catalog.json", "r", encoding="utf-8") as f:
    catalog = json.load(f)

icons = sorted(
    {"meeple", "dice-six-faces-five"}
    | {p["icon"] for g in catalog.values() for p in g.get("props", [])}
)

print(f"Descargando {len(icons)} íconos en tandas chicas de 15...")

bundled = {}
chunk_size = 15

for i in range(0, len(icons), chunk_size):
    chunk = icons[i : i + chunk_size]
    url = f"https://api.iconify.design/game-icons.json?icons={','.join(chunk)}"
    data = None

    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            break
        except Exception as e:
            wait = 1.5 * (attempt + 1)
            print(f"  Reintento {attempt + 1} para tanda {i // chunk_size + 1} ({e}), esperando {wait}s...")
            time.sleep(wait)

    if not data:
        raise SystemExit(f"Falló la descarga en la tanda {chunk}")

    raw_icons = data.get("icons", {})
    aliases = data.get("aliases", {})
    dw = data.get("width", 512)
    dh = data.get("height", 512)
    dleft = data.get("left", 0)
    dtop = data.get("top", 0)

    for name in chunk:
        target = aliases.get(name, {}).get("parent", name)
        info = raw_icons.get(target)
        if not info:
            continue
        w = info.get("width", dw)
        h = info.get("height", dh)
        left = info.get("left", dleft)
        top = info.get("top", dtop)
        body = info["body"].replace("currentColor", "#000000")
        bundled[name] = (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{left} {top} {w} {h}">{body}</svg>'
        )

    print(f"  Progreso: {min(i + chunk_size, len(icons))}/{len(icons)}")
    time.sleep(0.35)

missing = [ic for ic in icons if ic not in bundled]
if missing:
    print(f"Faltaron {len(missing)} íconos: {', '.join(missing)}")
    raise SystemExit(1)

with open("icons.json", "w", encoding="utf-8") as f:
    json.dump(bundled, f, ensure_ascii=False, separators=(",", ":"))

size_kb = len(json.dumps(bundled, separators=(",", ":")).encode("utf-8")) / 1024
print(f"OK! Guardado icons.json con {len(bundled)}/{len(icons)} íconos ({size_kb:.1f} KB).")
