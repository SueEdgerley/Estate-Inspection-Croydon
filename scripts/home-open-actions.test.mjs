/**
 * Home → Latest open actions: due-date display and the issue that opens.
 * Run: node --test scripts/home-open-actions.test.mjs
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { formatDateOnlyEnGb, toDateOnly } from '../lib/date-only.js'
import { chooseFilteredActionId, chooseOpenActionId } from '../lib/open-action-selection.js'

const CLARET_ID = 'action_d94ebc26-dd5d-4906-b725-9f808e1a0328_1779962474193_a2zvs43'
const WINDMILL_ID = 'action_windmill_bridge_house'
const FIRST_LIST_ID = 'action_thorneloe_iss_005150'

describe('dashboard due dates', () => {
  it('keeps the stored 2026 dates instead of showing 2001', () => {
    const stored = [
      ['Claret Gardens 1-6', '2026-05-29', '29 May 2026'],
      ['Windmill Bridge House', '2026-10-21', '21 Oct 2026'],
      ['Goodenough Way 30-46', '2026-12-08', '8 Dec 2026'],
    ]
    for (const [label, iso, shown] of stored) {
      const date = new Date(`${iso}T00:00:00.000Z`)
      const droppedYear = String(date).slice(0, 10)
      const misread = new Date(droppedYear)
      assert.equal(misread.getUTCFullYear(), 2001, `${label} shows how the old slice became 2001`)
      assert.equal(toDateOnly(date), iso, label)
      assert.equal(formatDateOnlyEnGb(date), shown, label)
      assert.equal(formatDateOnlyEnGb(iso), shown, label)
    }
  })
})

describe('opening the clicked issue', () => {
  const visibleIds = [FIRST_LIST_ID, 'action_somewhere_else']

  it('opens Claret Gardens even when that issue is not in the current list', () => {
    assert.equal(
      chooseOpenActionId({
        linkedActionId: CLARET_ID,
        currentId: '',
        visibleIds,
        wideLayout: true,
      }),
      CLARET_ID
    )
    assert.equal(
      chooseFilteredActionId({
        selectedId: CLARET_ID,
        linkedActionId: CLARET_ID,
        filteredIds: visibleIds,
      }),
      CLARET_ID
    )
  })

  it('opens Windmill Bridge House the same way, instead of the first issue in the list', () => {
    assert.equal(
      chooseOpenActionId({
        linkedActionId: WINDMILL_ID,
        currentId: '',
        visibleIds,
        wideLayout: true,
      }),
      WINDMILL_ID
    )
    assert.equal(
      chooseFilteredActionId({
        selectedId: WINDMILL_ID,
        linkedActionId: WINDMILL_ID,
        filteredIds: visibleIds,
      }),
      WINDMILL_ID
    )
  })

  it('does not open the first list issue when the linked issue is unavailable', () => {
    assert.equal(
      chooseOpenActionId({
        linkedActionId: 'missing-action',
        currentId: '',
        visibleIds,
        wideLayout: true,
      }),
      'missing-action'
    )
    assert.equal(
      chooseFilteredActionId({
        selectedId: 'missing-action',
        linkedActionId: 'missing-action',
        filteredIds: visibleIds,
      }),
      'missing-action'
    )
  })

  it('still opens the first visible issue when the page was not opened from a link', () => {
    assert.equal(
      chooseOpenActionId({
        linkedActionId: '',
        currentId: '',
        visibleIds,
        wideLayout: true,
      }),
      FIRST_LIST_ID
    )
  })
})
