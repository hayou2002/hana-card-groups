"""End-to-end regression for the "groups scatter after refresh" bug.

Serves a minimal card-center page, seeds one 3-card group in localStorage,
loads the injected UI script, then simulates a re-render where cards are
removed and re-mounted one by one. A correct build keeps all 3 members.
"""

import argparse
import json
import pathlib
import shutil
import tempfile
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright


HTML = """<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; font-family: system-ui, sans-serif; }
  [data-card-center-grid] { display: grid; grid-template-columns: repeat(3, 120px); gap: 12px; padding: 12px; }
  [data-card-center-definition-id] { width: 120px; height: 160px; background: #eee; border-radius: 10px; }
</style>
</head>
<body>
<div id="grid" data-card-center-grid data-card-center-owner="plugin"></div>
<script>
  var seed = {
    version: 1,
    groups: [{
      id: "g_test",
      owner: "plugin",
      name: "测试组",
      members: [
        { key: "item:plugin:def1", kind: "item", title: "卡1", count: 1 },
        { key: "item:plugin:def2", kind: "item", title: "卡2", count: 1 },
        { key: "item:plugin:def3", kind: "item", title: "卡3", count: 1 }
      ],
      cover: { mode: "latest" },
      icon: { mode: "default" },
      createdAt: 1,
      updatedAt: 1
    }],
    collapsedOwners: {}
  };
  localStorage.setItem("hana-card-groups:v1", JSON.stringify(seed));
  window.platform = {
    getServerPort: function () { return Promise.resolve(0); },
    getServerToken: function () { return Promise.resolve(""); }
  };
  window.fetch = function () { return Promise.reject(new Error("offline")); };
  window.__addCard = function (i) {
    var grid = document.getElementById("grid");
    var el = document.createElement("div");
    el.setAttribute("data-card-center-definition-id", "def" + i);
    var title = document.createElement("span");
    title.setAttribute("data-card-center-title", "");
    title.textContent = "卡" + i;
    el.appendChild(title);
    grid.appendChild(el);
  };
  window.__clearCards = function () {
    var grid = document.getElementById("grid");
    while (grid.firstChild) grid.removeChild(grid.firstChild);
  };
</script>
<script src="./ui.js"></script>
</body>
</html>
"""


def serve(directory):
    handler = lambda *a, **k: SimpleHTTPRequestHandler(*a, directory=str(directory), **k)
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, server.server_address[1]


def read_state(page):
    return page.evaluate("window.__HANA_CARD_GROUPS__.getState()")


def member_count(state):
    return sum(len(group.get("members", [])) for group in state.get("groups", []))


def run(ui_path, settle_ms):
    workdir = pathlib.Path(tempfile.mkdtemp(prefix="hcg-scatter-"))
    shutil.copyfile(ui_path, workdir / "ui.js")
    (workdir / "index.html").write_text(HTML, encoding="utf-8")
    server, port = serve(workdir)
    result = {}
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            page = browser.new_page(viewport={"width": 520, "height": 900})
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.goto(f"http://127.0.0.1:{port}/index.html", wait_until="load")
            for index in (1, 2, 3):
                page.evaluate(f"window.__addCard({index})")
            page.wait_for_timeout(settle_ms)
            before = read_state(page)

            # Simulate a host re-render: everything unmounts, then remounts one by one.
            page.evaluate("window.__clearCards()")
            page.wait_for_timeout(300)
            for index in (1, 2, 3):
                page.evaluate(f"window.__addCard({index})")
                page.wait_for_timeout(400)
            page.wait_for_timeout(settle_ms)

            after = read_state(page)
            stored = json.loads(page.evaluate("localStorage.getItem('hana-card-groups:v1')"))
            result = {
                "before_groups": len(before.get("groups", [])),
                "before_members": member_count(before),
                "after_groups": len(after.get("groups", [])),
                "after_members": member_count(after),
                "stored_groups": len(stored.get("groups", [])),
                "stored_members": member_count(stored),
                "page_errors": errors,
            }
            browser.close()
    finally:
        server.shutdown()
        shutil.rmtree(workdir, ignore_errors=True)
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--ui", required=True)
    parser.add_argument("--settle-ms", type=int, default=6500)
    args = parser.parse_args()
    print(json.dumps(run(pathlib.Path(args.ui), args.settle_ms), ensure_ascii=False))


if __name__ == "__main__":
    main()
