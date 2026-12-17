#!/usr/bin/env python3
"""Fail when CodeQL could not read a source file.

A file the extractor rejects is silently left out of the analysis, so a
green CodeQL run can cover less code than it seems to. GitHub shows those
files only on the tool status page; this turns them into a failed job.
Reads every *.sarif under the given directory and exits 1 if any extraction
or syntax-error diagnostic is present.

Usage: check-extraction.py SARIF_DIR

Author: gurvinny
Project: SPECTRE
"""
import json
import pathlib
import sys

# Diagnostic ids are <lang>/diagnostics/<kind>; these kinds mean a file was
# not (fully) analysed.
FAILING_KINDS = ("syntax-error", "extraction-error", "extraction-errors",
                 "extraction-warnings")


def problems(sarif: dict) -> list[str]:
    found = []
    for run in sarif.get("runs", []):
        for inv in run.get("invocations", []):
            for note in inv.get("toolExecutionNotifications", []):
                rule = note.get("descriptor", {}).get("id", "")
                if note.get("level") == "error" or rule.rsplit("/", 1)[-1] in FAILING_KINDS:
                    found.append(f"{rule or note.get('level')}: {note['message']['text'].strip()}")
    return found


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("usage: check-extraction.py SARIF_DIR", file=sys.stderr)
        return 2
    files = sorted(pathlib.Path(argv[1]).rglob("*.sarif"))
    if not files:
        print(f"no SARIF files under {argv[1]}", file=sys.stderr)
        return 2
    bad = 0
    for path in files:
        for line in problems(json.loads(path.read_text())):
            print(f"{path.name}: {line}")
            bad += 1
    if bad:
        print(f"{bad} extraction problem(s): CodeQL skipped part of the code")
        return 1
    print(f"{len(files)} SARIF file(s): no extraction errors")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
