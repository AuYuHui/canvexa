#!/usr/bin/env python3
"""Record same-process Native Heap checkpoints for the Canvexa Android Release."""

import argparse
import fcntl
import hashlib
import json
import re
import subprocess
import time
from pathlib import Path


PACKAGE = "dev.canvexa.benchmark"
ACTIVITY = f"{PACKAGE}/.MainActivity"
ROOT = Path(__file__).resolve().parents[3]


def command(*args):
    return subprocess.run(args, capture_output=True, text=True, check=True, timeout=40).stdout.strip()


def adb(serial, *args):
    return command("adb", "-s", serial, *args)


def sha256(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def identity(serial):
    if adb(serial, "get-state") != "device" or adb(serial, "shell", "getprop", "ro.kernel.qemu") == "1":
        raise ValueError("Choose an authorized physical Android device")
    paths = adb(serial, "shell", "pm", "path", PACKAGE).splitlines()
    if len(paths) != 1 or not re.fullmatch(r"package:/data/app/[a-zA-Z0-9_./=~+\-]+/base\.apk", paths[0]):
        raise ValueError("Expected one installed Canvexa Benchmark APK")
    installed_sha = adb(serial, "shell", "sha256sum", paths[0].split(":", 1)[1]).split()[0]
    return {
        "model": adb(serial, "shell", "getprop", "ro.product.model"),
        "api": adb(serial, "shell", "getprop", "ro.build.version.sdk"),
        "os": adb(serial, "shell", "getprop", "ro.build.version.release"),
        "buildType": adb(serial, "shell", "getprop", "ro.build.type"),
        "apkSha256": installed_sha,
    }


def parse_meminfo(report, pid):
    if not re.search(rf"MEMINFO in pid {pid}\b", report):
        raise ValueError("dumpsys did not sample the requested PID")
    row = re.search(r"^\s*Native Heap\s+((?:\d+\s+){7}\d+)[ \t]*$", report, re.M)
    if not row:
        raise ValueError("Missing Android Native Heap detail row")
    values = [int(field) for field in row[1].split()]
    result = dict(zip(("nativePssKiB", "nativePrivateDirtyKiB", "nativePrivateCleanKiB", "nativeSwapPssKiB",
                       "nativeRssKiB", "nativeSizeKiB", "nativeAllocatedKiB", "nativeFreeKiB"), values, strict=True))
    for key, pattern in {
        "pssKiB": r"TOTAL PSS:\s+(\d+)",
        "rssKiB": r"TOTAL RSS:\s+(\d+)",
        "graphicsKiB": r"^\s*Graphics:\s+(\d+)",
        "bootMs": r"^Uptime:\s+\d+\s+Realtime:\s+(\d+)",
    }.items():
        match = re.search(pattern, report, re.M)
        if not match:
            raise ValueError(f"Missing {key} in dumpsys meminfo")
        result[key] = int(match[1])
    return result


def sample(serial):
    pid_line = adb(serial, "shell", "pidof", PACKAGE)
    if not pid_line.isdecimal():
        raise ValueError("Expected one live Canvexa Benchmark PID")
    pid = int(pid_line)
    with_process = adb(serial, "shell", "dumpsys", "activity", "activities")
    if not any(ACTIVITY in line and "topResumedActivity" in line for line in with_process.splitlines()):
        raise ValueError("Canvexa Benchmark must be the foreground activity")
    report = adb(serial, "shell", "dumpsys", "meminfo", str(pid))
    if adb(serial, "shell", "pidof", PACKAGE) != pid_line:
        raise ValueError("Canvexa Benchmark PID changed during sampling")
    proc_stat = adb(serial, "shell", "cat", f"/proc/{pid}/stat")
    start_ticks = int(proc_stat.rsplit(") ", 1)[1].split()[19])
    return {"pid": pid, "processStartTicks": start_ticks, **parse_meminfo(report, pid)}, report


def write_sample(args, number, run_path, manifest):
    observed, report = sample(args.device)
    written = manifest["samples"]
    if written:
        first = written[0]
        if (observed["pid"], observed["processStartTicks"]) != (first["pid"], first["processStartTicks"]):
            raise ValueError("Canvexa Benchmark was restarted within this run")
        if observed["bootMs"] <= written[-1]["bootMs"]:
            raise ValueError("Checkpoint timestamps must increase")
    tag = args.phase if args.count == 1 else f"{args.phase}-{number + 1:02}"
    if any(item["phase"] == tag for item in written):
        raise ValueError(f"Checkpoint already exists: {tag}")
    raw_name = f"{len(written):03}-{tag}.txt"
    (run_path / raw_name).write_text(report + "\n", encoding="utf-8")
    observed.update(phase=tag, raw=raw_name)
    written.append(observed)
    output = run_path / "checkpoints.json"
    pending = output.with_suffix(".tmp")
    pending.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    pending.replace(output)
    return observed


def record(args):
    saved = args.output / "checkpoints.json"
    device = identity(args.device)
    if sha256(args.apk) != device["apkSha256"]:
        raise ValueError("Installed APK digest differs from --apk")
    manifest = json.loads(saved.read_text(encoding="utf-8")) if saved.exists() else {
        "gitAtCapture": command("git", "-C", str(ROOT), "rev-parse", "HEAD"),
        "lockfileSha256": sha256(ROOT / "pnpm-lock.yaml"),
        "device": device,
        "samples": [],
    }
    if manifest["device"] != device:
        raise ValueError("Device fingerprint or installed APK changed within this run")
    for index in range(args.count):
        if index:
            time.sleep(args.interval)
        captured = write_sample(args, index, args.output, manifest)
        print(json.dumps(captured), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--device", required=True, help="ADB device serial, passed only to ADB")
    parser.add_argument("--apk", required=True, type=Path, help="APK to verify against the installed build")
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--phase", required=True)
    parser.add_argument("--count", type=int, default=1)
    parser.add_argument("--interval", type=float, default=8, help="Seconds between checkpoints")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,55}", args.phase) or not 1 <= args.count <= 60 or not 1 <= args.interval <= 300:
        parser.error("Choose a lower-case checkpoint label, 1–60 samples, and an interval of 1–300 seconds")
    try:
        args.output.mkdir(parents=True, exist_ok=True)
        with (args.output / ".capture.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            record(args)
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        parser.exit(2, f"Checkpoint rejected ({type(error).__name__}): {error}\n")


if __name__ == "__main__":
    main()
