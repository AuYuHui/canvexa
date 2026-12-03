#!/usr/bin/env python3
"""Join B10 app window frames to SurfaceFlinger presentation in a Perfetto trace."""

import argparse
from decimal import Decimal
import json
from math import ceil
from pathlib import Path
from statistics import median

from perfetto.trace_processor import TraceProcessor


PREFIX = "[Canvexa B10]"
PHASES = {
    "startup": ("load-requested", "interactive"),
    "firstEffect": ("effect-requested", "effect-visible"),
}


def extract_event(message):
    payload = message.split(PREFIX, 1)[1]
    event, _ = json.JSONDecoder().raw_decode(payload[payload.index("{"):])
    return event


def timestamps(trace, logcat):
    if logcat is None:
        events = trace.query(
            "SELECT ts, msg FROM android_logs WHERE tag = 'ReactNativeJS' AND msg LIKE '%[Canvexa B10]%' ORDER BY ts"
        )
        return {"source": "perfetto-android-log"}, [(row.ts, extract_event(row.msg)) for row in events]
    offsets = [row.offset for row in trace.query(
        "SELECT ts - clock_value AS offset FROM clock_snapshot WHERE clock_name = 'REALTIME'"
    )]
    if not offsets:
        raise ValueError("The trace lacks a REALTIME clock mapping for epoch logcat")
    offset = int(median(offsets))
    events = []
    for line in logcat.read_text(encoding="utf-8").splitlines():
        if PREFIX in line:
            instant = int(Decimal(line.split(maxsplit=1)[0]) * 1_000_000_000) + offset
            events.append((instant, extract_event(line)))
    return {"source": "logcat-epoch", "clockOffsetVariationNs": max(offsets) - min(offsets)}, events


def take_scope(trace, start, end):
    frames = {}
    rows = trace.query(f"""
        SELECT a.layer_name, a.display_frame_token AS token, a.jank_type, a.present_type,
               s.ts + s.dur AS presented
        FROM actual_frame_timeline_slice AS a
        JOIN actual_frame_timeline_slice AS s USING (display_frame_token)
        WHERE a.layer_name GLOB 'TX - dev.canvexa.benchmark/dev.canvexa.benchmark.MainActivity#*'
          AND a.present_type <> 'Dropped Frame'
          AND s.surface_frame_token IS NULL AND s.layer_name IS NULL
          AND s.dur > 0 AND s.present_type <> 'Dropped Frame'
          AND s.ts + s.dur BETWEEN {start} AND {end}
        ORDER BY presented
    """)
    for row in rows:
        frames[row.token] = {"displayToken": row.token, "presentedFromStartMs": (row.presented - start) / 1e6,
                             "layer": row.layer_name, "presentType": row.present_type, "jankType": row.jank_type}
    samples = sorted(frames.values(), key=lambda frame: frame["presentedFromStartMs"])
    gaps = sorted(right["presentedFromStartMs"] - left["presentedFromStartMs"] for left, right in zip(samples, samples[1:]))
    intervals = {"count": len(gaps)}
    if gaps:
        intervals.update(p50Ms=median(gaps), p95Ms=gaps[ceil(len(gaps) * .95) - 1], maxMs=gaps[-1],
                         gapsOver25Ms=sum(gap > 25 for gap in gaps))
    return {"durationMs": (end - start) / 1e6, "intervals": intervals, "frames": samples}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trace", type=Path)
    parser.add_argument("--logcat-epoch", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    required_events = {event for phase in PHASES.values() for event in phase}
    with TraceProcessor(trace=str(args.trace)) as trace:
        clock, events = timestamps(trace, args.logcat_epoch)
        by_event = {}
        for ts, event in events:
            if event["event"] not in required_events:
                continue
            if event["event"] in by_event:
                raise ValueError("Capture one B10 process per trace")
            by_event[event["event"]] = ts
        results = {}
        bounds = next(iter(trace.query("""
            SELECT min(start_ts, coalesce((SELECT min(ts) FROM clock_snapshot), start_ts)) AS start_ts,
                   max(end_ts, coalesce((SELECT max(ts) FROM clock_snapshot), end_ts)) AS end_ts
            FROM trace_bounds
        """)))
        for phase, (start, stop) in PHASES.items():
            if start in by_event and stop in by_event:
                if by_event[stop] <= by_event[start]:
                    raise ValueError(f"The {phase} timeline is out of order")
                if bounds.start_ts <= by_event[start] and by_event[stop] <= bounds.end_ts:
                    results[phase] = take_scope(trace, by_event[start], by_event[stop])
        if not results:
            raise ValueError("The trace and logs need a complete B10 startup or first-effect interval")
        losses = {row.name: row.value for row in trace.query(
            "SELECT name, value FROM stats WHERE value > 0 AND severity IN ('data_loss', 'error')"
        )}
    args.output.write_text(json.dumps({"clock": clock, "traceLossCounters": losses, "phases": results}, indent=2) + "\n")


if __name__ == "__main__":
    main()
