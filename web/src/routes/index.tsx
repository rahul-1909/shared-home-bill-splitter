import { createFileRoute } from '@tanstack/react-router'
import {
  Component,
  type ErrorInfo,
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useState,
} from 'react'

export const Route = createFileRoute('/')({
  component: AppRoot,
})

// Types
interface HomeItem {
  id: string
  name: string
  createdAt?: string
}

interface MemberItem {
  id: string
  homeId: string
  name: string
  position: number
}

interface ShareItem {
  id: string
  memberId: string
  memberName?: string
  amountCents: number
  paidAt: string | null
}

interface BillItem {
  id: string
  homeId: string
  title: string
  totalCents: number
  shares: ShareItem[]
}

interface BalanceItem {
  memberId: string
  name: string
  outstandingCents: number
}

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  hasError: boolean
  error: Error | null
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = {
    hasError: false,
    error: null,
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error }
  }

  override componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('ErrorBoundary caught an error:', error, errorInfo)
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null })
    window.location.reload()
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="shell">
          <div className="panel" role="alert">
            <h2>This page stopped working</h2>
            <p>{this.state.error?.message || 'The page could not be drawn.'}</p>
            <button type="button" onClick={this.handleReset} className="btn btn-primary">
              Reload the page
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

// Resilient fetch helper with configurable timeout
async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 8000,
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
    })
    return res
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`Request timed out after ${timeoutMs / 1000} seconds`)
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

function formatCents(cents: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(cents / 100)
}

const MEMBER_COLORS = ['#2f4bd8', '#d6336c', '#0b7285', '#b35c00', '#6741d9', '#2b8a3e']

// Same rule as the API: extra cents go to members in the order they were added.
function splitCents(totalCents: number, count: number): number[] {
  const base = Math.floor(totalCents / count)
  const remainder = totalCents % count
  return Array.from({ length: count }, (_, i) => (i < remainder ? base + 1 : base))
}

function Avatar({ name, color }: { name: string; color: string }) {
  return (
    <span className="avatar" style={{ background: color }} aria-hidden="true">
      {name.slice(0, 1).toUpperCase()}
    </span>
  )
}

function AppRoot() {
  return (
    <ErrorBoundary>
      <BillSplitterApp />
    </ErrorBoundary>
  )
}

