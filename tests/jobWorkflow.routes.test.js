// Lead conversion, job workflow, fabricators and purchase orders through the real routes, against an in-memory fake of Prisma.
// Does not touch any database or send email (the mailer prints to the console when no Resend key is set).
const { createRequire } = require('module')

const API = require('path').resolve(__dirname, '..')
const req = createRequire(API + '/x.js')
process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long'
process.env.API_KEY = 'website-key-for-tests-only-0123456789'

const express = req('express')

const users = [{ id: 7, email: 'staff-a@example.com', tokenVersion: 0 }]
const leads = []
const jobs = []
const fabricators = []
const purchaseOrders = []

// Sorts by one field, descending or ascending, the way the routes ask
const sortBy = (rows, orderBy) => {
  if (!orderBy) return rows
  const [field, dir] = Object.entries(orderBy)[0]
  return [...rows].sort((a, b) => (a[field] > b[field] ? 1 : a[field] < b[field] ? -1 : 0) * (dir === 'desc' ? -1 : 1))
}
const withRelations = (row, include) => {
  if (!row) return null
  const out = { ...row }
  if (include?.purchaseOrders) out.purchaseOrders = purchaseOrders.filter((p) => p.jobId === row.id)
  if (include?.fabricator) out.fabricator = fabricators.find((f) => f.id === row.fabricatorId) ?? null
  return out
}

const fakePrisma = {
  user: { findUnique: async ({ where }) => users.find((u) => u.id === where.id) ?? null },
  lead: {
    create: async ({ data }) => {
      const lead = { id: leads.length + 1, status: 'New', quoteValue: null, quoteLockedAt: null, ...data }
      leads.push(lead)
      return lead
    },
    findUnique: async ({ where }) => leads.find((l) => l.id === where.id) ?? null,
    update: async ({ where, data }) => {
      const lead = leads.find((l) => l.id === where.id)
      if (!lead) throw Object.assign(new Error('not found'), { code: 'P2025' })
      Object.assign(lead, data)
      return lead
    },
    // Same as the database: a lead with a job cannot be removed (foreign key)
    delete: async ({ where }) => {
      if (jobs.some((j) => j.leadId === where.id)) throw Object.assign(new Error('foreign key'), { code: 'P2003' })
      const index = leads.findIndex((l) => l.id === where.id)
      if (index === -1) throw Object.assign(new Error('not found'), { code: 'P2025' })
      return leads.splice(index, 1)[0]
    }
  },
  job: {
    create: async ({ data, include }) => {
      if (jobs.some((j) => j.leadId === data.leadId || j.reference === data.reference)) {
        throw Object.assign(new Error('unique'), { code: 'P2002' })
      }
      const job = { id: jobs.length + 1, status: 'Booked', invoiceNumber: null, invoicedAt: null, installCompletedSentFor: null, cabinetInstallConfirmedFor: null, fabricatorId: null, ...data }
      jobs.push(job)
      return withRelations(job, include)
    },
    findMany: async ({ include, orderBy }) => sortBy(jobs, orderBy).map((j) => withRelations(j, include)),
    findUnique: async ({ where, include }) => withRelations(jobs.find((j) => j.id === where.id) ?? null, include),
    findFirst: async ({ where, orderBy }) => {
      let rows = jobs
      if (where?.invoiceNumber?.not === null) rows = rows.filter((j) => j.invoiceNumber !== null)
      return sortBy(rows, orderBy)[0] ?? null
    },
    update: async ({ where, data, include }) => {
      const job = jobs.find((j) => j.id === where.id)
      if (!job) throw Object.assign(new Error('not found'), { code: 'P2025' })
      if (data.invoiceNumber && jobs.some((j) => j !== job && j.invoiceNumber === data.invoiceNumber)) {
        throw Object.assign(new Error('unique'), { code: 'P2002' })
      }
      Object.assign(job, data)
      return withRelations(job, include)
    }
  },
  fabricator: {
    create: async ({ data }) => {
      const fabricator = { id: fabricators.length + 1, ...data }
      fabricators.push(fabricator)
      return fabricator
    },
    findUnique: async ({ where }) => fabricators.find((f) => f.id === where.id) ?? null,
    findMany: async () => [...fabricators]
  },
  purchaseOrder: {
    create: async ({ data }) => {
      const po = { id: purchaseOrders.length + 1, createdAt: new Date(), ...data }
      purchaseOrders.push(po)
      return po
    },
    findFirst: async ({ orderBy }) => sortBy(purchaseOrders, orderBy)[0] ?? null
  },
  // Route writes are passed as already-started operations; run them together
  $transaction: async (operations) => Promise.all(operations)
}
const prismaPath = req.resolve('./src/prisma.js')
require.cache[prismaPath] = { id: prismaPath, filename: prismaPath, loaded: true, exports: fakePrisma }

const origLog = console.log
console.log = (...a) => { if (!String(a[0]).startsWith('[auth]') && !String(a[0]).startsWith('[mail]')) origLog(...a) }
console.error = () => {}

const { signSession } = req('./src/authUtils.js')
const leadsRouter = req('./src/routes/leads.js')
const jobsRouter = req('./src/routes/jobs.js')
const fabricatorsRouter = req('./src/routes/fabricators.js')

const app = express()
app.use(express.json())
app.use('/api/leads', leadsRouter)
app.use('/api/jobs', jobsRouter)
app.use('/api/fabricators', fabricatorsRouter)

let pass = 0
let fail = 0
const check = (name, cond, extra = '') => {
  if (cond) { pass++; origLog('PASS', name) } else { fail++; origLog('FAIL', name, extra) }
}

