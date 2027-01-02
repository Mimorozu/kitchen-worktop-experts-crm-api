// Lead and job rules. A lead stops at Converted; the job takes over from there.
// Full payment is taken when the lead converts. There are no deposits.

const FIRST_JOB_REFERENCE = 185
const FIRST_INVOICE_NUMBER = 185
const FIRST_PURCHASE_ORDER_NUMBER = 62
const INVOICE_PREFIX = 'KWEI-'
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// Job stages. Each stage also lists itself, so saving without a change is allowed.
const JOB_STATUSES = ['Booked', 'Templated', 'Invoiced']

// How a job was paid. Payments are always taken in full.
const PAYMENT_METHODS = ['Card', 'Bank transfer', 'Cash', 'Cheque']
const JOB_TRANSITIONS = {
  Booked: ['Booked', 'Templated'],
  Templated: ['Templated', 'Invoiced'],
  Invoiced: ['Invoiced']
}

// Set on the lead before conversion and locked on the job afterwards
// Margin breakdown stored with the quote; locked at conversion with it
const MARGIN_FIELDS = ['costPrice', 'marginRate', 'marginAmount']

const MATERIAL_FIELDS = ['selectedMaterial', 'materialThickness', 'materialFinish', 'quantity']

// Job references and invoice numbers are shown with leading zeros: 000185, KWEI-0185
const formatJobReference = (n) => String(n).padStart(6, '0')
const formatInvoiceNumber = (n) => `${INVOICE_PREFIX}${String(n).padStart(4, '0')}`
const formatPurchaseOrderNumber = (n) => `PO${String(n).padStart(6, '0')}`

const isISODate = (value) => ISO_DATE.test(String(value || '')) && !Number.isNaN(Date.parse(value))
const dateOnly = (date) => (date ? new Date(date).toISOString().slice(0, 10) : null)

// Next job reference: one above the highest so far, or 185 for the first job
const nextJobReference = async (prisma) => {
  const last = await prisma.job.findFirst({ orderBy: { reference: 'desc' }, select: { reference: true } })
  return last ? last.reference + 1 : FIRST_JOB_REFERENCE
}

// Next invoice number: one above the highest issued so far
const nextInvoiceNumber = async (prisma) => {
  const last = await prisma.job.findFirst({
    where: { invoiceNumber: { not: null } },
    orderBy: { invoiceNumber: 'desc' },
    select: { invoiceNumber: true }
  })
  if (!last) return formatInvoiceNumber(FIRST_INVOICE_NUMBER)
  return formatInvoiceNumber(Number(last.invoiceNumber.slice(INVOICE_PREFIX.length)) + 1)
}

// Next purchase order number: one above the highest so far, or PO000062 for the first
const nextPurchaseOrderNumber = async (prisma) => {
  const last = await prisma.purchaseOrder.findFirst({ orderBy: { number: 'desc' }, select: { number: true } })
  return last ? last.number + 1 : FIRST_PURCHASE_ORDER_NUMBER
}

// Checks a lead save. `existing` is the stored lead, `changes` the validated fields being written.
// Returns { error } or {}.
const checkLeadUpdate = (existing, changes) => {
  const from = existing.status || 'New'
  const to = changes.status ?? from
  const next = { ...existing, ...changes }

  if (from === 'Converted' && to !== 'Converted') {
    return { error: 'A converted lead is now a job. Change the job instead' }
  }
  if (to === 'Converted' && from !== 'Converted') {
    return { error: 'Use Convert to job to convert a lead' }
  }
  if (from === 'Converted' && changes.quoteValue !== undefined && changes.quoteValue !== existing.quoteValue) {
    return { error: 'The quote is locked once the lead is converted to a job' }
  }
  if (from === 'Converted' && MARGIN_FIELDS.some((f) => changes[f] !== undefined && changes[f] !== existing[f])) {
    return { error: 'The margin is locked once the lead is converted to a job' }
  }
  if (to === 'Warehouse Visit Booked' && from !== 'Warehouse Visit Booked' && !next.warehouseVisitDate) {
    return { error: 'Set the supplier warehouse visit date before booking a warehouse visit' }
  }
  if (to === 'First Visit Booked' && from !== 'First Visit Booked' && !next.firstVisitDate) {
    return { error: 'Set the first visit date before booking a first visit' }
  }
  if (to === 'Lost' && from !== 'Lost' && !String(next.lostReason || '').trim()) {
    return { error: 'Give a reason before marking the lead as lost' }
  }
  return {}
}

