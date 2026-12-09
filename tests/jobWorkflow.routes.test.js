// Job workflow through the real PUT route, against an in-memory fake of Prisma. Does not touch any database.
const { createRequire } = require('module')

const API = require('path').resolve(__dirname, '..')
const req = createRequire(API + '/x.js')
process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long'
process.env.API_KEY = 'website-key-for-tests-only-0123456789'

const express = req('express')

const users = [{ id: 7, email: 'staff-a@example.com', tokenVersion: 0 }]
const leads = []

const fakePrisma = {
  user: { findUnique: async ({ where }) => users.find((u) => u.id === where.id) ?? null },
  lead: {
    create: async ({ data }) => {
      const lead = { id: leads.length + 1, status: 'New', orderPlaced: false, slabReceived: false, templateDone: false, cuttingDone: false, invoiceNumber: null, ...data }
      leads.push(lead)
      return lead
    },
    findUnique: async ({ where }) => leads.find((l) => l.id === where.id) ?? null,
    // Highest invoice number issued so far (the route only asks for this)
    findFirst: async () => {
      const issued = leads.filter((l) => l.invoiceNumber !== null).sort((a, b) => b.invoiceNumber.localeCompare(a.invoiceNumber))
      return issued[0] ?? null
    },
    update: async ({ where, data }) => {
      const lead = leads.find((l) => l.id === where.id)
      if (!lead) throw Object.assign(new Error('not found'), { code: 'P2025' })
      if (data.invoiceNumber && leads.some((l) => l !== lead && l.invoiceNumber === data.invoiceNumber)) {
        throw Object.assign(new Error('unique'), { code: 'P2002' })
      }
      Object.assign(lead, data)
      return lead
    }
  }
}
const prismaPath = req.resolve('./src/prisma.js')
require.cache[prismaPath] = { id: prismaPath, filename: prismaPath, loaded: true, exports: fakePrisma }

const origLog = console.log
console.log = (...a) => { if (!String(a[0]).startsWith('[auth]')) origLog(...a) }
console.error = () => {}

const { signSession } = req('./src/authUtils.js')
const leadsRouter = req('./src/routes/leads.js')

const app = express()
app.use(express.json())
app.use('/api/leads', leadsRouter)

let pass = 0
let fail = 0
const check = (name, cond, extra = '') => {
  if (cond) { pass++; origLog('PASS', name) } else { fail++; origLog('FAIL', name, extra) }
}

const server = app.listen(0, async () => {
  const base = `http://127.0.0.1:${server.address().port}/api/leads`
  const token = signSession(users[0])
  const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
  const put = (id, body) => fetch(`${base}/${id}`, { method: 'PUT', headers: auth, body: JSON.stringify(body) })

  try {
    const created = await fetch(base, { method: 'POST', headers: auth, body: JSON.stringify({ name: 'A', email: 'a@example.com', postcode: 'SW1A 1AA', size: 'Medium', material: 'Quartz' }) })
    const lead = await created.json()

    let r = await put(lead.id, { status: 'Quoted', quoteValue: 2164.8 })
    check('quote the lead', r.status === 200, await r.clone().text())

    r = await put(lead.id, { status: 'Booked' })
    check('cannot book without payment', r.status === 400)

    r = await put(lead.id, { paidAt: '2026-12-01', installDate: '2027-01-10' })
    check('record full payment and install date', r.status === 200)

    r = await put(lead.id, { status: 'Booked' })
    const booked = await r.json()
    check('book the job', r.status === 200 && booked.status === 'Booked', JSON.stringify(booked))
    check('quote is locked on booking', Boolean(booked.quoteLockedAt))

    r = await put(lead.id, { quoteValue: 3000 })
    check('locked quote cannot change', r.status === 400)

    r = await put(lead.id, { orderPlaced: true, slabReceived: true })
    check('checklist ticks save on a booked job', r.status === 200)

    r = await put(lead.id, { status: 'Fitted' })
    check('mark fitted', r.status === 200)

    r = await put(lead.id, { status: 'Invoiced' })
    const invoiced = await r.json()
    check('invoice gets KWEI-0185', r.status === 200 && invoiced.invoiceNumber === 'KWEI-0185', JSON.stringify(invoiced))

    // Second job gets the next number
    const second = await (await fetch(base, { method: 'POST', headers: auth, body: JSON.stringify({ name: 'B', email: 'b@example.com', postcode: 'M1 4WP', size: 'Large', material: 'Granite' }) })).json()
    await put(second.id, { status: 'Quoted', quoteValue: 1000, paidAt: '2026-12-02', installDate: '2027-02-01' })
    await put(second.id, { status: 'Booked' })
    await put(second.id, { status: 'Fitted' })
    r = await put(second.id, { status: 'Invoiced' })
    const invoiced2 = await r.json()
    check('next invoice is KWEI-0186', invoiced2.invoiceNumber === 'KWEI-0186', JSON.stringify(invoiced2))

    r = await put(lead.id, { status: 'Lost', lostReason: 'changed mind' })
    check('invoiced job cannot be lost', r.status === 400)
  } catch (error) {
    fail++
    origLog('FAIL unexpected error', error.message)
  } finally {
    origLog(`\n${pass} passed, ${fail} failed`)
    server.closeAllConnections()
    server.close(() => { process.exitCode = fail ? 1 : 0 })
  }
})