const ready = {
  name: 'Morgan Doyle', email: 'morgan@example.com', phone: '07700 601289', postcode: 'B2 8AB',
  addressLine1: '15 Riverside Court', size: 'Medium', material: 'Arctic'
}

const server = app.listen(0, async () => {
  const origin = `http://127.0.0.1:${server.address().port}/api`
  const token = signSession(users[0])
  const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  const call = (method, path, body) => fetch(`${origin}${path}`, { method, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) })

  try {
    // A lead, quoted and fully specified, then converted
    const lead = await (await fetch(`${origin}/leads`, { method: 'POST', headers: auth, body: JSON.stringify(ready) })).json()
    let r = await call('PUT', `/leads/${lead.id}`, { status: 'Quoted', quoteValue: 1924.8, materialThickness: '20 mm', materialFinish: 'Polished', quantity: 1 })
    check('quote the lead with its material', r.status === 200, await r.clone().text())

    r = await call('PUT', `/leads/${lead.id}`, { status: 'Converted' })
    check('a plain save cannot set Converted', r.status === 400)

    r = await call('POST', `/leads/${lead.id}/convert`, { paymentAmount: 1924.8, paymentDate: '2026-12-30', paymentMethod: 'Card' })
    check('convert needs the cabinet install date', r.status === 400)

    r = await call('POST', `/leads/${lead.id}/convert`, { paymentAmount: 1924.8, paymentDate: '2026-12-30', paymentMethod: 'Card', cabinetInstallDate: '2027-01-10' })
    const job = await r.json()
    check('convert creates a job with reference 000185', r.status === 201 && job.reference === '000185', JSON.stringify(job))
    check('the job takes the lead details', job.name === 'Morgan Doyle' && job.materialName === 'Arctic' && job.quoteValue === 1924.8, JSON.stringify(job))
    check('the lead is now Converted', leads[0].status === 'Converted')

    r = await call('POST', `/leads/${lead.id}/convert`, { paymentAmount: 1924.8, paymentDate: '2026-12-30', paymentMethod: 'Card', cabinetInstallDate: '2027-01-10' })
    check('a converted lead cannot convert again', r.status === 400)

    r = await call('PUT', `/leads/${lead.id}`, { status: 'Lost', lostReason: 'changed mind' })
    check('a converted lead cannot be lost', r.status === 400)

    r = await call('PUT', `/jobs/${job.id}`, { quantity: 2 })
    check('locked material cannot change on the job', r.status === 400)

    r = await call('PUT', `/jobs/${job.id}`, { status: 'Invoiced' })
    check('a booked job cannot skip to Invoiced', r.status === 400)

    r = await call('PUT', `/jobs/${job.id}`, { status: 'Templated' })
    check('mark the job templated', r.status === 200)

    r = await call('PUT', `/jobs/${job.id}`, { status: 'Invoiced' })
    const invoiced = await r.json()
    check('invoicing gives KWEI-0185', r.status === 200 && invoiced.invoiceNumber === 'KWEI-0185', JSON.stringify(invoiced))

    // Fabricators and assignment
    r = await call('POST', '/fabricators', { name: '', email: 'bad' })
    check('fabricator with no name is refused', r.status === 400)
    const fab = await (await call('POST', '/fabricators', { name: 'test fabz ltd', contact: 'Ethan Test', email: 'fab@example.com', phone: '07389185503' })).json()
    check('fabricator is created', fab.id && fab.name === 'test fabz ltd', JSON.stringify(fab))

    r = await call('PUT', `/jobs/${job.id}`, { fabricatorId: 999 })
    check('unknown fabricator is refused', r.status === 400)

    // Install confirmed for today: the fabricator is emailed once
    r = await call('PUT', `/jobs/${job.id}`, { fabricatorId: fab.id })
    check('assign the fabricator', r.status === 200)
    r = await call('PUT', `/jobs/${job.id}`, { cabinetInstallConfirmedFor: '2027-01-10' })
    const confirmed = await r.json()
    check('confirming sets the sent date for the email', r.status === 200 && confirmed.installCompletedSentFor === '2027-01-10', JSON.stringify(confirmed))

    // Purchase orders count up from PO000062
    const po1 = await (await call('POST', `/jobs/${job.id}/purchase-orders`, { subcontractor: 'Acme Fitting' })).json()
    const po2 = await (await call('POST', `/jobs/${job.id}/purchase-orders`, { subcontractor: 'Second Fitting' })).json()
    check('first purchase order is PO000062', po1.number === 'PO000062', JSON.stringify(po1))
    check('next purchase order is PO000063', po2.number === 'PO000063', JSON.stringify(po2))
    r = await call('POST', `/jobs/${job.id}/purchase-orders`, { subcontractor: '' })
    check('purchase order needs a subcontractor', r.status === 400)

    const list = await (await call('GET', '/jobs')).json()
    check('job list shows the job with its purchase orders', list.length === 1 && list[0].purchaseOrders.length === 2, JSON.stringify(list))

    // A converted lead cannot be deleted while its job exists
    r = await call('DELETE', `/leads/${lead.id}`)
    check('a converted lead cannot be deleted', r.status === 409, `status ${r.status}`)
  } catch (error) {
    fail++
    origLog('FAIL unexpected error', error.message)
  } finally {
    origLog(`\n${pass} passed, ${fail} failed`)
    server.closeAllConnections()
    server.close(() => { process.exitCode = fail ? 1 : 0 })
  }
})
