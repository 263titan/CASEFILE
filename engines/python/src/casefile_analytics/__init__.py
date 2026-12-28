"""Offline, non-authoritative CASEFILE analytics."""
from .correlation import suggest_correlations
from .health import summarize_source_health

__all__ = ["summarize_source_health", "suggest_correlations"]
