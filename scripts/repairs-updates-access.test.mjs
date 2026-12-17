import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { buildOwnRecordIdentity } from '../lib/own-record-scope.js'
import { getRoleUiFlags } from '../lib/app-role-access.js'
import {
  buildRepairsUpdatesWhere,
  canReadPersonallyRaisedRepair,
  caretakerRepairProgressRejection,
  raisedRepairVisibilitySql,
  repairsUpdatesCanUpdate,
  repairsUpdatesStatements,
  repairsUpdatesStatusCountColumns,
} from '../lib/repairs-updates-access.js'

const alex = buildOwnRecordIdentity({
  emails: ['alex.carter@croydon.gov.uk'],
  peopleIds: ['person-alex'],
})
const sam = buildOwnRecordIdentity({
  emails: ['sam.blake@croydon.gov.uk'],
  peopleIds: ['person-sam'],
})

test('caretakers read only repairs they personally raised, including another caretaker on the same block', () => {
  assert.equal(canReadPersonallyRaisedRepair(alex, 'alex.carter@croydon.gov.uk'), true)
  assert.equal(canReadPersonallyRaisedRepair(alex, 'person-alex'), true)
  assert.equal(canReadPersonallyRaisedRepair(alex, 'sam.blake@croydon.gov.uk'), false)
  assert.equal(canReadPersonallyRaisedRepair(sam, 'alex.carter@croydon.gov.uk'), false)
  assert.equal(canReadPersonallyRaisedRepair(alex, ''), false)

  const visible = raisedRepairVisibilitySql(alex)
  assert.match(visible.sql, /inspector_id/)
  assert.doesNotMatch(visible.sql, /recipient_person_id|block_id|analytics_team|created_at|submitted_at/)
  assert.deepEqual(visible.params, [alex.inspectorMatchValues])
  assert.equal(raisedRepairVisibilitySql(buildOwnRecordIdentity()).sql, 'FALSE')
})

test('the in-progress total ignores the status tab, search, and inspection filter', () => {
  const visibility = raisedRepairVisibilitySql(alex)
  const statements = repairsUpdatesStatements({
    visibility,
    status: 'completed',
    search: 'cellar pump',
    inspectionId: 'inspection-old',
    page: 3,
    actionId: 'repair-other',
  })
  assert.match(statements.listWhere, /completed/)
  assert.match(statements.listWhere, /ILIKE/)
  assert.match(statements.listWhere, /inspection_id/)
  assert.match(statements.progressWhere, /in_progress/)
  assert.doesNotMatch(statements.progressWhere, /ILIKE|inspection_id|completed/)
  assert.deepEqual(statements.progressParams, visibility.params)
  assert.match(statements.directWhere, /a\.id = \$2/)
  assert.equal(statements.directParams.at(-1), 'repair-other')
  assert.doesNotMatch(statements.directWhere, /created_at|submitted_at/)
  assert.doesNotMatch(statements.listWhere, /created_at >|submitted_at >/)
})

test('status buttons count the whole accessible list and ignore search', () => {
  const columns = repairsUpdatesStatusCountColumns()
  assert.match(columns, /AS "active"/)
  assert.match(columns, /AS "open"/)
  assert.match(columns, /AS "in_progress"/)
  assert.match(columns, /AS "completed"/)
  assert.match(columns, /AS "closed"/)
  assert.match(columns, /AS "all"/)
  assert.match(columns, /'open', 'in_progress', 'in progress'/)
  assert.doesNotMatch(columns, /ILIKE|inspection_id/)
  const route = readFileSync(new URL('../app/api/repairs-inspector/actions/route.js', import.meta.url), 'utf8')
  const page = readFileSync(new URL('../app/repairs-inspector/page.jsx', import.meta.url), 'utf8')
  assert.match(route, /countStatusTotals\(visibility\.sql, visibility\.params\)/)
  assert.match(route, /statusTotals/)
  assert.match(page, /statusTotals\[option\.value\]/)
  assert.match(page, /Showing \$\{total === 0 \? 0 : \(page - 1\) \* pageSize \+ 1\}/)
})

test('caretakers can save inspection answers and cannot file a repair progress update', () => {
  assert.equal(caretakerRepairProgressRejection({ status: 'in_progress' }), 'Caretakers can read repair updates. The Repairs team records them.')
  assert.equal(caretakerRepairProgressRejection({ repair_notes: 'Waiting for parts' }), 'Caretakers can read repair updates. The Repairs team records them.')
  assert.equal(caretakerRepairProgressRejection({ repair_photo_url: 'https://example.test/photo.jpg', description: 'Leak' }) !== null, true)
  assert.equal(caretakerRepairProgressRejection({ status: 'open', comment: 'Logged during the inspection' }), null)
  assert.equal(caretakerRepairProgressRejection({ status: 'open', description: 'Broken lock', title: 'Door' }), null)
})

test('Repairs Contact keeps update rights off this tab and caretakers get a read-only nav item', () => {
  assert.equal(repairsUpdatesCanUpdate('repairs_contact', false), false)
  assert.equal(repairsUpdatesCanUpdate('caretaker', false), false)
  assert.equal(repairsUpdatesCanUpdate('housing_officer', false), false)
  assert.equal(repairsUpdatesCanUpdate('admin', true), true)

  const caretaker = getRoleUiFlags('user', false, 'Caretaker')
  assert.equal(caretaker.nav.repairsInspector, true)
  assert.equal(caretaker.nav.repairsInspectorForm, false)
  const officer = getRoleUiFlags('user', false, 'Housing Officer')
  assert.equal(officer.nav.repairsInspector, true)
  assert.equal(officer.nav.repairsInspectorForm, false)
  const contact = getRoleUiFlags('user', false, 'Repairs Contact')
  assert.equal(contact.nav.repairsInspector, false)
  assert.equal(contact.nav.repairsQueue, true)

  const where = buildRepairsUpdatesWhere({
    visibilitySql: raisedRepairVisibilitySql(alex).sql,
    status: 'all',
    startIndex: 2,
  })
  assert.equal(where.status, 'all')
  assert.match(where.sql, /TRUE/)
})

test('server routes keep the repairs queue and the personal read check', () => {
  const repairsList = readFileSync(new URL('../app/api/repairs-inspector/actions/route.js', import.meta.url), 'utf8')
  const actionRoute = readFileSync(new URL('../app/api/actions/[id]/route.js', import.meta.url), 'utf8')
  const queuePage = readFileSync(new URL('../app/repairs/page.jsx', import.meta.url), 'utf8')
  const queueRoute = readFileSync(new URL('../app/api/repairs/queue/route.js', import.meta.url), 'utf8')
  const access = readFileSync(new URL('../lib/own-record-access.js', import.meta.url), 'utf8')
  assert.match(repairsList, /isRepairsContactAccess/)
  assert.match(repairsList, /listRepairsMailboxActions/)
  assert.match(repairsList, /raisedRepairVisibilitySql/)
  assert.match(repairsList, /loadOwnRecordIdentity/)
  assert.match(repairsList, /operationalActionVisibilitySql/)
  assert.match(actionRoute, /caretakerRepairProgressRejection/)
  assert.match(actionRoute, /repairsProgressRejection/)
  assert.match(actionRoute, /actionInRepairsQueue/)
  assert.match(access, /personalIdentity/)
  assert.match(access, /identityOwnsInspection\(viewer\.personalIdentity/)
  assert.match(queuePage, /\/api\/repairs\/queue/)
  assert.match(queueRoute, /listRepairsQueue/)
  assert.match(queueRoute, /mayOpenRepairsQueue/)
})
