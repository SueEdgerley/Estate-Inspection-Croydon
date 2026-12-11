import { NextResponse } from 'next/server'
import { auth, currentUser } from '@clerk/nextjs/server'
import { getPgUrl } from '@/lib/db'
import { getAppRoleContextForClerkUser, mayViewManagerAnalytics } from '@/lib/app-role-access'
import { forbidRepairsContactRequest } from '@/lib/repairs-contact-access'
import { walkaboutPerformanceReport } from '@/lib/walkabout-schedule/pmg-data'
import { renderPmgPdf } from '@/lib/walkabout-schedule/pmg-pdf'
import { renderPmgCsv, renderPmgWorkbook } from '@/lib/walkabout-schedule/pmg-workbook'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function clean(value) {
  const text = String(value || '').trim()
  return text && text.toLowerCase() !== 'all' ? text : ''
}

function filtersFrom(searchParams) {
  return {
    financialYearStart: clean(searchParams.get('fy')),
    quarter: clean(searchParams.get('quarter')),
    dateFrom: clean(searchParams.get('from')),
    dateTo: clean(searchParams.get('to')),
    housingOfficer: clean(searchParams.get('officer')),
    tenancyOperationalManager: clean(searchParams.get('tom')),
    estateTeamManager: clean(searchParams.get('etm')),
    rio: clean(searchParams.get('rio')),
    place: clean(searchParams.get('place')),
    commentary: String(searchParams.get('commentary') || '').slice(0, 2000),
  }
}

async function authorise() {
  const { userId } = await auth()
  if (!userId) return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  const repairsContactBlock = await forbidRepairsContactRequest(userId)
  if (repairsContactBlock) return repairsContactBlock
  const cu = await currentUser()
  const roleCtx = await getAppRoleContextForClerkUser(
    userId,
    cu?.publicMetadata?.isAdmin === true,
    { ...cu?.publicMetadata, ...cu?.privateMetadata, ...cu?.unsafeMetadata }
  )
  if (!mayViewManagerAnalytics(roleCtx.systemRole, roleCtx.clerkIsAdmin)) {
    return NextResponse.json({ error: 'Access denied', code: 'ROLE_NOT_PERMITTED' }, { status: 403 })
  }
  if (!getPgUrl()) return NextResponse.json({ error: 'Database not configured' }, { status: 503 })
  return null
}

function failure(error) {
  if (error?.code === 'TABLES_MISSING' || error?.code === 'NO_DATABASE') {
    return NextResponse.json({ error: error.message }, { status: 503 })
  }
  if (error?.code === 'DATE_REQUIRED') return NextResponse.json({ error: error.message }, { status: 400 })
  console.error('[walkabout-performance]', error)
  return NextResponse.json({ error: 'The walkabout performance report could not be prepared.' }, { status: 500 })
}

export async function GET(request) {
  const denied = await authorise()
  if (denied) return denied
  const params = request.nextUrl.searchParams
  const format = clean(params.get('format'))
  try {
    const report = await walkaboutPerformanceReport(filtersFrom(params))
    if (format === 'pdf') {
      const pdf = await renderPmgPdf(report)
      return new NextResponse(pdf, {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="walkabout-pmg-report.pdf"',
        },
      })
    }
    if (format === 'csv') {
      return new NextResponse(renderPmgCsv(report), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="walkabout-pmg-figures.csv"',
        },
      })
    }
    if (format === 'xlsx') {
      const workbook = await renderPmgWorkbook(report)
      return new NextResponse(workbook, {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="walkabout-pmg-figures.xlsx"',
        },
      })
    }
    return NextResponse.json(report)
  } catch (error) {
    return failure(error)
  }
}
