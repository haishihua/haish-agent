"""Check production toolbar CSS against simulated native caption bounds."""
from pathlib import Path
from playwright.sync_api import sync_playwright

css = (Path(__file__).parents[2] / 'styles/chat.css').read_text()
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, channel='chrome')
    try:
        page = browser.new_page(viewport={'width': 1264, 'height': 791})
        page.set_content('''<style></style><div class="image-preview-backdrop">
          <div class="image-preview-toolbar"><button class="image-preview-action">Copy</button>
          <button class="image-preview-action">Download</button>
          <button class="image-preview-action">Close</button></div></div>''')
        page.add_style_tag(content=css)
        for platform in ('win32', 'linux', 'darwin', ''):
            page.eval_on_selector('.image-preview-backdrop', '(el, platform) => el.dataset.platform = platform', platform)
            top = page.locator('.image-preview-toolbar').bounding_box()['y']
            assert top == (72 if platform in ('win32', 'linux') else 16), (platform, top)
            for button in page.locator('.image-preview-action').all():
                bounds = button.bounding_box()
                assert bounds['x'] >= 0 and bounds['x'] + bounds['width'] <= 1264
                if platform in ('win32', 'linux'):
                    assert bounds['y'] >= 72
                assert button.evaluate('(el) => { const r=el.getBoundingClientRect(); return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el; }')
            print('PASS caption-safe toolbar:', platform or 'web')
    finally:
        browser.close()
