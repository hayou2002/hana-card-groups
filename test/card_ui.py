import os
from pathlib import Path

from playwright.sync_api import sync_playwright


OUTPUT_DIR = Path(__file__).resolve().parents[1] / "test-output"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 420, "height": 720})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        base_url = os.environ.get("PREVIEW_BASE_URL", "http://127.0.0.1:8766")
        page.goto(f"{base_url}/ui/card.html", wait_until="networkidle")
        page.wait_for_timeout(500)
        assert page.locator("h1").inner_text() == "卡片收纳"
        assert page.locator("#patchBadge").inner_text()
        assert page.locator("#installBtn").is_visible()
        assert not errors, errors
        page.screenshot(
            path=str(OUTPUT_DIR / "card-manager.png"),
            full_page=True,
        )
        print("card-ui OK")
        browser.close()


if __name__ == "__main__":
    main()
