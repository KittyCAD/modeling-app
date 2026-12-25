import os
import tempfile
import unittest
from pathlib import Path

from docs_scope import git, scope


class DocsScopeTest(unittest.TestCase):
    def classify(self, before, after):
        def tree(files):
            for path, data in files.items():
                Path(path).parent.mkdir(parents=True, exist_ok=True)
                Path(path).write_bytes(data)
            git("add", "-A")
            return git("write-tree").strip()

        with tempfile.TemporaryDirectory() as repo:
            previous = os.getcwd()
            try:
                os.chdir(repo)
                git("init", "-q")
                base = tree(before)
                for path in before:
                    Path(path).unlink()
                return scope(base, tree(after))
            finally:
                os.chdir(previous)

    def test_guides(self):
        self.assertEqual(
            self.classify(
                {"README.md": b"old"},
                {"docs/a b.md": b"new", "rust/README.md": b"intro", "src/dev-docs/adr/1.md": b"guide"},
            ),
            "docs",
        )

    def test_region_reference_and_comment(self):
        path = "rust/kcl-lib/std/sketch.kcl"
        fn = b"export fn region() {}\n"
        self.assertEqual(
            self.classify(
                {path: b"/// A region\n" + fn},
                {
                    path: b"/// A region\n/// Includes holes\n" + fn,
                    "docs/kcl-std/functions/std-sketch-region.md": b"Includes holes",
                },
            ),
            "stdlib",
        )

    def test_mixed_or_runtime_input(self):
        for path in (
            "src/a.ts",
            "release-notes.md",
            "src/lib/zookeeper/defaultInstructions.md",
            "rust/kcl-lib/tests/x.snap.md",
            ".github/workflows/ci.yml",
            "docs/app/examples/main.kcl",
            "rust/kcl-lib/std/new.kcl",
        ):
            with self.subTest(path=path):
                self.assertEqual(self.classify({}, {"README.md": b"docs", path: b"changed"}), "code")

    def test_stdlib_page(self):
        self.assertEqual(self.classify({}, {"docs/kcl-std/array.md": b"doc"}), "stdlib")

    def test_empty_change(self):
        self.assertEqual(self.classify({}, {}), "code")

    def test_move_from_code_to_docs(self):
        self.assertEqual(self.classify({"a.ts": b"x"}, {"docs/a.md": b"x"}), "code")

    def test_non_prose_in_stdlib(self):
        path = "rust/kcl-lib/std/sketch.kcl"
        for original in (
            b"/// doc\nx = 1",
            b'x = "\n/// 1\n"',
            b"/*\n/// 1\n*/",
            b"/// ```kcl\n/// x = 1\n/// ```",
            b"/// x\rx = 1",
        ):
            with self.subTest(original=original):
                self.assertEqual(
                    self.classify({path: original}, {path: original.replace(b"1", b"2")}), "code"
                )
