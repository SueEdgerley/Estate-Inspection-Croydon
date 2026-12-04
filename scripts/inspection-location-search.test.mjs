import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  aliasInspectionWhereClause,
  buildInspectionWhereConditions,
  joinSqlAnd,
} from '../lib/inspection-filters.js'

function whereFor(search, extra = {}) {
  return joinSqlAnd(
    buildInspectionWhereConditions({
      completionScope: 'all',
      admin: true,
      locationSearch: search,
      ...extra,
    })
  )
}

test('location search matches the saved label and the linked block name', () => {
  const [sql, params] = whereFor('Broom Road 28\u201350')
  assert.match(sql, /location_label/)
  assert.match(sql, /block_id IN/)
  assert.match(sql, /FROM blocks/)
  assert.deepEqual(params.filter((value) => String(value).includes('broom')), [
    '%broom road 28-50%',
    '%broom road 28-50%',
  ])
})

test('a plain location label search stays in the same predicate', () => {
  const [sql, params] = whereFor('265 Long Lane')
  assert.match(sql, /location_label/)
  assert.match(sql, /block_id IN/)
  assert.ok(params.includes('%265 long lane%'))
})

test('date filters stay alongside the location search', () => {
  const [sql, params] = whereFor('broom', { dateFrom: '2026-10-01', dateTo: '2026-10-31' })
  assert.match(sql, /COALESCE\(submitted_at, created_at\) >=/)
  assert.match(sql, /COALESCE\(submitted_at, created_at\) <=/)
  assert.match(sql, /block_id IN/)
  assert.ok(params.includes('2026-10-01'))
  assert.ok(params.includes('2026-10-31 23:59:59'))
  assert.equal(sql.includes('submitted_at IS NULL'), false)
})

test('own-record access remains when a location search is used', () => {
  const [sql, params] = joinSqlAnd(
    buildInspectionWhereConditions({
      completionScope: 'all',
      admin: false,
      fallbackInspectorIds: ['kenneth.bimpong@croydon.gov.uk'],
      locationSearch: 'broom',
    })
  )
  assert.match(sql, /inspector_id/)
  assert.match(sql, /block_id IN/)
  const ids = params.find((value) => Array.isArray(value))
  assert.ok(ids.includes('kenneth.bimpong@croydon.gov.uk'))
})

test('joined queries alias the inspection block id and leave the block catalogue alone', () => {
  const [sql] = whereFor('broom')
  const aliased = aliasInspectionWhereClause(sql)
  assert.match(aliased, /i\.block_id IN/)
  assert.match(aliased, /i\.location_label/)
  assert.match(aliased, /FROM blocks/)
  assert.equal(aliased.includes('i.id FROM'), false)
})

test('Manage Inspections applies the search before the result limit', () => {
  const source = readFileSync(new URL('../app/api/inspections/route.js', import.meta.url), 'utf8')
  const listQuery = source.slice(source.indexOf('SELECT i.id, i.type, i.work_type, i.location_label'))
  const whereAt = listQuery.indexOf('WHERE ${listWhere}')
  const limitAt = listQuery.indexOf('LIMIT $${limitPlaceholder}')
  assert.ok(source.includes('aliasInspectionWhereClause(whereText)'))
  assert.ok(whereAt > 0)
  assert.ok(limitAt > whereAt)
})
