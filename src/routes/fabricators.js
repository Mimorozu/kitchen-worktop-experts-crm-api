const { Router } = require('express')
const prisma = require('../prisma')
const auth = require('../middleware/auth')
const { parseId } = require('../validation')
const { checkFabricator } = require('../jobWorkflow')

const router = Router()

// Trims text fields and keeps only the fabricator columns, so nothing else can be written
const fabricatorData = (body) => {
  const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  return { name: text(body.name), contact: text(body.contact), email: text(body.email), phone: text(body.phone) }
}

// GET all fabricators — JWT protected
router.get('/', auth, async (req, res) => {
  try {
    const fabricators = await prisma.fabricator.findMany({ orderBy: { name: 'asc' } })
    res.json(fabricators)
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch fabricators' })
  }
})

// POST a new fabricator — JWT protected
router.post('/', auth, async (req, res) => {
  try {
    const error = checkFabricator(req.body)
    if (error) return res.status(400).json({ error })
    const fabricator = await prisma.fabricator.create({ data: fabricatorData(req.body) })
    res.status(201).json(fabricator)
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to create fabricator' })
  }
})

// PUT — JWT protected. Replaces the details of one fabricator.
router.put('/:id', auth, async (req, res) => {
  try {
    const id = parseId(req.params.id)
    if (!id) return res.status(404).json({ error: 'Fabricator not found' })
    const error = checkFabricator(req.body)
    if (error) return res.status(400).json({ error })
    const fabricator = await prisma.fabricator.update({ where: { id }, data: fabricatorData(req.body) })
    res.json(fabricator)
  } catch (error) {
    console.error(error)
    if (error.code === 'P2025') return res.status(404).json({ error: 'Fabricator not found' })
    res.status(500).json({ error: 'Failed to update fabricator' })
  }
})

module.exports = router
