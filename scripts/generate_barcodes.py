"""Generate printable ISO/IEC 15417 Code 128-B barcode labels for live scanner testing."""
from pathlib import Path

CODE128 = [
    "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
    "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
    "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
    "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
    "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
    "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
    "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
    "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
    "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
    "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
    "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
]


def code128_svg(text: str, module_w: int = 3, height: int = 110) -> str:
    vals = [104] + [ord(c) - 32 for c in text]
    checksum = vals[0] + sum(v * i for i, v in enumerate(vals[1:], 1))
    vals.append(checksum % 103)
    vals.append(106)
    x = 12 * module_w
    rects = []
    for v in vals:
        pat = CODE128[v]
        for idx, ch in enumerate(pat):
            bw = int(ch) * module_w
            if idx % 2 == 0:
                rects.append(f'<rect x="{x}" y="12" width="{bw}" height="{height}" fill="#000000"/>')
            x += bw
    total_w = x + 12 * module_w
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{total_w}" height="{height + 44}" '
        f'viewBox="0 0 {total_w} {height + 44}" style="background:#ffffff;border-radius:8px;max-width:100%;height:auto">'
        f'<rect width="100%" height="100%" fill="#ffffff"/>'
        + "".join(rects)
        + f'<text x="{total_w / 2:.1f}" y="{height + 33}" text-anchor="middle" '
        f'font-family="monospace" font-size="18" font-weight="bold" fill="#000000">{text}</text></svg>'
    )


ITEMS = [
    ("SKU-1001", "8901425001001", "Wireless Headphones Pro"),
    ("SKU-1002", "8901425001002", "Smart Water Bottle 750ml"),
    ("SKU-1004", "8901425001004", "USB-C Fast Charger 65W"),
]


def main() -> None:
    cards = []
    for sku, bc, name in ITEMS:
        cards.append(
            f"""
            <div style="background:#ffffff;color:#0f172a;padding:24px;border-radius:16px;text-align:center;box-shadow:0 12px 30px rgba(0,0,0,0.45);min-width:340px">
              <h2 style="margin:0 0 4px;font-size:20px">{name}</h2>
              <p style="margin:0 0 18px;color:#475569;font-family:monospace;font-size:13px">{sku} &bull; {bc}</p>
              <div style="margin-bottom:16px">{code128_svg(bc)}</div>
              <div>{code128_svg(sku)}</div>
            </div>
            """
        )

    html = f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>STOWRITHM — Printable Scannable Barcodes</title>
</head>
<body style="background:#0b1220;font-family:system-ui,-apple-system,sans-serif;padding:32px;margin:0;color:#f8fafc">
  <div style="text-align:center;margin-bottom:28px">
    <h1 style="margin:0 0 6px;font-size:24px">STOWRITHM — Scannable Product Barcodes (Code 128)</h1>
    <p style="color:#94a3b8;margin:0;font-size:14px">Open this file on your phone (or print it) and hold any barcode in front of your camera inside <strong>Scan Barcode</strong>.</p>
  </div>
  <div style="display:flex;flex-wrap:wrap;gap:24px;justify-content:center;align-items:flex-start">
    {''.join(cards)}
  </div>
</body>
</html>"""

    out = Path(__file__).resolve().parents[1] / "frontend" / "public" / "barcodes.html"
    out.write_text(html, encoding="utf-8")
    print(f"Generated {out}")


if __name__ == "__main__":
    main()
