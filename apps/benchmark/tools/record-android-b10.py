#!/usr/bin/env python3
"""Sample B10 Release startup using the dedicated Canvexa_B10_Cold Android AVD."""

import argparse
import hashlib
import json
from pathlib import Path
from queue import Empty, Queue
import re
from subprocess import PIPE, STDOUT, Popen, TimeoutExpired, run
from threading import Thread
from time import monotonic


PACKAGE = "dev.canvexa.benchmark"
ACTIVITY = f"{PACKAGE}/.MainActivity"
PREFIX = "[Canvexa B10]"
AVD = "Canvexa_B10_Cold"


def adb(serial, *args):
    return run(["adb", "-s", serial, *args], check=True, capture_output=True,
               text=True, timeout=60).stdout.strip()


def sha256(path):
    with path.open("rb") as apk:
        return hashlib.file_digest(apk, "sha256").hexdigest()


def installed_version(serial):
    details = adb(serial, "shell", "dumpsys", "package", PACKAGE)
    return {
        field: match.group(1)
        for field in ("versionCode", "firstInstallTime", "appId")
        if (match := re.search(rf"\b{field}=([^\r\n]+)", details))
    }


def reset(serial, mode, apk, previous, direct_cache):
    adb(serial, "shell", "am", "force-stop", PACKAGE)
    if mode == "cache-only":
        before = installed_version(serial)
        if direct_cache:
            for directory in ("cache", "code_cache"):
                path = f"/data/user/0/{PACKAGE}/{directory}"
                adb(serial, "shell", "find", path, "-mindepth", "1", "-depth", "-delete")
                if adb(serial, "shell", "find", path, "-mindepth", "1", "-print"):
                    raise RuntimeError(f"Cache directory was not emptied: {directory}")
        elif adb(serial, "shell", "pm", "clear", "--cache-only", PACKAGE) != "Success":
            raise RuntimeError("The cache-only reset did not succeed")
        after = installed_version(serial)
        if not before or before != after:
            raise RuntimeError("Cache-only reset changed the package installation")
        return {"before": before, "after": after, "method": "app-cache-directories" if direct_cache else "pm-cache-only"}

    if installed_version(serial):
        adb(serial, "uninstall", PACKAGE)
    if mode == "fresh":
        adb(serial, "install", str(apk))
        return {"after": installed_version(serial)}

    adb(serial, "install", str(previous))
    before = installed_version(serial)
    baseline_launch = adb(serial, "shell", "am", "start", "-W", "-n", ACTIVITY)
    if "Status: ok" not in baseline_launch:
        raise RuntimeError(f"The previous Release could not start: {baseline_launch}")
    adb(serial, "shell", "am", "force-stop", PACKAGE)
    adb(serial, "install", "-r", str(apk))
    after = installed_version(serial)
    before_code = int(before["versionCode"].split()[0])
    after_code = int(after["versionCode"].split()[0])
    if (after_code <= before_code or before["firstInstallTime"] != after["firstInstallTime"]
            or before["appId"] != after["appId"]):
        raise RuntimeError("The package did not upgrade in place to a higher version code")
    return {"before": before, "beforeLaunch": baseline_launch.splitlines(), "after": after}


