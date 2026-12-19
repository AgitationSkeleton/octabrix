"""Local configuration. The reference folder is read at runtime only (analysis, similarity
guard) and is never copied into the repository."""
import os

_DEFAULT = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "..", "reference", "tracker-music"))


def reference_dir():
    return os.environ.get("OCTABRIX_TRACKER_REFS") or (_DEFAULT if os.path.isdir(_DEFAULT) else None)
