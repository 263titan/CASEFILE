"""Reproducible worst-case Python correlation benchmark."""
from time import perf_counter
import tracemalloc

from casefile_analytics.correlation import suggest_correlations

COUNT = 500
MAX_SECONDS = 10.0
MAX_PEAK_BYTES = 256 * 1024 * 1024

records = [{
    "id": f"benchmark-{index:04d}",
    "sourceId": f"source-{index}",
    "title": f"Ransomware gang targets regional hospital case {index}",
    "tags": ["ransomware"],
    "publishedAt": "2026-12-20T00:00:00Z",
} for index in range(COUNT)]

tracemalloc.start()
started = perf_counter()
results = suggest_correlations(records)
elapsed = perf_counter() - started
_, peak = tracemalloc.get_traced_memory()
tracemalloc.stop()

assert len(results) == 1_000, "bounded output contract changed"
assert all(len(row["itemIds"]) == 2 and len(row["sourceIds"]) == 2 for row in results)
assert elapsed <= MAX_SECONDS, f"runtime budget exceeded: {elapsed:.3f}s"
assert peak <= MAX_PEAK_BYTES, f"memory budget exceeded: {peak} bytes"
print(f"records={COUNT} possible_pairs={COUNT * (COUNT - 1) // 2} candidates={len(results)} runtime_s={elapsed:.3f} peak_bytes={peak}")
