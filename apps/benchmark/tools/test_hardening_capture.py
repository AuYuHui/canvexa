import runpy
from pathlib import Path
import unittest
from unittest.mock import patch
from types import SimpleNamespace


TOOLS = Path(__file__).resolve().parent
HEAP = runpy.run_path(str(TOOLS / "record-android-native-heap.py"))
FRAMES = runpy.run_path(str(TOOLS / "summarize-android-vector-frames.py"))
MEMINFO = """Applications Memory Usage (in Kilobytes):
Uptime: 127 Realtime: 148
** MEMINFO in pid 42 [dev.canvexa.benchmark] **
  Native Heap       69        0       64    34112     2480    50060    39272     6155
         Native Heap:        0                           2480
            Graphics:    19384                          19388
           TOTAL PSS:   136987            TOTAL RSS:   236820       TOTAL SWAP PSS:    59908
"""


class NativeHeapTest(unittest.TestCase):
    def test_native_alloc_and_mapping_metrics_are_distinct(self):
        result = HEAP["parse_meminfo"](MEMINFO, 42)
        self.assertEqual(result["nativeAllocatedKiB"], 39272)
        self.assertEqual(result["nativeSwapPssKiB"], 34112)
        self.assertEqual(result["nativePssKiB"], 69)
        self.assertEqual(result["pssKiB"], 136987)
        self.assertEqual(result["bootMs"], 148)

    def test_rejects_app_summary_without_native_allocation_row(self):
        without_detail = "\n".join(line for line in MEMINFO.splitlines() if "50060" not in line)
        with self.assertRaisesRegex(ValueError, "Native Heap detail"):
            HEAP["parse_meminfo"](without_detail, 42)

    def test_rejects_wrong_process_and_reused_pid(self):
        with self.assertRaisesRegex(ValueError, "requested PID"):
            HEAP["parse_meminfo"](MEMINFO, 43)
        write_sample = HEAP["write_sample"]
        with patch.dict(write_sample.__globals__, {"sample": lambda _: ({"pid": 42, "processStartTicks": 8}, MEMINFO)}):
            with self.assertRaisesRegex(ValueError, "restarted within this run"):
                write_sample(SimpleNamespace(device="sample"), 0, None, {"samples": [{"pid": 42, "processStartTicks": 7}]})


class FrameCadenceTest(unittest.TestCase):
    def test_counts_window_gaps_and_labels_independently(self):
        frames = [
            {"displayToken": 1, "presentedFromStartMs": 1, "jankType": "None"},
            {"displayToken": 2, "presentedFromStartMs": 9.33, "jankType": "Buffer Stuffing"},
            {"displayToken": 3, "presentedFromStartMs": 34.33, "jankType": "None"},
        ]
        result = FRAMES["summarize"](frames, 120)
        self.assertEqual(result["intervalCycles"], {1: 1, 3: 1})
        self.assertEqual(result["intervalP95Ms"], 25)
        self.assertEqual(result["frameTimelineLabels"], {"Buffer Stuffing": 1, "None": 2})
        with self.assertRaisesRegex(ValueError, "distinct display frames"):
            FRAMES["summarize"]([frames[0], frames[0]], 120)


if __name__ == "__main__":
    unittest.main()