function BillSplitterApp() {
  const [homes, setHomes] = useState<HomeItem[]>([])
  const [selectedHomeId, setSelectedHomeId] = useState<string>('')
  const [members, setMembers] = useState<MemberItem[]>([])
  const [bills, setBills] = useState<BillItem[]>([])
  const [balances, setBalances] = useState<BalanceItem[]>([])

  const [loadingHomes, setLoadingHomes] = useState<boolean>(true)
  const [loadingDetails, setLoadingDetails] = useState<boolean>(false)
  const [globalError, setGlobalError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  // Creation form states
  const [newHomeName, setNewHomeName] = useState('')
  const [newMemberName, setNewMemberName] = useState('')
  const [newBillTitle, setNewBillTitle] = useState('')
  const [newBillAmount, setNewBillAmount] = useState('')

  // In-flight tracking for payments
  const [payingShareId, setPayingShareId] = useState<string | null>(null)
  const [shareIdempotencyKeys, setShareIdempotencyKeys] = useState<
    Record<string, string | undefined>
  >({})
  const [submitting, setSubmitting] = useState<boolean>(false)

  // Load homes list
  const loadHomes = useCallback(async () => {
    setLoadingHomes(true)
    setGlobalError(null)
    try {
      const res = await fetchWithTimeout('/api/homes')
      const data = (await res.json()) as { homes?: HomeItem[]; error?: string }
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}: Failed to fetch homes`)
      }
      const list = data.homes ?? []
      setHomes(list)
      setSelectedHomeId((prev) => (prev ? prev : (list[0]?.id ?? '')))
    } catch (err: unknown) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to connect to the server')
    } finally {
      setLoadingHomes(false)
    }
  }, [])

  useEffect(() => {
    loadHomes()
  }, [loadHomes])

  // Load details for selected home
  const loadHomeDetails = useCallback(async (homeId: string) => {
    if (!homeId) return
    setLoadingDetails(true)
    setActionError(null)
    try {
      const [membersRes, billsRes, balancesRes] = await Promise.all([
        fetchWithTimeout(`/api/homes/${homeId}/members`),
        fetchWithTimeout(`/api/homes/${homeId}/bills`),
        fetchWithTimeout(`/api/homes/${homeId}/balances`),
      ])

      const [membersData, billsData, balancesData] = (await Promise.all([
        membersRes.json(),
        billsRes.json(),
        balancesRes.json(),
      ])) as [
        { members?: MemberItem[]; error?: string },
        { bills?: BillItem[]; error?: string },
        { balances?: BalanceItem[]; error?: string },
      ]

      if (!membersRes.ok) throw new Error(membersData.error || 'Failed to load members')
      if (!billsRes.ok) throw new Error(billsData.error || 'Failed to load bills')
      if (!balancesRes.ok) throw new Error(balancesData.error || 'Failed to load balances')

      setMembers(membersData.members ?? [])
      setBills(billsData.bills ?? [])
      setBalances(balancesData.balances ?? [])
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Failed to load home details')
    } finally {
      setLoadingDetails(false)
    }
  }, [])

  useEffect(() => {
    if (selectedHomeId) {
      loadHomeDetails(selectedHomeId)
    } else {
      setMembers([])
      setBills([])
      setBalances([])
    }
  }, [selectedHomeId, loadHomeDetails])

  // Create a new home
  const handleCreateHome = async (e: FormEvent) => {
    e.preventDefault()
    if (!newHomeName.trim()) return
    setSubmitting(true)
    setActionError(null)
    try {
      const res = await fetchWithTimeout('/api/homes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newHomeName.trim() }),
      })
      const data = (await res.json()) as { id: string; name: string; error?: string }
      if (!res.ok) throw new Error(data.error || 'Failed to create home')

      setNewHomeName('')
      setHomes((prev) => [data, ...prev])
      setSelectedHomeId(data.id)
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Error creating home')
    } finally {
      setSubmitting(false)
    }
  }

  // Add a member
  const handleAddMember = async (e: FormEvent) => {
    e.preventDefault()
    if (!newMemberName.trim() || !selectedHomeId) return
    setSubmitting(true)
    setActionError(null)
    try {
      const res = await fetchWithTimeout(`/api/homes/${selectedHomeId}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newMemberName.trim() }),
      })
      const data = (await res.json()) as MemberItem & { error?: string }
      if (!res.ok) throw new Error(data.error || 'Failed to add member')

      setNewMemberName('')
      await loadHomeDetails(selectedHomeId)
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Error adding member')
    } finally {
      setSubmitting(false)
    }
  }

  // Create a bill
  const handleCreateBill = async (e: FormEvent) => {
    e.preventDefault()
    if (!newBillTitle.trim() || !newBillAmount || !selectedHomeId) return
    setActionError(null)

    const parsedDollars = Number.parseFloat(newBillAmount)
    if (Number.isNaN(parsedDollars) || parsedDollars <= 0) {
      setActionError('Please enter a valid bill amount greater than $0.00')
      return
    }

    const totalCents = Math.round(parsedDollars * 100)
    if (!Number.isSafeInteger(totalCents) || totalCents <= 0) {
      setActionError('Total amount must be a valid whole number of cents')
      return
    }

    setSubmitting(true)
    try {
      const res = await fetchWithTimeout(`/api/homes/${selectedHomeId}/bills`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newBillTitle.trim(),
          totalCents,
        }),
      })
      const data = (await res.json()) as BillItem & { error?: string }
      if (!res.ok) throw new Error(data.error || 'Failed to create bill')

      setNewBillTitle('')
      setNewBillAmount('')
      await loadHomeDetails(selectedHomeId)
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Error creating bill')
    } finally {
      setSubmitting(false)
    }
  }

  // Pay a share
  const handlePayShare = async (billId: string, shareId: string) => {
    setPayingShareId(shareId)
    setActionError(null)

    // Reuse existing idempotency key for this share if retrying, otherwise create one
    let idempotencyKey = shareIdempotencyKeys[shareId]
    if (!idempotencyKey) {
      idempotencyKey = crypto.randomUUID()
      setShareIdempotencyKeys((prev) => ({ ...prev, [shareId]: idempotencyKey }))
    }

    try {
      const res = await fetchWithTimeout(`/api/bills/${billId}/shares/${shareId}/pay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
      })
      const data = (await res.json()) as ShareItem & { error?: string }

      // Treat 409 as already paid: refetch true server state instead of scary error
      if (res.status === 409) {
        setShareIdempotencyKeys((prev) => {
          const next = { ...prev }
          delete next[shareId]
          return next
        })
        if (selectedHomeId) {
          await loadHomeDetails(selectedHomeId)
        }
        return
      }

      if (!res.ok) {
        throw new Error(data.error || `Payment failed (HTTP ${res.status})`)
      }

      // Success: clear the idempotency key for this share
      setShareIdempotencyKeys((prev) => {
        const next = { ...prev }
        delete next[shareId]
        return next
      })

      // Optimistically update the share in place to paid state
      setBills((prevBills) =>
        prevBills.map((b) => {
          if (b.id !== billId) return b
          return {
            ...b,
            shares: b.shares.map((s) => (s.id === shareId ? { ...s, paidAt: data.paidAt } : s)),
          }
        }),
      )

      // Refresh balances in background
      if (selectedHomeId) {
        const balRes = await fetchWithTimeout(`/api/homes/${selectedHomeId}/balances`)
        if (balRes.ok) {
          const balData = (await balRes.json()) as { balances?: BalanceItem[] }
          setBalances(balData.balances ?? [])
        }
      }
    } catch (err: unknown) {
      // Refetch true server state first: the payment may have succeeded before the client failed.
      // The reload clears old errors, so the payment error is set after it.
      if (selectedHomeId) {
        await loadHomeDetails(selectedHomeId)
      }
      setActionError(err instanceof Error ? err.message : 'Payment request failed')
    } finally {
      setPayingShareId(null)
    }
  }

  const selectedHome = homes.find((h) => h.id === selectedHomeId)
  const colorOf = (memberId: string) => {
    const index = members.findIndex((m) => m.id === memberId)
    return MEMBER_COLORS[Math.max(index, 0) % MEMBER_COLORS.length] ?? '#2f4bd8'
  }
  const outstandingCents = balances.reduce((sum, b) => sum + b.outstandingCents, 0)
  const draftCents = Math.round(Number.parseFloat(newBillAmount) * 100)
  const draft =
    Number.isSafeInteger(draftCents) && draftCents > 0 && members.length > 0
      ? splitCents(draftCents, members.length)
      : null

  return (
    <main className="shell">
      <header className="topbar">
        <h1 className="brand">Splitboard</h1>
        {homes.length > 0 && (
          <label className="picker">
            <span>Home</span>
            <select value={selectedHomeId} onChange={(e) => setSelectedHomeId(e.target.value)}>
              {homes.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>

      {globalError && (
        <div className="alert" role="alert">
          <span>{globalError}</span>
          <button type="button" onClick={loadHomes} className="btn">
            Try again
          </button>
        </div>
      )}

      {actionError && (
        <div className="alert" role="alert">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="btn">
            Dismiss
          </button>
        </div>
      )}

      {loadingHomes ? (
        <output className="loading">
          <span className="spinner" />
          Loading your homes
        </output>
      ) : homes.length === 0 ? (
        <section className="welcome">
          <h2>Split the house bills without the awkward maths</h2>
          <p>Name your home, add the people in it, then add a bill. Everyone sees their share.</p>
          <form onSubmit={handleCreateHome} className="inline-form">
            <input
              aria-label="Home name"
              placeholder="Flat 4B"
              value={newHomeName}
              onChange={(e) => setNewHomeName(e.target.value)}
              required
            />
            <button type="submit" disabled={submitting} className="btn btn-primary">
              {submitting ? 'Creating home' : 'Create home'}
            </button>
          </form>
        </section>
      ) : (
        <>
          <section className="summary">
            <h2>
              {selectedHome?.name}
              <span>
                {outstandingCents > 0
                  ? `${formatCents(outstandingCents)} still to be paid`
                  : bills.length > 0
                    ? 'Everything is paid'
                    : 'No bills yet'}
              </span>
            </h2>
            {balances.length > 0 && (
              <ul className="people">
                {balances.map((b) => (
                  <li key={b.memberId}>
                    <Avatar name={b.name} color={colorOf(b.memberId)} />
                    <span className="who">{b.name}</span>
                    <span className={b.outstandingCents > 0 ? 'owes' : 'clear'}>
                      {b.outstandingCents > 0
                        ? `owes ${formatCents(b.outstandingCents)}`
                        : 'owes nothing'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="columns">
            <aside className="side">
              <div className="panel">
                <h3>Add a bill</h3>
                {members.length === 0 ? (
                  <p className="muted">Add a person first, then you can split a bill.</p>
                ) : (
                  <form onSubmit={handleCreateBill} className="stack">
                    <label>
                      <span>What is it for?</span>
                      <input
                        placeholder="Electricity"
                        value={newBillTitle}
                        onChange={(e) => setNewBillTitle(e.target.value)}
                        required
                      />
                    </label>
                    <label>
                      <span>Total amount ($)</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        min="0.01"
                        placeholder="50.00"
                        value={newBillAmount}
                        onChange={(e) => setNewBillAmount(e.target.value)}
                        required
                      />
                    </label>
                    {draft && (
                      <ul className="draft">
                        {members.map((m, i) => (
                          <li key={m.id}>
                            <span className="dot" style={{ background: colorOf(m.id) }} />
                            {m.name}
                            <strong>{formatCents(draft[i] ?? 0)}</strong>
                          </li>
                        ))}
                      </ul>
                    )}
                    <button type="submit" disabled={submitting} className="btn btn-primary">
                      {submitting ? 'Adding bill' : 'Add bill'}
                    </button>
                  </form>
                )}
              </div>

              <div className="panel">
                <h3>Add a person</h3>
                <form onSubmit={handleAddMember} className="inline-form">
                  <input
                    aria-label="Person's name"
                    placeholder="Name"
                    value={newMemberName}
                    onChange={(e) => setNewMemberName(e.target.value)}
                    required
                  />
                  <button type="submit" disabled={submitting} className="btn">
                    Add
                  </button>
                </form>
                <h3>Start another home</h3>
                <form onSubmit={handleCreateHome} className="inline-form">
                  <input
                    aria-label="New home name"
                    placeholder="Home name"
                    value={newHomeName}
                    onChange={(e) => setNewHomeName(e.target.value)}
                  />
                  <button type="submit" disabled={submitting || !newHomeName.trim()} className="btn">
                    Create
                  </button>
                </form>
              </div>
            </aside>

            <section className="bills" aria-label="Bills">
              <div className="bills-head">
                <h3>Bills</h3>
                <button
                  type="button"
                  onClick={() => loadHomeDetails(selectedHomeId)}
                  disabled={loadingDetails}
                  className="btn"
                >
                  {loadingDetails ? 'Refreshing' : 'Refresh'}
                </button>
              </div>

              {loadingDetails ? (
                <output className="loading">
                  <span className="spinner" />
                  Loading bills
                </output>
              ) : bills.length === 0 ? (
                <p className="empty">
                  Nothing to split yet. Add the first bill and each person's share shows up here.
                </p>
              ) : (
                bills.map((bill) => {
                  const paid = bill.shares.filter((s) => s.paidAt !== null).length
                  return (
                    <article key={bill.id} className="bill">
                      <div className="bill-head">
                        <h4>{bill.title}</h4>
                        <strong>{formatCents(bill.totalCents)}</strong>
                      </div>
                      <div className="splitbar" aria-hidden="true">
                        {bill.shares.map((share) => (
                          <span
                            key={share.id}
                            className={share.paidAt ? 'seg paid' : 'seg'}
                            style={{ flexGrow: share.amountCents, color: colorOf(share.memberId) }}
                          />
                        ))}
                      </div>
                      <p className="muted">
                        {paid === bill.shares.length
                          ? 'All shares paid'
                          : `${paid} of ${bill.shares.length} shares paid`}
                      </p>
                      <ul className="shares">
                        {bill.shares.map((share) => (
                          <li key={share.id}>
                            <Avatar
                              name={share.memberName || 'Member'}
                              color={colorOf(share.memberId)}
                            />
                            <span className="who">{share.memberName || 'Member'}</span>
                            <span className="amount">{formatCents(share.amountCents)}</span>
                            {share.paidAt ? (
                              <span className="clear">
                                Paid{' '}
                                {new Date(share.paidAt).toLocaleDateString(undefined, {
                                  day: 'numeric',
                                  month: 'short',
                                })}
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={payingShareId === share.id}
                                onClick={() => handlePayShare(bill.id, share.id)}
                                className="btn btn-pay"
                              >
                                {payingShareId === share.id ? 'Saving' : 'Mark paid'}
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </article>
                  )
                })
              )}
            </section>
          </div>
        </>
      )}

      <footer className="note">
        Public demo: anyone with the link can see and change these homes, so do not enter real
        details. No money moves.
      </footer>
    </main>
  )
}
