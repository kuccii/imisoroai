import { auth } from '@/lib/auth'
import { getClientContext } from '@/lib/client-workspace'
import { ensureDatabaseSchema } from '@/lib/db/bootstrap'
import { db } from '@/lib/db'
import { auditEvent, importedEvidence, salesRecord, supplierMapping } from '@/lib/db/schema'
import { matchPurchases } from '@/lib/missing-matching'
import { and, desc, eq } from 'drizzle-orm'
import { headers } from 'next/headers'
import { NextResponse } from 'next/server'
import { z } from 'zod'

// Output VAT (what the business owes on sales) has no calculation here: the
// user states the tax per sale, the same way fiscal_sale already works.
// Rwanda has more than one VAT treatment (standard-rated, zero-rated, exempt),
// so a default rate would be a guess, not a fact (VERIFY-08, docs/ASSUMPTIONS.md).
const saleSchema = z.object({
  clientId: z.string().min(1),
  demoOnly: z.boolean().default(false),
  saleDate: z.iso.date(),
  counterparty: z.string().trim().min(2).max(160),
  reference: z.string().trim().max(120).default(''),
  amountRwf: z.number().int().positive().max(2_000_000_000),
  vatRwf: z.number().int().min(0).max(2_000_000_000).default(0),
}).strict()

async function currentUser() {
  const session = await auth.api.getSession({ headers: await headers() })
  return session?.user ?? null
}

export async function GET(request: Request) {
  const actor = await currentUser()
  if (!actor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  await ensureDatabaseSchema()
  const url = new URL(request.url)
  const demoOnly = url.searchParams.get('demo') === 'true'
  const client = await getClientContext(actor, url.searchParams.get('clientId'))
  if (!client) return NextResponse.json({ error: 'Client not found or access not granted.' }, { status: 404 })
  if (!client.consentActive) return NextResponse.json({ sales: [], outputVatRwf: 0, inputVatRwf: 0, netVatRwf: 0, needsConsent: true, activeClientId: client.id })

  const sales = await db.select().from(salesRecord)
    .where(and(eq(salesRecord.clientId, client.id), eq(salesRecord.isDemo, demoOnly)))
    .orderBy(desc(salesRecord.saleDate)).limit(1000)
  const outputVatRwf = sales.reduce((sum, row) => sum + row.vatRwf, 0)

  // Input VAT must mean the exact same thing here as it does on the Missing
  // list (app/api/imports/route.ts): VAT on purchases the matcher placed in
  // "supported" AND every record in that match is human-confirmed. Re-running
  // the same matcher, rather than approximating from importedEvidence.confirmed
  // alone, keeps the two screens from ever disagreeing on this number.
  const [records, mappings] = await Promise.all([
    db.select().from(importedEvidence).where(and(eq(importedEvidence.clientId, client.id), eq(importedEvidence.isDemo, demoOnly))).orderBy(desc(importedEvidence.createdAt)).limit(2000),
    db.select().from(supplierMapping).where(eq(supplierMapping.clientId, client.id)),
  ])
  const rra = records.filter(row => row.kind === 'rra_purchases')
  const paymentRecords = records.filter(row => row.kind === 'payments')
  const normalize = (value: string) => value.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const matches = matchPurchases(
    rra.map(row => ({ id: row.id, supplier: row.supplier, tin: row.tin, receiptNumber: row.reference, date: row.recordDate, amount: row.amount, vat: row.vat ?? undefined })),
    paymentRecords.map(row => ({ id: row.id, supplier: row.supplier, date: row.recordDate, amount: row.amount, possibleNoEbM: row.userTag === 'likely_no_ebm_possible' })),
    { supplierMappings: Object.fromEntries(mappings.filter(row => row.confirmed).map(row => [row.normalizedName.startsWith(`${client.id}::`) ? row.normalizedName.slice(client.id.length + 2) : row.normalizedName, normalize(row.canonicalName)])) },
  )
  const inputVatRwf = matches
    .filter(match => match.group === 'supported' && [...match.purchaseIds, ...match.paymentIds].every(id => records.find(row => row.id === id)?.confirmed))
    .reduce((sum, match) => sum + match.purchaseIds.reduce((partial, id) => partial + (rra.find(row => row.id === id)?.vat ?? 0), 0), 0)

  return NextResponse.json({
    sales, outputVatRwf, inputVatRwf, netVatRwf: outputVatRwf - inputVatRwf,
    needsConsent: false, activeClientId: client.id, demoMode: demoOnly,
  })
}

export async function POST(request: Request) {
  const actor = await currentUser()
  if (!actor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  await ensureDatabaseSchema()
  const parsed = saleSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Provide a date, customer, positive amount, and VAT (0 if none).' }, { status: 400 })
  const input = parsed.data
  const client = await getClientContext(actor, input.clientId)
  if (!client) return NextResponse.json({ error: 'Client not found or access not granted.' }, { status: 404 })
  if (!client.consentActive) return NextResponse.json({ error: 'Record client consent before recording sales.' }, { status: 409 })

  const id = `SR-${crypto.randomUUID()}`
  const [sale] = await db.transaction(async tx => {
    const [created] = await tx.insert(salesRecord).values({
      id, userId: actor.id, clientId: client.id, isDemo: input.demoOnly,
      saleDate: input.saleDate, counterparty: input.counterparty, reference: input.reference,
      amountRwf: input.amountRwf, vatRwf: input.vatRwf,
    }).returning()
    await tx.insert(auditEvent).values({ id: `AUD-${crypto.randomUUID()}`, userId: actor.id, clientId: client.id, action: 'sale_recorded', entityType: 'sales_record', entityId: id })
    return [created]
  })
  return NextResponse.json({ sale }, { status: 201 })
}
