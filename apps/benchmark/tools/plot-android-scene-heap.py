#!/usr/bin/env python3
"""Plot same-process B02 allocations and PSS from the WP01/WP11 checkpoint archives."""

import argparse
import json
from pathlib import Path
import re
import tarfile

import matplotlib.pyplot as plt


def series(archive, case):
    with tarfile.open(archive) as source:
        contents = source.extractfile(f"{case}/checkpoints.json")
        if not contents:
            raise ValueError(f"No checkpoints for {case}")
        samples = json.load(contents)["samples"]
    identity = {(sample["pid"], sample["processStartTicks"]) for sample in samples}
    if len(identity) != 1:
        raise ValueError(f"The PID or process start changed in {case}")
    points = {0: samples[0]}
    for sample in samples:
        phase = sample["phase"]
        retired = re.fullmatch(r"(?:b02-)?retired-(\d+)", phase)
        if retired:
            points[int(retired[1])] = sample
        elif phase in {"quiescent-after-4", "b02-quiescent-after-4"} and 4 in points:
            points[4] = sample
        elif phase == "quiescent" and len(points) > 1:
            points[max(points)] = sample
    return sorted(points.items())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--candidate-case", default="decode-android-soak")
    args = parser.parse_args()
    curves = [
        ("Baseline Release", "#374151", "-", series(args.baseline, "release-b02")),
        ("Empty-projection control", "#7853a3", "--", series(args.baseline, "without-initial-transfer-b02")),
        ("One-shot object transfer", "#b91c1c", "-", series(args.candidate, "e03-b02")),
        ("Compact transfer isolation", "#0f766e", "-", series(args.candidate, "packed-b02")),
        ("Final candidate", "#2563eb", "-", series(args.candidate, args.candidate_case)),
    ]
    fig, axes = plt.subplots(2, 1, figsize=(8.5, 6), sharex=True, layout="constrained")
    fig.suptitle("Android B02 · Same-process mount and exit")
    for axis, key, title in zip(axes, ("nativeAllocatedKiB", "pssKiB"), ("Native Heap Alloc", "Process PSS"), strict=True):
        for label, color, linestyle, samples in curves:
            axis.plot([cycle for cycle, _ in samples], [sample[key] / 1024 for _, sample in samples],
                      label=label, color=color, linestyle=linestyle, marker="o", linewidth=1.7, markersize=3)
        axis.set_ylabel("MiB")
        axis.set_title(title, loc="left")
        axis.grid(alpha=0.19)
    axes[0].legend(loc="center right", fontsize=8, frameon=True, framealpha=0.95)
    axes[1].set_xticks([0, 4, 8, 12, 16, 20], ["Before", "4", "8", "12", "16", "20"])
    axes[1].set_xlabel("Completed B02 cycles · quiescent checkpoints where available")
    fig.savefig(args.output, dpi=175)
    plt.close(fig)


if __name__ == "__main__":
    main()
