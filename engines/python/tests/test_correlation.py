from casefile_analytics.correlation import suggest_correlations
import pytest


def item(identifier, source, title="Ransomware group targets regional hospital incident", tags=None, published="2026-12-20T00:00:00Z"):
    return {"id": identifier, "sourceId": source, "title": title, "tags": tags or ["ransomware"], "publishedAt": published}


def test_returns_unverified_cross_source_candidates_with_provenance():
    results = suggest_correlations([
        item("a", "source-a"), item("b", "source-b"),
        item("same-source", "source-a", title="Completely unrelated weather service maintenance notice"),
    ])
    assert len(results) == 1
    assert results[0]["assessment"] == "unverified"
    assert results[0]["attributionEstablished"] is False
    assert results[0]["itemIds"] == ["a", "b"]
    assert results[0]["sourceIds"] == ["source-a", "source-b"]


def test_rejects_duplicate_ids_and_oversized_batches_without_truncation():
    with pytest.raises(ValueError, match="unique"):
        suggest_correlations([item("same", "a"), item("same", "b")])
    with pytest.raises(ValueError, match="500-record"):
        suggest_correlations([item(str(i), "s" + str(i)) for i in range(501)])


def test_rejects_missing_provenance_and_malformed_timestamps():
    record = item("a", "", published=None)
    with pytest.raises(ValueError, match="sourceId"):
        suggest_correlations([record])
    record = item("a", "source-a", published="not-a-date")
    with pytest.raises(ValueError, match="ISO timestamp"):
        suggest_correlations([record])


def test_filters_same_source_distant_dates_and_missing_topic_overlap():
    results = suggest_correlations([
        item("a", "source-a"),
        item("b", "source-a"),
        item("c", "source-c", published="2026-11-01T00:00:00Z"),
        item("d", "source-d", tags=["malware"]),
    ])
    assert results == []


def test_large_dataset_is_bounded_and_preserves_distinct_sources():
    records = [item(f"record-{i:04d}", f"source-{i}") for i in range(500)]
    results = suggest_correlations(records)
    assert len(results) == 1_000
    assert all(len(result["itemIds"]) == 2 for result in results)
    assert all(len(result["sourceIds"]) == 2 for result in results)
    assert all(result["assessment"] == "unverified" for result in results)
