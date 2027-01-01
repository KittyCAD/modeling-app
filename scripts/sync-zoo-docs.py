"""Refresh the offline Docs area from a website checkout with its documentation submodule.

Usage: python3 scripts/sync-zoo-docs.py ../website [website-revision]
Requires PyYAML, Node.js and the app's npm dependencies.
Reads Git objects without changing either source checkout.
"""

import io
import json
import re
import subprocess
import sys
import tarfile
from pathlib import Path
from urllib.parse import urljoin

import yaml

OUTPUT = Path(__file__).resolve().parents[1] / "src/lib/docs"
SITE = "https://zoo.dev"


def git(repo, *args):
    return subprocess.check_output(["git", "-C", repo, *args])


def attr(tag, name):
    match = re.search(r"\b" + name + r'="([^"]*)"', tag)
    return match[1] if match else ""


def media(match):
    tag = match[0]
    if tag.startswith(("<iframe", "<video")):
        url = attr(tag, "src")
        label = attr(tag, "title") or attr(tag, "aria-label") or "Watch video"
        return f"\n[{label}]({url})\n" if url else ""
    src = attr(tag, "poster") or attr(tag, "src")
    return f"\n![{attr(tag, 'alt')}]({src})\n" if src else ""


def prose(text, base):
    # The app displays Markdown only. Replace website components with static equivalents.
    text = re.sub(r"(?m)^\{/\*[^{}\n]*\*/\}[ \t]*(?:\n|$)", "", text)
    text = re.sub(
        r"<video\b.*?</video>|<(?:iframe|FramedImage|img|model-viewer)\b[^>]*>",
        media,
        text,
        flags=re.DOTALL,
    )
    text = re.sub(
        r"<div[^>]*fontStyle[^>]*>\s*(.*?)\s*</div>", r"\n*\1*\n", text, flags=re.DOTALL
    )
    text = re.sub(
        r"<DocCard\b[^>]*>",
        lambda m: (
            f"[{attr(m[0], 'title')}]({attr(m[0], 'href')})\n"
            if attr(m[0], "title")
            else m[0]
        ),
        text,
    )
    text = re.sub(
        r'<a\b[^>]*href="([^"]+)"[^>]*>(.*?)</a>', r"[\2](\1)", text, flags=re.DOTALL
    )
    text = re.sub(
        r"<dt>(.*?)</dt>\s*<dd>(.*?)</dd>", r"- \1 — \2", text, flags=re.DOTALL
    )
    text = re.sub(r"</?code>", "`", text)
    text = re.sub(r"<br\s*/?>", " ", text)
    text = re.sub(
        r"</?(?:iframe|model-viewer|DocCardGrid|DocCard|div|dl|p|strong|b|figure|pre|table|tbody|thead|tr|td|th|h3)\b[^>]*>",
        "",
        text,
    )
    return re.sub(
        r"\]\(([^)\s]+)\)",
        lambda m: (
            "]("
            + urljoin(
                base,
                m[1].replace("/docs/cli/manual", "/docs/developer-tools/cli/manual"),
            )
            + ")"
        ),
        text,
    )


def article(path, raw):
    header, body = raw[4:].split("\n---", 1)
    info = yaml.safe_load(header)
    route = re.sub(r"\.mdx?$", "", path).replace(
        "cli/manual/", "developer-tools/cli/manual/"
    )
    url = "/docs/" + route.removesuffix("/index")
    base = SITE + url + ("/" if route.endswith("/index") else "")
    blocks = re.split(
        r"(^~~~.*?^~~~|^```.*?^```)", body, flags=re.MULTILINE | re.DOTALL
    )
    body = "".join(
        chunk if i % 2 else prose(chunk, base) for i, chunk in enumerate(blocks)
    )
    # The Area already renders the article title.
    first = re.match(r"^\s*#{1,2}\s+([^\n]+)\n", body)
    if first and first[1].strip().casefold() == info["title"].casefold():
        body = body[first.end() :]
    return {
        "path": url,
        "title": info["title"],
        "excerpt": info["excerpt"],
        "keywords": " ".join(
            [info.get("subtitle", ""), *info.get("synonyms", [])]
        ).strip(),
        "body": body.strip() or info["excerpt"],
    }


