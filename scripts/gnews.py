"""Accès poli à Google News : une requête à la fois, pause entre deux, nouvel essai si Google
répond « trop de requêtes » (429) ou « indisponible » (503), et arrêt pour ce passage si le
blocage persiste (insister prolonge le blocage des adresses partagées de GitHub Actions)."""
from __future__ import annotations

import threading
import time

import requests

PAUSE = 2.0             # secondes entre deux requêtes Google News
RETRIES = (15, 45)      # attentes avant 2e et 3e essai
BREAK_AFTER = 3         # échecs définitifs d'affilée avant d'abandonner pour ce passage

_lock = threading.Lock()
_last = 0.0
_fails = 0


class Blocked(Exception):
    pass


def is_gn(url: str) -> bool:
    return "news.google.com" in url


def get(url: str, headers: dict, timeout: int = 25) -> requests.Response:
    global _last, _fails
    with _lock:  # une seule requête Google News à la fois, même depuis plusieurs fils
        if _fails >= BREAK_AFTER:
            raise Blocked("Google News bloque temporairement les requêtes de GitHub (limite de débit) : nouvel essai au prochain passage, articles déjà collectés conservés")
        for k in range(len(RETRIES) + 1):
            wait = PAUSE - (time.time() - _last)
            if wait > 0:
                time.sleep(wait)
            _last = time.time()
            try:
                r = requests.get(url, headers=headers, timeout=timeout)
            except requests.RequestException:
                r = None
            if r is not None and r.status_code not in (429, 500, 502, 503, 504):
                break
            if k < len(RETRIES):
                ra = r.headers.get("Retry-After", "") if r is not None else ""
                time.sleep(min(int(ra), 90) if ra.isdigit() else RETRIES[k])
        if r is None or r.status_code in (429, 500, 502, 503, 504):
            _fails += 1
        else:
            _fails = 0
        if r is None:
            raise requests.ConnectionError("Google News injoignable")
        r.raise_for_status()
        return r