def capture(serial, target, log_path, effect_target=None):
    process = Popen(["adb", "-s", serial, "logcat", "-v", "brief", "-T", "1", "ReactNativeJS:I", "*:S"],
                    stdout=PIPE, stderr=STDOUT, text=True)
    lines = Queue()

    def read():
        with process.stdout as stream:
            for line in stream:
                lines.put(line)
        lines.put(None)

    Thread(target=read, daemon=True).start()
    started = monotonic()
    input_ms = None
    selected = False
    events = []
    activity = Popen(
        ["adb", "-s", serial, "shell", "am", "start", "-W", "-n", ACTIVITY, "--ez", "canvexa_b10", "true"],
        stdout=PIPE, stderr=STDOUT, text=True,
    )
    try:
        deadline = started + 25
        with log_path.open("w", encoding="utf-8") as log:
            while monotonic() < deadline:
                try:
                    line = lines.get(timeout=max(0.01, deadline - monotonic()))
                except Empty:
                    break
                if line is None:
                    break
                if PREFIX not in line:
                    continue
                log.write(line)
                payload = line.split(PREFIX, 1)[1]
                event, _ = json.JSONDecoder().raw_decode(payload[payload.index("{"):])
                if not events and event["event"] != "load-requested":
                    continue
                events.append(event)
                if event["event"] == "normal-quality":
                    input_ms = (monotonic() - started) * 1000
                    adb(serial, "shell", "input", "-d", "0", "tap", *(str(point) for point in target))
                elif event["event"] == "interactive" and input_ms is not None:
                    if event.get("selectedElement") != "cell-0" or event.get("source") != "window":
                        raise RuntimeError(f"Unexpected selection observation: {event}")
                    selected = True
                    if effect_target:
                        adb(serial, "shell", "input", "-d", "0", "tap", *(str(point) for point in effect_target))
                elif event["event"] in ("effect-unconfirmed", "effect-publication-failed") and effect_target:
                    raise RuntimeError(f"Missing stripe shader presentation: {event}")
                elif event["event"] == "effect-visible" and effect_target and selected:
                    prepared = next((row for row in events if row["event"] == "effect-prepared"), None)
                    if not prepared or event["stamp"] != prepared["stamp"] or event["source"] != "window":
                        raise RuntimeError(f"The observed shader did not match its prepared scene: {event}")
                if selected and (not effect_target or event["event"] == "effect-visible"):
                    launch, _ = activity.communicate(timeout=5)
                    if activity.returncode or "Status: ok" not in launch or "LaunchState: COLD" not in launch:
                        raise RuntimeError(f"Expected a cold activity launch, got {launch}")
                    return {"activityLaunch": launch.splitlines(), "inputIssuedAfterHostStartMs": input_ms,
                            "events": events}
        raise RuntimeError(f"Missing B10 input or shader evidence. See {log_path}")
    finally:
        for command in (activity, process):
            if command.poll() is None:
                command.terminate()
            try:
                command.wait(timeout=3)
            except TimeoutExpired:
                command.kill()
                command.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial", required=True)
    parser.add_argument("--apk", type=Path, required=True)
    parser.add_argument("--previous-apk", type=Path)
    parser.add_argument("--tap", type=int, nargs=2, required=True, metavar=("X", "Y"))
    parser.add_argument("--effect-tap", type=int, nargs=2, metavar=("X", "Y"), help="Also apply the first stripe shader")
    parser.add_argument("--mode", choices=("fresh", "cache-only", "upgrade"), required=True)
    parser.add_argument("--cache-directories", action="store_true", help="Empty cache and code_cache on the rooted test AVD")
    parser.add_argument("--runs", type=int, default=5)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.mode == "upgrade" and not args.previous_apk:
        parser.error("Upgrade sampling requires --previous-apk")
    if args.runs < 1:
        parser.error("--runs must be positive")
    if not args.serial.startswith("emulator-") or adb(args.serial, "emu", "avd", "name").splitlines()[0] != AVD:
        parser.error(f"Reset operations require the dedicated {AVD} emulator")
    if args.cache_directories and (args.mode != "cache-only" or adb(args.serial, "shell", "id", "-u") != "0"
                                   or adb(args.serial, "shell", "am", "get-current-user") != "0"):
        parser.error("Direct cache resets require cache-only mode, root adbd and emulator user 0")
    result = {"mode": args.mode, "apkSha256": sha256(args.apk),
              "tapPx": args.tap, "device": adb(args.serial, "shell", "getprop", "ro.build.fingerprint"), "samples": []}
    if args.mode == "upgrade":
        result["previousApkSha256"] = sha256(args.previous_apk)
    if args.effect_tap:
        result["effectTapPx"] = args.effect_tap
    args.output.parent.mkdir(parents=True, exist_ok=True)
    if args.mode == "cache-only":
        adb(args.serial, "install", "-r", str(args.apk))
        adb(args.serial, "shell", "am", "force-stop", PACKAGE)
        capture(args.serial, args.tap, args.output.with_suffix(".warm.log"), args.effect_tap)
    for index in range(1, args.runs + 1):
        state = reset(args.serial, args.mode, args.apk, args.previous_apk, args.cache_directories)
        sample = capture(args.serial, args.tap, args.output.with_suffix(f".{index}.log"), args.effect_tap)
        result["samples"].append({"reset": state, **sample})
        args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"{args.mode} {index}/{args.runs}", flush=True)


if __name__ == "__main__":
    main()
