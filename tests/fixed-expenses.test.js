import test from 'node:test'
import assert from 'node:assert/strict'

import {
  FREQUENCIES,
  computeExpenseShares,
  computeFinancePlan,
  computeIncomeRatios,
  getSplitPercentages,
  groupExpensesByAccount,
  roundUpTo,
  toMonthlyAmount,
} from '../src/lib/fixedExpenses.js'

const BIJAN = { id: 'user-bijan', name: 'Bijan' }
const ESTHER = { id: 'user-esther', name: 'Esther' }
const USERS = [BIJAN, ESTHER]

const PROFILES = [
  { user_id: BIJAN.id, net_monthly_income: 3000 },
  { user_id: ESTHER.id, net_monthly_income: 2000 },
]

function expense(overrides) {
  return {
    id: overrides.name,
    amount: 0,
    frequency: 'month',
    owner_type: 'shared',
    owner_user_id: null,
    paid_from: 'joint',
    paid_by_user_id: null,
    split_mode: 'salary',
    custom_split: {},
    is_active: true,
    ...overrides,
  }
}

// De zes posten uit het plan; dit is de referentie-testcase.
const EXAMPLE_EXPENSES = [
  expense({ name: 'Huur', amount: 1500, frequency: 'month' }),
  expense({ name: 'Zorgverzekering Bijan', amount: 150, owner_type: 'person', owner_user_id: BIJAN.id }),
  expense({ name: 'Zorgverzekering Esther', amount: 140, owner_type: 'person', owner_user_id: ESTHER.id }),
  expense({ name: 'Autoverzekering', amount: 600, frequency: 'year', split_mode: 'equal' }),
  expense({ name: 'Sportschool', amount: 30, owner_type: 'person', owner_user_id: ESTHER.id, paid_from: 'person', paid_by_user_id: ESTHER.id }),
  expense({ name: 'Netflix', amount: 15, paid_from: 'person', paid_by_user_id: BIJAN.id }),
]

test('frequenties worden naar een maandbedrag omgerekend', () => {
  assert.equal(toMonthlyAmount({ amount: 100, frequency: 'month' }), 100)
  assert.equal(toMonthlyAmount({ amount: 600, frequency: 'year' }), 50)
  assert.equal(toMonthlyAmount({ amount: 300, frequency: 'quarter' }), 100)
  assert.equal(toMonthlyAmount({ amount: 300, frequency: 'half_year' }), 50)
  assert.equal(toMonthlyAmount({ amount: 25, frequency: 'week' }), 108.33)
  // Onbekende frequentie valt terug op per maand.
  assert.equal(toMonthlyAmount({ amount: 40, frequency: 'zomaar' }), 40)
})

test('alle frequenties uit FREQUENCIES hebben een positieve factor', () => {
  assert.equal(FREQUENCIES.length, 5)
  for (const frequency of FREQUENCIES) {
    assert.ok(frequency.perMonth > 0, `${frequency.key} moet een positieve factor hebben`)
  }
})

test('salaris-ratio volgt netto inkomen en valt terug op gelijk bij 0', () => {
  const ratios = computeIncomeRatios(USERS, PROFILES)
  assert.equal(ratios[BIJAN.id], 0.6)
  assert.equal(ratios[ESTHER.id], 0.4)

  const empty = computeIncomeRatios(USERS, [])
  assert.equal(empty[BIJAN.id], 0.5)
  assert.equal(empty[ESTHER.id], 0.5)

  const zeroes = computeIncomeRatios(USERS, [
    { user_id: BIJAN.id, net_monthly_income: 0 },
    { user_id: ESTHER.id, net_monthly_income: 0 },
  ])
  assert.equal(zeroes[ESTHER.id], 0.5)
})