// Returns an error message if the lead can't be converted, otherwise null.
// `body` holds the payment and cabinet install date entered in the convert pop-up.
const checkConvert = (lead, body) => {
  if (lead.status === 'Converted') return 'This lead has already been converted to a job'
  if (!(Number(lead.quoteValue) > 0)) return 'Set a quote value before converting'
  if (!(lead.selectedMaterial || lead.material)) return 'Enter the material before converting'
  if (!lead.materialThickness) return 'Enter the thickness before converting'
  if (!lead.materialFinish) return 'Enter the finish before converting'
  if (!(Number(lead.quantity) > 0)) return 'Enter the quantity before converting'
  if (!(Number(body?.paymentAmount) > 0)) return 'Enter the payment amount'
  if (!isISODate(body?.paymentDate)) return 'Enter the payment date'
  if (!PAYMENT_METHODS.includes(body?.paymentMethod)) return 'Choose how the payment was made'
  if (!isISODate(body?.cabinetInstallDate)) return 'Enter the cabinet install date'
  return null
}

// Checks a job save. `existing` is the stored job, `changes` the validated fields being written.
// Returns { error }, or { invoiceIssued } when the job is being invoiced now.
const checkJobUpdate = (existing, changes) => {
  const from = existing.status
  const to = changes.status ?? from

  if (from !== to && !JOB_TRANSITIONS[from]?.includes(to)) {
    return { error: `A ${from} job cannot move to ${to}` }
  }
  if (changes.quoteValue !== undefined && changes.quoteValue !== existing.quoteValue) {
    return { error: 'The quote is locked once the lead is converted to a job' }
  }
  const materialChanged = MATERIAL_FIELDS.some((f) => changes[f] !== undefined && String(changes[f]) !== String(existing[f] ?? ''))
  if (materialChanged) return { error: 'The material details are locked once the lead is converted to a job' }

  // Payment fields are written together, and locked once the job is invoiced
  const paymentFields = ['paymentAmount', 'paymentDate', 'paymentMethod']
  const paymentChanged = paymentFields.some((f) => changes[f] !== undefined && String(changes[f]) !== String(existing[f] ?? ''))
  if (paymentChanged && from === 'Invoiced') return { error: 'The payment is locked once the job is invoiced' }
  if (paymentChanged && paymentFields.some((f) => changes[f] === undefined)) {
    return { error: 'Enter the payment amount, date and method together' }
  }

  if (to === 'Invoiced' && from !== 'Invoiced' && !(existing.paidAt || paymentChanged)) {
    return { error: 'Record the full payment before invoicing' }
  }
  return { invoiceIssued: to === 'Invoiced' && from !== 'Invoiced', paymentChanged }
}

// A fabricator needs a name. Contact, email and phone are optional but must look right when given.
const checkFabricator = (body) => {
  const str = (v) => (typeof v === 'string' ? v.trim() : '')
  const name = str(body?.name)
  if (!name) return 'Enter the fabricator name'
  if (name.length > 120) return 'Fabricator name is too long'
  const email = str(body?.email)
  if (email && !EMAIL_PATTERN.test(email)) return 'Enter a valid email address'
  if (str(body?.contact).length > 120) return 'Contact name is too long'
  if (str(body?.phone).length > 40) return 'Phone number is too long'
  return null
}

// Purchase orders need a subcontractor name
const checkPurchaseOrder = (body) => {
  const name = typeof body?.subcontractor === 'string' ? body.subcontractor.trim() : ''
  if (!name) return 'Enter the subcontractor name'
  if (name.length > 120) return 'Subcontractor name is too long'
  return null
}

// Email to the fabricator once a cabinet install is confirmed. Null when there is nothing to send.
const buildInstallCompletedEmail = (job, fabricator) => {
  if (!fabricator?.email) return null
  const address = [job.addressLine1, job.addressLine2, job.postcode].filter(Boolean).join(', ')
  const lines = [
    `Hi ${fabricator.contact || fabricator.name},`,
    '',
    `I can confirm the cabinets for job ${formatJobReference(job.reference)} have been installed and are ready for template.`,
    '',
    `Customer: ${job.name}`,
    `Address: ${address}`,
    `Telephone: ${job.phone || '-'}`,
    '',
    'Thank you,',
    'Kitchen Worktop Experts'
  ]
  return {
    to: fabricator.email,
    subject: `Cabinet install completed: job ${formatJobReference(job.reference)}`,
    text: lines.join('\n')
  }
}

module.exports = {
  JOB_STATUSES, JOB_TRANSITIONS, MATERIAL_FIELDS, MARGIN_FIELDS, PAYMENT_METHODS,
  FIRST_JOB_REFERENCE, FIRST_INVOICE_NUMBER, FIRST_PURCHASE_ORDER_NUMBER,
  formatJobReference, formatInvoiceNumber, formatPurchaseOrderNumber,
  isISODate, dateOnly,
  nextJobReference, nextInvoiceNumber, nextPurchaseOrderNumber,
  checkLeadUpdate, checkConvert, checkJobUpdate, checkFabricator, checkPurchaseOrder,
  buildInstallCompletedEmail
}
