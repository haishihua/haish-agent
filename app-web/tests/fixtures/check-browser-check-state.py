"""Exercise dependency-check completion against the isolated Browser settings fixture."""
from playwright.sync_api import sync_playwright


def verify(page):
    def open_state(state, lang='en'):
        page.goto(f'http://127.0.0.1:5187/tests/fixtures/browser-settings.html?state={state}&lang={lang}')
        page.locator('.browser-connection').wait_for()

    def toasts():
        return page.evaluate('window.__browserFixture.toasts.map(({kind, message}) => [kind, message])')

    def complete(**state):
        page.evaluate('state => window.__browserFixture.complete(state)', state)

    def expect_toast(kind, text):
        page.locator(f'.app-toast-{kind}').get_by_text(text, exact=True).wait_for()
        assert toasts()[-1] == [kind, text]

    open_state('checked', 'zh')
    page.get_by_role('button', name='检查浏览器', exact=True).wait_for()
    assert toasts() == []
    assert page.locator('.browser-setup-status').count() == 0
    assert page.get_by_text('浏览器依赖检查通过。', exact=True).count() == 0
    page.get_by_role('button', name='详情', exact=True).click()
    page.locator('.browser-diagnostic').get_by_text('浏览器依赖检查通过。', exact=True).wait_for()
    assert toasts() == []
    print('PASS historical diagnostic is folded into Details without a toast')

    open_state('checkSlow', 'zh')
    check = page.get_by_role('button', name='检查浏览器', exact=True)
    check.wait_for()
    initial_height = page.locator('.browser-settings-surface').bounding_box()['height']
    check.click()
    page.locator('.browser-setup-status').wait_for()
    assert toasts() == []
    complete(setup_running=False, message='Browser dependencies verified.')
    expect_toast('success', '浏览器依赖检查通过。')
    assert page.locator('.browser-setup-status').count() == 0
    assert page.locator('.browser-settings-surface').bounding_box()['height'] == initial_height
    page.wait_for_timeout(2200)  # The same terminal response is polled again.
    assert toasts() == [['success', '浏览器依赖检查通过。']]
    check.click()
    page.locator('.browser-setup-status').wait_for()
    complete(setup_running=False, message='Browser dependencies verified.')
    page.wait_for_function('window.__browserFixture.toasts.length === 2')
    assert toasts() == [['success', '浏览器依赖检查通过。']] * 2
    print('PASS async check announces once per action and leaves card height intact')

    open_state('unverified')
    page.get_by_role('button', name='Check browser', exact=True).click()
    expect_toast('success', 'Browser dependencies verified.')
    assert page.locator('.browser-setup-status').count() == 0
    print('PASS immediate check result uses a toast')

    open_state('checkMissing')
    page.get_by_role('button', name='Check browser', exact=True).click()
    page.get_by_role('button', name='Cancel', exact=True).wait_for()
    complete(setup_running=False, managed_dependency_status='missing', message='Browser dependencies need repair.')
    expect_toast('warn', 'Browser dependencies need repair.')
    page.get_by_role('button', name='Repair dependencies', exact=True).wait_for()
    page.locator('.browser-runtime-issue').wait_for()
    assert page.locator('.browser-setup-status').count() == 0
    print('PASS unsuccessful check keeps actionable repair controls')

    open_state('checkSlow')
    page.get_by_role('button', name='Check browser', exact=True).click()
    page.get_by_role('button', name='Cancel', exact=True).wait_for()
    complete(setup_running=False, managed_dependency_status='unverified', error_code='managed_browser_check_failed', message='Browser dependency check failed. No tools were installed.')
    expect_toast('error', 'Dependency check failed')
    page.locator('.browser-runtime-issue').get_by_text('Dependency check failed. Try again.', exact=True).wait_for()
    page.get_by_role('button', name='Details', exact=True).click()
    page.locator('.browser-diagnostic').get_by_text('Browser dependency check failed. No tools were installed.', exact=True).wait_for()
    print('PASS failed check shows a toast, retry, and diagnostics')

    open_state('checkRequestFailed')
    page.get_by_role('button', name='Check browser', exact=True).click()
    expect_toast('error', 'Could not start dependency check.')
    assert page.get_by_role('button', name='Check browser', exact=True).is_enabled()
    print('PASS rejected request surfaces an error toast and releases the action')

    open_state('checkSlow')
    page.get_by_role('button', name='Check browser', exact=True).click()
    page.get_by_role('button', name='Cancel', exact=True).click()
    expect_toast('info', 'Browser operation cancelled.')
    assert toasts() == [['info', 'Browser operation cancelled.']]
    print('PASS cancellation produces no success toast')

    open_state('disabled')
    page.get_by_role('button', name='Enable', exact=True).click()
    expect_toast('success', 'Haish Browser enabled.')
    page.get_by_role('button', name='Disable', exact=True).click()
    expect_toast('success', 'Disabled. Future browser calls use your original Chrome connection.')
    assert page.locator('.browser-setup-status').count() == 0
    print('PASS Enable and Disable use toasts')

    open_state('missing')
    page.locator('#browser-sync-consent').click()
    page.get_by_role('button', name='Repair dependencies', exact=True).click()
    page.locator('.browser-setup-status').wait_for()
    complete(setup_running=False, managed_dependency_status='compatible', message='Browser dependencies verified.')
    expect_toast('success', 'Browser dependencies repaired.')
    print('PASS repair completion uses a toast')

    open_state('prepared')
    page.locator('#browser-sync-consent').click()
    page.get_by_role('button', name='Import Chrome logins', exact=True).click()
    page.locator('.browser-setup-status').wait_for()
    complete(setup_running=False, initial_import_complete=True, enabled=True, status='ready', step='', message='')
    expect_toast('success', 'Chrome logins imported.')
    print('PASS import completion uses a toast')

    open_state('replaced')
    page.get_by_role('button', name='Replace logins', exact=True).click()
    page.get_by_role('alertdialog').get_by_role('button', name='Replace logins', exact=True).click()
    page.get_by_role('button', name='Cancel replacement', exact=True).wait_for()
    assert toasts() == []
    complete(sync_running=False, status='ready', step='', message='', last_operation={'mode': 'replace', 'at': '2026-10-10T08:00:00Z'})
    expect_toast('success', 'Browser logins replaced. Refresh any open pages.')
    print('PASS replacement waits for a new recorded completion')


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True, channel='chrome')
    try:
        page = browser.new_page(viewport={'width': 1100, 'height': 820}, reduced_motion='reduce')
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        verify(page)
        assert not errors, errors
    finally:
        browser.close()
