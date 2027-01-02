// Input rules for lead and activity writes. Everything is checked here before it reaches the database.
// Unknown fields are dropped, so a request can't set columns that aren't listed.

// Converted is set only by the convert route, never by a plain lead save
const LEAD_STATUSES = ['New', 'First Visit Booked', 'Warehouse Visit Booked', 'Quoted', 'Converted', 'Lost']
const JOB_STATUSES = ['Booked', 'Templated', 'Invoiced']
const PAYMENT_METHODS = ['Card', 'Bank transfer', 'Cash', 'Cheque']
const MAX_QUANTITY = 9999
const MAX_PAYMENT = 10000000
const LEAD_SOURCES = ['Website', 'Referral', 'Phone', 'Trade Show', 'Other']
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const DATE_FIELDS = ['firstVisitDate', 'templateDate', 'installDate', 'kitchenInstallDate', 'warehouseVisitDate', 'followUpDate', 'paidAt']
const CHECKLIST_FIELDS = ['orderPlaced', 'slabReceived', 'templateDone', 'installDone', 'cuttingDone']
const REQUIRED_ON_CREATE = ['name', 'email', 'postcode', 'size', 'material']
const MAX_QUOTE_VALUE = 10000000
const MAX_ACTIVITY_LENGTH = 2000

// Maximum length of each text field
const TEXT_LIMITS = {
  name: 120, email: 254, phone: 40, postcode: 12, size: 40, material: 80,
  addressLine1: 200, addressLine2: 200, quartzStyle: 120, kitchenColour: 120, kitchenStyle: 120,
  floorColour: 120, handleColour: 120, wallColour: 120, specialFeatures: 500,
  selectedMaterial: 120, budget: 60, timeline: 60, photoUrl: 2000, notes: 5000, lostReason: 500,
  materialThickness: 40, materialFinish: 60
}

const isBlank = (v) => v === undefined || v === null || v === ''

// Returns { value } with the fields to write, or { error }.
// On an update, pass the stored lead as `existing`: a field that still holds the same value is not
// re-checked, so records saved before these rules still save when another field changes.
// Margin fields stored with the quote. Locked once the lead is converted (see jobWorkflow).
const MARGIN_FIELDS = ['costPrice', 'marginRate', 'marginAmount']

