// Margin breakdown saved with a quote: input checks and the lock at conversion. Pure: no database, no HTTP.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const workflow = require('../src/jobWorkflow')
const { validateLead } = require('../src/validation')

const quotedLead = { status: 'Quoted', quoteValue: 1924.8, costPrice: 1500, marginRate: 0.1, marginAmount: 166.67 }

test('accepts a margin breakdown on a quote', () => {
  const r = validateLead({ costPrice: 1500, marginRate: 0.1, marginAmount: 166.67 }, { existing: { status: 'Quoted' } })
  assert.equal(r.error, undefined)
  assert.deepEqual(r.value, { costPrice: 1500, marginRate: 0.1, marginAmount: 166.67 })
})

test('rejects a margin rate of 100% or more, and negative values', () => {
  assert.ok(validateLead({ marginRate: 1 }, { existing: {} }).error)
  assert.ok(validateLead({ marginRate: -0.1 }, { existing: {} }).error)
  assert.ok(validateLead({ costPrice: -5 }, { existing: {} }).error)
  assert.ok(validateLead({ marginAmount: 'abc' }, { existing: {} }).error)
  assert.ok(validateLead({ costPrice: true }, { existing: {} }).error)
})

test('margin is locked once the lead is converted', () => {
  const converted = { ...quotedLead, status: 'Converted' }
  assert.match(workflow.checkLeadUpdate(converted, { marginRate: 0.2 }).error, /margin is locked/)
  assert.match(workflow.checkLeadUpdate(converted, { costPrice: 1600 }).error, /margin is locked/)
  assert.equal(workflow.checkLeadUpdate(converted, {}).error, undefined)
})

test('margin can still change before conversion', () => {
  assert.equal(workflow.checkLeadUpdate(quotedLead, { marginRate: 0.2 }).error, undefined)
})
