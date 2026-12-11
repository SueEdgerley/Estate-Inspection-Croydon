import { websiteBuffer } from '@/lib/walkabout-schedule/service'
import { requireScheduleAdmin, scheduleError, xlsxResponse } from '@/lib/walkabout-schedule/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request) {
  const admin = await requireScheduleAdmin()
  if (admin.error) return admin.error
  const year = new URL(request.url).searchParams.get('fy') || '2026'
  try {
    const buffer = await websiteBuffer(year)
    return xlsxResponse(buffer, `walkabout-schedule-website-${year}.xlsx`)
  } catch (error) {
    return scheduleError(error)
  }
}
