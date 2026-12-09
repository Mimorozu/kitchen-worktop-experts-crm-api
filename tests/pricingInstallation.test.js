// Installation charge in pricing settings (src/pricingSettings.js).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { DEFAULT_PRICING, validatePricing } = require('../src/pricingSettings')

test('default installation charge is 0 until set', () => {
  assert.equal(DEFAULT_PRICING.installation, 0)
})

test('settings saved before installation existed are accepted, with installation 0', () => {
  const { installation, ...older } = DEFAULT_PRICING
  const result = validatePricing(older)
  assert.equal(result.error, undefined)
  assert.equal(result.value.installation, 0)
})

test('a set installation charge is kept', () => {
  const result = validatePricing({ ...DEFAULT_PRICING, installation: 350 })
  assert.equal(result.value.installation, 350)
})

test('a negative installation charge is rejected', () => {
  const result = validatePricing({ ...DEFAULT_PRICING, installation: -10 })
  assert.equal(result.error, 'Installation must be a number of 0 or more')
})
