// Rekenmodel voor vaste lasten. Pure functies, geen React en geen supabase,
// zodat dit los te testen is met `npm test` (tests/fixed-expenses.test.js).

export const FREQUENCIES = [
  { key: 'week', label: 'Per week', shortLabel: 'week', perMonth: 52 / 12 },
  { key: 'month', label: 'Per maand', shortLabel: 'maand', perMonth: 1 },
  { key: 'quarter', label: 'Per kwartaal', shortLabel: 'kwartaal', perMonth: 1 / 3 },
  { key: 'half_year', label: 'Per half jaar', shortLabel: 'half jaar', perMonth: 1 / 6 },
  { key: 'year', label: 'Per jaar', shortLabel: 'jaar', perMonth: 1 / 12 },
]

export const ROUNDING_OPTIONS = [
  { key: 'none', label: 'Geen', step: 0 },
  { key: 'euro', label: 'Hele euro', step: 1 },
  { key: 'five', label: '€ 5', step: 5 },
  { key: 'ten', label: '€ 10', step: 10 },
]

const euroFormatter = new Intl.NumberFormat('nl-NL', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

export function formatEuro(value) {
  return euroFormatter.format(round2(toNumber(value)))
}

export function toNumber(value) {
  const parsed = typeof value === 'number' ? value : parseFloat(String(value ?? '').replace(',', '.'))
  return Number.isFinite(parsed) ? parsed : 0
}

export function round2(value) {
  return Math.round((toNumber(value) + Number.EPSILON) * 100) / 100
}

export function frequencyByKey(key) {
  return FREQUENCIES.find(f => f.key === key) || FREQUENCIES[1]
}

export function frequencyLabel(key) {
  return frequencyByKey(key).shortLabel
}

// Bedrag van een kostenpost omgerekend naar een maandbedrag.
export function toMonthlyAmount(expense) {
  return round2(toNumber(expense?.amount) * frequencyByKey(expense?.frequency).perMonth)
}

// Verhouding netto inkomen per persoon. Bij nog geen ingevuld inkomen
// (totaal 0) vallen we terug op een gelijke verdeling.
export function computeIncomeRatios(users, profiles) {
  const list = users || []
  if (list.length === 0) return {}

  const incomes = {}
  list.forEach(user => {
    incomes[user.id] = getNetIncome(profiles, user.id)
  })

  const total = list.reduce((sum, user) => sum + incomes[user.id], 0)
  const ratios = {}
  list.forEach(user => {
    ratios[user.id] = total > 0 ? incomes[user.id] / total : 1 / list.length
  })
  return ratios
}

export function getNetIncome(profiles, userId) {
  const profile = (profiles || []).find(p => p.user_id === userId)
  return Math.max(0, toNumber(profile?.net_monthly_income))
}

// Percentage per persoon waarmee een gezamenlijke post verdeeld wordt.
// Voor een persoonlijke post is dat 100% voor de eigenaar.
export function getSplitPercentages(expense, users, ratios) {
  const list = users || []
  const result = {}
  list.forEach(user => { result[user.id] = 0 })
  if (list.length === 0) return result

  if (expense?.owner_type === 'person') {
    if (expense.owner_user_id in result) result[expense.owner_user_id] = 100
    return result
  }

  if (expense?.split_mode === 'equal') {
    list.forEach(user => { result[user.id] = 100 / list.length })
    return result
  }

  if (expense?.split_mode === 'custom') {
    const custom = expense.custom_split || {}
    const total = list.reduce((sum, user) => sum + Math.max(0, toNumber(custom[user.id])), 0)
    if (total > 0) {
      list.forEach(user => {
        result[user.id] = (Math.max(0, toNumber(custom[user.id])) / total) * 100
      })
      return result
    }
    // Geen bruikbare custom verdeling ingevuld: gelijk verdelen.
    list.forEach(user => { result[user.id] = 100 / list.length })
    return result
  }

  list.forEach(user => { result[user.id] = (ratios?.[user.id] ?? 1 / list.length) * 100 })
  return result
}

// Het aandeel in euro's per persoon voor één kostenpost (op maandbasis).
export function computeExpenseShares(expense, users, ratios) {
  const monthly = toMonthlyAmount(expense)
  const percentages = getSplitPercentages(expense, users, ratios)
  const shares = {}
  ;(users || []).forEach(user => {
    shares[user.id] = round2(monthly * (percentages[user.id] / 100))
  })
  return shares
}

export function roundUpTo(value, roundingKey) {
  const option = ROUNDING_OPTIONS.find(o => o.key === roundingKey) || ROUNDING_OPTIONS[0]
  if (!option.step) return round2(value)
  return Math.ceil(round2(value) / option.step) * option.step
}

// Groepeert kostenposten per rekening waarvan ze betaald worden.
export function groupExpensesByAccount(expenses, users) {
  const groups = [{
    key: 'joint',
    label: 'Gezamenlijke rekening',
    ownerUserId: null,
    expenses: [],
    monthlyTotal: 0,
  }]

  ;(users || []).forEach(user => {
    groups.push({
      key: `person:${user.id}`,
      label: `${user.name} privé`,
      ownerUserId: user.id,
      expenses: [],
      monthlyTotal: 0,
    })
  })

  ;(expenses || []).forEach(expense => {
    const key = expense.paid_from === 'person' ? `person:${expense.paid_by_user_id}` : 'joint'
    const group = groups.find(g => g.key === key) || groups[0]
    group.expenses.push(expense)
    group.monthlyTotal = round2(group.monthlyTotal + toMonthlyAmount(expense))
  })

  return groups
}

/**
 * Berekent het volledige maandplan.
 *
 * - inleg gezamenlijke rekening = som van je aandeel in alle posten die van de
 *   gezamenlijke rekening af gaan, plus je aandeel in de buffer
 * - onderlinge verrekening = je aandeel in posten die de ander privé betaalt,
 *   minus het aandeel van de ander in posten die jij privé betaalt
 * - uitgaven = inleg + posten die je zelf privé betaalt + netto verrekening
 */
export function computeFinancePlan({ users = [], profiles = [], expenses = [], settings = {} } = {}) {
  const activeExpenses = (expenses || []).filter(e => e.is_active !== false)
  const ratios = computeIncomeRatios(users, profiles)
  const buffer = Math.max(0, toNumber(settings?.joint_buffer))
  const rounding = settings?.rounding || 'none'

  const perUser = {}
  users.forEach(user => {
    perUser[user.id] = {
      userId: user.id,
      name: user.name,
      ratio: ratios[user.id] ?? 0,
      netIncome: getNetIncome(profiles, user.id),
      jointDeposit: 0,
      bufferShare: round2(buffer * (ratios[user.id] ?? 0)),
      ownPaidTotal: 0,
      owesToOthers: 0,
      owedByOthers: 0,
      settlement: 0,
      spending: 0,
      remaining: 0,
      attributedTotal: 0,
    }
  })

  let totalMonthly = 0
  let jointMonthly = 0

  activeExpenses.forEach(expense => {
    const monthly = toMonthlyAmount(expense)
    const shares = computeExpenseShares(expense, users, ratios)
    totalMonthly = round2(totalMonthly + monthly)

    users.forEach(user => {
      const entry = perUser[user.id]
      if (!entry) return
      entry.attributedTotal = round2(entry.attributedTotal + shares[user.id])
    })

    if (expense.paid_from === 'person' && perUser[expense.paid_by_user_id]) {
      const payer = perUser[expense.paid_by_user_id]
      payer.ownPaidTotal = round2(payer.ownPaidTotal + monthly)
      users.forEach(user => {
        if (user.id === payer.userId) return
        const entry = perUser[user.id]
        if (!entry) return
        entry.owesToOthers = round2(entry.owesToOthers + shares[user.id])
        payer.owedByOthers = round2(payer.owedByOthers + shares[user.id])
      })
      return
    }

    jointMonthly = round2(jointMonthly + monthly)
    users.forEach(user => {
      const entry = perUser[user.id]
      if (!entry) return
      entry.jointDeposit = round2(entry.jointDeposit + shares[user.id])
    })
  })

  users.forEach(user => {
    const entry = perUser[user.id]
    if (!entry) return
    entry.jointDeposit = round2(entry.jointDeposit + entry.bufferShare)
    entry.jointDepositRounded = roundUpTo(entry.jointDeposit, rounding)
    entry.attributedTotal = round2(entry.attributedTotal + entry.bufferShare)
    entry.settlement = round2(entry.owesToOthers - entry.owedByOthers)
    entry.spending = round2(entry.jointDeposit + entry.ownPaidTotal + entry.settlement)
    entry.remaining = round2(entry.netIncome - entry.spending)
  })

  // Netto verrekening tussen de twee grootste posities; met twee personen is
  // dat simpelweg wie er moet bijbetalen en wie er geld terugkrijgt.
  const payers = users.map(u => perUser[u.id]).filter(e => e && e.settlement > 0.005)
  const receivers = users.map(u => perUser[u.id]).filter(e => e && e.settlement < -0.005)
  const settlement = payers.length === 1 && receivers.length === 1
    ? {
        fromUserId: payers[0].userId,
        fromName: payers[0].name,
        toUserId: receivers[0].userId,
        toName: receivers[0].name,
        amount: round2(payers[0].settlement),
      }
    : null

  return {
    ratios,
    perUser,
    settlement,
    totals: {
      monthly: totalMonthly,
      joint: round2(jointMonthly + buffer),
      jointExpenses: jointMonthly,
      buffer: round2(buffer),
      personal: round2(totalMonthly - jointMonthly),
      totalIncome: users.reduce((sum, u) => round2(sum + getNetIncome(profiles, u.id)), 0),
      jointDeposits: users.reduce((sum, u) => round2(sum + (perUser[u.id]?.jointDeposit || 0)), 0),
    },
    accounts: groupExpensesByAccount(activeExpenses, users),
    activeCount: activeExpenses.length,
  }
}
