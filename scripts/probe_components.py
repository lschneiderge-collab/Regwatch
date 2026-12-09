"""Relevé temporaire : structure des tableaux de composition sur Wikipedia."""
import io, json, sys
from pathlib import Path
import pandas as pd, requests
PAGES = {"sp500": "List_of_S%26P_500_companies", "sx5e": "EURO_STOXX_50", "smi": "Swiss_Market_Index", "dax": "DAX",
         "cac": "CAC_40", "ftse": "FTSE_100_Index", "nikkei": "Nikkei_225", "hsi": "Hang_Seng_Index"}
out = {}
for k, p in PAGES.items():
    try:
        r = requests.get(f"https://en.wikipedia.org/wiki/{p}", timeout=30, headers={"User-Agent": "regwatch/1.0 (usage personnel)"})
        tabs = pd.read_html(io.StringIO(r.text))
        out[k] = [{"i": n, "rows": len(t), "cols": [str(c) for c in t.columns][:10], "first": [str(v)[:40] for v in t.iloc[0].tolist()[:10]] if len(t) else []}
                  for n, t in enumerate(tabs) if len(t) >= 15]
    except Exception as e:
        out[k] = str(e)[:200]
Path("docs/data/probe.json").write_text(json.dumps(out, ensure_ascii=False, indent=1))
