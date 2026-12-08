import json
import re
import runpy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


sync = runpy.run_path(str(Path(__file__).resolve().parents[1] / "bin/oss-sync"))
repo = "example/project"


def search_page(numbers, total, incomplete=False):
    return {
        "incomplete_results": incomplete,
        "total_count": total,
        "items": [{"repository_url": f"https://api.github.com/repos/{repo}", "number": n} for n in numbers],
    }


class SyncTest(unittest.TestCase):
    def fetch(self, pages):
        fetch = sync["fetch_merged"]
        with patch.dict(fetch.__globals__, gh=lambda args: json.dumps(pages)):
            return fetch({"author": "contributor"}, {(repo, 1), (repo, 2)}, False)

    def test_incomplete_search_cannot_reach_reconciliation(self):
        cases = [
            [search_page([1], 1, incomplete=True)],
            [search_page([1], 2)],
            [search_page([1], 2), search_page([1], 2)],
            [search_page([1], 2), search_page([2], 3)],
        ]
        for pages in cases:
            with self.subTest(pages=pages), self.assertRaises(SystemExit):
                self.fetch(pages)

    def test_complete_pages_can_remove_a_previously_listed_pr(self):
        prs = [{"number": n, "merged": "2026-11-01"} for n in (1, 2, 3)]
        data = {"meta": {"author": "contributor"}, "projects": [{"repo": repo, "prs": prs}]}
        found = self.fetch([search_page([1], 2), search_page([2], 2)])
        refreshed = sync["merge_data"](data, found, False)
        self.assertEqual([p["number"] for p in refreshed["projects"][0]["prs"]], [2, 1])


class ProjectDisplayTest(unittest.TestCase):
    def setUp(self):
        self.data = {"meta": {"author": "contributor", "last_verified": "2026-12-04"}, "projects": []}
        for name, count in [("Zulu", 8), ("Alpha", 7), ("Core", 1)]:
            prs = [{"number": n, "merged": "2026-12-01", "title": f"Change {n}"} for n in range(count, 0, -1)]
            self.data["projects"].append({"repo": f"org/{name}", "name": name, "prs": prs})

    def test_refresh_preserves_editorial_order_notes_and_bounded_previews(self):
        selected = ["org/Core", "org/Alpha"]
        self.data["meta"]["selected_projects"] = selected
        self.data["projects"][2]["about"] = "A job runner"
        self.data["projects"][2]["contribution"] = "Queues & retries"
        self.data["projects"][0]["about"] = "An adapter library"
        self.data["projects"][0]["contribution"] = "I fixed adapter cleanup."
        self.data["projects"][1]["prs"][-1]["featured"] = True
        found = {p["repo"]: [dict(number=pr["number"]) for pr in p["prs"]] for p in self.data["projects"]}
        found["org/Zulu"].append({"number": 9, "_merged": "2026-12-04", "_title": "New merge"})
        refreshed = sync["merge_data"](self.data, found, False)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "oss.yml"
            path.write_text(sync["dump_data"](refreshed), encoding="utf-8")
            saved = sync["load_data"](path)
        self.assertEqual(saved["meta"]["selected_projects"], selected)
        page = sync["render"](saved)["projects"]
        self.assertEqual(re.findall(r'<article class="selected-project" id="([^"]+)"', page), ["p-core", "p-alpha"])
        self.assertLess(page.index("A job runner"), page.index("Queues &amp; retries"))
        self.assertLess(page.index("Queues &amp; retries"), page.index('org/Core/pull/1"'))
        zulu = next(p for p in saved["projects"] if p["repo"] == "org/Zulu")
        self.assertEqual(zulu["contribution"], "I fixed adapter cleanup.")
        self.assertNotIn("I fixed adapter cleanup.", page)
        self.assertNotIn('org/Zulu/pull/', page)
        self.assertEqual(re.findall(r'org/Alpha/pull/(\d+)"', page), ["1", "7", "6", "5", "4", "3"])
        self.assertEqual(page.count('id="p-zulu"'), 1)
        self.assertIn('<li class="index-project" id="p-zulu">', page)
        self.assertLess(page.index("An adapter library"), page.index('<p class="index-links">'))
        directory_links = re.search(r'<p class="index-links">(.*?)</p>', page).group(1)
        self.assertEqual(re.findall(r'href="([^"]+)"', directory_links), [
            "https://github.com/org/Zulu",
            "https://github.com/org/Zulu/pulls?q=is%3Apr+author%3Acontributor+is%3Amerged",
        ])
        self.assertIn(">org/Zulu</a>", directory_links)
        self.assertIn(">9 merged PRs ↗</a>", directory_links)
        self.assertIn('aria-label="1 merged PR for Core on GitHub">1 merged PR ↗</a></p>', page)
        self.assertNotIn("Change 1", page)
        self.assertNotIn("New merge", page)

    def test_old_or_removed_selections_sort_the_index_by_latest_merge_then_count(self):
        self.data["projects"][2]["prs"][0]["merged"] = "2026-12-02"
        for meta in ({}, {"selected_projects": ["org/Removed"]}):
            with self.subTest(meta=meta):
                self.data["meta"].update(meta)
                result = sync["render"](self.data)
                self.assertNotIn("<article", result["projects"])
                self.assertNotIn("Selected projects", result["stats"])
                self.assertEqual(re.findall(r'<li class="index-project" id="([^"]+)"', result["projects"]),
                                 ["p-core", "p-zulu", "p-alpha"])

    def test_all_selected_projects_have_no_empty_index_or_jump_link(self):
        self.data["meta"]["selected_projects"] = [p["repo"] for p in self.data["projects"]]
        result = sync["render"](self.data)
        self.assertNotIn("other-projects", result["projects"] + result["stats"])

    def test_selected_projects_drive_lead_summary_and_collapsible_other_drawer(self):
        self.data["meta"]["selected_projects"] = ["org/Core", "org/Alpha"]
        result = sync["render"](self.data)
        self.assertIn("1 into Core and 7 into Alpha", result["home"])
        self.assertIn("1 into Core and 7 into Alpha", result["llms_line"])
        self.assertIn("Core and Alpha", result["description"])
        self.assertIn('<details class="other-drawer">', result["projects"])
