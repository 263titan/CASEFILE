"""Deterministic, non-authoritative cross-source correlation candidates."""
from __future__ import annotations

from datetime import datetime
from itertools import combinations
import re
import unicodedata
from typing import Mapping, Sequence

MAX_INPUT_ITEMS = 500
MAX_SUGGESTIONS = 1_000
MAX_PUBLICATION_GAP_DAYS = 30
TOPIC_TAGS = {
    "ransomware", "data-breach", "phishing", "malware", "cyber-fraud",
    "law-enforcement", "threat-actor", "known-exploited-vulnerability", "vulnerability",
}
STOP_WORDS = {
    "about", "after", "against", "amid", "among", "analysis", "and", "are", "around",
    "authorities", "case", "cyber", "cybersecurity", "from", "group", "have", "into",
    "investigation", "over", "report", "says", "security", "that", "their", "there",
    "these", "this", "through", "with", "will",
}


def _tokens(title: str) -> set[str]:
    normalized = unicodedata.normalize("NFKC", title).lower()
    return {token for token in re.findall(r"[^\W_]{3,}", normalized, flags=re.UNICODE) if token not in STOP_WORDS}


def _published(value: object) -> datetime | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("publishedAt must be an ISO timestamp string or null")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError("publishedAt must be a valid ISO timestamp") from error
    if parsed.tzinfo is None:
        raise ValueError("publishedAt must include a timezone")
    return parsed


def suggest_correlations(items: Sequence[Mapping[str, object]], *, max_suggestions: int = MAX_SUGGESTIONS) -> list[dict[str, object]]:
    """Return review leads only; never assert identity, attribution, or causation."""
    if not isinstance(items, (list, tuple)):
        raise TypeError("items must be a list or tuple")
    if len(items) > MAX_INPUT_ITEMS:
        raise ValueError(f"items exceed the {MAX_INPUT_ITEMS}-record limit")
    if isinstance(max_suggestions, bool) or not isinstance(max_suggestions, int) or not 1 <= max_suggestions <= MAX_SUGGESTIONS:
        raise ValueError(f"max_suggestions must be between 1 and {MAX_SUGGESTIONS}")

    normalized: list[dict[str, object]] = []
    ids: set[str] = set()
    for index, item in enumerate(items):
        if not isinstance(item, Mapping):
            raise TypeError(f"item {index} must be a mapping")
        item_id, source_id, title, tags = item.get("id"), item.get("sourceId"), item.get("title"), item.get("tags")
        if not isinstance(item_id, str) or not item_id.strip() or item_id in ids:
            raise ValueError(f"item {index} requires a unique non-empty id")
        if not isinstance(source_id, str) or not source_id.strip():
            raise ValueError(f"item {index} requires sourceId")
        if not isinstance(title, str) or not title.strip() or not isinstance(tags, list):
            raise ValueError(f"item {index} requires a title and tags list")
        if any(not isinstance(tag, str) or not tag.strip() for tag in tags):
            raise ValueError(f"item {index} contains an invalid tag")
        ids.add(item_id)
        normalized.append({
            "id": item_id, "sourceId": source_id, "title": title, "tags": tags,
            "tokens": _tokens(title), "topics": set(tags) & TOPIC_TAGS,
            "published": _published(item.get("publishedAt")),
        })

    candidates: list[dict[str, object]] = []
    for left, right in combinations(normalized, 2):
        if left["sourceId"] == right["sourceId"]:
            continue
        shared_tokens = sorted(left["tokens"] & right["tokens"])
        if len(shared_tokens) < 3:
            continue
        union_size = len(left["tokens"] | right["tokens"])
        similarity = len(shared_tokens) / union_size if union_size else 0
        if similarity < 0.5:
            continue
        shared_topics = sorted(left["topics"] & right["topics"])
        if not shared_topics:
            continue
        left_time, right_time = left["published"], right["published"]
        gap_days = None
        if left_time is not None and right_time is not None:
            gap_days = abs((left_time - right_time).total_seconds()) / 86_400
            if gap_days > MAX_PUBLICATION_GAP_DAYS:
                continue
        ordered = sorted((left, right), key=lambda item: item["id"])
        score = min(100, round(similarity * 80 + min(len(shared_topics), 2) * 10))
        candidates.append({
            "id": "correlation:" + "|".join(item["id"] for item in ordered),
            "relationship": "potentially-related",
            "assessment": "unverified",
            "similarityScore": score,
            "itemIds": [item["id"] for item in ordered],
            "sourceIds": sorted({item["sourceId"] for item in ordered}),
            "sharedTopics": shared_topics,
            "sharedTitleTerms": shared_tokens,
            "publicationGapDays": None if gap_days is None else round(gap_days, 1),
            "rationale": "Independent public-source records share multiple title terms and a topic tag. Human review is required to determine whether they describe the same event.",
            "attributionEstablished": False,
        })
    candidates.sort(key=lambda item: (-item["similarityScore"], item["id"]))
    return candidates[:max_suggestions]
