import pytest
from casefile_analytics import summarize_source_health

def test_summarizes_success_and_failure_without_dropping_failures():
    result = summarize_source_health([
        {"observedAt":"2026-12-01T00:00:00Z","success":True,"durationMs":100},
        {"observedAt":"2026-12-02T00:00:00Z","success":False},
        {"observedAt":"2026-12-03T00:00:00Z","success":True,"durationMs":300},
    ])
    assert result["observationCount"] == 3
    assert result["successCount"] == 2
    assert result["failureCount"] == 1
    assert result["successRate"] == pytest.approx(2/3)
    assert result["averageSuccessfulDurationMs"] == 200
    assert result["publisherCredibilityAssessment"] is False

def test_counts_trailing_failures_and_empty_history():
    assert summarize_source_health([])["successRate"] is None
    result = summarize_source_health([
        {"observedAt":"2026-12-01T00:00:00Z","success":True,"durationMs":20},
        {"observedAt":"2026-12-02T00:00:00Z","success":False},
        {"observedAt":"2026-12-03T00:00:00Z","success":False},
    ])
    assert result["consecutiveFailures"] == 2

@pytest.mark.parametrize("observations", [
    [{"observedAt":"bad","success":True,"durationMs":1}],
    [{"observedAt":"2026-12-01T00:00:00Z","success":"yes"}],
    [{"observedAt":"2026-12-01T00:00:00Z","success":False,"durationMs":0}],
    [{"observedAt":"2026-12-02T00:00:00Z","success":False},
     {"observedAt":"2026-12-01T00:00:00Z","success":False}],
])
def test_rejects_malformed_or_out_of_order_observations(observations):
    with pytest.raises(ValueError):
        summarize_source_health(observations)

def test_rejects_oversized_history_without_truncation():
    observations = [
        {"observedAt":f"2026-12-{day:02d}T00:00:00Z","success":False}
        for day in range(1, 502)
    ]
    with pytest.raises(ValueError, match="exceed limit"):
        summarize_source_health(observations)
