import difflib
import json
import urllib.request

with open("catalog.json", "r", encoding="utf-8") as f:
    catalog = json.load(f)

url = "https://api.iconify.design/collection?prefix=game-icons"
req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})

try:
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.loads(resp.read().decode("utf-8"))
except Exception as e:
    print(f"Error consultando Iconify: {type(e).__name__}: {e}")
    raise SystemExit(1)

valid_icons = set(data.get("uncategorized", []))
for items in data.get("categories", {}).values():
    valid_icons.update(items)
valid_icons.update(data.get("aliases", {}).keys())

print(f"Catálogo de game-icons descargado: {len(valid_icons)} íconos disponibles.")

used_icons = sorted({p["icon"] for g in catalog.values() for p in g.get("props", [])})
missing = [ic for ic in used_icons if ic not in valid_icons]

if not missing:
    print(f"OK! Los {len(used_icons)} íconos de catalog.json existen en game-icons.")
else:
    print(f"\nFaltan {len(missing)} de {len(used_icons)} íconos:")
    valid_list = sorted(valid_icons)
    for m in missing:
        games = [g for g, v in catalog.items() if any(p["icon"] == m for p in v.get("props", []))]
        # Sugerencias por coincidencia de palabras y similitud
        tokens = m.split("-")
        by_token = [v for v in valid_list if any(t in v for t in tokens if len(t) >= 3)][:5]
        by_close = difflib.get_close_matches(m, valid_list, n=5, cutoff=0.5)
        sugs = list(dict.fromkeys(by_close + by_token))[:6]
        print(f"  - {m} (en: {', '.join(games)}) -> {', '.join(sugs) or 'sin sugerencias'}")
