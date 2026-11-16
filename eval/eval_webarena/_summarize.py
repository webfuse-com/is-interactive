import json
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "eval_shared"))

from util import parse_option, echo


_RESULTS_ROOT = Path(__file__).resolve().parent / "results"

SUMMARY_FILENAME = "_summary.json"


def _mean(value: float, divisor: float) -> float:
    return value / divisor if divisor else 0.0

def _rates(entries: list) -> dict:
    s = {
        "successCases": sum(bool(r["success"]) for r in entries),
        "failureCases": sum(not r["success"] for r in entries),
        "errorCases": sum(bool(r["error"]) for r in entries),
    }
    total = len(entries)

    s["successRate"] = _mean(s["successCases"], total)
    s["errorRate"] = _mean(s["errorCases"], total)

    return s


def _sizes(values: list) -> dict:
    return {
        "mean": statistics.mean(values) if values else 0.0,
        "median": statistics.median(values) if values else 0.0,
        "total": sum(values),
    }

def _snapshots(snapshot_file: Path) -> dict:
    steps = [ step for r in json.loads(snapshot_file.read_text())["results"] for step in r["steps"] ] \
        if snapshot_file.exists() else []

    return {
        "count": len(steps),
        "chars": _sizes([ step["chars"] for step in steps ]),
        "tokens": _sizes([ step["chars"] // 4 for step in steps ]),
    }


def summarize(date: str) -> dict:
    results_dir = _RESULTS_ROOT / date

    if not results_dir.exists():
        raise ReferenceError(f"Results do not exist '{date}'")

    summary: dict = {}

    for results_file in sorted(results_dir.iterdir()):
        if results_file.name == SUMMARY_FILENAME or results_file.suffix != ".json" \
                or results_file.name.endswith(".snapshot.json"):
            continue

        entries = json.loads(results_file.read_text())["results"]
        latencies = [ r["latency"] for r in entries if r["latency"] is not None and not r["error"] ]
        sites = sorted({ site for r in entries for site in r["sites"] })

        summary[results_file.stem] = {
            **_rates(entries),
            "timeoutCases": sum(r["errorKind"] == "timeout" for r in entries),
            "contextOverflowCases": sum(r["errorKind"] == "contextOverflow" for r in entries),
            "requestTooLargeCases": sum(r["errorKind"] == "requestTooLarge" for r in entries),
            "meanLatency": _mean(sum(latencies), len(latencies)),
            "perSite": { site: _rates([ r for r in entries if site in r["sites"] ]) for site in sites },
            "snapshots": _snapshots(results_file.with_suffix(".snapshot.json")),
        }

    summary = {
        k: v
        for k, v in sorted(summary.items(), key=lambda item: item[1]["successRate"], reverse=True)
    }

    (results_dir / SUMMARY_FILENAME).write_text(json.dumps(summary, indent=2))

    echo(f"Summary written to {date}/{SUMMARY_FILENAME}", always=True)

    return summary


if __name__ == "__main__":
    date = parse_option("--date")

    if not date:
        raise ReferenceError("Missing results date (--date <dirname_date>)")

    summarize(date)