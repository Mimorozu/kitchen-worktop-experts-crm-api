// Job workflow rules: which status moves are allowed, what must be true before each one, and when the quote locks.
// Full payment is taken up front, so Booked requires payment to be recorded. There are no deposits.

const FIRST_INVOICE_NUMBER = 185
const INVOICE_PREFIX = 'KWEI-'

// Allowed status moves. Each status also lists itself, so saving without a status change is allowed.
const TRANSITIONS = {
  New: ['New', 'Contacted', 'First Visit Booked', 'Quoted', 'Lost'],
  Contacted: ['Contacted', 'New', 'First Visit Booked', 'Quoted', 'Lost'],
  'First Visit Booked': ['First Visit Booked', 'Contacted', 'Quoted', 'Lost'],
  Quoted: ['Quoted', 'First Visit Booked', 'Contacted', 'Booked', 'Lost'],
  Booked: ['Booked', 'Fitted'],
  Fitted: ['Fitted', 'Invoiced'],
  Invoiced: ['Invoiced'],
  Lost: ['Lost', 'New', 'Contacted']
}

// Statuses from which the job is live. Quote, checklist and payment rules apply from Booked onwards.
const JOB_STATUSES = ['Booked', 'Fitted', 'Invoiced']
const CHECKLIST_FIELDS = ['orderPlaced', 'slabReceived', 'templateDone', 'cuttingDone']

// Formats the invoice number from its sequence value, e.g. 185 -> KWEI-0185
const formatInvoiceNumber = (n) => `${INVOICE_PREFIX}${String(n).padStart(4, '0')}`

// Works out the next invoice number from the highest one issued so far.
const nextInvoiceNumber = async (prisma) => {
  const last = await prisma.lead.findFirst({
    where: { invoiceNumber: { not: null } },
    orderBy: { invoiceNumber: 'desc' },
    select: { invoiceNumber: true }
  })
  if (!last) return formatInvoiceNumber(FIRST_INVOICE_NUMBER)
  return formatInvoiceNumber(Number(last.invoiceNumber.slice(INVOICE_PREFIX.length)) + 1)
}

// Checks a proposed save. `existing` is the stored lead, `changes` the validated fields being written.
// Returns { error } or { data } with extra fields to write (quote lock, invoice number is added by the route).
const checkWorkflow = (existing, changes) => {
  const next = { ...existing, ...changes }
  // A lead with no status yet counts as New (the database default)
  const from = existing.status || 'New'
  const to = next.status || from
  const data = {}

  if (from !== to) {
    if (!TRANSITIONS[from]?.includes(to)) return { error: `A ${from} lead cannot move to ${to}` }
  }

  if (existing.quoteLockedAt && changes.quoteValue !== undefined && changes.quoteValue !== existing.quoteValue) {
    return { error: 'The quote is locked once a job is booked' }
  }

  if (to === 'First Visit Booked' && from !== 'First Visit Booked' && !next.firstVisitDate) {
    return { error: 'Set the first visit date before booking a first visit' }
  }

  if (to === 'Booked' && from !== 'Booked') {
    if (!(next.quoteValue > 0)) return { error: 'Set a quote value before booking' }
    if (!next.installDate) return { error: 'Set an install date before booking' }
    if (!next.paidAt) return { error: 'Record the full payment before booking' }
    if (!existing.quoteLockedAt) data.quoteLockedAt = new Date()
  }

  if (to === 'Lost' && from !== 'Lost' && !String(next.lostReason || '').trim()) {
    return { error: 'Give a reason before marking the lead as lost' }
  }

  const touchesChecklist = CHECKLIST_FIELDS.some((f) => changes[f] !== undefined)
  if (touchesChecklist && !JOB_STATUSES.includes(to)) {
    return { error: 'The job checklist can only be used once the lead is booked' }
  }

  return { data, invoiceIssued: from !== 'Invoiced' && to === 'Invoiced' }
}

module.exports = {
  TRANSITIONS, JOB_STATUSES, CHECKLIST_FIELDS, FIRST_INVOICE_NUMBER,
  formatInvoiceNumber, nextInvoiceNumber, checkWorkflow
}
