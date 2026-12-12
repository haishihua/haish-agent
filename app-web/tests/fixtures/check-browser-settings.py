"""Synthetic Browser UI only. Start fixture Vite on 5187; no real Settings API."""
from playwright.sync_api import sync_playwright

STATES = ['first', 'prepared', 'setup', 'install', 'ready', 'missing',
          'update', 'mismatch', 'retry', 'disabled', 'imported', 'empty', 'importing',
          'unverified', 'checking', 'repairing', 'stopped', 'checkFailed',
          'replacing', 'replaced', 'replaceFailed', 'checked']
NO_CHECK = {'first', 'prepared', 'setup', 'install', 'disabled', 'importing', 'checking', 'repairing', 'replacing'}

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, channel='chrome')
    try:
        page = browser.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))

        def open_state(state):
            page.goto(f'http://127.0.0.1:5187/tests/fixtures/browser-settings.html?state={state}&lang=en')
            page.locator('.browser-status-label').wait_for()
            page.wait_for_timeout(100)

        def writes():
            return page.evaluate('window.__browserFixture.writes')

        def expect_write(action, confirmed=False, allow_replace=False):
            page.wait_for_function('window.__browserFixture.writes.length === 1')
            assert writes() == [{'action': action, 'confirmed': confirmed, 'allow_replace': allow_replace}]

        for width in [1100, 390]:
            page.set_viewport_size({'width': width, 'height': 820})
            for state in STATES:
                open_state(state)
                assert not writes()
                assert page.get_by_role('button', name='Pause', exact=True).count() == 0
                assert page.get_by_role('button', name='Resume', exact=True).count() == 0
                assert page.locator('.browser-details-list').count() == 0  # Details collapsed.
                check = page.locator('.browser-action-buttons').get_by_role('button', name='Check browser', exact=True)
                assert check.count() == (state not in NO_CHECK), state
                assert page.evaluate('window.__browserFixture.toasts.length') == 0
                info = page.evaluate('''() => {
                  const badge=document.querySelector('.browser-status'), text=badge.querySelector('span'), icon=badge.querySelector('svg');
                  if(icon) icon.style.animation='none';
                  const rect=e=>{const r=e.getBoundingClientRect();return {cy:r.y+r.height/2,w:r.width,h:r.height}};
                  const setup=document.querySelector('.browser-setup-status');
                  return {label:text.textContent,text:rect(text),icon:icon?rect(icon):null,
                    setup:setup?{icon:rect(setup.querySelector('svg')),text:rect(setup.querySelector('strong'))}:null,
                    buttons:[...document.querySelectorAll('.browser-action-buttons button')].map(e=>e.textContent),
                    overflow:document.documentElement.scrollWidth>innerWidth};
                }''')
                assert not info['overflow'], (width, state, info)
                if info['icon']:
                    assert abs(info['text']['cy'] - info['icon']['cy']) < 0.5, (width, state, info)
                    assert info['icon']['w'] == info['icon']['h'] == 12, info
                if info['setup']:
                    assert abs(info['setup']['text']['cy'] - info['setup']['icon']['cy']) < 0.5, info
                labels = {'first': 'Install browser', 'prepared': 'Import Chrome logins',
                          'missing': 'Repair dependencies', 'update': 'Update dependencies',
                          'mismatch': 'Update dependencies', 'retry': 'Retry repair',
                          'disabled': 'Enable', 'stopped': 'Keep existing logins'}
                if state in labels:
                    assert labels[state] in info['buttons'], info
                if state in ['ready', 'imported', 'empty', 'checked']:
                    assert info['buttons'] == ['Check browser', 'Disable', 'Replace logins'], info
                    # Maintenance controls share one row.
                    boxes = page.evaluate('''() => [...document.querySelectorAll('.browser-maintenance-actions button')]
                      .map(e => { const r = e.getBoundingClientRect(); return {left: r.x, right: r.right, center: r.y + r.height / 2}; })''')
                    assert len(boxes) == 3, (width, state, boxes)
                    for left, right in zip(boxes, boxes[1:]):
                        assert abs(left['center'] - right['center']) < 0.5, (width, state, boxes)
                        assert left['right'] <= right['left'], (width, state, boxes)
                if state in ['disabled', 'unverified', 'checkFailed']:
                    assert page.get_by_role('checkbox').count() == 0, state
                # Replacement is confirmed by a click, so it never pre-checks a box.
                if state in ['ready', 'imported', 'empty', 'replaced']:
                    assert page.get_by_role('checkbox').count() == 0, state
                page.get_by_role('button', name='Details', exact=True).click()
                details = page.locator('.browser-details-list')
                details.wait_for()
                assert check.count() == (state not in NO_CHECK), state
                assert details.get_by_text('Last sync', exact=True).count() == (state in ['imported', 'empty', 'replaced']), state
                if state == 'checked':
                    assert details.locator('.browser-diagnostic').inner_text() == 'Browser dependencies verified.'
                    assert page.locator('.browser-setup-status').count() == 0
                assert not page.evaluate('document.documentElement.scrollWidth>innerWidth'), (width, state)
                assert not writes()  # Expanding Details never probes.
                if width == 1100 and state in ['ready', 'first', 'unverified']:
                    page.screenshot(path='/tmp/haish-browser-settings-' + state + '.png')
                print('PASS layout', width, state, info['label'])

        for width in [1100, 390]:
            page.set_viewport_size({'width': width, 'height': 820})
            for state, label, expected in [
                ('ready', 'Disable', 'Use original Chrome connection for new calls'),
            ]:
                for interaction in ['hover', 'keyboard']:
                    open_state(state)
                    button = page.get_by_role('button', name=label, exact=True)
                    assert page.get_by_role('tooltip').count() == 0
                    if interaction == 'hover':
                        button.hover()
                    else:
                        page.mouse.move(0, 0)
                        for _ in range(8):
                            page.keyboard.press('Tab')
                            if button.evaluate('(el) => el === document.activeElement'):
                                break
                        assert button.evaluate('(el) => el === document.activeElement')
                    tooltip = page.get_by_role('tooltip')
                    tooltip.wait_for()
                    page.wait_for_timeout(250)
                    assert tooltip.inner_text() == expected
                    tooltip_id = tooltip.get_attribute('id')
                    assert button.get_attribute('aria-describedby') == tooltip_id
                    assert not writes()  # Explaining the action must not dispatch it.
                    bounds = tooltip.bounding_box()
                    assert bounds['x'] >= -1 and bounds['x'] + bounds['width'] <= width + 1, bounds
                    assert not page.evaluate('document.documentElement.scrollWidth>innerWidth')
                    if interaction == 'keyboard':
                        page.keyboard.press('Tab')
                    else:
                        page.mouse.move(0, 0)
                    page.locator(f'[role="tooltip"][id="{tooltip_id}"]').wait_for(state='hidden')
                    print('PASS action tooltip', width, state, label, interaction)

        page.set_viewport_size({'width': 1100, 'height': 820})
        for state, label, action in [('ready', 'Disable', 'disable')]:
            open_state(state)
            page.get_by_role('button', name=label, exact=True).click()
            assert page.get_by_role('alertdialog').count() == 0
            expect_write(action)
            print('PASS unified action dispatch', action)

        for state in ['ready', 'unverified', 'checkFailed']:
            open_state(state)
            assert not writes()
            page.get_by_role('button', name='Check browser', exact=True).click()
            expect_write('check')
            assert page.get_by_role('checkbox').count() == 0, state
            print('PASS one-click check', state)
        open_state('disabled')
        page.get_by_role('button', name='Enable', exact=True).click()
        expect_write('enable')
        page.get_by_role('button', name='Disable', exact=True).wait_for()
        assert page.get_by_role('checkbox').count() == 0
        print('PASS one-click enable')
        for state, label, action in [('first', 'Install browser', 'repair'),
                                     ('prepared', 'Import Chrome logins', 'import_logins'),
                                     ('missing', 'Repair dependencies', 'repair'),
                                     ('stopped', 'Keep existing logins', 'keep_existing_logins')]:
            open_state(state)
            button = page.get_by_role('button', name=label, exact=True)
            assert button.is_disabled()
            page.locator('#browser-sync-consent').click()
            assert button.is_enabled()
            button.click()
            expect_write(action, confirmed=True)
            print('PASS consent dispatch', state)
        open_state('imported')
        assert page.get_by_role('checkbox').count() == 0
        replace_button = page.get_by_role('button', name='Replace logins', exact=True)
        assert not replace_button.is_disabled()
        replace_button.click()
        # The first click only opens the confirmation dialog; it must not dispatch.
        dialog = page.get_by_role('alertdialog')
        dialog.wait_for()
        assert writes() == []
        assert 'Copy the current personal Chrome Cookies over the Haish Browser profile.' in dialog.inner_text()
        assert not page.evaluate('document.documentElement.scrollWidth>innerWidth')
        dialog.get_by_role('button', name='Cancel', exact=True).click()
        page.wait_for_function("!document.querySelector('[role=alertdialog]')")
        assert writes() == []
        page.get_by_role('button', name='Replace logins', exact=True).click()
        dialog = page.get_by_role('alertdialog')
        dialog.wait_for()
        dialog.get_by_role('button', name='Replace logins', exact=True).click()
        expect_write('replace_logins', confirmed=True)
        page.get_by_role('button', name='Cancel replacement', exact=True).wait_for()
        print('PASS dialog login replacement dispatch')

        open_state('mismatch')
        button = page.get_by_role('button', name='Update dependencies', exact=True)
        page.locator('#browser-sync-consent').click()
        assert button.is_disabled()
        page.locator('#browser-runtime-replace').click()
        assert button.is_enabled()
        button.click()
        expect_write('repair', confirmed=True, allow_replace=True)
        assert not errors, errors
        print('PASS shared-runtime replacement consent; no rendering errors')
    finally:
        browser.close()