test('de drie verdeelmodi verdelen een gezamenlijke post correct', () => {
  const ratios = computeIncomeRatios(USERS, PROFILES)

  const salary = computeExpenseShares(expense({ name: 'a', amount: 1000 }), USERS, ratios)
  assert.deepEqual(salary, { [BIJAN.id]: 600, [ESTHER.id]: 400 })

  const equal = computeExpenseShares(expense({ name: 'b', amount: 1000, split_mode: 'equal' }), USERS, ratios)
  assert.deepEqual(equal, { [BIJAN.id]: 500, [ESTHER.id]: 500 })

  const custom = computeExpenseShares(
    expense({ name: 'c', amount: 1000, split_mode: 'custom', custom_split: { [BIJAN.id]: 70, [ESTHER.id]: 30 } }),
    USERS,
    ratios,
  )
  assert.deepEqual(custom, { [BIJAN.id]: 700, [ESTHER.id]: 300 })

  // Custom percentages die niet op 100 uitkomen worden genormaliseerd.
  const normalized = computeExpenseShares(
    expense({ name: 'd', amount: 900, split_mode: 'custom', custom_split: { [BIJAN.id]: 2, [ESTHER.id]: 1 } }),
    USERS,
    ratios,
  )
  assert.deepEqual(normalized, { [BIJAN.id]: 600, [ESTHER.id]: 300 })

  // Lege custom verdeling valt terug op gelijk verdelen.
  const emptyCustom = computeExpenseShares(
    expense({ name: 'e', amount: 100, split_mode: 'custom', custom_split: {} }),
    USERS,
    ratios,
  )
  assert.deepEqual(emptyCustom, { [BIJAN.id]: 50, [ESTHER.id]: 50 })
})

test('een persoonlijke post gaat volledig naar de eigenaar', () => {
  const ratios = computeIncomeRatios(USERS, PROFILES)
  const shares = computeExpenseShares(
    expense({ name: 'f', amount: 150, owner_type: 'person', owner_user_id: BIJAN.id }),
    USERS,
    ratios,
  )
  assert.deepEqual(shares, { [BIJAN.id]: 150, [ESTHER.id]: 0 })

  const percentages = getSplitPercentages(
    expense({ name: 'g', owner_type: 'person', owner_user_id: ESTHER.id }),
    USERS,
    ratios,
  )
  assert.deepEqual(percentages, { [BIJAN.id]: 0, [ESTHER.id]: 100 })
})

test('afronding naar boven per stap', () => {
  assert.equal(roundUpTo(1074.32, 'none'), 1074.32)
  assert.equal(roundUpTo(1074.32, 'euro'), 1075)
  assert.equal(roundUpTo(1074.32, 'five'), 1075)
  assert.equal(roundUpTo(1076.01, 'five'), 1080)
  assert.equal(roundUpTo(1074.32, 'ten'), 1080)
  assert.equal(roundUpTo(1080, 'ten'), 1080)
})

test('uitgewerkt voorbeeld: inleg, verrekening en wat er overblijft', () => {
  const plan = computeFinancePlan({
    users: USERS,
    profiles: PROFILES,
    expenses: EXAMPLE_EXPENSES,
    settings: { joint_buffer: 0, rounding: 'none' },
  })

  const bijan = plan.perUser[BIJAN.id]
  const esther = plan.perUser[ESTHER.id]

  assert.equal(bijan.jointDeposit, 1075)
  assert.equal(esther.jointDeposit, 765)
  // De som van beide inleggen dekt exact wat er van de gezamenlijke rekening af gaat.
  assert.equal(plan.totals.joint, 1840)
  assert.equal(plan.totals.jointDeposits, 1840)

  assert.equal(plan.settlement.fromUserId, ESTHER.id)
  assert.equal(plan.settlement.toUserId, BIJAN.id)
  assert.equal(plan.settlement.amount, 6)

  assert.equal(bijan.spending, 1084)
  assert.equal(esther.spending, 801)
  assert.equal(bijan.remaining, 1916)
  assert.equal(esther.remaining, 1199)

  // Uitgaven per persoon zijn gelijk aan de aan die persoon toegerekende kosten.
  assert.equal(bijan.spending, bijan.attributedTotal)
  assert.equal(esther.spending, esther.attributedTotal)

  // Totalen: 1500 + 150 + 140 + 50 + 30 + 15
  assert.equal(plan.totals.monthly, 1885)
  assert.equal(plan.totals.personal, 45)
  assert.equal(plan.activeCount, 6)
})

