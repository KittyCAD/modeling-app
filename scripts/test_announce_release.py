import contextlib
import io
import os
from pathlib import Path
import runpy
import unittest
from unittest.mock import Mock, patch


class AnnounceReleaseTests(unittest.TestCase):
    def test_release_body_keeps_markdown_indentation(self) -> None:
        bodies = (
            "## Added",
            "## Added\n\n* New feature\n\n## Fixed\n\n* Bug fix",
            "## Added\r\n\r\n* New feature\r\n\r\n## Fixed\r\n\r\n* Bug fix",
            "## Added\n\n* New feature\n\n    Indented release content",
        )
        script = Path(__file__).resolve().parents[1] / "public" / "announce_release.py"
        for body in bodies:
            with self.subTest(body=body):
                with (
                    patch.dict(
                        os.environ,
                        {
                            "DISCORD_WEBHOOK_URL": "https://example.invalid/webhook",
                            "RELEASE_VERSION": "v1.5.8",
                            "RELEASE_BODY": body,
                        },
                    ),
                    patch("requests.post", return_value=Mock(status_code=204)) as post,
                    contextlib.redirect_stdout(io.StringIO()),
                ):
                    runpy.run_path(str(script), run_name="__main__")

                post.assert_called_once()
                self.assertEqual(
                    post.call_args.args, ("https://example.invalid/webhook",)
                )
                content = post.call_args.kwargs["json"]["content"]
                self.assertIn("\n\n" + body, content)
                self.assertIn("## Added", content.splitlines())


if __name__ == "__main__":
    unittest.main()
