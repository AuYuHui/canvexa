#!/usr/bin/env python3
"""Capture the paired B01 Release replay from a signed Benchmark on an iPhone."""

import argparse
import gzip
import json
import math
from pathlib import Path
from queue import Empty, Queue
from statistics import median
import subprocess
from threading import Thread
from time import monotonic


PREFIX = "[Canvexa B01 drawable] "
HOSTS = ("graphite", "canvas")


def capture(device, host, log_path):
    process = subprocess.Popen(
        [
            "xcrun", "devicectl", "--timeout", "38", "device", "process", "launch",
            "--terminate-existing", "--console", "--device", device,
            "dev.canvexa.benchmark", "--", f"--canvexa-b01-replay-{host}",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    lines = Queue()

    def read_console():
        with process.stdout as stream:
            for line in stream:
                lines.put(line)
        lines.put(None)

    Thread(target=read_console, daemon=True).start()
    deadline = monotonic() + 43
    draws = []
    try:
        with log_path.open("w") as log:
            while monotonic() < deadline:
                try:
                    line = lines.get(timeout=max(0.01, deadline - monotonic()))
                except Empty:
                    break
                if line is None:
                    break
                log.write(line)
                log.flush()
                if PREFIX not in line:
                    continue
                row = json.loads(line.split(PREFIX, 1)[1])
                if row["host"] != host:
                    raise RuntimeError(f"Unexpected replay host {row['host']}")
                if row["event"] == "drawables":
                    if row["offset"] != len(draws):
                        raise RuntimeError("Missing or repeated drawable chunk")
                    draws.extend(row["samples"])
                elif row["event"] == "replay-finished":
                    if not row["completed"] or row["overflow"] or row["surfaceChanged"]:
                        raise RuntimeError(f"Invalid native replay capture: {row}")
                    if len(draws) != row["drawableCount"] or not draws:
                        raise RuntimeError("Drawable samples do not match the native count")
                    return row, draws
        raise RuntimeError(f"Missing {host} replay result. See {log_path}")
    finally:
        if process.poll() is None:
            process.terminate()
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def interval_distribution(gaps):
    def percentile(fraction):
        return round(gaps[math.ceil(len(gaps) * fraction) - 1], 3)

    return {
        "p50Ms": round(median(gaps), 3),
        "p95Ms": percentile(0.95),
        "p99Ms": percentile(0.99),
        "maxMs": round(gaps[-1], 3),
        "over25Ms": sum(gap > 25 for gap in gaps),
    }


def summarize(record, draws):
    armed = record["armed"]
    if record["finished"] - armed < 25:
        raise RuntimeError("Capture ended before the nominal 25-second replay window")
    start, end = armed + 5, armed + 25
    acquired = [row for row in draws if start <= row[0] < end]
    times = sorted({presented for _, presented in acquired if start <= presented < end})
    if len(times) < 2:
        raise RuntimeError("No physical presentation series in the sample window")
    gaps = sorted((right - left) * 1000 for left, right in zip(times, times[1:]))
    return {
        "acquired": len(acquired),
        "presentedInstants": len(times),
        "noPresentationCallback": sum(presented < 0 for _, presented in acquired),
        "zeroPresentationTime": sum(presented == 0 for _, presented in acquired),
        "lastSampleMs": round((times[-1] - start) * 1000, 3),
        "intervals": interval_distribution(gaps),
    }, gaps


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--device", required=True, help="An unlocked physical iPhone UDID")
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--runs", type=int, default=5, help="Number of paired runs (default: 5)")
    args = parser.parse_args()
    if args.runs < 1:
        parser.error("--runs must be at least one")
    args.output.mkdir(parents=True, exist_ok=True)
    reports = []
    pooled = {host: [] for host in HOSTS}
    with gzip.open(args.output / "b01-drawables.jsonl.gz", "wt", encoding="utf-8") as raw:
        for run in range(1, args.runs + 1):
            order = HOSTS if run % 2 else HOSTS[::-1]
            for host in order:
                record, draws = capture(args.device, host, args.output / f"{run}-{host}.log")
                stats, gaps = summarize(record, draws)
                report = {**record, "run": run, **stats}
                raw.write(json.dumps({"run": run, "native": record, "drawables": draws}) + "\n")
                raw.flush()
                reports.append(report)
                pooled[host].extend(gaps)
                print(json.dumps(report), flush=True)
    rollup = {}
    for host, gaps in pooled.items():
        host_runs = [report for report in reports if report["host"] == host]
        worst = max(host_runs, key=lambda report: report["intervals"]["p95Ms"])
        rollup[host] = {
            "pooled": interval_distribution(sorted(gaps)),
            "worstP95Run": worst["run"],
            "worstP95Ms": worst["intervals"]["p95Ms"],
        }
    summary = {"window": {"clock": "CACurrentMediaTime", "beginAfterArmMs": 5000, "durationMs": 20000},
               "runs": reports, "rollup": rollup}
    (args.output / "b01-summary.json").write_text(json.dumps(summary, indent=2) + "\n")


if __name__ == "__main__":
    main()
