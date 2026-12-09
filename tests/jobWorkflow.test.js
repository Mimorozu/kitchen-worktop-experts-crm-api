// Job workflow rules (src/jobWorkflow.js): status moves, quote lock, payment, checklist and invoice numbers.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { checkWorkflow, nextInvoiceNumber, formatInvoiceNumber, FIRST_INVOICE_NUMBER } = require('../src/jobWorkflow')

const quoted = {
  status: 'Quoted', quoteValue: 2164.8, installDate: new Date('2027-01-10'), paidAt: new Date('2026-12-01'), quoteLockedAt: null
}
const booked = { ...quoted, status: 'Booked', quoteLockedAt: new Date('2026-12-02') }

test('invoice numbers start at KWEI-0185', () => {
  assert.equal(FIRST_INVOICE_NUMBER, 185)
  assert.equal(formatInvoiceNumber(185), 'KWEI-0185')
  assert.equal(formatInvoiceNumber(1234), 'KWEI-1234')
})

test('first invoice gets KWEI-0185 when none exist', async () => {
  const prisma = { lead: { findFirst: async () => null } }
  assert.equal(await nextInvoiceNumber(prisma), 'KWEI-0185')
})

test('next invoice follows the highest one issued', async () => {
  const prisma = { lead: { findFirst: async () => ({ invoiceNumber: 'KWEI-0190' }) } }
  assert.equal(await nextInvoiceNumber(prisma), 'KWEI-0191')
})

test('Quoted cannot jump straight to Fitted', () => {
  const result = checkWorkflow(quoted, { status: 'Fitted' })
  assert.match(result.error, /cannot move to Fitted/)
})

test('Booked needs a quote value', () => {
  const result = checkWorkflow({ ...quoted, quoteValue: null }, { status: 'Booked' })
  assert.equal(result.error, 'Set a quote value before booking')
})

test('Booked needs an install date', () => {
  const result = checkWorkflow({ ...quoted, installDate: null }, { status: 'Booked' })
  assert.equal(result.error, 'Set an install date before booking')
})

test('Booked needs full payment recorded', () => {
  const result = checkWorkflow({ ...quoted, paidAt: null }, { status: 'Booked' })
  assert.equal(result.error, 'Record the full payment before booking')
})

test('booking with everything in place locks the quote', () => {
  const result = checkWorkflow(quoted, { status: 'Booked' })
  assert.equal(result.error, undefined)
  assert.ok(result.data.quoteLockedAt instanceof Date)
})

test('a locked quote cannot change its value', () => {
  const result = checkWorkflow(booked, { quoteValue: 3000 })
  assert.equal(result.error, 'The quote is locked once a job is booked')
})

test('a locked quote still allows rescheduling the install date', () => {
  const result = checkWorkflow(booked, { installDate: new Date('2027-02-01') })
  assert.equal(result.error, undefined)
})

test('Booked to Fitted is allowed', () => {
  const result = checkWorkflow(booked, { status: 'Fitted' })
  assert.equal(result.error, undefined)
  assert.equal(result.invoiceIssued, false)
})

test('Fitted to Invoiced is allowed and flags the invoice', () => {
  const fitted = { ...booked, status: 'Fitted' }
  const result = checkWorkflow(fitted, { status: 'Invoiced' })
  assert.equal(result.error, undefined)
  assert.equal(result.invoiceIssued, true)
})

test('Invoiced is final', () => {
  const invoiced = { ...booked, status: 'Invoiced' }
  assert.match(checkWorkflow(invoiced, { status: 'Fitted' }).error, /cannot move to Fitted/)
})

test('Lost needs a reason', () => {
  const result = checkWorkflow({ ...quoted, status: 'New' }, { status: 'Lost' })
  assert.equal(result.error, 'Give a reason before marking the lead as lost')
})

test('Lost with a reason is allowed before booking', () => {
  const result = checkWorkflow({ ...quoted, status: 'New' }, { status: 'Lost', lostReason: 'Went with another firm' })
  assert.equal(result.error, undefined)
})

test('a booked job cannot be marked Lost', () => {
  const result = checkWorkflow(booked, { status: 'Lost', lostReason: 'Changed mind' })
  assert.match(result.error, /cannot move to Lost/)
})

test('Lost can be reopened to New', () => {
  const lost = { ...quoted, status: 'Lost', lostReason: 'x' }
  assert.equal(checkWorkflow(lost, { status: 'New' }).error, undefined)
})

test('checklist cannot be ticked before the job is booked', () => {
  const result = checkWorkflow({ ...quoted, status: 'Quoted' }, { orderPlaced: true })
  assert.equal(result.error, 'The job checklist can only be used once the lead is booked')
})

test('checklist can be ticked on a booked job', () => {
  const result = checkWorkflow(booked, { orderPlaced: true, slabReceived: true })
  assert.equal(result.error, undefined)
})

test('saving without a status change is always allowed', () => {
  assert.equal(checkWorkflow(quoted, { notes: 'called back' }).error, undefined)
})

test('Contacted can move to First Visit Booked when a visit date is set', () => {
  const contacted = { ...quoted, status: 'Contacted' }
  const result = checkWorkflow(contacted, { status: 'First Visit Booked', firstVisitDate: new Date('2026-12-15') })
  assert.equal(result.error, undefined)
})

test('First Visit Booked needs a first visit date', () => {
  const contacted = { ...quoted, status: 'Contacted', firstVisitDate: null }
  assert.equal(checkWorkflow(contacted, { status: 'First Visit Booked' }).error, 'Set the first visit date before booking a first visit')
})

test('a first visit can be followed by a quote', () => {
  const visit = { ...quoted, status: 'First Visit Booked', firstVisitDate: new Date('2026-12-15') }
  assert.equal(checkWorkflow(visit, { status: 'Quoted' }).error, undefined)
})

test('a lead cannot jump from New straight to Booked', () => {
  assert.match(checkWorkflow({ ...quoted, status: 'New' }, { status: 'Booked' }).error, /cannot move to Booked/)
})
