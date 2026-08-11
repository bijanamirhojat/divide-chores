import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import {
  ROUNDING_OPTIONS,
  computeFinancePlan,
  formatEuro,
  frequencyLabel,
  getSplitPercentages,
  toMonthlyAmount,
  toNumber,
} from '../lib/fixedExpenses'
import AnimatedOverlay from './AnimatedOverlay'
import FixedExpenseModal from './FixedExpenseModal'

// Statische klassen per persoon; Tailwind kan geen dynamisch opgebouwde
// klassenamen scannen, dus deze paren staan expliciet uitgeschreven.
const USER_ACCENTS = [
  { text: 'text-brand-bijan', softBg: 'bg-brand-bijan/15', dot: 'bg-brand-bijan' },
  { text: 'text-brand-esther', softBg: 'bg-brand-esther/15', dot: 'bg-brand-esther' },
]

// Een ontbrekende tabel (migratie nog niet gedraaid) is de meest waarschijnlijke
// fout hier, dus die krijgt een expliciete hint mee.
function describeError(error, fallback) {
  if (!error) return fallback
  if (error.code === '42P01' || /does not exist|schema cache/i.test(error.message || '')) {
    return 'Database tabellen ontbreken. Draai supabase/migrations/20260811_fixed_expenses.sql in de Supabase SQL editor.'
  }
  return `${fallback}: ${error.message || 'onbekende fout'}`
}

function accentFor(user, index) {
  if (user?.name === 'Bijan') return USER_ACCENTS[0]
  if (user?.name === 'Esther') return USER_ACCENTS[1]
  return USER_ACCENTS[index % USER_ACCENTS.length]
}

