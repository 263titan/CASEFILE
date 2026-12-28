"""Deterministic summaries for explicitly supplied source-health observations."""
from collections.abc import Iterable, Mapping
from datetime import datetime
from statistics import fmean

MAX_OBSERVATIONS = 500

def summarize_source_health(observations: Iterable[Mapping[str, object]]) -> dict[str, object]:
    """Summarize transport health only; never infer publisher credibility."""
    rows = list(observations)
    if len(rows) > MAX_OBSERVATIONS:
        raise ValueError(f"observations exceed limit of {MAX_OBSERVATIONS}")
    normalized = []
    for index, row in enumerate(rows):
        if not isinstance(row, Mapping):
            raise TypeError(f"observation {index} must be a mapping")
        success = row.get("success")
        if not isinstance(success, bool):
            raise ValueError(f"observation {index} requires boolean success")
        timestamp = row.get("observedAt")
        if not isinstance(timestamp, str):
            raise ValueError(f"observation {index} requires observedAt")
        try:
            observed_at = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
        except ValueError as error:
            raise ValueError(f"observation {index} has invalid observedAt") from error
        duration = row.get("durationMs")
        if success:
            if isinstance(duration, bool) or not isinstance(duration, (int, float)) or duration < 0:
                raise ValueError(f"successful observation {index} requires non-negative durationMs")
            duration = float(duration)
        elif duration is not None:
            raise ValueError(f"failed observation {index} must not invent durationMs")
        normalized.append((observed_at, success, duration))
    if normalized != sorted(normalized, key=lambda item: item[0]):
        raise ValueError("observations must be ordered chronologically")
    total = len(normalized)
    successes = sum(1 for _, success, _ in normalized if success)
    durations = [duration for _, success, duration in normalized if success and duration is not None]
    trailing_failures = 0
    for _, success, _ in reversed(normalized):
        if success:
            break
        trailing_failures += 1
    return {
        "observationCount": total,
        "successCount": successes,
        "failureCount": total - successes,
        "successRate": successes / total if total else None,
        "consecutiveFailures": trailing_failures,
        "averageSuccessfulDurationMs": fmean(durations) if durations else None,
        "assessment": "operational-health-only",
        "publisherCredibilityAssessment": False,
    }
