import { useRef, useState } from 'react'
import { FREQUENCIES, formatEuro, toMonthlyAmount, toNumber } from '../lib/fixedExpenses'
import Toggle from './Toggle'

const SPLIT_MODES = [
  { key: 'salary', label: 'Salaris' },
  { key: 'equal', label: '50 / 50' },
  { key: 'custom', label: 'Aangepast' },
]

function SegmentedControl({ options, value, onChange }) {
  return (
    <div className="flex gap-1.5 p-1 bg-gray-100 rounded-xl">
      {options.map(option => (
        <button
          key={option.key}
          type="button"
          onClick={() => onChange(option.key)}
          className={`flex-1 py-2.5 px-1 rounded-lg text-xs font-semibold transition-all duration-150 ${
            value === option.key
              ? 'bg-white text-gray-700 shadow-soft'
              : 'text-gray-400 hover:text-gray-600'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export default function FixedExpenseModal({ expense, users, existingCategories, onSave, onClose, onDelete }) {
  const isEditing = !!expense
  const firstUser = users[0]
  const secondUser = users[1]

  const [name, setName] = useState(expense?.name || '')
  const [amount, setAmount] = useState(expense ? String(expense.amount ?? '') : '')
  const [frequency, setFrequency] = useState(expense?.frequency || 'month')
  const [category, setCategory] = useState(expense?.category || '')
  const [notes, setNotes] = useState(expense?.notes || '')
  const [isActive, setIsActive] = useState(expense ? expense.is_active !== false : true)
  const [ownerKey, setOwnerKey] = useState(
    expense?.owner_type === 'person' ? `person:${expense.owner_user_id}` : 'shared'
  )
  const [paidFromKey, setPaidFromKey] = useState(
    expense?.paid_from === 'person' ? `person:${expense.paid_by_user_id}` : 'joint'
  )
  const [splitMode, setSplitMode] = useState(expense?.split_mode || 'salary')
  const [firstPercent, setFirstPercent] = useState(() => {
    const custom = expense?.custom_split || {}
    const a = toNumber(custom[firstUser?.id])
    const b = toNumber(custom[secondUser?.id])
    if (a + b > 0) return Math.round((a / (a + b)) * 100)
    return 50
  })
  const [loading, setLoading] = useState(false)
  const [showCategoryDropdown, setShowCategoryDropdown] = useState(false)
  const categoryInputRef = useRef(null)

  const ownerOptions = [
    { key: 'shared', label: 'Samen' },
    ...users.map(user => ({ key: `person:${user.id}`, label: user.name })),
  ]

  const accountOptions = [
    { key: 'joint', label: 'Gezamenlijk' },
    ...users.map(user => ({ key: `person:${user.id}`, label: `${user.name} privé` })),
  ]

  const filteredCategories = existingCategories.filter(c =>
    c.toLowerCase().includes(category.toLowerCase()) && c.toLowerCase() !== category.toLowerCase()
  )

  const monthlyPreview = toMonthlyAmount({ amount, frequency })
  const canSubmit = !!name.trim() && toNumber(amount) > 0

  async function handleSubmit(e) {
    e.preventDefault()
    if (!canSubmit) return

    setLoading(true)

    const ownerIsPerson = ownerKey.startsWith('person:')
    const paidByPerson = paidFromKey.startsWith('person:')
    const useCustomSplit = !ownerIsPerson && splitMode === 'custom'

    const expenseData = {
      name: name.trim(),
      amount: toNumber(amount),
      frequency,
      owner_type: ownerIsPerson ? 'person' : 'shared',
      owner_user_id: ownerIsPerson ? ownerKey.slice('person:'.length) : null,
      paid_from: paidByPerson ? 'person' : 'joint',
      paid_by_user_id: paidByPerson ? paidFromKey.slice('person:'.length) : null,
      split_mode: ownerIsPerson ? 'salary' : splitMode,
      custom_split: useCustomSplit && firstUser && secondUser
        ? { [firstUser.id]: firstPercent, [secondUser.id]: 100 - firstPercent }
        : {},
      category: category.trim() || null,
      notes: notes.trim() || null,
      is_active: isActive,
    }

    if (isEditing) expenseData.id = expense.id

    await onSave(expenseData)
    setLoading(false)
  }

  return (
    <div className="fixed inset-0 bg-gray-900/30 backdrop-blur-sm flex items-end z-[60] animate-fade-in" onClick={onClose}>
      <div
        className="bg-white rounded-t-3xl w-full max-h-[90vh] overflow-y-auto shadow-soft-lg animate-slide-up"
        onClick={e => e.stopPropagation()}
      >
        <div className="p-5 border-b border-gray-100 sticky top-0 bg-white rounded-t-3xl z-10">
          <div className="flex justify-between items-center">
            <h2 className="text-xl font-semibold text-gray-800">
              {isEditing ? 'Kostenpost wijzigen' : 'Kostenpost toevoegen'}
            </h2>
            <button onClick={onClose} className="p-2 rounded-xl hover:bg-gray-100 transition-colors">
              <svg className="w-5 h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-5">
          {/* Naam */}
          <div>
            <label className="block text-sm font-medium text-gray-600 mb-2">Naam</label>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Bijv. Huur, Zorgverzekering"
              className="input-field"
              required
              autoFocus
            />
          </div>

          {/* Bedrag */}
          <div>
            <label className="block text-sm font-medium text-gray-600 mb-2">Bedrag</label>
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none">&euro;</span>
              <input
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={e => setAmount(e.target.value.replace(/[^0-9.,]/g, ''))}
                placeholder="0,00"
                className="input-field pl-9"
                required
              />
            </div>
          </div>

          {/* Frequentie */}
          <div>
            <label className="block text-sm font-medium text-gray-600 mb-2">Frequentie</label>
            <div className="grid grid-cols-5 gap-1.5 p-1 bg-gray-100 rounded-xl">
              {FREQUENCIES.map(option => (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => setFrequency(option.key)}
                  className={`py-2.5 px-1 rounded-lg text-xs font-semibold capitalize transition-all duration-150 ${
                    frequency === option.key
                      ? 'bg-white text-gray-700 shadow-soft'
                      : 'text-gray-400 hover:text-gray-600'
                  }`}
                >
                  {option.shortLabel}
                </button>
              ))}
            </div>
            {frequency !== 'month' && monthlyPreview > 0 && (
              <p className="text-xs text-gray-400 mt-2">
                Dat is {formatEuro(monthlyPreview)} per maand
              </p>
            )}
          </div>

          {/* Eigenaar */}
          <div>
            <label className="block text-sm font-medium text-gray-600 mb-2">Van wie is deze kostenpost?</label>
            <SegmentedControl options={ownerOptions} value={ownerKey} onChange={setOwnerKey} />
          </div>

          {/* Verdeling (alleen bij gezamenlijk) */}
          {ownerKey === 'shared' && (
            <div>
              <label className="block text-sm font-medium text-gray-600 mb-2">Verdeling</label>
              <SegmentedControl options={SPLIT_MODES} value={splitMode} onChange={setSplitMode} />
              {splitMode === 'salary' && (
                <p className="text-xs text-gray-400 mt-2">Naar verhouding van jullie netto salaris</p>
              )}
              {splitMode === 'custom' && firstUser && secondUser && (
                <div className="mt-3">
                  <div className="flex justify-between text-xs font-semibold text-gray-500 mb-2">
                    <span>{firstUser.name} {firstPercent}%</span>
                    <span>{secondUser.name} {100 - firstPercent}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={firstPercent}
                    onChange={e => setFirstPercent(Number(e.target.value))}
                    className="w-full accent-accent-mint"
                  />
                </div>
              )}
            </div>
          )}

          {/* Rekening */}
          <div>
            <label className="block text-sm font-medium text-gray-600 mb-2">Betaald van</label>
            <SegmentedControl options={accountOptions} value={paidFromKey} onChange={setPaidFromKey} />
          </div>

          {/* Categorie */}
          <div className="relative">
            <label className="block text-sm font-medium text-gray-600 mb-2">
              Categorie <span className="text-gray-400 font-normal">(optioneel)</span>
            </label>
            <input
              ref={categoryInputRef}
              type="text"
              value={category}
              onChange={e => {
                setCategory(e.target.value)
                setShowCategoryDropdown(true)
              }}
              onFocus={() => setShowCategoryDropdown(true)}
              onBlur={() => setTimeout(() => setShowCategoryDropdown(false), 200)}
              placeholder="Bijv. Wonen, Verzekering, Abonnement..."
              className="input-field"
            />
            {showCategoryDropdown && filteredCategories.length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-1 bg-white rounded-xl shadow-soft-lg border border-gray-100 overflow-hidden z-10 animate-fade-in">
                {filteredCategories.map(cat => (
                  <button
                    key={cat}
                    type="button"
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => {
                      setCategory(cat)
                      setShowCategoryDropdown(false)
                    }}
                    className="w-full px-4 py-2.5 text-left text-sm text-gray-700 hover:bg-gray-50 transition-colors"
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Notitie */}
          <div>
            <label className="block text-sm font-medium text-gray-600 mb-2">
              Notitie <span className="text-gray-400 font-normal">(optioneel)</span>
            </label>
            <textarea
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder="Extra informatie..."
              className="input-field resize-none"
              rows={2}
            />
          </div>

          {/* Actief */}
          <div className="flex items-center gap-4 p-4 rounded-2xl bg-gray-50">
            <div className="flex-1">
              <p className="font-medium text-gray-700 text-sm">Actief</p>
              <p className="text-xs text-gray-400 mt-0.5">Inactieve posten tellen niet mee in de berekening</p>
            </div>
            <Toggle enabled={isActive} onChange={() => setIsActive(!isActive)} />
          </div>

          {/* Opslaan */}
          <button
            type="submit"
            disabled={loading || !canSubmit}
            className="btn-primary w-full py-4 text-base flex items-center justify-center gap-2"
          >
            {loading ? (
              <svg className="animate-spin w-5 h-5" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
              </svg>
            ) : isEditing ? 'Wijzigingen opslaan' : 'Kostenpost toevoegen'}
          </button>

          {isEditing && onDelete && (
            <button
              type="button"
              onClick={() => {
                if (confirm(`Weet je zeker dat je "${expense.name}" wilt verwijderen?`)) {
                  onDelete()
                }
              }}
              disabled={loading}
              className="w-full py-3 text-red-500 font-medium text-sm hover:bg-red-50 rounded-xl transition-colors"
            >
              Kostenpost verwijderen
            </button>
          )}
        </form>
      </div>
    </div>
  )
}
