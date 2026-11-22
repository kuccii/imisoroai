'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { ArrowDownToLine, ArrowUpRight, Check, Clipboard, FileUp, FileText, ListChecks, Menu, Percent, Plus, Settings, Users, Wallet, X } from 'lucide-react'
import type { Language } from '@/lib/i18n'
import { translate } from '@/lib/i18n'
import { InvoiceOcrWorkspace } from '@/components/invoice-ocr-workspace'

type RecordRow = { id: string; kind: string; supplier: string; tin: string; reference: string; recordDate: string; amount: number; vat: number | null; phone: string | null; userTag: string | null; chaseStatus: string; confirmed: boolean }
type Match = { group: string; purchaseIds: string[]; paymentIds: string[]; reason: string; confidence: number; confirmed: boolean }
type Data = { records: RecordRow[]; mappings: { normalizedName: string; canonicalName: string; confirmed: boolean; phone: string | null }[]; matches: Match[]; metrics: { unsupportedRwf: number; chasedRwf: number; recoveredRwf: number; inputVatRwf: number }; needsConsent?: boolean; activeClientId?: string; demoMode?: boolean }
type ClientData = { clients: { id: string; displayName: string; tin: string; role: string; consentActive: boolean; consentRecordedAt: string | null }[]; activeClientId: string | null; activeClient: { id: string; displayName: string; consentActive: boolean; role: string } | null }
type LedgerEntry = { id: string; expenseDate: string; supplier: string; tin: string; reference: string; amountRwf: number; reason: string; evidenceDescription: string; reviewStatus: string; sourceRecordId: string | null }
type ReminderPreferences = { preferences: { channel: 'email' | 'whatsapp' | 'sms'; optIn: boolean; destination: string | null }[]; adaptersConfigured: string[] }
type TabularPreview = { headers: string[]; rows: string[][]; rowCount: number }
type SaleRow = { id: string; saleDate: string; counterparty: string; reference: string; amountRwf: number; vatRwf: number }
type VatData = { sales: SaleRow[]; outputVatRwf: number; inputVatRwf: number; netVatRwf: number; needsConsent?: boolean }
const fetcher = async (url: string) => { const response = await fetch(url); if (!response.ok) throw new Error('Request failed.'); return response.json() }
const amount = (value: number) => new Intl.NumberFormat('en-RW', { style: 'currency', currency: 'RWF', maximumFractionDigits: 0 }).format(value)
const normalize = (value: string) => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
type Section = 'Missing' | 'Imports' | 'Invoices & OCR' | 'Suppliers' | 'Ledger draft' | 'VAT position' | 'Exports' | 'Deadlines' | 'Settings'
const navigation: { label: Section; icon: typeof ListChecks }[] = [
  { label: 'Missing', icon: ListChecks }, { label: 'Imports', icon: FileUp }, { label: 'Invoices & OCR', icon: FileText }, { label: 'Suppliers', icon: Users }, { label: 'Ledger draft', icon: Wallet }, { label: 'VAT position', icon: Percent }, { label: 'Exports', icon: ArrowDownToLine }, { label: 'Deadlines', icon: ListChecks }, { label: 'Settings', icon: Settings },
]
const templates: Record<Language, string> = {
  en: 'Hello, we are reconciling our purchase records for {date}. Could you please send the EBM receipt for {amount} RWF ({reference})? Thank you.',
  rw: 'Muraho, turimo kugenzura inyandiko z’ibyo twaguze byo ku wa {date}. Mwaduha inyemezabuguzi ya EBM ya {amount} RWF ({reference})? Murakoze.',
  fr: 'Bonjour, nous vérifions nos achats du {date}. Pourriez-vous nous envoyer le reçu EBM de {amount} RWF ({reference}) ? Merci.',
}