test('buffer wordt naar salaris-ratio verdeeld en afronding wordt toegepast', () => {
  const plan = computeFinancePlan({
    users: USERS,
    profiles: PROFILES,
    expenses: [expense({ name: 'Huur', amount: 1000 })],
    settings: { joint_buffer: 200, rounding: 'ten' },
  })

  assert.equal(plan.perUser[BIJAN.id].bufferShare, 120)
  assert.equal(plan.perUser[ESTHER.id].bufferShare, 80)
  assert.equal(plan.perUser[BIJAN.id].jointDeposit, 720)
  assert.equal(plan.perUser[ESTHER.id].jointDeposit, 480)
  assert.equal(plan.perUser[BIJAN.id].jointDepositRounded, 720)
  assert.equal(plan.totals.joint, 1200)
})

test('inactieve posten tellen niet mee', () => {
  const plan = computeFinancePlan({
    users: USERS,
    profiles: PROFILES,
    expenses: [
      expense({ name: 'Huur', amount: 1000 }),
      expense({ name: 'Oude sportschool', amount: 500, is_active: false }),
    ],
    settings: {},
  })

  assert.equal(plan.totals.monthly, 1000)
  assert.equal(plan.activeCount, 1)
  assert.equal(plan.perUser[BIJAN.id].jointDeposit, 600)
})

test('geen verrekening als alles van de gezamenlijke rekening komt', () => {
  const plan = computeFinancePlan({
    users: USERS,
    profiles: PROFILES,
    expenses: [expense({ name: 'Huur', amount: 1000 })],
    settings: {},
  })

  assert.equal(plan.settlement, null)
  assert.equal(plan.perUser[BIJAN.id].settlement, 0)
})

test('een privé betaalde eigen post levert geen verrekening op', () => {
  const plan = computeFinancePlan({
    users: USERS,
    profiles: PROFILES,
    expenses: [
      expense({ name: 'Sportschool', amount: 30, owner_type: 'person', owner_user_id: ESTHER.id, paid_from: 'person', paid_by_user_id: ESTHER.id }),
    ],
    settings: {},
  })

  assert.equal(plan.settlement, null)
  assert.equal(plan.perUser[ESTHER.id].jointDeposit, 0)
  assert.equal(plan.perUser[ESTHER.id].ownPaidTotal, 30)
  assert.equal(plan.perUser[ESTHER.id].spending, 30)
  assert.equal(plan.perUser[BIJAN.id].spending, 0)
})

test('groepering per rekening met maandtotalen', () => {
  const groups = groupExpensesByAccount(EXAMPLE_EXPENSES, USERS)

  const joint = groups.find(g => g.key === 'joint')
  assert.equal(joint.expenses.length, 4)
  assert.equal(joint.monthlyTotal, 1840)

  const bijanGroup = groups.find(g => g.key === `person:${BIJAN.id}`)
  assert.equal(bijanGroup.label, 'Bijan privé')
  assert.equal(bijanGroup.monthlyTotal, 15)

  const estherGroup = groups.find(g => g.key === `person:${ESTHER.id}`)
  assert.equal(estherGroup.monthlyTotal, 30)
})

test('plan zonder data crasht niet', () => {
  const plan = computeFinancePlan()
  assert.deepEqual(plan.perUser, {})
  assert.equal(plan.totals.monthly, 0)
  assert.equal(plan.settlement, null)
})
