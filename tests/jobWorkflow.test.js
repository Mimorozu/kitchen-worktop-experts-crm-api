// Job and lead rules (src/jobWorkflow.js) and input checks (src/validation.js). Pure: no database, no HTTP.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const workflow = require('../src/jobWorkflow')
const { validateJobUpdate, validateConvert } = require('../src/validation')

const readyLead = {
  status: 'Quoted',
  quoteValue: 1924.8,
  material: 'Arctic',
  selectedMaterial: null,
  materialThickness: '20 mm',
  materialFinish: 'Polished',
  quantity: 1
}
const payment = { paymentAmount: 1924.8, paymentDate: '2026-12-30', paymentMethod: 'Card', cabinetInstallDate: '2027-01-10' }

test('job references and numbers are zero-padded', () => {
  assert.equal(workflow.formatJobReference(185), '000185')
  assert.equal(workflow.formatInvoiceNumber(185), 'KWEI-0185')
  assert.equal(workflow.formatPurchaseOrderNumber(62), 'PO000062')
})

test('a converted lead cannot be moved back to a live status', () => {
  const result = workflow.checkLeadUpdate({ status: 'Converted' }, { status: 'Quoted' })
  assert.equal(result.error, 'A converted lead is now a job. Change the job instead')
})

test('a lead cannot be set to Converted by a plain save', () => {
  const result = workflow.checkLeadUpdate({ status: 'Quoted' }, { status: 'Converted' })
  assert.equal(result.error, 'Use Convert to job to convert a lead')
})

test('first visit needs a date, lost needs a reason', () => {
  assert.match(workflow.checkLeadUpdate({ status: 'New' }, { status: 'First Visit Booked' }).error, /first visit date/)
  assert.equal(workflow.checkLeadUpdate({ status: 'New' }, { status: 'First Visit Booked', firstVisitDate: new Date() }).error, undefined)
  assert.match(workflow.checkLeadUpdate({ status: 'New' }, { status: 'Lost' }).error, /reason/)
})

test('a converted lead keeps its quote', () => {
  const result = workflow.checkLeadUpdate({ status: 'Converted', quoteValue: 100 }, { quoteValue: 200 })
  assert.equal(result.error, 'The quote is locked once the lead is converted to a job')
})

test('convert needs a complete quote, material and payment', () => {
  assert.equal(workflow.checkConvert(readyLead, payment), null)
  assert.equal(workflow.checkConvert({ ...readyLead, quoteValue: 0 }, payment), 'Set a quote value before converting')
  assert.equal(workflow.checkConvert({ ...readyLead, material: null }, payment), 'Enter the material before converting')
  assert.equal(workflow.checkConvert({ ...readyLead, materialThickness: null }, payment), 'Enter the thickness before converting')
  assert.equal(workflow.checkConvert({ ...readyLead, materialFinish: null }, payment), 'Enter the finish before converting')
  assert.equal(workflow.checkConvert({ ...readyLead, quantity: null }, payment), 'Enter the quantity before converting')
  assert.equal(workflow.checkConvert(readyLead, { ...payment, paymentAmount: 0 }), 'Enter the payment amount')
  assert.equal(workflow.checkConvert(readyLead, { ...payment, paymentDate: '30/12/2026' }), 'Enter the payment date')
  assert.equal(workflow.checkConvert(readyLead, { ...payment, cabinetInstallDate: '' }), 'Enter the cabinet install date')
  assert.equal(workflow.checkConvert({ ...readyLead, status: 'Converted' }, payment), 'This lead has already been converted to a job')
})

test('jobs move Booked, then Templated, then Invoiced, and not backwards', () => {
  const booked = { status: 'Booked', quoteValue: 100, paidAt: new Date(), selectedMaterial: 'Arctic' }
  assert.deepEqual(workflow.checkJobUpdate(booked, { status: 'Templated' }), { invoiceIssued: false, paymentChanged: false })
  assert.deepEqual(workflow.checkJobUpdate({ ...booked, status: 'Templated' }, { status: 'Invoiced' }), { invoiceIssued: true, paymentChanged: false })
  assert.equal(workflow.checkJobUpdate({ ...booked, status: 'Invoiced' }, { status: 'Templated' }).error, 'A Invoiced job cannot move to Templated')
})

test('invoicing needs the full payment recorded', () => {
  const templated = { status: 'Templated', quoteValue: 100, paidAt: null, selectedMaterial: 'Arctic' }
  assert.equal(workflow.checkJobUpdate(templated, { status: 'Invoiced' }).error, 'Record the full payment before invoicing')
})