function validateLead(body, { existing = null, creating = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Request body must be an object' }

  if (creating) {
    for (const field of REQUIRED_ON_CREATE) {
      if (isBlank(body[field])) return { error: `${field} is required` }
    }
  }

  const value = {}

  for (const [field, max] of Object.entries(TEXT_LIMITS)) {
    const raw = body[field]
    if (isBlank(raw)) continue
    if (typeof raw !== 'string') return { error: `${field} must be text` }
    const text = raw.trim()
    if (existing && existing[field] === text) continue
    if (text.length > max) return { error: `${field} must be ${max} characters or fewer` }
    if (field === 'email' && !EMAIL_PATTERN.test(text)) return { error: 'email is not a valid address' }
    value[field] = text
  }

  if (!isBlank(body.status) && (!existing || existing.status !== body.status)) {
    if (!LEAD_STATUSES.includes(body.status)) return { error: `status must be one of: ${LEAD_STATUSES.join(', ')}` }
    value.status = body.status
  }

  if (!isBlank(body.source) && (!existing || existing.source !== body.source)) {
    if (!LEAD_SOURCES.includes(body.source)) return { error: `source must be one of: ${LEAD_SOURCES.join(', ')}` }
    value.source = body.source
  }

  // First visit time is HH:MM (24-hour). Blank clears it.
  if (body.firstVisitTime !== undefined) {
    const t = body.firstVisitTime
    if (t === '' || t === null) {
      value.firstVisitTime = null
    } else if (typeof t !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) {
      return { error: 'firstVisitTime must be a time like 09:30' }
    } else {
      value.firstVisitTime = t
    }
  }

  for (const field of DATE_FIELDS) {
    const raw = body[field]
    if (isBlank(raw)) continue
    if (typeof raw !== 'string' || Number.isNaN(Date.parse(raw))) return { error: `${field} must be a valid date` }
    const date = new Date(raw)
    if (existing && existing[field] && new Date(existing[field]).getTime() === date.getTime()) continue
    value[field] = date
  }

  for (const field of CHECKLIST_FIELDS) {
    const raw = body[field]
    if (raw === undefined) continue
    if (typeof raw !== 'boolean') return { error: `${field} must be true or false` }
    if (!existing || existing[field] !== raw) value[field] = raw
  }

  if (!isBlank(body.quoteValue)) {
    const n = typeof body.quoteValue === 'number' ? body.quoteValue : Number(body.quoteValue)
    if (!Number.isFinite(n) || n < 0 || n > MAX_QUOTE_VALUE) {
      return { error: `quoteValue must be a number from 0 to ${MAX_QUOTE_VALUE}` }
    }
    if (!existing || existing.quoteValue !== n) value.quoteValue = n
  }

  // Margin breakdown from the calculator: cost, margin rate and margin amount, all ex-VAT
  for (const field of MARGIN_FIELDS) {
    if (body[field] === undefined) continue
    const n = Number(body[field])
    const ok = typeof body[field] !== 'boolean' && Number.isFinite(n) && n >= 0 && (field !== 'marginRate' || n < 1)
    if (!ok) return { error: `${field} must be a number, and marginRate under 100%` }
    if (!existing || existing[field] !== n) value[field] = n
  }

  if (!isBlank(body.quantity)) {
    const n = Number(body.quantity)
    if (!Number.isInteger(n) || n < 1 || n > MAX_QUANTITY) return { error: `quantity must be a whole number from 1 to ${MAX_QUANTITY}` }
    if (!existing || existing.quantity !== n) value.quantity = n
  }

  return { value }
}

// Job updates: only the fields the job card can change. Material and quote are checked in jobWorkflow.
function validateJobUpdate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Request body must be an object' }
  const value = {}

  if (body.status !== undefined) {
    if (!JOB_STATUSES.includes(body.status)) return { error: `status must be one of: ${JOB_STATUSES.join(', ')}` }
    value.status = body.status
  }

  // Completion flags from the job to-do pop-ups
  for (const field of ['installDone', 'templateDone']) {
    if (body[field] === undefined) continue
    if (typeof body[field] !== 'boolean') return { error: `${field} must be true or false` }
    value[field] = body[field]
  }

  for (const field of ['cabinetInstallDate', 'cabinetInstallConfirmedFor', 'templateDate', 'installDate']) {
    if (body[field] === undefined) continue
    if (body[field] === null || body[field] === '') {
      value[field] = null
      continue
    }
    if (!isISODateString(body[field])) return { error: `${field} must be a date as YYYY-MM-DD` }
    value[field] = body[field]
  }

  if (body.fabricatorId !== undefined) {
    if (body.fabricatorId === null || body.fabricatorId === '') {
      value.fabricatorId = null
    } else {
      const id = parseId(body.fabricatorId)
      if (!id) return { error: 'fabricatorId must be a fabricator id' }
      value.fabricatorId = id
    }
  }

  // Material and quote are fixed at conversion. Values are type-checked here; jobWorkflow rejects any change.
  for (const field of ['selectedMaterial', 'materialThickness', 'materialFinish']) {
    if (body[field] === undefined) continue
    if (typeof body[field] !== 'string' || body[field].length > TEXT_LIMITS[field]) {
      return { error: `${field} must be text` }
    }
    value[field] = body[field]
  }
  if (body.quoteValue !== undefined) {
    if (typeof body.quoteValue !== 'number' || !Number.isFinite(body.quoteValue)) return { error: 'quoteValue must be a number' }
    value.quoteValue = body.quoteValue
  }
  if (body.quantity !== undefined) {
    if (!Number.isInteger(body.quantity) || body.quantity < 1 || body.quantity > MAX_QUANTITY) return { error: 'quantity must be a whole number' }
    value.quantity = body.quantity
  }

  // Payment is recorded in full: amount, date and method together, or not at all
  const paymentFields = ['paymentAmount', 'paymentDate', 'paymentMethod'].filter((f) => body[f] !== undefined)
  if (paymentFields.length > 0) {
    const payment = validatePayment(body)
    if (payment.error) return { error: payment.error }
    Object.assign(value, payment.value)
  }

  return { value }
}

// Full payment: amount above 0, date as YYYY-MM-DD, and how it was paid
function validatePayment(body) {
  const paymentAmount = Number(body.paymentAmount)
  if (!Number.isFinite(paymentAmount) || paymentAmount <= 0 || paymentAmount > MAX_PAYMENT) {
    return { error: `paymentAmount must be a number above 0 and up to ${MAX_PAYMENT}` }
  }
  if (!isISODateString(body.paymentDate)) return { error: 'paymentDate must be a date as YYYY-MM-DD' }
  if (!PAYMENT_METHODS.includes(body.paymentMethod)) return { error: `paymentMethod must be one of: ${PAYMENT_METHODS.join(', ')}` }
  return { value: { paymentAmount, paymentDate: body.paymentDate, paymentMethod: body.paymentMethod } }
}

// Convert pop-up: payment, and cabinet install date
function validateConvert(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Request body must be an object' }
  const payment = validatePayment(body)
  if (payment.error) return payment
  if (!isISODateString(body.cabinetInstallDate)) return { error: 'cabinetInstallDate must be a date as YYYY-MM-DD' }
  return { value: { ...payment.value, cabinetInstallDate: body.cabinetInstallDate } }
}

const isISODateString = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) && !Number.isNaN(Date.parse(value))

// Activity notes: text, not blank, capped in length. Returns { value } or { error }.
function validateActivityMessage(message) {
  if (typeof message !== 'string' || !message.trim()) return { error: 'message is required' }
  const text = message.trim()
  if (text.length > MAX_ACTIVITY_LENGTH) return { error: `message must be ${MAX_ACTIVITY_LENGTH} characters or fewer` }
  return { value: text }
}

// Route ids are positive whole numbers. Returns the number, or null for anything else.
const parseId = (raw) => (/^[1-9]\d{0,9}$/.test(String(raw)) ? Number(raw) : null)

module.exports = {
  LEAD_STATUSES, LEAD_SOURCES, JOB_STATUSES, PAYMENT_METHODS, validateLead, validateJobUpdate, validateConvert,
  validateActivityMessage, parseId
}
