import math
import os
from pathlib import Path

from playwright.sync_api import sync_playwright


OUTPUT_DIR = Path(__file__).resolve().parents[1] / "test-output"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


def hash_number(text):
    value = 2166136261
    for char in text:
        value ^= ord(char)
        value = (value * 16777619) & 0xFFFFFFFF
    return value


def stack_seed(key, salt):
    return (hash_number(f"{key}#{salt}") % 10000) / 10000 * 2 - 1


def native_stack_offset(key, slot, total):
    mess = 1
    spread = 0.3
    random_rotate = stack_seed(key, "r")
    random_x = stack_seed(key, "x")
    random_y = stack_seed(key, "y")
    top = slot == 0
    progress = slot / max(total - 1, 1)
    rotate = random_rotate * (1.5 + 7 * mess) * (0.45 if top else 1)
    x = random_x * (2 + 9 * mess) * (0.3 if top else 1)
    y = -slot * 3 + random_y * (1 + 4 * mess)
    rotate += (slot - (total - 1) / 2) * (4 + 10 * spread)
    x += 0 if top else math.copysign(1, random_x or 1) * (6 + 22 * spread) * progress
    y -= 4 + 6 * spread * progress
    return {"rotate": rotate, "x": x, "y": y}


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
        rest = layers.evaluate_all(
            "els => els.map(el => ({ rotate: el.style.rotate, translate: el.style.translate }))"
        )
        for entry in rest:
            assert entry["rotate"] == "0deg"
            x_text, y_text = entry["translate"].split()
            assert x_text.endswith("px") and y_text.endswith("px")
            assert float(x_text[:-2]).is_integer()
            assert float(y_text[:-2]).is_integer()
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

        page.evaluate(
            """
            () => {
              const grid = document.querySelector('[data-card-center-grid]');
              const proto = grid.querySelector('.cardCenterItemWrap[data-card-center-compact]');
              const defs = [
                {
                  definition: 'plugin:demo-page',
                  entity: 'plugin-surface:demo-page:page',
                  plugin: 'demo-page',
                  pluginSurface: 'page',
                  surface: 'page',
                  title: '演示页面',
                },
                {
                  definition: 'plugin:demo-widget',
                  entity: 'plugin-surface:demo-widget:widget',
                  plugin: 'demo-widget',
                  pluginSurface: 'widget',
                  surface: 'card',
                  title: '演示侧栏',
                },
                {
                  definition: 'plugin:demo-card',
                  entity: 'plugin-card:demo-card:c1',
                  plugin: 'demo-card',
                  pluginCard: 'c1',
                  surface: 'card',
                  title: '演示卡片',
                },
              ];
              for (const def of defs) {
                const wrap = proto.cloneNode(true);
                const button = wrap.querySelector('.cardCenterTile');
                button.setAttribute('data-card-center-definition-id', def.definition);
                button.setAttribute('data-card-center-entity-id', def.entity);
                button.setAttribute('data-card-center-plugin-id', def.plugin);
                button.setAttribute('data-card-center-surface', def.surface);
                if (def.pluginSurface) {
                  button.setAttribute('data-card-center-plugin-surface', def.pluginSurface);
                } else {
                  button.removeAttribute('data-card-center-plugin-surface');
                }
                if (def.pluginCard) {
                  button.setAttribute('data-card-center-plugin-card-id', def.pluginCard);
                } else {
                  button.removeAttribute('data-card-center-plugin-card-id');
                }
                const title = wrap.querySelector('[data-card-center-title]');
                if (title) title.textContent = def.title;
                grid.appendChild(wrap);
              }
            }
            """
        )
        page.wait_for_timeout(250)
        page.locator('[data-card-center-definition-id="plugin:demo-page"]').click(button="right")
        page.locator('.hcg-menu button', has_text="多选").click()
        page.locator('[data-card-center-definition-id="plugin:demo-widget"]').click()
        page.locator('[data-card-center-definition-id="plugin:demo-card"]').click()
        page.locator('[data-hcg-selection-action="merge"]').click()
        page.locator(".hcg-dialog-input").fill("插件种子")
        page.locator(".hcg-dialog .hcg-button.primary").click()
        page.wait_for_timeout(250)
        seed_tiles = page.locator("[data-hcg-group-tile]").filter(has_text="插件种子")
        assert seed_tiles.count() == 1
        seed_tiles.locator(".hcg-group-hit").hover()
        page.wait_for_timeout(700)
        actual = seed_tiles.locator("[data-stack-slot]").evaluate_all(
            "els => els.map(el => ({ rotate: parseFloat(el.style.rotate), translate: el.style.translate }))"
        )
        expected_keys = [
            "plugin:demo-page:page",
            "plugin:demo-widget:widget",
            "plugin:demo-card:card:c1",
        ]
        for index, (entry, key) in enumerate(zip(actual, expected_keys)):
            wanted = native_stack_offset(key, index, 3)
            x_text, y_text = entry["translate"].split()
            assert abs(entry["rotate"] - wanted["rotate"]) < 0.001
            assert abs(float(x_text[:-2]) - wanted["x"]) < 0.001
            assert abs(float(y_text[:-2]) - wanted["y"]) < 0.001

        page.screenshot(
            path=str(OUTPUT_DIR / "card-center-final-v2.png"),
            full_page=True,
        )
        print("preview-ui OK")
        browser.close()


if __name__ == "__main__":
    main()
