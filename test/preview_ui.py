import os
from pathlib import Path

from playwright.sync_api import sync_playwright


OUTPUT_DIR = Path(__file__).resolve().parents[1] / "test-output"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1280, "height": 820})
        base_url = os.environ.get("PREVIEW_BASE_URL", "http://127.0.0.1:8766")
        page.goto(f"{base_url}/preview/card-center.html", wait_until="networkidle")
        page.wait_for_timeout(500)

        assert page.locator(".hcg-owner-toggle").count() == 0
        subrows = page.locator('[data-card-center-owner-subrows="plugin"]')
        page.locator('[data-card-center-owner-group="plugin"] > button').click()
        page.wait_for_timeout(120)
        assert "hcg-hidden" in (subrows.get_attribute("class") or "")
        page.locator('[data-card-center-owner-group="plugin"] > button').click()
        page.wait_for_timeout(120)
        assert "hcg-hidden" not in (subrows.get_attribute("class") or "")

        page.locator('[data-card-center-definition-id="plugin:plan"]').click(button="right")
        page.evaluate(
            """
            () => {
              const menu = document.createElement('div');
              menu.className = 'context-menu';
              const item = document.createElement('button');
              item.type = 'button';
              item.className = 'context-menu-item';
              const label = document.createElement('span');
              label.className = 'context-menu-label';
              label.textContent = '换一张卡面';
              item.appendChild(label);
              menu.appendChild(item);
              document.body.appendChild(menu);
            }
            """
        )
        page.wait_for_timeout(80)
        native_menu = page.locator(".context-menu")
        assert native_menu.locator(".context-menu-item").count() == 2
        assert native_menu.locator("[data-hcg-native-multi]").count() == 1
        assert native_menu.locator(".context-menu-label").first.inner_text() == "换一张卡面"
        native_menu.locator("[data-hcg-native-multi]").click()
        page.wait_for_timeout(100)
        assert "已选 1 项" in page.locator(".hcg-selection-count").inner_text()
        page.keyboard.press("Escape")
        page.wait_for_timeout(100)

        page.locator('[data-card-center-definition-id="plugin:plan"]').click(button="right")
        page.locator('.hcg-menu button', has_text="多选").click()
        page.locator('[data-card-center-definition-id="plugin:voice-input"]').click()
        page.wait_for_timeout(150)
        assert "已选 2 项" in page.locator(".hcg-selection-count").inner_text()
        page.screenshot(
            path=str(OUTPUT_DIR / "card-center-selection-v2.png"),
            full_page=True,
        )
        page.locator('[data-hcg-selection-action="merge"]').click()
        page.locator(".hcg-dialog-input").fill("测试卡片组")
        page.locator(".hcg-dialog .hcg-button.primary").click()
        page.wait_for_timeout(250)
        assert page.locator("[data-hcg-group-tile]").count() == 1
        assert subrows.locator("[data-hcg-nav-group]").count() == 1
        assert subrows.locator("[data-hcg-nav-group] .nav-count").inner_text() == "2"
        assert subrows.locator("[data-hcg-nav-hidden-by]").count() == 1
        group_nav_icon = subrows.locator("[data-hcg-nav-group] [data-hcg-nav-icon='group']")
        assert group_nav_icon.count() == 1
        assert group_nav_icon.locator("svg").count() == 1
        layers = page.locator("[data-hcg-group-tile] [data-stack-slot]")
        assert layers.count() == 2
        layer_style_before = layers.nth(1).get_attribute("style")
        page.locator("[data-hcg-group-tile] .hcg-group-hit").hover()
        page.wait_for_timeout(120)
        assert layers.nth(1).get_attribute("style") != layer_style_before
        page.mouse.move(4, 4)
        page.wait_for_timeout(420)

        page.locator('[data-card-center-definition-id="plugin:voice-reader"]').click(button="right")
        page.locator('.hcg-menu button', has_text="多选").click()
        page.locator('[data-hcg-selection-action="move"]').click()
        page.locator("[data-hcg-move-group]").click()
        page.wait_for_timeout(250)
        state = page.evaluate("JSON.parse(localStorage.getItem('hana-card-groups:v1'))")
        assert state["groups"][0]["members"].__len__() == 3
        assert subrows.locator("[data-hcg-nav-group] .nav-count").inner_text() == "3"
        assert subrows.locator("[data-hcg-nav-hidden-by]").count() == 2
        page.screenshot(
            path=str(OUTPUT_DIR / "card-center-grouped-v2.png"),
            full_page=True,
        )

        page.evaluate(
            """
            () => {
              const grid = document.querySelector('[data-card-center-grid]');
              const header = document.createElement('div');
              header.setAttribute('data-card-center-app-header', '');
              header.className = 'cardCenterAppHeader';
              header.innerHTML = '<button type="button" class="native-back" data-card-center-app-back style="border:0;border-radius:8px;background:transparent"><svg viewBox="0 0 16 16"></svg><span>返回</span></button><span class="cardCenterAppIcon"></span><span class="cardCenterAppTitle">内置</span><span class="cardCenterAppCount">4</span>';
              grid.prepend(header);
              grid.setAttribute('data-card-center-open-app', 'builtin');
            }
            """
        )
        page.wait_for_timeout(250)
        assert page.locator(".hcg-header-hint").count() == 0
        assert page.locator("[data-hcg-group-tile]").count() == 0
        assert page.locator("[data-hcg-group-view-header]").count() == 0
        assert page.locator(".cardCenterItemWrap.hcg-hidden").count() == 0
        assert subrows.locator("[data-hcg-nav-group]").count() == 1
        assert "测试卡片组" in subrows.locator("[data-hcg-nav-group]").inner_text()
        assert subrows.locator("[data-hcg-nav-hidden-by]").count() == 2
        assert subrows.locator("[data-hcg-nav-active='true']").count() == 0
        page.evaluate(
            """
            () => {
              const grid = document.querySelector('[data-card-center-grid]');
              grid.removeAttribute('data-card-center-open-app');
              grid.querySelector('[data-card-center-app-header]').remove();
            }
            """
        )
        page.wait_for_timeout(250)
        assert page.locator("[data-hcg-group-tile]").count() == 1
        assert subrows.locator("[data-hcg-nav-group]").count() == 1

        page.locator(".hcg-group-hit").click()
        page.wait_for_timeout(180)
        assert page.locator("[data-hcg-group-view-header]").count() == 1
        assert "cardCenterAppHeader" in (
            page.locator("[data-hcg-group-view-header]").get_attribute("class") or ""
        )
        assert "native-back" in (
            page.locator("[data-hcg-back]").get_attribute("class") or ""
        )
        assert page.locator("[data-hcg-back] .hcg-back-label").inner_text() == "返回"
        assert page.locator("[data-hcg-group-header-icon]").count() == 1
        back_style = page.locator("[data-hcg-back]").evaluate(
            "el => ({ border: getComputedStyle(el).borderTopWidth, radius: getComputedStyle(el).borderTopLeftRadius })"
        )
        assert back_style["border"] == "0px"
        assert back_style["radius"] != "0px"
        assert subrows.locator("[data-hcg-nav-active='true']").count() == 1
        assert (
            subrows.locator("[data-hcg-nav-active='true'] > .nav-dot").evaluate(
                "el => getComputedStyle(el).opacity"
            )
            == "1"
        )
        page.screenshot(
            path=str(OUTPUT_DIR / "card-center-group-view-v2.png"),
            full_page=True,
        )
        page.locator("[data-hcg-back]").click()
        page.wait_for_timeout(180)
        assert subrows.locator("[data-hcg-nav-active='true']").count() == 0

        page.locator("[data-hcg-group-tile]").click(button="right")
        page.locator('.hcg-menu button', has_text="多选").click()
        page.locator('[data-hcg-selection-action="dissolve"]').click()
        page.wait_for_timeout(250)
        assert page.locator("[data-hcg-group-tile]").count() == 0
        assert subrows.locator("[data-hcg-nav-group]").count() == 0
        assert subrows.locator("[data-hcg-nav-hidden-by]").count() == 0

        page.screenshot(
            path=str(OUTPUT_DIR / "card-center-final-v2.png"),
            full_page=True,
        )
        print("preview-ui OK")
        browser.close()


if __name__ == "__main__":
    main()