function ExpenseRow({ expense, users, ratios, onEdit }) {
  const monthly = toMonthlyAmount(expense)
  const owner = users.find(u => u.id === expense.owner_user_id)
  const percentages = getSplitPercentages(expense, users, ratios)
  const showSplitBadge = expense.owner_type === 'shared' && expense.split_mode !== 'salary'
  const splitBadge = users
    .map(u => `${Math.round(percentages[u.id] || 0)}`)
    .join('/')

  return (
    <button
      type="button"
      onClick={() => onEdit(expense)}
      className={`task-card group w-full text-left ${expense.is_active === false ? 'opacity-50' : ''}`}
    >
      <div className="flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="font-medium text-sm leading-tight text-gray-700">{expense.name}</p>
            {expense.owner_type === 'shared' ? (
              <span className="text-[10px] px-1.5 py-0.5 rounded-lg font-semibold bg-pastel-mint/40 text-pastel-mintDark">
                Samen
              </span>
            ) : (
              <span className="text-[10px] px-1.5 py-0.5 rounded-lg font-semibold bg-pastel-lavender/40 text-pastel-lavenderDark">
                {owner?.name || 'Onbekend'}
              </span>
            )}
            {showSplitBadge && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-lg font-semibold bg-pastel-sky/40 text-pastel-skyDark">
                {splitBadge}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 mt-1">
            {expense.category && (
              <>
                <span className="text-xs text-gray-400">{expense.category}</span>
                <span className="text-gray-300">&middot;</span>
              </>
            )}
            {expense.frequency !== 'month' ? (
              <span className="text-xs text-gray-400">
                {formatEuro(expense.amount)} per {frequencyLabel(expense.frequency)}
              </span>
            ) : (
              <span className="text-xs text-gray-400">per maand</span>
            )}
          </div>
        </div>
        <div className="text-right flex-shrink-0">
          <p className="font-semibold text-sm text-gray-700">{formatEuro(monthly)}</p>
          <p className="text-[10px] text-gray-400">p/m</p>
        </div>
      </div>
    </button>
  )
}

export default function FixedExpenses({ show, onClose, currentUser, users }) {
  const [expenses, setExpenses] = useState([])
  const [profiles, setProfiles] = useState([])
  const [settings, setSettings] = useState(null)
  const [loading, setLoading] = useState(true)
  const [editingExpense, setEditingExpense] = useState(null)
  const [showAddModal, setShowAddModal] = useState(false)
  const [showIncomePanel, setShowIncomePanel] = useState(false)
  const [showInactive, setShowInactive] = useState(false)
  const [incomeDraft, setIncomeDraft] = useState({})
  const [bufferDraft, setBufferDraft] = useState('')
  const [savingIncome, setSavingIncome] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    if (show) loadData()
  }, [show])

  async function loadData() {
    setLoading(true)
    setErrorMessage('')
    const [expensesResult, profilesResult, settingsResult] = await Promise.all([
      supabase.from('fixed_expenses').select('*').order('created_at', { ascending: true }),
      supabase.from('finance_profiles').select('*'),
      supabase.from('finance_settings').select('*').limit(1).maybeSingle(),
    ])

    const loadError = expensesResult.error || profilesResult.error || settingsResult.error
    if (loadError) setErrorMessage(describeError(loadError, 'Kon de vaste lasten niet laden'))

    if (expensesResult.data) setExpenses(expensesResult.data)

    const loadedProfiles = profilesResult.data || []
    setProfiles(loadedProfiles)
    const draft = {}
    ;(users || []).forEach(user => {
      const profile = loadedProfiles.find(p => p.user_id === user.id)
      draft[user.id] = profile ? String(toNumber(profile.net_monthly_income)) : ''
    })
    setIncomeDraft(draft)

    const loadedSettings = settingsResult.data || null
    setSettings(loadedSettings)
    setBufferDraft(loadedSettings ? String(toNumber(loadedSettings.joint_buffer)) : '')

    // Zonder ingevuld inkomen is de berekening leeg; dan meteen het paneel open.
    const hasIncome = loadedProfiles.some(p => toNumber(p.net_monthly_income) > 0)
    setShowIncomePanel(!hasIncome)

    setLoading(false)
  }

  async function handleSaveIncome() {
    setSavingIncome(true)
    setErrorMessage('')
    const now = new Date().toISOString()

    const rows = (users || []).map(user => ({
      user_id: user.id,
      net_monthly_income: Math.max(0, toNumber(incomeDraft[user.id])),
      updated_at: now,
    }))

    const { data: profileData, error: profileError } = await supabase
      .from('finance_profiles')
      .upsert(rows, { onConflict: 'user_id' })
      .select()

    if (profileData) setProfiles(profileData)

    const settingsPayload = {
      joint_buffer: Math.max(0, toNumber(bufferDraft)),
      rounding: settings?.rounding || 'euro',
      updated_at: now,
    }

    const { data: settingsData, error: settingsError } = settings?.id
      ? await supabase.from('finance_settings').update(settingsPayload).eq('id', settings.id).select().single()
      : await supabase.from('finance_settings').insert(settingsPayload).select().single()

    if (settingsData) setSettings(settingsData)

    setSavingIncome(false)

    const saveError = profileError || settingsError
    if (saveError) {
      setErrorMessage(describeError(saveError, 'Opslaan mislukt'))
      return
    }
    setShowIncomePanel(false)
  }

  async function handleChangeRounding(roundingKey) {
    const previous = settings
    setSettings(prev => (prev ? { ...prev, rounding: roundingKey } : prev))

    const payload = { rounding: roundingKey, updated_at: new Date().toISOString() }
    const { data, error } = settings?.id
      ? await supabase.from('finance_settings').update(payload).eq('id', settings.id).select().single()
      : await supabase.from('finance_settings').insert({ joint_buffer: 0, ...payload }).select().single()

    if (error) {
      setSettings(previous)
      setErrorMessage(describeError(error, 'Afronding opslaan mislukt'))
    } else if (data) {
      setSettings(data)
    }
  }

  async function handleSaveExpense(expenseData) {
    setErrorMessage('')

    if (expenseData.id) {
      const { id, ...updates } = expenseData
      const { data, error } = await supabase
        .from('fixed_expenses')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select()
        .single()

      if (error) {
        setErrorMessage(describeError(error, 'Wijzigen mislukt'))
        return
      }
      if (data) setExpenses(prev => prev.map(e => (e.id === id ? data : e)))
    } else {
      const { data, error } = await supabase
        .from('fixed_expenses')
        .insert({ ...expenseData, created_by: currentUser?.id || null })
        .select()
        .single()

      if (error) {
        setErrorMessage(describeError(error, 'Toevoegen mislukt'))
        return
      }
      if (data) setExpenses(prev => [...prev, data])
    }

    setEditingExpense(null)
    setShowAddModal(false)
  }

  async function handleDeleteExpense(expense) {
    const { error } = await supabase.from('fixed_expenses').delete().eq('id', expense.id)
    if (error) {
      setErrorMessage(describeError(error, 'Verwijderen mislukt'))
      return
    }
    setExpenses(prev => prev.filter(e => e.id !== expense.id))
    setEditingExpense(null)
  }

  const plan = computeFinancePlan({ users: users || [], profiles, expenses, settings: settings || {} })
  const inactiveExpenses = expenses.filter(e => e.is_active === false)
  const existingCategories = [...new Set(expenses.map(e => e.category).filter(Boolean))]
  const rounding = settings?.rounding || 'euro'

  return (
    <AnimatedOverlay show={show} onClose={onClose} direction="up" className="w-full h-full">
      <div className="bg-white w-full h-full overflow-y-auto" onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="p-5 border-b border-gray-100 flex justify-between items-center sticky top-0 bg-white z-10">
          <h2 className="text-xl font-semibold text-gray-800">Vaste lasten</h2>
          <button onClick={onClose} className="p-2 rounded-xl hover:bg-gray-100 transition-colors">
            <svg className="w-5 h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-5 pb-24">
          {errorMessage && (
            <div className="mb-4 flex items-start gap-2.5 bg-red-50 text-red-600 rounded-2xl p-4 animate-fade-in">
              <svg className="w-5 h-5 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <p className="text-sm leading-relaxed flex-1">{errorMessage}</p>
              <button
                onClick={() => setErrorMessage('')}
                className="p-1 rounded-lg hover:bg-red-100 transition-colors flex-shrink-0"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-12">
              <svg className="animate-spin w-6 h-6 text-accent-mint" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
              </svg>
            </div>
          ) : (
            <>
              {/* Samenvatting: maandelijkse inleg per persoon */}
              <div className="bg-gradient-to-br from-pastel-mint/40 to-pastel-sky/30 rounded-2xl p-5 mb-4">
                <p className="text-xs font-medium text-gray-500 uppercase tracking-wider mb-3">
                  Inleg gezamenlijke rekening
                </p>
                <div className="grid grid-cols-2 gap-3">
                  {(users || []).map((user, index) => {
                    const entry = plan.perUser[user.id]
                    const accent = accentFor(user, index)
                    return (
                      <div key={user.id} className="bg-white/70 rounded-xl p-3.5">
                        <div className="flex items-center gap-1.5 mb-1">
                          <span className={`w-2 h-2 rounded-full ${accent.dot}`} />
                          <span className="text-xs font-medium text-gray-500">{user.name}</span>
                        </div>
                        <p className={`text-xl font-semibold ${accent.text}`}>
                          {formatEuro(entry?.jointDepositRounded ?? 0)}
                        </p>
                        <p className="text-[11px] text-gray-400 mt-0.5">
                          {Math.round((entry?.ratio || 0) * 100)}% van het inkomen
                          {rounding !== 'none' && entry && entry.jointDepositRounded !== entry.jointDeposit
                            ? ` · exact ${formatEuro(entry.jointDeposit)}`
                            : ''}
                        </p>
                      </div>
                    )
                  })}
                </div>

                {plan.settlement && (
                  <div className="mt-3 bg-white/70 rounded-xl p-3.5 flex items-center gap-2">
                    <svg className="w-4 h-4 text-gray-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 7h12m0 0l-4-4m4 4l-4 4M16 17H4m0 0l4 4m-4-4l4-4" />
                    </svg>
                    <p className="text-xs text-gray-600">
                      <span className="font-semibold">{plan.settlement.fromName}</span> betaalt{' '}
                      <span className="font-semibold">{plan.settlement.toName}</span>{' '}
                      {formatEuro(plan.settlement.amount)} per maand
                    </p>
                  </div>
                )}
              </div>

              {/* Totalen */}
              <div className="grid grid-cols-2 gap-3 mb-4">
                <div className="bg-gray-50 rounded-2xl p-4">
                  <p className="text-[11px] text-gray-400 uppercase tracking-wider">Totaal p/m</p>
                  <p className="text-lg font-semibold text-gray-700 mt-0.5">{formatEuro(plan.totals.monthly)}</p>
                </div>
                <div className="bg-gray-50 rounded-2xl p-4">
                  <p className="text-[11px] text-gray-400 uppercase tracking-wider">Gezamenlijk p/m</p>
                  <p className="text-lg font-semibold text-gray-700 mt-0.5">{formatEuro(plan.totals.joint)}</p>
                </div>
              </div>

              {/* Wat houd je over */}
              {plan.totals.totalIncome > 0 && (
                <div className="bg-gray-50 rounded-2xl p-4 mb-4">
                  <p className="text-[11px] text-gray-400 uppercase tracking-wider mb-2">Houdt over per maand</p>
                  <div className="space-y-1.5">
                    {(users || []).map((user, index) => {
                      const entry = plan.perUser[user.id]
                      const accent = accentFor(user, index)
                      return (
                        <div key={user.id} className="flex items-center justify-between">
                          <span className="text-sm text-gray-600 flex items-center gap-1.5">
                            <span className={`w-2 h-2 rounded-full ${accent.dot}`} />
                            {user.name}
                          </span>
                          <span className={`text-sm font-semibold ${entry?.remaining < 0 ? 'text-red-500' : 'text-gray-700'}`}>
                            {formatEuro(entry?.remaining ?? 0)}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Inkomen & instellingen */}
              <div className="border border-gray-100 rounded-2xl mb-6 overflow-hidden">
                <button
                  onClick={() => setShowIncomePanel(!showIncomePanel)}
                  className="w-full p-4 flex items-center gap-3 text-left hover:bg-gray-50 transition-colors"
                >
                  <div className="w-9 h-9 rounded-xl bg-pastel-peach/40 flex items-center justify-center text-pastel-peachDark flex-shrink-0">
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-sm text-gray-700">Salarissen &amp; instellingen</p>
                    <p className="text-xs text-gray-400 truncate">
                      {plan.totals.totalIncome > 0
                        ? `Samen ${formatEuro(plan.totals.totalIncome)} netto p/m`
                        : 'Vul jullie netto salaris in'}
                    </p>
                  </div>
                  <svg
                    className={`w-4 h-4 text-gray-400 transition-transform duration-200 flex-shrink-0 ${showIncomePanel ? 'rotate-90' : ''}`}
                    fill="none" stroke="currentColor" viewBox="0 0 24 24"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </button>

                {showIncomePanel && (
                  <div className="p-4 pt-0 space-y-4 animate-fade-in">
                    {(users || []).map(user => (
                      <div key={user.id}>
                        <label className="block text-sm font-medium text-gray-600 mb-2">
                          Netto salaris {user.name} <span className="text-gray-400 font-normal">(per maand)</span>
                        </label>
                        <div className="relative">
                          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none">&euro;</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={incomeDraft[user.id] ?? ''}
                            onChange={e => setIncomeDraft(prev => ({
                              ...prev,
                              [user.id]: e.target.value.replace(/[^0-9.,]/g, ''),
                            }))}
                            placeholder="0,00"
                            className="input-field pl-9"
                          />
                        </div>
                      </div>
                    ))}

                    <div>
                      <label className="block text-sm font-medium text-gray-600 mb-2">
                        Buffer gezamenlijke rekening <span className="text-gray-400 font-normal">(optioneel)</span>
                      </label>
                      <div className="relative">
                        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none">&euro;</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={bufferDraft}
                          onChange={e => setBufferDraft(e.target.value.replace(/[^0-9.,]/g, ''))}
                          placeholder="0,00"
                          className="input-field pl-9"
                        />
                      </div>
                      <p className="text-xs text-gray-400 mt-1.5">
                        Extra bedrag per maand, verdeeld naar salaris-verhouding
                      </p>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-600 mb-2">Inleg afronden op</label>
                      <div className="flex gap-1.5 p-1 bg-gray-100 rounded-xl">
                        {ROUNDING_OPTIONS.map(option => (
                          <button
                            key={option.key}
                            type="button"
                            onClick={() => handleChangeRounding(option.key)}
                            className={`flex-1 py-2.5 px-1 rounded-lg text-xs font-semibold transition-all duration-150 ${
                              rounding === option.key
                                ? 'bg-white text-gray-700 shadow-soft'
                                : 'text-gray-400 hover:text-gray-600'
                            }`}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <button
                      onClick={handleSaveIncome}
                      disabled={savingIncome}
                      className="btn-primary w-full py-3.5 flex items-center justify-center gap-2"
                    >
                      {savingIncome ? (
                        <svg className="animate-spin w-5 h-5" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                        </svg>
                      ) : 'Opslaan'}
                    </button>
                  </div>
                )}
              </div>

              {/* Kostenposten per rekening */}
              {expenses.length === 0 ? (
                <div className="text-center py-12">
                  <div className="w-16 h-16 bg-pastel-sky/30 rounded-2xl mx-auto mb-4 flex items-center justify-center">
                    <svg className="w-8 h-8 text-pastel-skyDark" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
                    </svg>
                  </div>
                  <p className="text-gray-400 text-sm">Nog geen vaste lasten</p>
                  <p className="text-gray-300 text-xs mt-1">Tik op + om een kostenpost toe te voegen</p>
                </div>
              ) : (
                <>
                  {plan.accounts.map(group => (
                    <div key={group.key} className="mb-6">
                      <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-semibold text-gray-500 uppercase tracking-wider">{group.label}</h3>
                          <span className="text-xs text-gray-300">{group.expenses.length}</span>
                        </div>
                        <span className="text-xs font-semibold text-gray-400">
                          {formatEuro(group.monthlyTotal)} p/m
                        </span>
                      </div>
                      {group.expenses.length === 0 ? (
                        <p className="text-xs text-gray-300 pb-2">Geen kostenposten</p>
                      ) : (
                        <div className="space-y-3">
                          {group.expenses.map(expense => (
                            <ExpenseRow
                              key={expense.id}
                              expense={expense}
                              users={users || []}
                              ratios={plan.ratios}
                              onEdit={setEditingExpense}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  ))}

                  {inactiveExpenses.length > 0 && (
                    <div className="mt-6">
                      <button
                        onClick={() => setShowInactive(!showInactive)}
                        className="flex items-center gap-2 mb-3 group"
                      >
                        <svg
                          className={`w-4 h-4 text-gray-400 transition-transform duration-200 ${showInactive ? 'rotate-90' : ''}`}
                          fill="none" stroke="currentColor" viewBox="0 0 24 24"
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                        </svg>
                        <span className="text-sm font-semibold text-gray-400 uppercase tracking-wider">Inactief</span>
                        <span className="text-xs text-gray-300">{inactiveExpenses.length}</span>
                      </button>

                      {showInactive && (
                        <div className="space-y-3 animate-fade-in">
                          {inactiveExpenses.map(expense => (
                            <ExpenseRow
                              key={expense.id}
                              expense={expense}
                              users={users || []}
                              ratios={plan.ratios}
                              onEdit={setEditingExpense}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>

        {/* FAB */}
        <button
          onClick={() => setShowAddModal(true)}
          className="fixed bottom-6 right-6 w-14 h-14 bg-accent-mint text-white rounded-2xl shadow-soft-lg flex items-center justify-center active:scale-95 transition-transform z-20"
        >
          <svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
          </svg>
        </button>

        {(showAddModal || editingExpense) && (
          <FixedExpenseModal
            expense={editingExpense}
            users={users || []}
            existingCategories={existingCategories}
            onSave={handleSaveExpense}
            onClose={() => {
              setShowAddModal(false)
              setEditingExpense(null)
            }}
            onDelete={editingExpense ? () => handleDeleteExpense(editingExpense) : null}
          />
        )}
      </div>
    </AnimatedOverlay>
  )
}
