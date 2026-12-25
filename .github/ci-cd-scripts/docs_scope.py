"""Classify the complete PR merge diff. Only known documentation may skip full tests."""

import re
import subprocess


# KCL strings may span lines. Reject ambiguous files (including block comments)
# instead of mistaking a line inside a string or comment for a doc comment.
SINGLE_LINE = re.compile(rb"""(?:[^/'"]|/(?![/*])|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')*(?://.*)?""")
GUIDES = {b"AGENTS.md", b"CONTRIBUTING.md", b"GLOSSARY.md", b"README.md"}
GUIDE_DIRS = (b"docs/", b"dev-docs/", b"rust/dev-docs/", b"src/dev-docs/")


def is_guide(path):
    if path.startswith(GUIDE_DIRS):
        return path.endswith(b".md")
    if path in {b"INSTALL.md", b"PRINCIPLES.md", b"GLOSSARY-MAP.md"}:
        return True
    if b"/" not in path:
        return path in GUIDES
    return (
        path.startswith((b"packages/", b"rust/", b"src/"))
        and path.rsplit(b"/", 1)[-1] in GUIDES
        and b"/tests/" not in path
        and b"/expected-bindings/" not in path
    )


def git(*args):
    return subprocess.check_output(["git", *args])


def without_prose(blob):
    kept = []
    fenced = False
    for line in blob.split(b"\n"):
        if b"\r" in line or b"\0" in line or not SINGLE_LINE.fullmatch(line):
            return None
        text = line.lstrip(b" \t")
        if text.startswith(b"///"):
            if text[3:].lstrip().startswith((b"```", b"~~~")):
                fenced = not fenced
            elif not fenced:
                continue
        kept.append(line)
    return None if fenced else kept


def scope(base, merge):
    # Use the actual trees, including deletions and both sides of moves. GitHub's
    # list of PR files and individual patches can be truncated.
    raw = git("diff", "--raw", "-z", "--no-abbrev", "--no-renames", base, merge)
    if not raw:
        return "code"
    fields = iter(raw.removesuffix(b"\0").split(b"\0"))
    kind = "docs"
    for header in fields:
        path = next(fields)
        old_mode, new_mode, old, new, status = header[1:].split()
        if {old_mode, new_mode} - {b"100644", b"000000"}:
            return "code"
        if path.startswith(b"rust/kcl-lib/std/") and path.endswith(b".kcl"):
            if status != b"M":
                return "code"
            before = without_prose(git("cat-file", "blob", old))
            if before is None or before != without_prose(git("cat-file", "blob", new)):
                return "code"
            kind = "stdlib"
        elif path.startswith(b"docs/kcl-std/") and path.endswith(b".md"):
            kind = "stdlib"
        elif not is_guide(path):
            # Some Markdown is imported by the app or used as test fixtures.
            return "code"
    return kind


if __name__ == "__main__":
    print(scope("HEAD^1", "HEAD"))
