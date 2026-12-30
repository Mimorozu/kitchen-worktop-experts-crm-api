// Shapes jobs for the CRM, shared by the job and lead-conversion routes:
// references and PO numbers with leading zeros, and the material name the CRM shows.
const { formatJobReference, formatPurchaseOrderNumber } = require('./jobWorkflow')

const presentPurchaseOrder = (po) => ({ ...po, number: formatPurchaseOrderNumber(po.number) })

const presentJob = (job) => ({
  ...job,
  reference: formatJobReference(job.reference),
  materialName: job.selectedMaterial,
  purchaseOrders: (job.purchaseOrders || []).map(presentPurchaseOrder)
})

module.exports = { presentJob, presentPurchaseOrder }