export function MissingFirstWorkspace({ userName, initialLanguage = 'en' }: { userName: string; initialLanguage?: Language }) {
  const { data: clientData, mutate: mutateClients } = useSWR<ClientData>('/api/clients', fetcher)
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null)
  const [demoMode, setDemoMode] = useState(false)
  const [section, setSection] = useState<Section>('Missing')
  const activeClientId = selectedClientId || clientData?.activeClientId || undefined
  const { data, error, mutate } = useSWR<Data>(activeClientId ? `/api/imports?clientId=${encodeURIComponent(activeClientId)}&demo=${demoMode}&view=${encodeURIComponent(section)}` : null, fetcher)
  const { data: taskData, mutate: mutateTasks } = useSWR<{ tasks: { id: string; title: string; description: string; dueDate: string; status: string }[] }>(activeClientId ? `/api/compliance?clientId=${encodeURIComponent(activeClientId)}` : null, fetcher)
  const { data: ledgerData, mutate: mutateLedger } = useSWR<{ entries: LedgerEntry[] }>(activeClientId ? `/api/ledger-draft?clientId=${encodeURIComponent(activeClientId)}` : null, fetcher)
  const { data: reminderData, mutate: mutateReminders } = useSWR<ReminderPreferences>(activeClientId ? `/api/reminder-preferences?clientId=${encodeURIComponent(activeClientId)}` : null, fetcher)
  const { data: vatData, mutate: mutateVat } = useSWR<VatData>(activeClientId ? `/api/sales?clientId=${encodeURIComponent(activeClientId)}&demo=${demoMode}` : null, fetcher)
  const [language, setLanguage] = useState<Language>(initialLanguage)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [kind, setKind] = useState<'rra_purchases' | 'payments'>('rra_purchases')
  const [file, setFile] = useState<File | null>(null)
  const [pasted, setPasted] = useState('')
  const [preview, setPreview] = useState<TabularPreview | null>(null)
  const [mapping, setMapping] = useState<Record<string, number | undefined>>({})
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [manual, setManual] = useState({ supplier: '', date: new Date().toISOString().slice(0, 10), amount: '', phone: '' })
  const [supplierForm, setSupplierForm] = useState({ alias: '', canonical: '', tin: '', phone: '' })
  const [clientForm, setClientForm] = useState({ displayName: '', tin: '', consentConfirmed: false, accountantEmail: '' })
  const [ledgerForm, setLedgerForm] = useState({ sourceRecordId: '', expenseDate: new Date().toISOString().slice(0, 10), supplier: '', tin: '', reference: '', amountRwf: '', reason: '', evidenceDescription: '' })
  const [taskForm, setTaskForm] = useState({ title: '', description: '', dueDate: new Date().toISOString().slice(0, 10) })
  const [saleForm, setSaleForm] = useState({ saleDate: new Date().toISOString().slice(0, 10), counterparty: '', reference: '', amountRwf: '', vatRwf: '' })
  const [reminderDestinations, setReminderDestinations] = useState<Record<string, string>>({})
  const t = (text: string) => translate(language, text)
  const records = data?.records ?? []
  const activeClient = clientData?.clients.find(client => client.id === activeClientId) ?? null
  const payments = records.filter(record => record.kind === 'payments')
  const missingMatches = data?.matches.filter(match => match.group === 'missing_at_rra' || match.group === 'likely_no_ebm_possible') ?? []
  const missingRows = missingMatches.flatMap(match => match.paymentIds.map(id => ({ record: payments.find(row => row.id === id), match }))).filter((item): item is { record: RecordRow; match: Match } => Boolean(item.record))
  const pendingSupplierNames = useMemo(() => [...new Set(records.map(row => row.supplier))].filter(name => !data?.mappings.some(item => item.confirmed && item.normalizedName === normalize(name))), [records, data?.mappings])
  const groups: { key: string; title: string; matches: Match[] }[] = [
    { key: 'supported', title: 'Supported · internal suggestion', matches: data?.matches.filter(item => item.group === 'supported') ?? [] },
    { key: 'missing_at_rra', title: 'Missing at RRA', matches: data?.matches.filter(item => item.group === 'missing_at_rra') ?? [] },
    { key: 'likely_no_ebm_possible', title: 'Likely no-EBM-possible · user-tagged', matches: data?.matches.filter(item => item.group === 'likely_no_ebm_possible') ?? [] },
    { key: 'in_rra_not_in_books', title: 'In RRA but not in books', matches: data?.matches.filter(item => item.group === 'in_rra_not_in_books') ?? [] },
    { key: 'needs_review', title: 'Needs human review · ambiguous', matches: data?.matches.filter(item => item.group === 'needs_review') ?? [] },
  ]

  const sendImport = async (previewOnly: boolean) => {
    const form = new FormData()
    form.set('kind', kind)
    if (activeClientId) form.set('clientId', activeClientId)
    form.set('demoOnly', String(demoMode))
    if (file) form.set('file', file)
    else form.set('pasted', pasted)
    if (previewOnly) form.set('preview', 'true')
    else form.set('mapping', JSON.stringify(mapping))
    setBusy(true); setMessage('')
    try {
      const response = await fetch('/api/imports', { method: 'POST', body: form })
      const result = await response.json()
      if (!response.ok) throw new Error(result.rowErrors?.join(' ') || result.error || 'Import failed.')
      if (previewOnly) {
        setPreview(result)
        const headers = (result.headers as string[]).map(normalize)
        const guess = (terms: string[]) => { const index = headers.findIndex(header => terms.some(term => header.includes(term))); return index < 0 ? undefined : index }
        setMapping({ supplier: guess(['supplier', 'vendor', 'merchant', 'counterparty', 'name']), date: guess(['date', 'transactiondate']), amount: guess(['amount', 'total', 'gross', 'paid']), tin: guess(['tin', 'taxpayer']), receiptNumber: guess(['receipt', 'invoice', 'reference', 'number']), vat: guess(['vat', 'tax']), phone: guess(['phone', 'mobile']) })
      } else {
        setPreview(null); setFile(null); setPasted(''); setMessage(`${result.imported} rows imported. Suggestions remain internal and need review.`); await mutate()
      }
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Could not complete the import.') }
    finally { setBusy(false) }
  }

  const loadDemo = async () => {
    if (!activeClientId) return
    setBusy(true); setMessage('')
    try {
      const response = await fetch('/api/demo-seed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId: activeClientId }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not load the sample scenario.')
      setDemoMode(true)
      setSection('Missing')
      setMessage('Fictional sample rows loaded in an isolated demo view. No real RRA or bank data is included.')
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Could not load the sample scenario.') }
    finally { setBusy(false) }
  }

  const update = async (body: Record<string, unknown>) => {
    if (!activeClientId) throw new Error('Choose a client first.')
    const response = await fetch('/api/imports', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, clientId: activeClientId, demoOnly: demoMode }) })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || 'Could not save this change.')
    await mutate()
  }

  const createTask = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!activeClientId) return
    const response = await fetch('/api/compliance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...taskForm, clientId: activeClientId }) })
    const result = await response.json()
    if (!response.ok) { setMessage(result.error || 'Could not create reminder.'); return }
    setTaskForm({ title: '', description: '', dueDate: new Date().toISOString().slice(0, 10) })
    setMessage('In-app reminder saved. Verify official tax deadlines separately.')
    await mutateTasks()
  }

  const recordSale = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!activeClientId) return
    const response = await fetch('/api/sales', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: activeClientId, demoOnly: demoMode, saleDate: saleForm.saleDate, counterparty: saleForm.counterparty, reference: saleForm.reference, amountRwf: Number(saleForm.amountRwf), vatRwf: Number(saleForm.vatRwf || 0) }),
    })
    const result = await response.json()
    if (!response.ok) { setMessage(result.error || 'Could not record the sale.'); return }
    setSaleForm({ saleDate: new Date().toISOString().slice(0, 10), counterparty: '', reference: '', amountRwf: '', vatRwf: '' })
    setMessage('Sale recorded. This updates your VAT position estimate only — it is not a fiscalized sale or an RRA filing.')
    await mutateVat()
  }

  const updateTask = async (taskId: string, status: 'open' | 'completed') => {
    if (!activeClientId) return
    const response = await fetch('/api/compliance', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId: activeClientId, taskId, status }) })
    const result = await response.json()
    if (!response.ok) { setMessage(result.error || 'Could not update reminder.'); return }
    await mutateTasks()
  }

  const saveReminderPreference = async (channel: 'email' | 'whatsapp' | 'sms', optIn: boolean) => {
    if (!activeClientId) return
    const current = reminderData?.preferences.find(item => item.channel === channel)
    const destination = reminderDestinations[channel] ?? current?.destination ?? ''
    const response = await fetch('/api/reminder-preferences', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId: activeClientId, channel, optIn, destination }) })
    const result = await response.json()
    if (!response.ok) { setMessage(result.error || 'Could not save reminder preference.'); return }
    await mutateReminders()
    setMessage(optIn ? 'Opt-in saved. No delivery provider is configured, so no reminder will be sent.' : 'Reminder channel opted out.')
  }

  const clientAction = async (body: Record<string, unknown>) => {
    const response = await fetch('/api/clients', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || 'Could not update client access.')
    await mutateClients()
    await mutate()
    return result
  }

  const addManual = async (event: React.FormEvent) => {
    event.preventDefault()
    const safeCell = (value: string) => value.replace(/[\t\r\n]/g, ' ').trim()
    const manualRow = `Supplier\tDate\tAmount\tPhone\n${safeCell(manual.supplier)}\t${safeCell(manual.date)}\t${safeCell(manual.amount)}\t${safeCell(manual.phone)}`
    setPasted(manualRow)
    setFile(null); setKind('payments')
    const form = new FormData()
    form.set('kind', 'payments')
    if (activeClientId) form.set('clientId', activeClientId)
    form.set('demoOnly', String(demoMode))
    form.set('pasted', manualRow)
    form.set('mapping', JSON.stringify({ supplier: 0, date: 1, amount: 2, phone: 3 }))
    setBusy(true); setMessage('')
    try {
      const response = await fetch('/api/imports', { method: 'POST', body: form })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not save the payment.')
      setManual({ supplier: '', date: new Date().toISOString().slice(0, 10), amount: '', phone: '' })
      setMessage('Payment saved. Match suggestions need human review.'); setSection('Missing'); await mutate()
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Could not save payment.') }
    finally { setBusy(false) }
  }

  const createLedgerEntry = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!activeClientId) return
    setBusy(true)
    try {
      const response = await fetch('/api/ledger-draft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...ledgerForm, clientId: activeClientId, amountRwf: Number(ledgerForm.amountRwf), sourceRecordId: ledgerForm.sourceRecordId || undefined }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not create ledger draft.')
      setLedgerForm({ sourceRecordId: '', expenseDate: new Date().toISOString().slice(0, 10), supplier: '', tin: '', reference: '', amountRwf: '', reason: '', evidenceDescription: '' })
      setMessage('Ledger draft saved for human review. This is not a tax determination.')
      await mutateLedger()
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Could not create ledger draft.') }
    finally { setBusy(false) }
  }

  const downloadLedger = async (format: 'csv' | 'xlsx') => {
    if (!activeClientId) return
    try {
      const response = await fetch(`/api/ledger-draft/export?clientId=${encodeURIComponent(activeClientId)}&format=${format}`)
      if (!response.ok) throw new Error('Could not export the ledger draft.')
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement('a'); link.href = url; link.download = `imisoro-ledger-draft.${format}`; link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Could not export.') }
  }

  const copyChase = async (record: RecordRow) => {
    const text = templates[language].replace('{date}', record.recordDate).replace('{amount}', new Intl.NumberFormat('en-RW').format(record.amount)).replace('{reference}', record.reference || 'purchase')
    await navigator.clipboard.writeText(text)
    setMessage(language === 'en' ? 'Message copied. Review it before sending.' : language === 'rw' ? 'Ubutumwa bwakoporowe. Banza ubusuzume mbere yo kubwohereza. Ikinyarwanda gikeneye gusuzumwa n’umuvugizi kavukire.' : 'Message copiée. Relisez-la avant envoi. Le français doit être vérifié par une personne de langue maternelle.')
  }

  return <div className="min-h-screen bg-[#f4f7f3] text-[#10251f]">
    {mobileOpen && <button aria-label="Close navigation" onClick={() => setMobileOpen(false)} className="fixed inset-0 z-30 bg-black/30 lg:hidden" />}
    <aside className={`fixed inset-y-0 left-0 z-40 flex w-[260px] flex-col border-r border-[#dce9e1] bg-white px-4 py-5 transition-transform lg:translate-x-0 ${mobileOpen ? 'translate-x-0' : '-translate-x-full'}`}>
      <a href="/dashboard" className="flex items-center gap-3 rounded-xl px-2 py-2"><span className="flex size-10 items-center justify-center rounded-xl bg-[#0f5c49] text-white"><ListChecks className="size-5" /></span><span><strong className="block text-sm">Imisoro AI</strong><small className="text-[10px] text-[#678078]">Tax evidence workspace</small></span></a>
      <div className="mt-7 rounded-xl bg-[#f4f8f5] p-3"><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#678078]">Workspace</p><p className="mt-1 truncate text-sm font-semibold">{userName}</p><p className="text-xs text-[#678078]">What&apos;s missing first</p></div>
      <nav aria-label="Main navigation" className="mt-6 flex flex-col gap-1">{navigation.filter(({ label }) => !demoMode || label === 'Missing' || label === 'Imports').map(({ label, icon: Icon }) => <button key={label} onClick={() => { setSection(label); setMobileOpen(false) }} className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold ${section === label ? 'bg-[#dff3e9] text-[#0f8062]' : 'text-[#587069] hover:bg-[#f4f8f5]'}`}><Icon className="size-4" />{label}</button>)}</nav>
      <p className="mt-auto rounded-xl bg-[#10251f] p-4 text-xs leading-5 text-white/75">Internal evidence workflow only. No e-Tax access or return submission.</p>
    </aside>
    <div className="lg:pl-[260px]">
      <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-[#dce9e1] bg-[#f4f7f3]/95 px-4 backdrop-blur md:px-8"><button aria-label="Open navigation" onClick={() => setMobileOpen(true)} className="rounded-lg border border-[#c8ddd2] bg-white p-2 lg:hidden"><Menu className="size-4" /></button><div className="ml-auto flex items-center gap-2">{demoMode && <span className="rounded-full bg-[#fff5dc] px-2 py-1 text-[10px] font-bold text-[#765821]">Demo data</span>}<select aria-label="Client workspace" value={activeClientId ?? ''} onChange={event => { setDemoMode(false); setSelectedClientId(event.target.value) }} className="h-9 max-w-[160px] rounded-lg border border-[#dce9e1] bg-white px-2 text-xs">{clientData?.clients.map(client => <option key={client.id} value={client.id}>{client.displayName}</option>)}</select><select aria-label="Language" value={language} onChange={event => setLanguage(event.target.value as Language)} className="h-9 rounded-lg border border-[#dce9e1] bg-white px-2 text-xs"><option value="en">English</option><option value="rw">Kinyarwanda</option><option value="fr">Français</option></select><span className="hidden text-xs text-[#678078] sm:inline">{userName}</span></div></header>
      <main className="mx-auto max-w-6xl p-4 md:p-8">
        <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-[#0f8062]">{section === 'Missing' ? 'Your next actions' : section === 'Invoices & OCR' ? 'Capture and verify source documents' : 'Tax evidence workspace'}</p><h1 className="mt-2 text-3xl font-bold tracking-[-0.045em]">{section === 'Missing' ? `What’s missing, ${userName.split(' ')[0]}?` : t(section)}</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-[#678078]">{section === 'Missing' ? 'Compare what was paid with the imported purchase list. Review the gaps and decide which suppliers to contact.' : section === 'Imports' ? 'Bring in the records you already have. Formats are user-provided and not verified RRA exports.' : section === 'Invoices & OCR' ? 'Upload purchase invoices and expense receipts, then review every extracted value against its original.' : 'Keep the work focused on what needs review and what to do next.'}</p></div>{section === 'Missing' && <button onClick={() => setSection('Imports')} className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#0f5c49] px-4 text-sm font-bold text-white"><Plus className="size-4" /> Import records</button>}</div>
        {message && <div role="status" className="mt-5 flex items-start justify-between gap-4 rounded-xl border border-[#c8ddd2] bg-white p-3 text-sm">{message}<button aria-label="Dismiss" onClick={() => setMessage('')}><X className="size-4" /></button></div>}
        {error && <div role="alert" className="mt-5 rounded-xl border border-[#edc7bd] bg-white p-4 text-sm text-[#923f34]">Could not load your evidence. Refresh and try again.</div>}
        {activeClient && !activeClient.consentActive && <div role="alert" className="mt-5 flex flex-col justify-between gap-3 rounded-xl border border-[#ead9b8] bg-[#fff9ec] p-4 sm:flex-row sm:items-center"><div><p className="text-sm font-bold">Client consent is not recorded</p><p className="mt-1 text-xs leading-5 text-[#765821]">Imports and evidence remain unavailable until the owner confirms they are authorized to provide and process this client&apos;s records.</p></div>{activeClient.role === 'owner' && <button onClick={() => void clientAction({ action: 'record_consent', clientId: activeClient.id, consentConfirmed: true }).then(() => setMessage('Consent record saved.')).catch(reason => setMessage(reason.message))} className="h-10 shrink-0 rounded-lg bg-[#0f5c49] px-4 text-xs font-bold text-white">Record owner consent</button>}</div>}
        {section === 'Missing' && <> 
          <div className="mt-7 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><Metric title="Unsupported amount" value={amount(data?.metrics.unsupportedRwf ?? 0)} detail="Internal missing-list estimate" /><Metric title="Chased" value={amount(data?.metrics.chasedRwf ?? 0)} detail="Manually marked as chased" /><Metric title="Recovered" value={amount(data?.metrics.recoveredRwf ?? 0)} detail="Confirmed after a later import" /><Metric title="Input VAT evidence" value={amount(data?.metrics.inputVatRwf ?? 0)} detail="Confirmed supported purchases only; output VAT is not calculated" /></div>
          <section className="mt-7 rounded-2xl border border-[#dce9e1] bg-white p-4 md:p-6"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold">Supplier chase list</h2><p className="mt-1 text-xs text-[#678078]">Each match is an internal suggestion; confirm against source documents.</p></div><span className="rounded-full bg-[#fff5dc] px-3 py-1.5 text-xs font-semibold text-[#765821]">{missingRows.length} to review</span></div>
            {missingRows.length === 0 ? <div className="mt-5 rounded-xl bg-[#f4f8f5] p-6 text-sm text-[#678078]">No gaps yet. Import a purchase list and a payment statement to see what may be missing.</div> : <div className="mt-4 flex flex-col gap-3">{missingRows.map(({ record, match }) => <article key={record.id} className="rounded-xl border border-[#e5eee8] p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><h3 className="font-bold">{record.supplier}</h3><span className="rounded-full bg-[#fff5dc] px-2 py-1 text-[10px] font-bold text-[#765821]">{record.userTag ? 'User-tagged' : 'Missing at RRA · suggested'}</span></div><p className="mt-1 text-xs text-[#678078]">{record.recordDate} · {record.reference || 'No reference'} · {amount(record.amount)}</p><p className="mt-2 max-w-2xl text-xs leading-5 text-[#587069]">{match.reason} Confidence: {Math.round(match.confidence * 100)}%. This is not a tax decision.</p></div><select aria-label={`Chase status for ${record.supplier}`} value={record.chaseStatus} onChange={event => void update({ action: 'chase_status', recordId: record.id, status: event.target.value }).catch(reason => setMessage(reason.message))} className="h-9 rounded-lg border border-[#dce9e1] bg-white px-2 text-xs"><option value="not_chased">Not chased</option><option value="chased">Chased</option><option value="complied">Supplier complied</option><option value="no_response">No response</option></select></div>
                <div className="mt-4 flex flex-wrap gap-2"><button onClick={() => void copyChase(record).catch(() => setMessage('Clipboard unavailable. Select and copy the message manually.'))} className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#c8ddd2] px-3 text-xs font-semibold"><Clipboard className="size-3.5" /> Copy message</button>{record.phone && <a href={`https://wa.me/${record.phone.replace(/\D/g, '')}?text=${encodeURIComponent(templates[language].replace('{date}', record.recordDate).replace('{amount}', String(record.amount)).replace('{reference}', record.reference || 'purchase'))}`} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#c8ddd2] px-3 text-xs font-semibold">Open WhatsApp <ArrowUpRight className="size-3.5" /></a>}<button onClick={() => void update({ action: 'tag_possible', recordId: record.id, enabled: !record.userTag }).catch(reason => setMessage(reason.message))} className="inline-flex h-9 items-center rounded-lg border border-[#c8ddd2] px-3 text-xs font-semibold">{record.userTag ? 'Remove no-EBM tag' : 'Tag likely no-EBM-possible'}</button></div>
                {language !== 'en' && <p className="mt-3 text-[11px] font-medium text-[#8a6725]">{language === 'rw' ? 'Kinyarwanda template needs native-speaker review.' : 'French template needs native-speaker review.'}</p>}
              </article>)}</div>}
          </section>
          <section className="mt-7 grid gap-3 md:grid-cols-2">{groups.map(group => <details key={group.key} className="rounded-xl border border-[#dce9e1] bg-white p-4"><summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-bold">{group.title}<span className="rounded-full bg-[#f4f8f5] px-2 py-1 text-xs">{group.matches.length}</span></summary><div className="mt-3 flex flex-col gap-2">{group.matches.slice(0, 30).map((match, index) => <div key={`${group.key}-${index}`} className="rounded-lg bg-[#f7faf8] p-3 text-xs"><p className="font-semibold">{[...match.paymentIds, ...match.purchaseIds].map(id => records.find(row => row.id === id)?.supplier).filter(Boolean).join(' ↔ ') || 'Evidence record'}</p><p className="mt-1 text-[#678078]">{match.reason} · {Math.round(match.confidence * 100)}% confidence</p>{!match.confirmed && match.group !== 'missing_at_rra' && match.group !== 'in_rra_not_in_books' && <button onClick={() => void update({ action: 'confirm_match', recordIds: [...match.paymentIds, ...match.purchaseIds] }).catch(reason => setMessage(reason.message))} className="mt-2 inline-flex items-center gap-1 font-semibold text-[#0f8062]"><Check className="size-3" /> Confirm internal match</button>}</div>)}{group.matches.length === 0 && <p className="text-xs text-[#789087]">Nothing in this group.</p>}</div></details>)}</section>
        </>}
        {section === 'Invoices & OCR' && <InvoiceOcrWorkspace clientId={activeClientId} canProcess={Boolean(activeClient?.consentActive) && !demoMode} />}
        {section === 'Imports' && <div className="mt-7 grid gap-5 xl:grid-cols-[0.8fr_1.2fr]"><section className="flex flex-col justify-between gap-3 rounded-2xl border border-[#c8ddd2] bg-[#eff8f2] p-4 sm:flex-row sm:items-center xl:col-span-2"><div><h2 className="text-sm font-bold">Try the sample scenario</h2><p className="mt-1 text-xs leading-5 text-[#678078]">Fictional purchase-list and payment rows, isolated from real imports.</p></div><div className="flex gap-2">{demoMode && <button onClick={() => setDemoMode(false)} className="h-9 rounded-lg border border-[#c8ddd2] bg-white px-3 text-xs font-semibold">Exit demo</button>}<button disabled={busy || !activeClientId || demoMode} onClick={() => void loadDemo()} className="h-9 rounded-lg bg-[#0f5c49] px-3 text-xs font-bold text-white disabled:opacity-50">{demoMode ? 'Demo loaded' : 'Load sample demo'}</button></div></section><section className="rounded-2xl border border-[#dce9e1] bg-white p-5"><h2 className="text-lg font-bold">Add a payment manually</h2><p className="mt-1 text-xs leading-5 text-[#678078]">For a cash expense or a single statement line.</p><form onSubmit={addManual} className="mt-4 flex flex-col gap-3">{([['Supplier / counterparty', 'supplier'], ['Date', 'date'], ['Amount RWF', 'amount'], ['Phone (optional)', 'phone']] as const).map(([label, key]) => <label key={key} className="grid gap-1 text-xs font-semibold">{label}<input required={key !== 'phone'} type={key === 'date' ? 'date' : key === 'amount' ? 'number' : 'text'} min={key === 'amount' ? '0' : undefined} value={manual[key]} onChange={event => setManual(current => ({ ...current, [key]: event.target.value }))} className="h-10 rounded-lg border border-[#dce9e1] px-3 text-sm" /></label>)}<button disabled={busy} className="h-10 rounded-lg bg-[#0f5c49] px-4 text-sm font-bold text-white disabled:opacity-60">Save payment</button></form></section>
          <section className="rounded-2xl border border-[#dce9e1] bg-white p-5"><h2 className="text-lg font-bold">Import a purchase list or statement</h2><p className="mt-1 text-xs leading-5 text-[#678078]">CSV/XLSX files or paste a table. Formats are user-supplied; no e-Tax connection is used.</p><div className="mt-4 flex gap-2"><button onClick={() => { setKind('rra_purchases'); setPreview(null) }} className={`rounded-lg px-3 py-2 text-xs font-semibold ${kind === 'rra_purchases' ? 'bg-[#0f5c49] text-white' : 'border border-[#dce9e1]'}`}>RRA purchase list</button><button onClick={() => { setKind('payments'); setPreview(null) }} className={`rounded-lg px-3 py-2 text-xs font-semibold ${kind === 'payments' ? 'bg-[#0f5c49] text-white' : 'border border-[#dce9e1]'}`}>Bank / MoMo</button></div><label className="mt-4 grid gap-2 text-xs font-semibold">Choose CSV or XLSX<input type="file" accept=".csv,.xlsx" onChange={event => { setFile(event.target.files?.[0] ?? null); setPreview(null) }} className="block w-full text-xs" /></label><label className="mt-4 grid gap-2 text-xs font-semibold">Or paste table<textarea value={pasted} onChange={event => { setPasted(event.target.value); setFile(null); setPreview(null) }} rows={4} placeholder={'Supplier\tDate\tAmount\nKivu Supplies\t2026-10-15\t118000'} className="rounded-lg border border-[#dce9e1] p-3 font-mono text-xs" /></label><button disabled={busy || (!file && !pasted.trim())} onClick={() => void sendImport(true)} className="mt-3 h-10 rounded-lg border border-[#0f8062] px-4 text-sm font-bold text-[#0f8062] disabled:opacity-50">{busy ? 'Reading…' : 'Preview and map columns'}</button>
            {preview && <div className="mt-5 border-t border-[#e5eee8] pt-4"><p className="text-sm font-bold">Map columns <span className="font-normal text-[#678078]">({preview.rowCount} rows)</span></p><div className="mt-3 grid gap-3 sm:grid-cols-2">{(['supplier', 'date', 'amount', ...(kind === 'rra_purchases' ? ['tin', 'receiptNumber', 'vat'] : []), 'phone'] as string[]).map(field => <label key={field} className="grid gap-1 text-xs font-semibold">{field === 'receiptNumber' ? 'Receipt / reference' : field === 'supplier' ? 'Supplier / counterparty' : field[0].toUpperCase() + field.slice(1)}{['supplier', 'date', 'amount'].includes(field) && <span className="text-[#923f34]">Required</span>}<select value={mapping[field] ?? ''} onChange={event => setMapping(current => ({ ...current, [field]: event.target.value === '' ? undefined : Number(event.target.value) }))} className="h-9 rounded-lg border border-[#dce9e1] bg-white px-2"><option value="">Skip</option>{preview.headers.map((header, index) => <option key={`${index}-${header}`} value={index}>{header}</option>)}</select></label>)}</div><div className="mt-4 overflow-x-auto rounded-lg border border-[#e5eee8]"><table className="min-w-full text-left text-[11px]"><thead><tr>{preview.headers.map((header, index) => <th key={index} className="px-2 py-2">{header}</th>)}</tr></thead><tbody>{preview.rows.slice(0, 3).map((row, index) => <tr key={index} className="border-t border-[#e5eee8]">{row.map((cell, cellIndex) => <td key={cellIndex} className="px-2 py-2">{cell}</td>)}</tr>)}</tbody></table></div><button disabled={busy} onClick={() => void sendImport(false)} className="mt-4 h-10 rounded-lg bg-[#0f5c49] px-4 text-sm font-bold text-white">Import {preview.rowCount} rows</button></div>}
          </section></div>}
        {section === 'Suppliers' && <section className="mt-7 rounded-2xl border border-[#dce9e1] bg-white p-5"><h2 className="text-lg font-bold">Supplier directory</h2><p className="mt-1 text-xs text-[#678078]">Confirm each first-time name mapping. This helps future comparisons; it does not establish a legal identity.</p><form onSubmit={async event => { event.preventDefault(); try { await update({ action: 'confirm_supplier', alias: supplierForm.alias, supplier: supplierForm.canonical, tin: supplierForm.tin, phone: supplierForm.phone }); setSupplierForm({ alias: '', canonical: '', tin: '', phone: '' }); setMessage('Supplier mapping saved and confirmed.') } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Could not save supplier.') } }} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><input aria-label="Imported supplier name" placeholder="Imported supplier name" value={supplierForm.alias} onChange={event => setSupplierForm(current => ({ ...current, alias: event.target.value }))} className="h-10 rounded-lg border border-[#dce9e1] px-3 text-sm" list="supplier-names" required /><datalist id="supplier-names">{pendingSupplierNames.map(name => <option key={name}>{name}</option>)}</datalist><input aria-label="Canonical supplier name" placeholder="Confirmed display name" value={supplierForm.canonical} onChange={event => setSupplierForm(current => ({ ...current, canonical: event.target.value }))} className="h-10 rounded-lg border border-[#dce9e1] px-3 text-sm" required /><input aria-label="Supplier TIN" placeholder="TIN (optional)" value={supplierForm.tin} onChange={event => setSupplierForm(current => ({ ...current, tin: event.target.value }))} className="h-10 rounded-lg border border-[#dce9e1] px-3 text-sm" /><input aria-label="Supplier phone" placeholder="Phone (optional)" value={supplierForm.phone} onChange={event => setSupplierForm(current => ({ ...current, phone: event.target.value }))} className="h-10 rounded-lg border border-[#dce9e1] px-3 text-sm" /><button className="h-10 rounded-lg bg-[#0f5c49] px-4 text-sm font-bold text-white sm:col-span-2">Confirm mapping</button></form><div className="mt-6 flex flex-col gap-2">{(data?.mappings ?? []).map(item => <div key={item.normalizedName} className="flex justify-between gap-3 rounded-lg bg-[#f4f8f5] p-3 text-sm"><span>{item.canonicalName}</span><span className="text-xs text-[#678078]">Confirmed supplier · {item.phone || 'No phone'}</span></div>)}</div><div className="mt-7"><h3 className="font-bold">Supplier scorecard</h3><div className="mt-3 grid gap-2 sm:grid-cols-2">{[...new Set(payments.map(row => row.supplier))].map(name => { const supplierPayments = payments.filter(row => row.supplier === name); const supplierMissing = missingRows.filter(row => row.record.supplier === name); return <div key={name} className="rounded-lg border border-[#e5eee8] p-3 text-sm"><p className="font-semibold">{name}</p><p className="mt-1 text-xs text-[#678078]">{amount(supplierPayments.reduce((sum, row) => sum + row.amount, 0))} recorded · {supplierMissing.length} open gap(s)</p></div> })}</div></div></section>}
        {section === 'Ledger draft' && <div className="mt-7 flex flex-col gap-5"><section className="rounded-2xl border border-[#ead9b8] bg-[#fff9ec] p-5"><h2 className="text-lg font-bold">Unsupported-expense ledger draft</h2><p className="mt-2 text-sm leading-6">Internal review only. RRA annexure columns and upload format have not been verified (VERIFY-02). This is not upload-ready and does not state deductibility or determine tax treatment.</p><div className="mt-4 flex flex-wrap gap-2"><button onClick={() => void downloadLedger('csv')} className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#d7bd88] bg-white px-4 text-sm font-bold"><ArrowDownToLine className="size-4" /> CSV review draft</button><button onClick={() => void downloadLedger('xlsx')} className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#d7bd88] bg-white px-4 text-sm font-bold"><ArrowDownToLine className="size-4" /> XLSX review draft</button></div></section>
          <section className="rounded-2xl border border-[#dce9e1] bg-white p-5"><h3 className="text-base font-bold">Add an unsupported-expense line</h3><form onSubmit={createLedgerEntry} className="mt-4 grid gap-3 md:grid-cols-2"><label className="grid gap-1 text-xs font-semibold md:col-span-2">Link a payment record (optional)<select value={ledgerForm.sourceRecordId} onChange={event => { const source = payments.find(record => record.id === event.target.value); setLedgerForm(current => ({ ...current, sourceRecordId: event.target.value, ...(source ? { expenseDate: source.recordDate, supplier: source.supplier, tin: source.tin, reference: source.reference, amountRwf: String(source.amount) } : {}) })) }} className="h-10 rounded-lg border border-[#dce9e1] bg-white px-3"><option value="">Manual line</option>{payments.map(record => <option key={record.id} value={record.id}>{record.supplier} · {record.recordDate} · {amount(record.amount)}</option>)}</select></label>{([['Expense date', 'expenseDate', 'date'], ['Supplier', 'supplier', 'text'], ['Supplier TIN', 'tin', 'text'], ['Receipt / reference', 'reference', 'text'], ['Amount RWF', 'amountRwf', 'number']] as const).map(([label, key, type]) => <label key={key} className="grid gap-1 text-xs font-semibold">{label}<input required={key !== 'tin' && key !== 'reference'} type={type} min={type === 'number' ? '1' : undefined} value={ledgerForm[key]} onChange={event => setLedgerForm(current => ({ ...current, [key]: event.target.value }))} className="h-10 rounded-lg border border-[#dce9e1] px-3 text-sm" /></label>)}<label className="grid gap-1 text-xs font-semibold">Reason the line needs review<textarea required minLength={8} value={ledgerForm.reason} onChange={event => setLedgerForm(current => ({ ...current, reason: event.target.value }))} className="min-h-20 rounded-lg border border-[#dce9e1] p-3 text-sm" /></label><label className="grid gap-1 text-xs font-semibold">Evidence held / evidence still needed<textarea required minLength={8} value={ledgerForm.evidenceDescription} onChange={event => setLedgerForm(current => ({ ...current, evidenceDescription: event.target.value }))} className="min-h-20 rounded-lg border border-[#dce9e1] p-3 text-sm" /></label><button disabled={busy || !activeClient?.consentActive} className="h-10 w-fit rounded-lg bg-[#0f5c49] px-4 text-sm font-bold text-white disabled:opacity-50">Save draft for human review</button></form></section>
          <section className="rounded-2xl border border-[#dce9e1] bg-white p-5"><h3 className="font-bold">Draft entries</h3><div className="mt-4 flex flex-col gap-3">{ledgerData?.entries.map(entry => <article key={entry.id} className="rounded-xl border border-[#e5eee8] p-4"><div className="flex flex-wrap justify-between gap-3"><div><p className="font-semibold">{entry.supplier} · {amount(entry.amountRwf)}</p><p className="mt-1 text-xs text-[#678078]">{entry.expenseDate} · {entry.reference || 'No reference'} · {entry.reviewStatus}</p><p className="mt-2 text-xs">Reason: {entry.reason}</p><p className="mt-1 text-xs">Evidence: {entry.evidenceDescription}</p></div>{entry.reviewStatus !== 'human_reviewed' && <button onClick={async () => { try { const response = await fetch('/api/ledger-draft', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId: activeClientId, entryIds: [entry.id], confirmation: true }) }); const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Could not confirm.'); await mutateLedger() } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Could not confirm.') } }} className="h-9 rounded-lg border border-[#c8ddd2] px-3 text-xs font-semibold">Mark reviewed</button>}</div></article>)}{!ledgerData?.entries.length && <p className="rounded-lg bg-[#f4f8f5] p-4 text-sm text-[#678078]">No ledger draft entries yet.</p>}</div></section></div>}
        {section === 'VAT position' && <div className="mt-7 flex flex-col gap-5">
          <section className="rounded-2xl border border-[#ead9b8] bg-[#fff9ec] p-5"><h2 className="text-lg font-bold">VAT position estimate</h2><p className="mt-2 text-sm leading-6">Output VAT is the total VAT you entered on recorded sales. Input VAT is pulled only from purchases the Missing matcher placed as supported and that are human-confirmed, so the two screens always agree. This is arithmetic on numbers you provided, not a calculated or official return — confirm against RRA eTax before filing (VERIFY-08: the VAT rate/category per sale is yours to state; the app never assumes a default rate).</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-[#e5eee8] bg-white p-4"><p className="text-xs font-semibold uppercase tracking-wide text-[#678078]">Output VAT (sales)</p><p className="mt-1 text-2xl font-bold">{amount(vatData?.outputVatRwf ?? 0)}</p></div>
              <div className="rounded-xl border border-[#e5eee8] bg-white p-4"><p className="text-xs font-semibold uppercase tracking-wide text-[#678078]">Input VAT (confirmed, supported)</p><p className="mt-1 text-2xl font-bold">{amount(vatData?.inputVatRwf ?? 0)}</p></div>
              <div className="rounded-xl border border-[#e5eee8] bg-white p-4"><p className="text-xs font-semibold uppercase tracking-wide text-[#678078]">{(vatData?.netVatRwf ?? 0) >= 0 ? 'Estimated VAT payable' : 'Estimated VAT credit'}</p><p className="mt-1 text-2xl font-bold">{amount(Math.abs(vatData?.netVatRwf ?? 0))}</p></div>
            </div>
          </section>
          <section className="rounded-2xl border border-[#dce9e1] bg-white p-5"><h3 className="text-base font-bold">Record a sale</h3><p className="mt-1 text-xs leading-5 text-[#678078]">This logs a sale for your own VAT tracking. It does not fiscalize the sale or transmit anything to RRA.</p><form onSubmit={recordSale} className="mt-4 grid gap-3 md:grid-cols-2">{([['Sale date', 'saleDate', 'date'], ['Customer', 'counterparty', 'text'], ['Receipt / reference', 'reference', 'text'], ['Amount RWF', 'amountRwf', 'number'], ['VAT RWF (0 if none)', 'vatRwf', 'number']] as const).map(([label, key, type]) => <label key={key} className="grid gap-1 text-xs font-semibold">{label}<input required={key !== 'reference' && key !== 'vatRwf'} type={type} min={type === 'number' ? '0' : undefined} value={saleForm[key]} onChange={event => setSaleForm(current => ({ ...current, [key]: event.target.value }))} className="h-10 rounded-lg border border-[#dce9e1] px-3 text-sm" /></label>)}<button disabled={busy || !activeClient?.consentActive} className="h-10 w-fit self-end rounded-lg bg-[#0f5c49] px-4 text-sm font-bold text-white disabled:opacity-50">Save sale</button></form></section>
          <section className="rounded-2xl border border-[#dce9e1] bg-white p-5"><h3 className="font-bold">Recorded sales</h3><div className="mt-4 flex flex-col gap-2">{vatData?.sales.map(sale => <div key={sale.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#f4f8f5] p-3 text-sm"><div><p className="font-semibold">{sale.counterparty} · {amount(sale.amountRwf)}</p><p className="mt-1 text-xs text-[#678078]">{sale.saleDate} · {sale.reference || 'No reference'} · VAT {amount(sale.vatRwf)}</p></div></div>)}{!vatData?.sales.length && <p className="rounded-lg bg-[#f4f8f5] p-4 text-sm text-[#678078]">No sales recorded yet.</p>}</div></section>
        </div>}
        {section === 'Exports' && <section className="mt-7 rounded-2xl border border-[#dce9e1] bg-white p-5"><h2 className="text-lg font-bold">Export ledger review draft</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-[#678078]">CSV and XLSX include the configured internal review fields. They are not upload-ready: the current annexure template and required RRA format remain unverified (VERIFY-02).</p><div className="mt-4 flex flex-wrap gap-2"><button onClick={() => void downloadLedger('csv')} className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#0f5c49] px-4 text-sm font-bold text-white"><ArrowDownToLine className="size-4" /> Export CSV</button><button onClick={() => void downloadLedger('xlsx')} className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#c8ddd2] px-4 text-sm font-bold">Export XLSX</button></div></section>}
        {section === 'Deadlines' && <div className="mt-7 flex flex-col gap-5"><section className="rounded-2xl border border-[#dce9e1] bg-white p-5"><h2 className="text-lg font-bold">In-app reminders</h2><p className="mt-1 text-xs leading-5 text-[#678078]">These are user-entered reminders, not official tax deadlines. Verify dates against current official guidance. Email, WhatsApp, and SMS providers remain disabled unless explicitly configured and opted in.</p><form onSubmit={createTask} className="mt-4 grid gap-3 sm:grid-cols-3"><label className="grid gap-1 text-xs font-semibold">Reminder title<input required minLength={2} maxLength={120} value={taskForm.title} onChange={event => setTaskForm(current => ({ ...current, title: event.target.value }))} className="h-10 rounded-lg border border-[#dce9e1] px-3 text-sm" /></label><label className="grid gap-1 text-xs font-semibold">Due date<input required type="date" value={taskForm.dueDate} onChange={event => setTaskForm(current => ({ ...current, dueDate: event.target.value }))} className="h-10 rounded-lg border border-[#dce9e1] px-3 text-sm" /></label><label className="grid gap-1 text-xs font-semibold sm:col-span-3">Note<textarea required minLength={4} maxLength={500} value={taskForm.description} onChange={event => setTaskForm(current => ({ ...current, description: event.target.value }))} className="min-h-16 rounded-lg border border-[#dce9e1] p-3 text-sm" /></label><button disabled={!activeClient?.consentActive} className="h-10 w-fit rounded-lg bg-[#0f5c49] px-4 text-sm font-bold text-white disabled:opacity-50">Add reminder</button></form><div className="mt-5 flex flex-col gap-2">{taskData?.tasks?.map(task => <article key={task.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#f4f8f5] p-3"><div><p className="font-semibold">{task.title} · {task.dueDate}</p><p className="mt-1 text-xs text-[#678078]">{task.description}</p></div><select aria-label={`Status for ${task.title}`} value={task.status} onChange={event => void updateTask(task.id, event.target.value as 'open' | 'completed')} className="h-9 rounded-lg border border-[#dce9e1] bg-white px-2 text-xs"><option value="open">Open</option><option value="completed">Completed</option></select></article>)}{!taskData?.tasks?.length && <p className="text-sm text-[#678078]">No in-app reminders yet.</p>}</div></section></div>}
        {section === 'Settings' && <div className="mt-7 flex flex-col gap-5">
          <section className="rounded-2xl border border-[#dce9e1] bg-white p-5"><h2 className="text-lg font-bold">Workspace settings</h2><label className="mt-4 grid max-w-sm gap-2 text-sm font-semibold">Workspace language<select value={language} onChange={async event => { const next = event.target.value as Language; setLanguage(next); await fetch('/api/profile', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language: next }) }) }} className="h-10 rounded-lg border border-[#dce9e1] bg-white px-3"><option value="en">English</option><option value="rw">Kinyarwanda</option><option value="fr">Français</option></select></label><p className="mt-5 max-w-2xl rounded-xl bg-[#f4f8f5] p-4 text-xs leading-5 text-[#678078]">Source files and imported records are private to consented client workspaces. RRA passwords and keys are never requested. Retention and deletion requirements need legal review; this is not legal advice.</p></section>
          <section className="rounded-2xl border border-[#dce9e1] bg-white p-5"><h2 className="text-lg font-bold">Clients and accountant access</h2><p className="mt-1 text-xs leading-5 text-[#678078]">The client owner records authorization and controls accountant access. Inviting an accountant works only for an existing Imisoro account.</p><form onSubmit={async event => { event.preventDefault(); try { const result = await clientAction({ action: 'create_client', displayName: clientForm.displayName, tin: clientForm.tin, consentConfirmed: clientForm.consentConfirmed }); setSelectedClientId(result.clientId); setClientForm(current => ({ ...current, displayName: '', tin: '', consentConfirmed: false })); setMessage('Client workspace created with an owner-attested consent record.') } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Could not create client.') } }} className="mt-4 grid gap-3 sm:grid-cols-2"><input aria-label="Client or business name" placeholder="Client / business name" required value={clientForm.displayName} onChange={event => setClientForm(current => ({ ...current, displayName: event.target.value }))} className="h-10 rounded-lg border border-[#dce9e1] px-3 text-sm" /><input aria-label="Client TIN" placeholder="Client TIN (optional)" value={clientForm.tin} onChange={event => setClientForm(current => ({ ...current, tin: event.target.value }))} className="h-10 rounded-lg border border-[#dce9e1] px-3 text-sm" /><label className="flex items-start gap-2 text-xs leading-5 text-[#587069] sm:col-span-2"><input type="checkbox" required checked={clientForm.consentConfirmed} onChange={event => setClientForm(current => ({ ...current, consentConfirmed: event.target.checked }))} /><span>I confirm I am authorized to provide and process this client&apos;s records. This attestation is recorded and can be revoked.</span></label><button className="h-10 w-fit rounded-lg bg-[#0f5c49] px-4 text-sm font-bold text-white">Create client workspace</button></form>
            {activeClient && <form onSubmit={async event => { event.preventDefault(); try { await clientAction({ action: 'invite_accountant', clientId: activeClient.id, email: clientForm.accountantEmail }); setClientForm(current => ({ ...current, accountantEmail: '' })); setMessage('Accountant access granted.') } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Could not grant access.') } }} className="mt-5 flex flex-col gap-2 sm:flex-row"><input aria-label="Accountant email" type="email" placeholder="Existing accountant account email" required value={clientForm.accountantEmail} onChange={event => setClientForm(current => ({ ...current, accountantEmail: event.target.value }))} className="h-10 flex-1 rounded-lg border border-[#dce9e1] px-3 text-sm" /><button disabled={activeClient.role !== 'owner' || !activeClient.consentActive} className="h-10 rounded-lg border border-[#c8ddd2] px-4 text-sm font-semibold disabled:opacity-50">Grant accountant access</button></form>}
            <div className="mt-5 flex flex-col gap-2">{clientData?.clients.map(client => <div key={client.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#f4f8f5] p-3 text-xs"><span className="font-semibold">{client.displayName} <span className="font-normal text-[#678078]">({client.role})</span></span><span className={client.consentActive ? 'text-[#0f8062]' : 'text-[#923f34]'}>{client.consentActive ? 'Consent recorded' : 'Consent required'}</span></div>)}</div>
          </section>
          <section className="rounded-2xl border border-[#dce9e1] bg-white p-5"><h2 className="text-lg font-bold">Reminder channels</h2><p className="mt-1 text-xs leading-5 text-[#678078]">Preferences are off by default. Saving an opt-in does not send anything; delivery is unavailable until a provider adapter is configured.</p><div className="mt-4 flex flex-col gap-3">{(['email', 'whatsapp', 'sms'] as const).map(channel => { const preference = reminderData?.preferences.find(item => item.channel === channel); return <div key={channel} className="grid gap-2 rounded-lg bg-[#f4f8f5] p-3 sm:grid-cols-[1fr_2fr_auto] sm:items-center"><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={preference?.optIn ?? false} disabled={!activeClient?.consentActive} onChange={event => void saveReminderPreference(channel, event.target.checked)} />{channel === 'whatsapp' ? 'WhatsApp' : channel[0].toUpperCase() + channel.slice(1)}</label><input aria-label={`${channel} destination`} type={channel === 'email' ? 'email' : 'tel'} placeholder={channel === 'email' ? 'Email address' : 'Phone number'} value={reminderDestinations[channel] ?? preference?.destination ?? ''} onChange={event => setReminderDestinations(current => ({ ...current, [channel]: event.target.value }))} className="h-9 rounded-lg border border-[#dce9e1] bg-white px-3 text-xs" /><button disabled={!activeClient?.consentActive} onClick={() => void saveReminderPreference(channel, preference?.optIn ?? false)} className="h-9 rounded-lg border border-[#c8ddd2] px-3 text-xs font-semibold disabled:opacity-50">Save</button></div> })}</div></section>
        </div>}
      </main>
    </div>
  </div>
}

function Metric({ title, value, detail }: { title: string; value: string; detail: string }) {
  return <article className="rounded-xl border border-[#dce9e1] bg-white p-4"><p className="text-xs font-semibold text-[#678078]">{title}</p><p className="mt-2 text-2xl font-bold tracking-tight">{value}</p><p className="mt-1 text-[11px] text-[#789087]">{detail}</p></article>
}