test('payment is recorded in full, with a method, and locked once invoiced', () => {
  const templated = { status: 'Templated', quoteValue: 100, paidAt: null, paymentAmount: null, paymentDate: null, paymentMethod: null }
  const full = { paymentAmount: 100, paymentDate: '2027-01-02', paymentMethod: 'Bank transfer' }
  assert.equal(workflow.checkJobUpdate(templated, { paymentAmount: 100 }).error, 'Enter the payment amount, date and method together')
  // Payment recorded and invoiced in one save is allowed
  assert.deepEqual(workflow.checkJobUpdate(templated, { ...full, status: 'Invoiced' }), { invoiceIssued: true, paymentChanged: true })
  const invoiced = { ...templated, status: 'Invoiced', paidAt: '2027-01-02', paymentAmount: 100, paymentDate: '2027-01-02', paymentMethod: 'Cash' }
  assert.match(workflow.checkJobUpdate(invoiced, { paymentAmount: 90 }).error, /locked once the job is invoiced/)
  assert.equal(workflow.checkJobUpdate(invoiced, { paymentMethod: 'Cash' }).error, undefined)
})

test('material and quote are locked on a job', () => {
  const job = { status: 'Booked', quoteValue: 100, selectedMaterial: 'Arctic', materialThickness: '20 mm', materialFinish: 'Polished', quantity: 1 }
  assert.match(workflow.checkJobUpdate(job, { quantity: 2 }).error, /material details are locked/)
  assert.match(workflow.checkJobUpdate(job, { quoteValue: 200 }).error, /quote is locked/)
  assert.equal(workflow.checkJobUpdate(job, { quoteValue: 100, quantity: 1 }).error, undefined)
})

test('fabricator needs a name and a valid email when given', () => {
  assert.equal(workflow.checkFabricator({ name: '' }), 'Enter the fabricator name')
  assert.equal(workflow.checkFabricator({ name: 'Test', email: 'not-an-email' }), 'Enter a valid email address')
  assert.equal(workflow.checkFabricator({ name: 'Test', email: 'ok@example.com' }), null)
})

test('purchase order needs a subcontractor', () => {
  assert.equal(workflow.checkPurchaseOrder({ subcontractor: '  ' }), 'Enter the subcontractor name')
  assert.equal(workflow.checkPurchaseOrder({ subcontractor: 'Acme Fitting' }), null)
})

test('install email goes to the fabricator with the job details', () => {
  const job = {
    reference: 185, name: 'Morgan Doyle', phone: '07700 601289',
    addressLine1: '15 Riverside Court', addressLine2: '', postcode: 'B2 8AB'
  }
  const email = workflow.buildInstallCompletedEmail(job, { name: 'Test Fabs', contact: 'Ethan', email: 'f@example.com' })
  assert.equal(email.to, 'f@example.com')
  assert.equal(email.subject, 'Cabinet install completed: job 000185')
  assert.match(email.text, /^Hi Ethan,/)
  assert.match(email.text, /job 000185 have been installed and are ready for template/)
  assert.match(email.text, /Customer: Morgan Doyle/)
  assert.match(email.text, /Address: 15 Riverside Court, B2 8AB/)
  assert.match(email.text, /Telephone: 07700 601289/)
  assert.equal(workflow.buildInstallCompletedEmail(job, { name: 'No email' }), null)
})

test('job update validation keeps only job fields and checks dates', () => {
  const ok = validateJobUpdate({ status: 'Templated', cabinetInstallDate: '2027-01-10', fabricatorId: '3', extra: 'dropped' })
  assert.deepEqual(ok.value, { status: 'Templated', cabinetInstallDate: '2027-01-10', fabricatorId: 3 })
  assert.match(validateJobUpdate({ status: 'Converted' }).error, /status must be one of/)
  assert.match(validateJobUpdate({ templateDate: '10/01/2027' }).error, /YYYY-MM-DD/)
  assert.equal(validateJobUpdate({ fabricatorId: null }).value.fabricatorId, null)
})

test('convert validation checks the payment and install date', () => {
  assert.equal(validateConvert(payment).value.paymentAmount, 1924.8)
  assert.match(validateConvert({ ...payment, paymentAmount: -5 }).error, /paymentAmount/)
  assert.match(validateConvert({ ...payment, cabinetInstallDate: 'soon' }).error, /cabinetInstallDate/)
})
