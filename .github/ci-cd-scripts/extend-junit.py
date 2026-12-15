#!/usr/bin/env python3

"""Tag KCL test results in a JUnit report with the versions they executed.

A test that sets `kcl_versions` in its `config.toml` executes its
`input.kcl` once per version, but nextest reports a single test case for all of
them. Tagging that test case lets a report reader easily tell which versions ran.

KCL sample tests under `public/kcl-samples` are tagged the same way using the
`kclVersion` from each sample's `main.kcl`.
"""

import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

REPORT = Path("test-results/junit.xml")

SIM_TESTS = Path("rust/kcl-lib/tests")
CONFIG_VERSIONS = re.compile(r"^kcl_versions\s*=\s*(\[[^\]]*\])", re.MULTILINE)

SAMPLE_TESTS = Path("public/kcl-samples")
SAMPLE_NAME = re.compile(
    r"^simulation_tests::kcl_samples::(?:parse|unparse|kcl_test_execute)_(.+)$"
)
ENTRY_VERSION = re.compile(
    r"kclVersion\s*=\s*([0-9]+(?:\.[0-9]+)*(?:-[A-Za-z0-9]+)?)"
)

def versions_by_test(tests_dir: Path) -> dict[str, list[str]]:
    versions = {}
    for config_file in sorted(tests_dir.glob("*/config.toml")):
        match = CONFIG_VERSIONS.search(config_file.read_text())
        if match:
            versions[config_file.parent.name] = json.loads(match.group(1))
    return versions


def sanitize_sample_name(name: str) -> str:
    """Returns the part of a sample's test names that identifies the sample.

    Reproduces `sample_name_segment` in
    `rust/kcl-lib-sim-tests/tests/simulation.rs`: every character other than an
    ASCII letter, an ASCII digit, or `_` becomes `_`, leading `_` characters are
    removed, and the result is converted to snake case with the `convert_case`
    crate, which also separates letters from digits: `m4-insert` becomes
    `m_4_insert`.
    """
    sanitized = "".join(
        c if (c.isascii() and c.isalnum()) or c == "_" else "_" for c in name
    )
    words = split_words(sanitized.lstrip("_"))
    return "_".join(word.lower() for word in words)


def char_kind(c: str) -> str:
    if c.isascii() and c.isupper():
        return "upper"
    if c.isascii() and c.islower():
        return "lower"
    if c.isascii() and c.isdigit():
        return "digit"
    return "other"


# Pairs of adjacent character kinds between which `convert_case` starts a new
# word, in addition to `_` and the acronym rule in `split_words`.
CASE_BOUNDARIES = {
    ("lower", "upper"),
    ("lower", "digit"),
    ("upper", "digit"),
    ("digit", "lower"),
    ("digit", "upper"),
}


def split_words(s: str) -> list[str]:
    """Splits `s`, which contains only ASCII letters, ASCII digits, and `_`, into
    words at the default word boundaries of `convert_case` 0.12:

    - `_` separates two words and belongs to neither. Consecutive `_`
      characters produce empty words, which `to_case` keeps.
    - A new word starts between two characters whose kinds are in
      `CASE_BOUNDARIES`.
    - A new word starts before the last of two or more uppercase letters that a
      lowercase letter follows: `HTTPRequest` splits into `HTTP` and `Request`.
    """
    words = []
    start = 0
    for i, c in enumerate(s):
        if c == "_":
            words.append(s[start:i])
            start = i + 1
            continue
        if i + 1 >= len(s):
            continue
        kind, next_kind = char_kind(c), char_kind(s[i + 1])
        acronym_end = (
            kind == "upper"
            and next_kind == "upper"
            and i + 2 < len(s)
            and char_kind(s[i + 2]) == "lower"
        )
        if (kind, next_kind) in CASE_BOUNDARIES or acronym_end:
            words.append(s[start : i + 1])
            start = i + 1
    words.append(s[start:])
    return words


def versions_by_sample(samples_dir: Path) -> dict[str, list[str]]:
    versions = {}
    if not samples_dir.is_dir():
        return versions
    for main_kcl in sorted(samples_dir.glob("*/main.kcl")):
        match = ENTRY_VERSION.search(main_kcl.read_text())
        if match:
            versions[sanitize_sample_name(main_kcl.parent.name)] = [match.group(1)]
    return versions


def tag_test_case(test_case: ET.Element, kcl_versions: list[str]) -> None:
    properties = test_case.find("properties")
    if properties is None:
        properties = ET.Element("properties")
        test_case.insert(0, properties)
    tagged = {
        property.get("value")
        for property in properties.findall("property")
        if property.get("name") == "tag"
    }
    for version in kcl_versions:
        tag = f"kcl-{version}"
        if tag not in tagged:
            ET.SubElement(properties, "property", {"name": "tag", "value": tag})


def main() -> int:
    sim_versions = versions_by_test(SIM_TESTS)
    sample_versions = versions_by_sample(SAMPLE_TESTS)
    if not sim_versions and not sample_versions:
        return 0

    tree = ET.parse(REPORT)
    tagged_count = 0
    for test_case in tree.iter("testcase"):
        name = test_case.get("name", "")
        for test_name, kcl_versions in sim_versions.items():
            if name == f"simulation_tests::{test_name}::kcl_test_execute":
                tag_test_case(test_case, kcl_versions)
                tagged_count += 1
                break
        else:
            sample_match = SAMPLE_NAME.match(name)
            if sample_match:
                kcl_versions = sample_versions.get(sample_match.group(1))
                if kcl_versions:
                    tag_test_case(test_case, kcl_versions)
                    tagged_count += 1

    if tagged_count:
        ET.indent(tree, space="    ")
        tree.write(REPORT, encoding="UTF-8", xml_declaration=True)
    print(f"Tagged {tagged_count} test case(s) with KCL versions")
    return 0


if __name__ == "__main__":
    sys.exit(main())
