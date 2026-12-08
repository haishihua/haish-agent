"""Exercise dependency-check completion against the isolated Browser settings fixture."""
from playwright.sync_api import sync_playwright


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True, channel='chrome')
    try:
        page = browser.new_page()
        for state in ('unverified', 'checkMissing', 'checkFailed'):
            page.goto('http://127.0.0.1:5187/tests/fixtures/browser-settings.html?state=' + state)
            button = page.get_by_role('button', name='Check browser', exact=True)
            button.wait_for()
            button.click()
            if state == 'checkMissing':
                page.get_by_role('button', name='Cancel', exact=True).wait_for()
                page.get_by_text('Browser dependencies need repair.', exact=True).wait_for(timeout=6000)
                page.get_by_role('button', name='Repair dependencies', exact=True).wait_for()
            else:
                page.get_by_text('Browser dependencies verified.', exact=True).wait_for()
            button.wait_for()
            assert button.is_enabled(), state
            assert page.get_by_role('button', name='Checking…', exact=True).count() == 0, state
            assert page.evaluate('window.__browserFixture.writes') == [
                {'action': 'check', 'confirmed': False, 'allow_replace': False},
            ], state
            print('PASS check completion:', state)
    finally:
        browser.close()
