const { Router } = require('express')
const prisma = require('../prisma')
const auth = require('../middleware/auth')
const { sendMail } = require('../mailer')
const { validateJobUpdate, parseId } = require('../validation')
const workflow = require('../jobWorkflow')
const { presentJob, presentPurchaseOrder } = require('../jobPresenter')

const router = Router()

const JOB_INCLUDE = { purchaseOrders: { orderBy: { createdAt: 'asc' } }, fabricator: true }

// Fields the workflow locks after conversion: they are checked, never written again
const LOCKED_FIELDS = [...workflow.MATERIAL_FIELDS, 'quoteValue']

// GET all jobs — JWT protected
router.get('/', auth, async (req, res) => {
  try {
    const jobs = await prisma.job.findMany({ include: JOB_INCLUDE, orderBy: { reference: 'asc' } })
    res.json(jobs.map(presentJob))
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch jobs' })
  }
})

// GET one job — JWT protected
router.get('/:id', auth, async (req, res) => {
  try {
    const id = parseId(req.params.id)
    if (!id) return res.status(404).json({ error: 'Job not found' })
    const job = await prisma.job.findUnique({ where: { id }, include: JOB_INCLUDE })
    if (!job) return res.status(404).json({ error: 'Job not found' })
    res.json(presentJob(job))
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch job' })
  }
})

// PUT — JWT protected. Changes status, dates, fabricator and install confirmation.
router.put('/:id', auth, async (req, res) => {
  try {
    const id = parseId(req.params.id)
    if (!id) return res.status(404).json({ error: 'Job not found' })

    const existing = await prisma.job.findUnique({ where: { id } })
    if (!existing) return res.status(404).json({ error: 'Job not found' })

    const checked = validateJobUpdate(req.body)
    if (checked.error) return res.status(400).json({ error: checked.error })

    // Marking the template done moves a booked job to Templated
    if (checked.value.templateDone === true && existing.status === 'Booked' && checked.value.status === undefined) {
      checked.value.status = 'Templated'
    }

    const check = workflow.checkJobUpdate(existing, checked.value)
    if (check.error) return res.status(400).json({ error: check.error })

    const fabricatorId = checked.value.fabricatorId
    if (fabricatorId && !(await prisma.fabricator.findUnique({ where: { id: fabricatorId } }))) {
      return res.status(400).json({ error: 'Choose a fabricator from the list' })
    }

    // Locked fields were checked above and are never written
    const data = { ...checked.value }
    for (const field of LOCKED_FIELDS) delete data[field]
    // A recorded payment also marks the job paid, which lets it be invoiced
    if (check.paymentChanged) data.paidAt = new Date(`${data.paymentDate}T00:00:00Z`)
    if (check.invoiceIssued) {
      data.invoiceNumber = await workflow.nextInvoiceNumber(prisma)
      data.invoicedAt = new Date()
    }

    let job = await prisma.job.update({ where: { id }, data, include: JOB_INCLUDE })

    // Install confirmed for the job's current date: tell the fabricator, once per date
    const confirmedToday = data.cabinetInstallConfirmedFor && data.cabinetInstallConfirmedFor === job.cabinetInstallDate
    if (confirmedToday && job.fabricator && job.installCompletedSentFor !== job.cabinetInstallDate) {
      const email = workflow.buildInstallCompletedEmail(job, job.fabricator)
      if (email) {
        try {
          await sendMail(email)
          job = await prisma.job.update({
            where: { id },
            data: { installCompletedSentFor: job.cabinetInstallDate },
            include: JOB_INCLUDE
          })
        } catch (error) {
          // The job is saved either way; the failure is logged so it can be followed up
          console.error(`[mail] install completed email failed for job ${job.reference}: ${error.message}`)
        }
      }
    }

    res.json(presentJob(job))
  } catch (error) {
    console.error(error)
    if (error.code === 'P2025') return res.status(404).json({ error: 'Job not found' })
    res.status(500).json({ error: 'Failed to update job' })
  }
})

// POST a purchase order for a job — JWT protected
router.post('/:id/purchase-orders', auth, async (req, res) => {
  try {
    const id = parseId(req.params.id)
    if (!id) return res.status(404).json({ error: 'Job not found' })
    if (!(await prisma.job.findUnique({ where: { id } }))) return res.status(404).json({ error: 'Job not found' })

    const error = workflow.checkPurchaseOrder(req.body)
    if (error) return res.status(400).json({ error })

    const number = await workflow.nextPurchaseOrderNumber(prisma)
    const po = await prisma.purchaseOrder.create({
      data: { number, subcontractor: req.body.subcontractor.trim(), jobId: id }
    })
    res.status(201).json(presentPurchaseOrder(po))
  } catch (error) {
    console.error(error)
    // Two purchase orders got the same number at once
    if (error.code === 'P2002') return res.status(409).json({ error: 'Purchase order number was taken, try again' })
    res.status(500).json({ error: 'Failed to create purchase order' })
  }
})

module.exports = router