def operations(spec):
    # Match the public tag and operation routes in website/lib/getAllAPISections.ts.
    tags = {tag["name"] for tag in spec["tags"]} - {"hidden", "beta"}
    for path, methods in spec["paths"].items():
        for method, op in methods.items():
            names = op.get("tags", [])
            tag = next((name for name in names if name in tags), None)
            if not tag or "hidden" in names:
                continue
            title = op.get("summary") or op["operationId"]
            slug = re.sub("[ /]", "-", title.lower()).removesuffix(".")
            endpoint = method.upper() + " " + path
            lines = [endpoint, op.get("description", "")]
            for param in op.get("parameters", []):
                if "name" in param:
                    required = " (required)" if param.get("required") else ""
                    lines.append(
                        "- "
                        + param["name"]
                        + required
                        + " — "
                        + param.get("description", "")
                    )
            yield {
                "path": f"/docs/developer-tools/api/{tag}/{slug}",
                "title": title,
                "excerpt": endpoint,
                "keywords": op["operationId"],
                "body": "\n\n".join(lines).strip(),
            }


def faqs(data):
    def slug(text):
        text = re.sub(r"[^a-z0-9\s-]", "", text.strip().lower())
        return re.sub(r"[\s-]+", "-", text)

    seen = set()
    for key in (
        "platform-overview",
        "zookeeper",
        "manufacturing",
        "enterprise",
        "zoo-pricing",
        "api-pricing",
    ):
        base = SITE + ("/zoo-pricing" if key == "zoo-pricing" else "/docs/faq")
        for section in data["pages"][key]:
            category = section["category"]
            anchor = section.get("key", slug(category))
            if key == "zoo-pricing" and anchor in ("pricing", "agent-api"):
                anchor = "zoo-" + anchor
            for item in section["questions"]:
                question = item["question"]
                # Keep one search result for questions shared by both pricing collections.
                subject = (slug(category), slug(question))
                if subject in seen:
                    continue
                seen.add(subject)
                answer = str(item["answer"]).strip()
                if "{{pricing." in answer:
                    # Prices and allowances depend on live plan data on the website.
                    answer = "See [current plans, prices and included usage](https://zoo.dev/zoo-pricing)."
                yield {
                    "path": f"/docs/faq#faq-{anchor}-{item.get('key', slug(question))}",
                    "title": question,
                    "excerpt": category,
                    "keywords": key,
                    "body": prose(answer, base),
                }


def main():
    website = Path(sys.argv[1])
    revision = (
        git(website, "rev-parse", sys.argv[2] if len(sys.argv) > 2 else "HEAD")
        .decode()
        .strip()
    )
    docs = git(website, "rev-parse", revision + ":documentation").decode().strip()
    prefix = "content/pages/docs/"
    archive = git(website / "documentation", "archive", docs, prefix, "LICENSE")
    with tarfile.open(fileobj=io.BytesIO(archive)) as files:
        pages = [
            article(f.name[len(prefix) :], files.extractfile(f).read().decode())
            for f in files
            if f.isfile() and f.name.endswith((".md", ".mdx"))
        ]
        license_text = files.extractfile("LICENSE").read().decode()
    pages.extend(operations(json.loads(git(website, "show", revision + ":spec.json"))))
    pages.extend(
        faqs(yaml.safe_load(git(website, "show", revision + ":public/faqs.yaml")))
    )
    pages.sort(key=lambda p: p["path"])
    if not pages or len({p["path"] for p in pages}) != len(pages):
        raise ValueError("Missing or duplicate documentation routes")
    pages = json.loads(
        subprocess.check_output(
            ["node", Path(__file__).with_name("add-docs-search-text.mjs")],
            input=json.dumps(pages).encode(),
        )
    )
    (OUTPUT / "sources.txt").write_text(
        f"KittyCAD/website {revision}\nKittyCAD/documentation {docs}\n\n{license_text}"
    )
    (OUTPUT / "pages.jsonl").write_text(
        "".join(json.dumps(page, ensure_ascii=False) + "\n" for page in pages)
    )
    print(f"Wrote {len(pages)} pages")


if __name__ == "__main__":
    main()
