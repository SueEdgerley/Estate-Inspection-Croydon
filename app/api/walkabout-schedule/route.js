import { quarterReport } from '@/lib/walkabout-schedule/service'
import { requireScheduleAdmin, scheduleError } from '@/lib/walkabout-schedule/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request) {
  const admin = await requireScheduleAdmin()
  if (admin.error) return admin.error
  const { searchParams } = new URL(request.url)
  try {
    const body = await quarterReport({
      financialYearStart: searchParams.get('fy') || searchParams.get('financialYear'),
      quarter: searchParams.get('quarter'),
    })
    return Response.json(body)
  } catch (error) {
    return scheduleError(error)
  }
}
