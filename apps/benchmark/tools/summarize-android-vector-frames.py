#!/usr/bin/env python3
"""Compare B02/B06 window-presentation cadence and FrameTimeline labels."""

import argparse
from collections import Counter
import gzip
import json
from math import ceil, floor
from pathlib import Path


def summarize(frames, display_hz):
    stamps = [frame["presentedFromStartMs"] for frame in frames]
    if len(stamps) < 2 or len({frame["displayToken"] for frame in frames}) != len(frames):
        raise ValueError("A replay requires at least two distinct display frames")
    gaps = sorted(end - start for start, end in zip(stamps, stamps[1:]))
    if gaps[0] <= 0:
        raise ValueError("Presentation times must be strictly increasing")
    # These bins describe observed cadence, without assigning effective content to target slots.
    cycles = Counter(floor(gap * display_hz / 1000 + 0.5) for gap in gaps)
    return {
        "observedWindowFrames": len(frames),
        "intervalCycles": dict(sorted(cycles.items())),
        "intervalP95Ms": round(gaps[ceil(len(gaps) * 0.95) - 1], 3),
        "frameTimelineLabels": dict(sorted(Counter(frame["jankType"] for frame in frames).items())),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("evidence", type=Path)
    parser.add_argument("--display-hz", type=int, required=True, help="Observed device display mode, used only to describe cadence")
    args = parser.parse_args()
    if args.display_hz <= 0:
        parser.error("--display-hz must be positive")
    results = []
    with gzip.open(args.evidence, "rt", encoding="utf-8") as evidence:
        for line in evidence:
            record = json.loads(line)
            if record["platform"] == "android-window" and record["fixture"] in ("b02", "b06"):
                results.append({"fixture": record["fixture"], "run": record["run"],
                                **summarize(record["frames"], args.display_hz)})
    if not results:
        parser.error("No Android B02/B06 window observations in evidence")
    print(json.dumps({"displayHzForBins": args.display_hz, "runs": results}, indent=2))


if __name__ == "__main__":
    main()
