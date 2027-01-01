// First visit time on leads: input check. Pure: no database, no HTTP.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { validateLead } = require('../src/validation')

test('accepts a 24-hour first visit time', () => {
  const r = validateLead({ firstVisitTime: '09:30' }, { existing: {} })
  assert.equal(r.error, undefined)
  assert.equal(r.value.firstVisitTime, '09:30')
})

test('blank clears the first visit time', () => {
  assert.equal(validateLead({ firstVisitTime: '' }, { existing: {} }).value.firstVisitTime, null)
})

test('rejects times that are not HH:MM', () => {
  assert.ok(validateLead({ firstVisitTime: '9:30am' }, { existing: {} }).error)
  assert.ok(validateLead({ firstVisitTime: '24:00' }, { existing: {} }).error)
  assert.ok(validateLead({ firstVisitTime: '12:60' }, { existing: {} }).error)
  assert.ok(validateLead({ firstVisitTime: 930 }, { existing: {} }).error)
})
