'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { SignedIn, SignedOut, SignInButton, useAuth } from '@clerk/nextjs'
import { photobook } from '@/lib/photobook-theme'
import { createAnalyticsLoadGuard } from '@/lib/analytics-load-guard'
import {
  buildAnalyticsQueryString,
  buildAppliedBannerFromClientState,
  captureClientFilterState,
  clientFiltersEqual,
  filterPeopleOptions,
  reconcilePersonAfterRoleChange,
  resolveInspectionDatesFromClientState,
} from '@/lib/analytics-client-filters'
import { filterPeopleForTeam, reconcilePersonAfterTeamChange } from '@/lib/analytics-teams'
import OverviewTab from '@/app/components/analytics/OverviewTab'
import BlockGradeViews from '@/app/components/analytics/BlockGradeViews'
import TeamManagementSection from '@/app/components/analytics/TeamManagementSection'
import GroundsLotsTab from '@/app/components/analytics/GroundsLotsTab'
import WalkaboutPerformanceTab from '@/app/components/analytics/WalkaboutPerformanceTab'

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'estates', label: 'Blocks' },
  { id: 'issues', label: 'Issues & hotspots' },
  { id: 'trends', label: 'Trends' },
  { id: 'performance', label: 'Performance' },
  { id: 'grades', label: 'C / D grades' },
  { id: 'grounds', label: 'Grounds lots' },
  { id: 'walkabout', label: 'Walkabout performance' },
]

function defaultQuarterYear() {
  const d = new Date()
  return { q: String(Math.floor(d.getMonth() / 3) + 1), y: String(d.getFullYear()) }
}

function formatMonthLabel(isoDate) {
  if (!isoDate) return '—'
  const d = new Date(isoDate)
  if (Number.isNaN(d.getTime())) return String(isoDate)
  return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
}

function escapeCsvCell(val) {
  return `"${String(val ?? '').replace(/"/g, '""')}"`
}

function chartCardStyle() {
  return {
    padding: '1rem',
    border: `1px solid ${photobook.softBorder}`,
    borderRadius: '0.75rem',
    backgroundColor: '#fff',
  }
}

function EmptyChart({ children = 'No chart data for this filter.' }) {
  return <p style={{ margin: 0, color: '#6b7280', fontSize: '0.9rem' }}>{children}</p>
}

function chartNumber(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function HorizontalBarChart({ title, description, data, valueKey, labelKey, color = photobook.primary, maxItems = 8 }) {
  const rows = (data || [])
    .map((row) => ({
      ...row,
      chartLabel: typeof labelKey === 'function' ? labelKey(row) : row[labelKey],
      chartValue: chartNumber(typeof valueKey === 'function' ? valueKey(row) : row[valueKey]),
    }))
    .filter((row) => row.chartLabel && row.chartValue > 0)
    .slice(0, maxItems)
  const max = Math.max(1, ...rows.map((row) => row.chartValue))

  return (
    <div style={chartCardStyle()}>
      <h2 style={{ margin: '0 0 0.35rem', fontSize: '1.05rem', color: photobook.heading }}>{title}</h2>
      {description ? <p style={{ margin: '0 0 0.85rem', fontSize: '0.82rem', color: '#6b7280' }}>{description}</p> : null}
      {rows.length === 0 ? (
        <EmptyChart />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
          {rows.map((row) => {
            const pct = Math.max(4, Math.round((row.chartValue / max) * 100))
            return (
              <div key={`${row.chartLabel}-${row.chartValue}`}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', fontSize: '0.8rem', marginBottom: '0.22rem' }}>
                  <span style={{ color: '#374151', fontWeight: 600, overflowWrap: 'anywhere' }}>{row.chartLabel}</span>
                  <span style={{ color, fontWeight: 700 }}>{row.chartValue}</span>
                </div>
                <div style={{ height: 10, backgroundColor: photobook.soft, borderRadius: 999, overflow: 'hidden' }}>
                  <div style={{ width: `${pct}%`, height: '100%', backgroundColor: color, borderRadius: 999 }} />
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function GroupedBarChart({ title, description, data, labelKey, series, maxItems = 8 }) {
  const rows = (data || []).slice(0, maxItems)
  const max = Math.max(
    1,
    ...rows.flatMap((row) => series.map((s) => chartNumber(typeof s.valueKey === 'function' ? s.valueKey(row) : row[s.valueKey])))
  )

  return (
    <div style={chartCardStyle()}>
      <h2 style={{ margin: '0 0 0.35rem', fontSize: '1.05rem', color: photobook.heading }}>{title}</h2>
      {description ? <p style={{ margin: '0 0 0.85rem', fontSize: '0.82rem', color: '#6b7280' }}>{description}</p> : null}
      {rows.length === 0 ? (
        <EmptyChart />
      ) : (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.75rem', fontSize: '0.78rem' }}>
            {series.map((s) => (
              <span key={s.label} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', color: '#4b5563' }}>
                <span style={{ width: 10, height: 10, borderRadius: 999, backgroundColor: s.color, display: 'inline-block' }} />
                {s.label}
              </span>
            ))}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {rows.map((row) => {
              const label = typeof labelKey === 'function' ? labelKey(row) : row[labelKey]
              return (
                <div key={label}>
                  <div style={{ marginBottom: '0.3rem', fontSize: '0.8rem', fontWeight: 600, color: '#374151', overflowWrap: 'anywhere' }}>
                    {label}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                    {series.map((s) => {
                      const value = chartNumber(typeof s.valueKey === 'function' ? s.valueKey(row) : row[s.valueKey])
                      const pct = value > 0 ? Math.max(4, Math.round((value / max) * 100)) : 0
                      return (
                        <div key={s.label} style={{ display: 'grid', gridTemplateColumns: '4.25rem 1fr 2.5rem', gap: '0.4rem', alignItems: 'center' }}>
                          <span style={{ fontSize: '0.75rem', color: '#6b7280' }}>{s.label}</span>
                          <div style={{ height: 9, backgroundColor: photobook.soft, borderRadius: 999, overflow: 'hidden' }}>
                            <div style={{ width: `${pct}%`, height: '100%', backgroundColor: s.color, borderRadius: 999 }} />
                          </div>
                          <span style={{ textAlign: 'right', fontSize: '0.78rem', fontWeight: 700, color: '#374151' }}>{value}</span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}

function LineChart({ title, description, data, valueKey, labelFormatter, color = photobook.primary }) {
  const width = 620
  const height = 220
  const padLeft = 42
  const padRight = 16
  const padTop = 18
  const padBottom = 42
  const innerWidth = width - padLeft - padRight
  const innerHeight = height - padTop - padBottom
  const rows = data || []
  const max = Math.max(1, ...rows.map((row) => chartNumber(row[valueKey])))
  const points = rows.map((row, index) => {
    const x = padLeft + (rows.length <= 1 ? innerWidth / 2 : (index / (rows.length - 1)) * innerWidth)
    const y = padTop + innerHeight - (chartNumber(row[valueKey]) / max) * innerHeight
    return { x, y, row }
  })
  const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ')

  return (
    <div style={chartCardStyle()}>
      <h2 style={{ margin: '0 0 0.35rem', fontSize: '1.05rem', color: photobook.heading }}>{title}</h2>
      {description ? <p style={{ margin: '0 0 0.85rem', fontSize: '0.82rem', color: '#6b7280' }}>{description}</p> : null}
      {rows.length === 0 ? (
        <EmptyChart />
      ) : (
        <div style={{ width: '100%', overflowX: 'auto' }}>
          <svg width="100%" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={title} style={{ minWidth: rows.length > 8 ? 560 : 0 }}>
            <rect x={0} y={0} width={width} height={height} fill="#fafafa" rx={10} />
            {[0, 0.25, 0.5, 0.75, 1].map((tick) => {
              const y = padTop + innerHeight * (1 - tick)
              return (
                <g key={tick}>
                  <line x1={padLeft} x2={width - padRight} y1={y} y2={y} stroke="#e5e7eb" strokeWidth={1} />
                  <text x={10} y={y + 4} fontSize={10} fill="#6b7280">
                    {Math.round(max * tick)}
                  </text>
                </g>
              )
            })}
            {points.length > 1 ? <path d={path} fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" /> : null}
            {points.map((point, index) => (
              <g key={index}>
                <circle cx={point.x} cy={point.y} r={4} fill={color} stroke="#fff" strokeWidth={1.5} />
                <text x={point.x} y={height - 12} fontSize={10} fill="#6b7280" textAnchor="middle" transform={points.length > 7 ? `rotate(-35 ${point.x} ${height - 12})` : undefined}>
                  {labelFormatter(point.row)}
                </text>
              </g>
            ))}
          </svg>
        </div>
      )}
    </div>
  )
}

function DonutChart({ title, description, segments }) {
  const size = 180
  const radius = 62
  const circumference = 2 * Math.PI * radius
  const total = segments.reduce((sum, segment) => sum + chartNumber(segment.value), 0)
  let offset = 0

  return (
    <div style={chartCardStyle()}>
      <h2 style={{ margin: '0 0 0.35rem', fontSize: '1.05rem', color: photobook.heading }}>{title}</h2>
      {description ? <p style={{ margin: '0 0 0.85rem', fontSize: '0.82rem', color: '#6b7280' }}>{description}</p> : null}
      {total <= 0 ? (
        <EmptyChart>No C/D grade split available for this filter.</EmptyChart>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(140px, 180px) minmax(0, 1fr)', gap: '1rem', alignItems: 'center' }}>
          <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={title} style={{ width: '100%', maxWidth: size }}>
            <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={photobook.soft} strokeWidth={26} />
            {segments.map((segment) => {
              const value = chartNumber(segment.value)
              const dash = total > 0 ? (value / total) * circumference : 0
              const strokeDasharray = `${dash} ${circumference - dash}`
              const strokeDashoffset = -offset
              offset += dash
              return (
                <circle
                  key={segment.label}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={segment.color}
                  strokeWidth={26}
                  strokeDasharray={strokeDasharray}
                  strokeDashoffset={strokeDashoffset}
                  strokeLinecap="butt"
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                />
              )
            })}
            <text x="50%" y="48%" textAnchor="middle" fontSize="24" fontWeight="700" fill={photobook.heading}>
              {total}
            </text>
            <text x="50%" y="61%" textAnchor="middle" fontSize="11" fill="#6b7280">
              C/D total
            </text>
          </svg>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
            {segments.map((segment) => (
              <div key={segment.label} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', fontSize: '0.88rem' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', color: '#374151' }}>
                  <span style={{ width: 11, height: 11, borderRadius: 999, backgroundColor: segment.color, display: 'inline-block' }} />
                  {segment.label}
                </span>
                <strong>{chartNumber(segment.value)}</strong>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export default function AnalyticsPage() {
  const { isSignedIn } = useAuth()
  const defQy = useMemo(() => defaultQuarterYear(), [])
  const [tab, setTab] = useState('overview')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [authCode, setAuthCode] = useState(null)
  const [message, setMessage] = useState(null)
  const [payload, setPayload] = useState(null)
  const [showAnalyticsHelp, setShowAnalyticsHelp] = useState(false)
  const loadGuardRef = useRef(null)
  if (!loadGuardRef.current) loadGuardRef.current = createAnalyticsLoadGuard()

  const [preset, setPreset] = useState('quarter')
  const [quarter, setQuarter] = useState(defQy.q)
  const [year, setYear] = useState(defQy.y)
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [personRole, setPersonRole] = useState('all')
  const [person, setPerson] = useState('all')
  const [team, setTeam] = useState('all')
  const [issueCategory, setIssueCategory] = useState('all')
  const [issueDateFrom, setIssueDateFrom] = useState('')
  const [issueDateTo, setIssueDateTo] = useState('')
  const [gradeBlockId, setGradeBlockId] = useState('all')
  const [gradeArea, setGradeArea] = useState('all')
  const [gradeTemplateName, setGradeTemplateName] = useState('all')
  const [lastAppliedFilters, setLastAppliedFilters] = useState(null)

  const clientFilterState = useMemo(
    () =>
      captureClientFilterState({
        preset,
        quarter,
        year,
        customFrom,
        customTo,
        personRole,
        person,
        team,
        issueCategory,
        issueDateFrom,
        issueDateTo,
        gradeBlockId,
        gradeArea,
        gradeTemplateName,
      }),
    [
      preset,
      quarter,
      year,
      customFrom,
      customTo,
      personRole,
      person,
      team,
      issueCategory,
      issueDateFrom,
      issueDateTo,
      gradeBlockId,
      gradeArea,
      gradeTemplateName,
    ]
  )

  const filtersPending = lastAppliedFilters != null && !clientFiltersEqual(clientFilterState, lastAppliedFilters)

  const inspectionDatePreview = useMemo(
    () => resolveInspectionDatesFromClientState(clientFilterState),
    [clientFilterState]
  )

  const buildQuery = useCallback(
    () => buildAnalyticsQueryString(clientFilterState),
    [clientFilterState]
  )

  const load = useCallback(async () => {
    const seq = loadGuardRef.current.nextRequest()
    setLoading(true)
    setError(null)
    setAuthCode(null)
    setMessage(null)
    try {
      const qs = buildQuery()
      const res = await fetch(`/api/analytics?${qs}`, { credentials: 'include', cache: 'no-store' })
      const data = await res.json()
      if (!loadGuardRef.current.isCurrentRequest(seq)) return

      if (res.status === 401) {
        setAuthCode('UNAUTHORIZED')
        setPayload(null)
        return
      }
      if (res.status === 403 && data?.code) {
        setAuthCode(data.code)
        setPayload(null)
        return
      }
      if (!res.ok) {
        throw new Error(data?.details || data?.error || `Request failed (${res.status})`)
      }

      setPayload(data)
      setLastAppliedFilters(clientFilterState)
      if (data?.message) setMessage(data.message)
    } catch (e) {
      if (!loadGuardRef.current.isCurrentRequest(seq)) return
      setError(e?.message || 'Failed to load analytics')
      setPayload(null)
    } finally {
      if (loadGuardRef.current.isCurrentRequest(seq)) setLoading(false)
    }
  }, [buildQuery, clientFilterState])

  useEffect(() => {
    if (isSignedIn) load()
    // Initial load only — filter changes apply when the user clicks Apply filters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSignedIn])

  const overview = payload?.overview
  const management = payload?.management || payload?.directorHosReport
  const blocks = payload?.blocks ?? []
  const issues = payload?.issues
  const trends = payload?.trends
  const performance = payload?.performance
  const gradeRisk = payload?.gradeRisk
  const filterOptions = payload?.filterOptions
  const applied = payload?.applied
  const displayApplied = useMemo(() => {
    if (!lastAppliedFilters || !payload) return applied
    const fromClient = buildAppliedBannerFromClientState(lastAppliedFilters)
    return {
      ...fromClient,
      dateFrom: payload.applied?.dateFrom ?? fromClient.dateFrom,
      dateTo: payload.applied?.dateTo ?? fromClient.dateTo,
      issueDateFrom: payload.applied?.issueDateFrom ?? fromClient.issueDateFrom,
      issueDateTo: payload.applied?.issueDateTo ?? fromClient.issueDateTo,
      teamName:
        (filterOptions?.teams || []).find((row) => row.id === (fromClient.team || payload.applied?.team))?.name ||
        payload.applied?.teamName ||
        null,
    }
  }, [applied, lastAppliedFilters, payload, filterOptions])
  const peopleOptions = useMemo(() => {
    const rows = filterPeopleOptions(filterOptions?.people || [], personRole)
    return filterPeopleForTeam(rows, team, filterOptions?.teams || [])
  }, [filterOptions, personRole, team])

  useEffect(() => {
    if (person === 'all') return
    if (!peopleOptions.some((p) => p.value === person)) setPerson('all')
  }, [peopleOptions, person])

  const exportAnalyticsCsv = () => {
    if (!payload) return
    const lines = []
    lines.push(['Section', 'Key', 'Value'].map(escapeCsvCell).join(','))
    if (overview) {
      lines.push(['Overview', 'completed_inspections', overview.completedInspections].map(escapeCsvCell).join(','))
    }
    if (management) {
      lines.push(['Management', 'period', management.period?.label || management.period?.preset || ''].map(escapeCsvCell).join(','))
      lines.push(['Management', 'date_from', management.period?.dateFrom || ''].map(escapeCsvCell).join(','))
      lines.push(['Management', 'date_to', management.period?.dateTo || ''].map(escapeCsvCell).join(','))
      lines.push(['Management', 'inspections_completed', management.inspectionsCompleted].map(escapeCsvCell).join(','))
      lines.push(['Management', 'blocks_inspected', management.blocksInspected].map(escapeCsvCell).join(','))
      lines.push(['Management', 'grade_a', management.grades?.a].map(escapeCsvCell).join(','))
      lines.push(['Management', 'grade_b', management.grades?.b].map(escapeCsvCell).join(','))
      lines.push(['Management', 'grade_c', management.grades?.c].map(escapeCsvCell).join(','))
      lines.push(['Management', 'grade_d', management.grades?.d].map(escapeCsvCell).join(','))
      lines.push(['Management', 'a_plus_b_pct', management.grades?.abPct].map(escapeCsvCell).join(','))
      lines.push(['Management', 'c_plus_d_pct', management.grades?.cdPct].map(escapeCsvCell).join(','))
      ;(management.topIssues || []).forEach((row) => {
        lines.push(['Top issue', row.theme, row.count].map(escapeCsvCell).join(','))
      })
      ;(management.attentionBlocks || []).forEach((row) => {
        lines.push(['Attention block', row.blockName, row.display].map(escapeCsvCell).join(','))
      })
      ;(management.blockGradeSummary?.grades || []).forEach((row) => {
        lines.push(
          ['Overall block grade', row.grade, `${row.count} blocks; ${row.pct == null ? '' : `${row.pct}%`}`]
            .map(escapeCsvCell)
            .join(',')
        )
      })
      ;(management.blockAverages || []).forEach((row) => {
        lines.push(
          [
            'Average grade by block',
            row.blockName || '',
            `${row.gradedInspections} inspections; ${row.a ?? 0} A, ${row.b ?? 0} B, ${row.c ?? 0} C, ${row.d ?? 0} D; ${row.gradedAnswers ?? 0} graded answers; overall ${row.avgGrade || '—'}; latest ${row.latestGrade || '—'}; ${row.latestSubmittedAt || ''}`,
          ]
            .map(escapeCsvCell)
            .join(',')
        )
      })
      ;(management.inspectionsByForm || []).forEach((row) => {
        lines.push(['Inspections by form', row.form, row.inspections].map(escapeCsvCell).join(','))
      })
    }
    ;(performance?.personCompleted || []).forEach((r) => {
      lines.push(['Person completed', r.personLabel, r.completedCount].map(escapeCsvCell).join(','))
    })
    ;(issues?.hotBlocks || []).forEach((r) => {
      lines.push(['Hot block', `${r.estate_name} / ${r.block_name}`, r.issue_count].map(escapeCsvCell).join(','))
    })
    if (gradeRisk && !gradeRisk.error) {
      lines.push(['C/D answers', 'count', gradeRisk.cdAnswerCount].map(escapeCsvCell).join(','))
      lines.push(['C/D distinct blocks', 'count', gradeRisk.distinctBlocks].map(escapeCsvCell).join(','))
      lines.push(['C/D distinct estates', 'count', gradeRisk.distinctEstates].map(escapeCsvCell).join(','))
      ;(gradeRisk.byMonth || []).forEach((m) => {
        lines.push(['C/D by month', m.month_start, m.cd_count].map(escapeCsvCell).join(','))
      })
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' })
    const u = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = u
    a.download = `analytics-export-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(u)
  }

  const maxVolume = useMemo(() => {
    const v = trends?.volumeByMonth ?? []
    return Math.max(1, ...v.map((m) => Number(m.inspection_count) || 0))
  }, [trends])

  const maxPersonCompleted = useMemo(() => {
    const v = performance?.personCompleted ?? performance?.caretakerCompleted ?? []
    return Math.max(1, ...v.map((r) => Number(r.completedCount) || 0))
  }, [performance])

  const maxCdMonth = useMemo(() => {
    const v = gradeRisk?.byMonth ?? []
    return Math.max(1, ...v.map((m) => Number(m.cd_count) || 0))
  }, [gradeRisk])

  const completedByPersonRows = performance?.personCompleted ?? performance?.caretakerCompleted ?? []
  const cdGradeSegments = useMemo(() => {
    const rows = gradeRisk && !gradeRisk.error ? gradeRisk.topBlocks || [] : []
    const cTotal = rows.reduce((sum, row) => sum + chartNumber(row.c_count), 0)
    const dTotal = rows.reduce((sum, row) => sum + chartNumber(row.d_count), 0)
    return [
      { label: 'C grades', value: cTotal, color: '#f59e0b' },
      { label: 'D grades', value: dTotal, color: '#dc2626' },
    ]
  }, [gradeRisk])

  return (
    <>
      <style>{`
        .analytics-print-only { display: none; }
        @media print {
          .analytics-no-print { display: none !important; }
          .analytics-print-root { padding: 0 !important; max-width: 100% !important; }
          .analytics-print-only { display: block !important; margin-bottom: 1rem; }
        }
      `}</style>
      <SignedOut>
        <div
          style={{
            minHeight: '50vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '2rem',
          }}
        >
          <div style={{ textAlign: 'center', maxWidth: '28rem' }}>
            <p style={{ color: '#6b7280', marginBottom: '1.25rem' }}>Please sign in to view Analytics.</p>
            <SignInButton mode="modal" forceRedirectUrl="/analytics">
              <button
                type="button"
                style={{
                  padding: '0.75rem 1.5rem',
                  fontWeight: 600,
                  color: '#fff',
                  backgroundColor: photobook.primary,
                  border: 'none',
                  borderRadius: '0.5rem',
                  cursor: 'pointer',
                }}
              >
                Sign in
              </button>
            </SignInButton>
          </div>
        </div>
      </SignedOut>

      <SignedIn>
        <div className="analytics-print-root" style={{ maxWidth: '56rem', margin: '0 auto', padding: '0 1rem 2.5rem' }}>
          <div className="analytics-print-only" style={{ borderBottom: '1px solid #e5e7eb', paddingBottom: '0.75rem' }}>
            <h1 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 700, color: '#111827' }}>
              {tab === 'walkabout' ? 'Walkabout report' : 'Estate inspection analytics (manager summary)'}
            </h1>
            <p style={{ margin: '0.35rem 0 0', fontSize: '0.85rem', color: '#6b7280' }}>
              Printed {new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
            </p>
          </div>
          <header
            className="analytics-no-print"
            style={{
              marginBottom: '1.5rem',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: '1rem',
            }}
          >
            <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
              <h1 style={{ margin: 0, fontSize: 'clamp(1.5rem, 4vw, 2rem)', fontWeight: 700, color: photobook.heading }}>
                Analytics
              </h1>
              <p style={{ margin: '0.35rem 0 0', color: '#6b7280', fontSize: '0.9375rem', lineHeight: 1.5 }}>
                Manager and HOS: A/B and C/D performance, actual top issues, blocks requiring attention, and inspections by form.
              </p>
            </div>
            {!loading && !authCode && overview != null && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', width: '100%', maxWidth: '20rem' }}>
                <button
                  type="button"
                  onClick={() => window.print()}
                  style={{
                    padding: '0.75rem 1.25rem',
                    minHeight: 48,
                    fontSize: '1rem',
                    fontWeight: 600,
                    color: '#fff',
                    backgroundColor: photobook.primary,
                    border: 'none',
                    borderRadius: '0.5rem',
                    cursor: 'pointer',
                    boxShadow: '0 2px 8px rgba(192, 38, 211, 0.25)',
                  }}
                >
                  Print / save as PDF
                </button>
                <button
                  type="button"
                  onClick={exportAnalyticsCsv}
                  style={{
                    padding: '0.65rem 1rem',
                    fontWeight: 600,
                    color: photobook.primary,
                    backgroundColor: '#fff',
                    border: `2px solid ${photobook.primary}`,
                    borderRadius: '0.5rem',
                    cursor: 'pointer',
                  }}
                >
                  Export summary CSV
                </button>
                <button
                  type="button"
                  onClick={() => setShowAnalyticsHelp((v) => !v)}
                  style={{
                    margin: 0,
                    padding: '0.25rem 0.55rem',
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    color: photobook.primary,
                    background: '#fff',
                    border: `1px solid ${photobook.softBorder}`,
                    borderRadius: 6,
                    cursor: 'pointer',
                    alignSelf: 'flex-start',
                  }}
                >
                  {showAnalyticsHelp ? 'Hide help' : 'Help'}
                </button>
                {showAnalyticsHelp ? (
                  <p style={{ margin: 0, fontSize: '0.75rem', color: '#6b7280', lineHeight: 1.4 }}>
                    Use <strong>Print / save as PDF</strong> so your browser produces the file (same as printing a web page).
                  </p>
                ) : null}
              </div>
            )}
          </header>

          <div
            className="analytics-no-print"
            style={{
              marginBottom: '1.25rem',
              padding: '1rem',
              backgroundColor: '#fff',
              border: `1px solid ${photobook.softBorder}`,
              borderRadius: '0.75rem',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))',
              gap: '0.65rem',
            }}
          >
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem' }}>
              <span style={{ fontWeight: 600, color: '#374151' }}>Period</span>
              <select
                value={preset}
                onChange={(e) => {
                  const next = e.target.value
                  setPreset(next)
                  if (next !== 'custom') {
                    setCustomFrom('')
                    setCustomTo('')
                  }
                }}
                style={{ padding: '0.4rem' }}
              >
                <option value="week">Last 7 days</option>
                <option value="month">This month</option>
                <option value="quarter">Quarter</option>
                <option value="custom">Custom</option>
              </select>
            </label>
            {preset === 'quarter' && (
              <>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem' }}>
                  <span style={{ fontWeight: 600 }}>Quarter</span>
                  <select value={quarter} onChange={(e) => setQuarter(e.target.value)} style={{ padding: '0.4rem' }}>
                    <option value="1">Q1</option>
                    <option value="2">Q2</option>
                    <option value="3">Q3</option>
                    <option value="4">Q4</option>
                  </select>
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem' }}>
                  <span style={{ fontWeight: 600 }}>Year</span>
                  <input
                    type="number"
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                    style={{ padding: '0.4rem' }}
                  />
                </label>
              </>
            )}
            {preset === 'custom' && (
              <>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem' }}>
                  <span style={{ fontWeight: 600 }}>Inspection from</span>
                  <input
                    type="date"
                    value={customFrom}
                    onChange={(e) => {
                      setCustomFrom(e.target.value)
                      setPreset('custom')
                    }}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem' }}>
                  <span style={{ fontWeight: 600 }}>Inspection to</span>
                  <input
                    type="date"
                    value={customTo}
                    onChange={(e) => {
                      setCustomTo(e.target.value)
                      setPreset('custom')
                    }}
                  />
                </label>
              </>
            )}
            {preset !== 'custom' && (inspectionDatePreview.dateFrom || inspectionDatePreview.dateTo) ? (
              <div style={{ gridColumn: '1 / -1', fontSize: '0.75rem', color: '#6b7280' }}>
                Inspection dates for this period:{' '}
                <strong style={{ color: '#374151' }}>
                  {inspectionDatePreview.dateFrom || '…'} → {inspectionDatePreview.dateTo || '…'}
                </strong>
              </div>
            ) : null}
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem' }}>
              <span style={{ fontWeight: 600 }}>Role / type</span>
              <select
                value={personRole}
                onChange={(e) => {
                  const nextRole = e.target.value
                  setPersonRole(nextRole)
                  const teamPeople = filterPeopleForTeam(filterOptions?.people || [], team, filterOptions?.teams || [])
                  setPerson(reconcilePersonAfterRoleChange(nextRole, person, teamPeople))
                }}
                style={{ padding: '0.4rem' }}
              >
                <option value="all">All roles</option>
                {(filterOptions?.roles || []).map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem' }}>
              <span style={{ fontWeight: 600 }}>Manager / team</span>
              <select
                value={team}
                onChange={(e) => {
                  const nextTeam = e.target.value
                  setTeam(nextTeam)
                  const rolePeople = filterPeopleOptions(filterOptions?.people || [], personRole)
                  setPerson(reconcilePersonAfterTeamChange(nextTeam, person, rolePeople, filterOptions?.teams || []))
                }}
                style={{ padding: '0.4rem' }}
              >
                <option value="all">All teams</option>
                {(filterOptions?.teams || []).map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                    {row.managerName ? ` — ${row.managerName}` : ''}
                    {row.empty ? ' (no members)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem' }}>
              <span style={{ fontWeight: 600 }}>Inspector / person</span>
              <select value={person} onChange={(e) => setPerson(e.target.value)} style={{ padding: '0.4rem' }}>
                <option value="all">
                  {team !== 'all' ? 'All in selected team' : personRole === 'all' ? 'All people' : 'All in selected role'}
                </option>
                {peopleOptions.map((p) => (
                  <option key={p.personId || p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem' }}>
              <span style={{ fontWeight: 600 }}>Issue category (actions)</span>
              <select value={issueCategory} onChange={(e) => setIssueCategory(e.target.value)} style={{ padding: '0.4rem' }}>
                <option value="all">All categories</option>
                {(filterOptions?.issueCategories || []).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem' }}>
              <span style={{ fontWeight: 600 }}>Action raised from</span>
              <input type="date" value={issueDateFrom} onChange={(e) => setIssueDateFrom(e.target.value)} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem' }}>
              <span style={{ fontWeight: 600 }}>Action raised to</span>
              <input type="date" value={issueDateTo} onChange={(e) => setIssueDateTo(e.target.value)} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem' }}>
              <span style={{ fontWeight: 600 }}>Block</span>
              <select value={gradeBlockId} onChange={(e) => setGradeBlockId(e.target.value)} style={{ padding: '0.4rem' }}>
                <option value="all">All blocks</option>
                {(filterOptions?.blocks || []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem' }}>
              <span style={{ fontWeight: 600 }}>Area</span>
              <select value={gradeArea} onChange={(e) => setGradeArea(e.target.value)} style={{ padding: '0.4rem' }}>
                <option value="all">All areas</option>
                {(filterOptions?.areas || []).map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.78rem' }}>
              <span style={{ fontWeight: 600 }}>Form</span>
              <select
                value={gradeTemplateName}
                onChange={(e) => setGradeTemplateName(e.target.value)}
                style={{ padding: '0.4rem' }}
              >
                <option value="all">All forms</option>
                {(filterOptions?.templateNames || []).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <div style={{ display: 'flex', alignItems: 'flex-end' }}>
              <button
                type="button"
                onClick={() => load()}
                disabled={loading}
                style={{
                  padding: '0.55rem 1rem',
                  fontWeight: 600,
                  backgroundColor: photobook.primary,
                  color: '#fff',
                  border: 'none',
                  borderRadius: '0.5rem',
                  cursor: loading ? 'wait' : 'pointer',
                  width: '100%',
                }}
              >
                {loading ? 'Loading…' : 'Apply filters'}
              </button>
            </div>
          </div>

          {payload?.canManageTeams ? (
            <div
              className="analytics-no-print"
              style={{
                marginTop: '-0.35rem',
                marginBottom: '1rem',
                padding: '0.85rem 1rem 1rem',
                backgroundColor: '#fff',
                border: `1px solid ${photobook.softBorder}`,
                borderRadius: '0.75rem',
              }}
            >
              <TeamManagementSection
                teams={filterOptions?.teams || []}
                people={filterOptions?.people || []}
                onChanged={load}
              />
            </div>
          ) : null}

          {displayApplied && overview != null && (
            <p className="analytics-no-print" style={{ fontSize: '0.8rem', color: '#6b7280', marginBottom: '1rem' }}>
              Active window: <strong>{displayApplied.preset}</strong>
              {displayApplied.dateFrom || displayApplied.dateTo
                ? ` (${displayApplied.dateFrom || '…'} → ${displayApplied.dateTo || '…'})`
                : ''}
              {displayApplied.personRoleLabel ? ` · Role: ${displayApplied.personRoleLabel}` : ''}
              {displayApplied.teamName ? ` · Team: ${displayApplied.teamName}` : ''}
              {displayApplied.person ? ` · Person: ${displayApplied.person}` : ''}
              {displayApplied.gradeTemplateName ? ` · Form: ${displayApplied.gradeTemplateName}` : ''}
              {displayApplied.gradeBlockId ? ` · Block: ${displayApplied.gradeBlockId}` : ''}
              {displayApplied.gradeArea ? ` · Area: ${displayApplied.gradeArea}` : ''}
              {displayApplied.issueCategory ? ` · Issues: ${displayApplied.issueCategory}` : ''}
              {displayApplied.issueDateFrom || displayApplied.issueDateTo
                ? ` · Actions raised: ${displayApplied.issueDateFrom || '…'} → ${displayApplied.issueDateTo || '…'}`
                : ''}
              {filtersPending ? (
                <span style={{ color: '#b45309' }}> · Filter controls changed — click Apply filters to update results</span>
              ) : null}
            </p>
          )}

          {!loading && !authCode && overview != null && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
                gap: '0.75rem',
                marginBottom: '1.25rem',
              }}
            >
              {[
                { label: 'Completed inspections', value: management?.inspectionsCompleted ?? overview.completedInspections },
                { label: 'Blocks inspected', value: management?.blocksInspected ?? overview.blocksInspected ?? '—' },
                { label: 'A+B', value: management?.grades?.abPct != null ? `${management.grades.abPct}%` : '—' },
                { label: 'C+D', value: management?.grades?.cdPct != null ? `${management.grades.cdPct}%` : '—' },
              ].map((c) => (
                <div
                  key={c.label}
                  style={{
                    padding: '0.85rem',
                    borderRadius: '0.65rem',
                    border: `1px solid ${photobook.softBorder}`,
                    backgroundColor: '#fff',
                  }}
                >
                  <div style={{ fontSize: '0.72rem', color: '#6b7280', marginBottom: '0.25rem' }}>{c.label}</div>
                  <div style={{ fontSize: '1.25rem', fontWeight: 700, color: photobook.heading }}>{c.value}</div>
                </div>
              ))}
            </div>
          )}

          {loading && (
            <div
              style={{
                padding: '1rem 1.25rem',
                backgroundColor: '#f3f4f6',
                borderRadius: '0.5rem',
                marginBottom: '1rem',
                color: '#374151',
              }}
            >
              Loading analytics…
            </div>
          )}

          {!loading && authCode && (
            <div
              style={{
                padding: '1.25rem',
                backgroundColor: '#fff',
                border: '1px solid #e5e7eb',
                borderRadius: '0.5rem',
                marginBottom: '1rem',
              }}
            >
              <p style={{ margin: 0, color: '#374151', lineHeight: 1.6 }}>
                {authCode === 'UNAUTHORIZED' && 'Please sign in again.'}
                {authCode === 'USER_NOT_PROVISIONED' && 'Your account is not set up yet. Ask an admin to assign your role.'}
                {authCode === 'USER_INACTIVE' && 'Your account is inactive.'}
                {authCode === 'ROLE_NOT_PERMITTED' &&
                  'You do not have access to Analytics. Ask an admin if you need the housing officer, ESM, or caretaker role.'}
              </p>
              {authCode === 'ROLE_NOT_PERMITTED' && (
                <p style={{ margin: '0.75rem 0 0' }}>
                  <Link href="/templates" style={{ color: photobook.link, fontWeight: 600 }}>
                    Go to Forms
                  </Link>
                </p>
              )}
            </div>
          )}

          {!loading && error && !authCode && (
            <div
              style={{
                padding: '1rem 1.25rem',
                backgroundColor: '#fef2f2',
                border: '1px solid #fecaca',
                borderRadius: '0.5rem',
                color: '#991b1b',
                marginBottom: '1rem',
              }}
            >
              {error}
            </div>
          )}

          {!loading && !authCode && message && (
            <div
              style={{
                marginBottom: '1rem',
                padding: '1rem 1.25rem',
                backgroundColor: '#FEF3C7',
                border: '1px solid #F59E0B',
                borderRadius: '0.5rem',
                color: '#92400E',
                fontSize: '0.9375rem',
              }}
            >
              {message}
            </div>
          )}

          {!loading && !authCode && payload && overview == null && !message && (
            <p style={{ color: '#6b7280' }}>No analytics data to show.</p>
          )}

          {!loading && !authCode && overview != null && (
            <>
              <nav
                className="analytics-no-print"
                role="tablist"
                aria-label="Analytics sections"
                style={{
                  display: 'flex',
                  gap: '0.35rem',
                  marginBottom: '1.25rem',
                  overflowX: 'auto',
                  WebkitOverflowScrolling: 'touch',
                  paddingBottom: '2px',
                  flexWrap: 'nowrap',
                  borderBottom: `1px solid ${photobook.softBorder}`,
                }}
              >
                {TABS.map((t) => {
                  const active = tab === t.id
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setTab(t.id)}
                      style={{
                        flex: '0 0 auto',
                        padding: '0.55rem 0.9rem',
                        fontSize: '0.875rem',
                        fontWeight: active ? 700 : 500,
                        color: active ? '#fff' : photobook.heading,
                        backgroundColor: active ? photobook.primary : '#fff',
                        border: `1px solid ${active ? photobook.primary : photobook.softBorder}`,
                        borderRadius: '0.375rem 0.375rem 0 0',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {t.label}
                    </button>
                  )
                })}
              </nav>

              <section role="tabpanel" aria-label={TABS.find((x) => x.id === tab)?.label} style={{ minHeight: '12rem' }}>
                {tab === 'overview' && (
                  <OverviewTab overview={overview} trends={trends} management={management} />
                )}

                {tab === 'walkabout' && <WalkaboutPerformanceTab />}

                {tab === 'grounds' && (
                  <GroundsLotsTab
                    people={peopleOptions}
                    canManage={payload?.canManageTeams === true}
                    initialFrom={displayApplied?.dateFrom || ''}
                    initialTo={displayApplied?.dateTo || ''}
                  />
                )}

                {tab === 'estates' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                    <p style={{ margin: 0, fontSize: '0.875rem', color: '#6b7280' }}>
                      Overall grades count each inspected block once. The table shows the A–D answers behind
                      that letter. Inspection volumes below remain a count-only list.
                    </p>
                    <BlockGradeViews rows={management?.blockAverages || []} />
                    <div>
                      <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.05rem', color: photobook.heading }}>Inspection volume by block</h2>
                      <div style={{ overflowX: 'auto', border: `1px solid ${photobook.softBorder}`, borderRadius: '0.5rem' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}>
                          <thead>
                            <tr style={{ backgroundColor: photobook.soft, textAlign: 'left' }}>
                              <th style={{ padding: '0.65rem 0.75rem', fontWeight: 600 }}>Block</th>
                              <th style={{ padding: '0.65rem 0.75rem', fontWeight: 600 }}>Inspections</th>
                            </tr>
                          </thead>
                          <tbody>
                            {blocks.length === 0 ? (
                              <tr>
                                <td colSpan={2} style={{ padding: '1rem', color: '#6b7280' }}>
                                  No data for this filter.
                                </td>
                              </tr>
                            ) : (
                              blocks.map((row) => (
                                <tr key={row.block_id || row.block_name} style={{ borderTop: '1px solid #e5e7eb' }}>
                                  <td style={{ padding: '0.6rem 0.75rem' }}>{row.block_name}</td>
                                  <td style={{ padding: '0.6rem 0.75rem' }}>{row.inspection_count}</td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}

                {tab === 'issues' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                    {!issues && (
                      <p style={{ margin: 0, color: '#6b7280', fontSize: '0.9375rem' }}>
                        Task / action data is not available (database table missing or no access).
                      </p>
                    )}
                    {issues && (
                      <>
                        <div>
                          <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.05rem', color: photobook.heading }}>Top issues</h2>
                          <p style={{ margin: '0 0 0.5rem', fontSize: '0.8rem', color: '#6b7280' }}>
                            Themes derived from the actual finding. Form names and technical categories are not listed.
                          </p>
                          <ul style={{ margin: 0, paddingLeft: '1.2rem', color: '#374151', fontSize: '0.9375rem', lineHeight: 1.6 }}>
                            {(management?.topIssues || issues.categories || []).map((c) => (
                              <li key={c.theme || c.category}>
                                <strong>{c.theme || c.category}</strong> — {c.count ?? c.cnt}
                              </li>
                            ))}
                            {(!(management?.topIssues || []).length && (!issues.categories || issues.categories.length === 0)) && (
                              <li style={{ listStyle: 'none', marginLeft: '-1.2rem', color: '#6b7280' }}>No actions in period.</li>
                            )}
                          </ul>
                        </div>
                        <div>
                          <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.05rem', color: photobook.heading }}>Top reported titles</h2>
                          <ul style={{ margin: 0, paddingLeft: '1.2rem', color: '#374151', fontSize: '0.9375rem', lineHeight: 1.6 }}>
                            {(issues.topTitles || []).map((c) => (
                              <li key={c.title}>
                                {c.title} — {c.cnt}
                              </li>
                            ))}
                            {(!issues.topTitles || issues.topTitles.length === 0) && (
                              <li style={{ listStyle: 'none', marginLeft: '-1.2rem', color: '#6b7280' }}>No actions in period.</li>
                            )}
                          </ul>
                        </div>
                        <HorizontalBarChart
                          title="Issues by estate / block"
                          description="Top block-level action counts using the current Analytics filters."
                          data={issues.hotBlocks || []}
                          labelKey={(row) => `${row.block_name}${row.estate_name ? ` (${row.estate_name})` : ''}`}
                          valueKey="issue_count"
                          color="#dc2626"
                        />
                        <div>
                          <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.05rem', color: photobook.heading }}>Locations with most issues</h2>
                          <ul style={{ margin: 0, paddingLeft: '1.2rem', color: '#374151', fontSize: '0.9375rem', lineHeight: 1.6 }}>
                            {(issues.hotspots || []).map((c) => (
                              <li key={c.location_label}>
                                {c.location_label} — {c.issue_count}
                              </li>
                            ))}
                            {(!issues.hotspots || issues.hotspots.length === 0) && (
                              <li style={{ listStyle: 'none', marginLeft: '-1.2rem', color: '#6b7280' }}>No actions in period.</li>
                            )}
                          </ul>
                        </div>
                        <div>
                          <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.05rem', color: photobook.heading }}>Hot blocks (open actions)</h2>
                          <p style={{ margin: '0 0 0.5rem', fontSize: '0.8rem', color: '#6b7280' }}>
                            Counts use action <code>created_at</code> within the issue date window (or inspection period if left blank).
                          </p>
                          <ul style={{ margin: 0, paddingLeft: '1.2rem', color: '#374151', fontSize: '0.9375rem', lineHeight: 1.6 }}>
                            {(issues.hotBlocks || []).map((c) => (
                              <li key={`${c.block_id}-${c.block_name}`}>
                                <strong>{c.block_name}</strong>
                                {c.estate_name ? ` (${c.estate_name})` : ''} — {c.issue_count}
                              </li>
                            ))}
                            {(!issues.hotBlocks || issues.hotBlocks.length === 0) && (
                              <li style={{ listStyle: 'none', marginLeft: '-1.2rem', color: '#6b7280' }}>No block-level actions in period.</li>
                            )}
                          </ul>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {tab === 'trends' && trends && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                    <LineChart
                      title="Completed inspections over time"
                      description="Monthly submitted inspection counts from the filtered analytics data."
                      data={trends.volumeByMonth || []}
                      valueKey="inspection_count"
                      labelFormatter={(row) => formatMonthLabel(row.month_start)}
                    />
                    <div>
                      <h2 style={{ margin: '0 0 0.75rem', fontSize: '1.05rem', color: photobook.heading }}>Inspection volume by month</h2>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                        {(trends.volumeByMonth || []).length === 0 && (
                          <p style={{ color: '#6b7280', fontSize: '0.9375rem' }}>No monthly data in range.</p>
                        )}
                        {(trends.volumeByMonth || []).map((m) => {
                          const n = Number(m.inspection_count) || 0
                          const pct = Math.round((n / maxVolume) * 100)
                          return (
                            <div key={String(m.month_start)}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', marginBottom: '0.2rem' }}>
                                <span style={{ color: '#6b7280' }}>{formatMonthLabel(m.month_start)}</span>
                                <span style={{ fontWeight: 600, color: photobook.heading }}>{n}</span>
                              </div>
                              <div
                                style={{
                                  height: 8,
                                  backgroundColor: photobook.soft,
                                  borderRadius: 4,
                                  overflow: 'hidden',
                                }}
                              >
                                <div
                                  style={{
                                    width: `${pct}%`,
                                    height: '100%',
                                    backgroundColor: photobook.primary,
                                    borderRadius: 4,
                                  }}
                                />
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {tab === 'performance' && performance && (
                  <div>
                    <p style={{ margin: '0 0 1rem', fontSize: '0.875rem', color: '#6b7280' }}>
                      <strong>Completed in period</strong> counts submitted inspections in the selected date window. Below: draft vs submitted
                      totals per name.
                    </p>
                    <h2 style={{ margin: '0 0 0.65rem', fontSize: '1.05rem', color: photobook.heading }}>Completions by person (submitted)</h2>
                    <HorizontalBarChart
                      title="Completed inspections by person"
                      description="Submitted inspection totals using the selected date, role, and person filters."
                      data={completedByPersonRows}
                      labelKey={(row) => row.personLabel || row.caretakerLabel}
                      valueKey="completedCount"
                      color="#16a34a"
                    />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem', marginBottom: '1.25rem' }}>
                      {completedByPersonRows.length === 0 && (
                        <p style={{ color: '#6b7280', fontSize: '0.9rem' }}>No rows for this filter.</p>
                      )}
                      {completedByPersonRows.map((r) => {
                        const n = Number(r.completedCount) || 0
                        const pct = Math.round((n / maxPersonCompleted) * 100)
                        const label = r.personLabel || r.caretakerLabel
                        const id = r.personId || r.caretakerId || ''
                        return (
                          <div key={label + id}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', marginBottom: '0.2rem' }}>
                              <span style={{ color: '#374151', fontWeight: 600 }}>
                                {label}
                                {r.roleLabel ? <span style={{ color: '#6b7280', fontWeight: 400 }}> · {r.roleLabel}</span> : null}
                              </span>
                              <span style={{ fontWeight: 600, color: photobook.primary }}>{n}</span>
                            </div>
                            <div
                              style={{
                                height: 8,
                                backgroundColor: photobook.soft,
                                borderRadius: 4,
                                overflow: 'hidden',
                              }}
                            >
                              <div
                                style={{
                                  width: `${pct}%`,
                                  height: '100%',
                                  backgroundColor: photobook.primary,
                                  borderRadius: 4,
                                }}
                              />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                    <GroupedBarChart
                      title="Submitted vs total by person"
                      description="Performance totals from the existing draft vs submitted table."
                      data={performance.byInspector || []}
                      labelKey="inspectorName"
                      series={[
                        { label: 'Submitted', valueKey: 'submitted', color: photobook.primary },
                        { label: 'Total', valueKey: 'total', color: '#6366f1' },
                      ]}
                    />
                    <h2 style={{ margin: '0 0 0.65rem', fontSize: '1.05rem', color: photobook.heading }}>Draft vs submitted (filtered)</h2>
                    <div style={{ overflowX: 'auto', border: `1px solid ${photobook.softBorder}`, borderRadius: '0.5rem' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}>
                        <thead>
                          <tr style={{ backgroundColor: photobook.soft, textAlign: 'left' }}>
                            <th style={{ padding: '0.65rem 0.75rem', fontWeight: 600 }}>Person</th>
                            <th style={{ padding: '0.65rem 0.75rem', fontWeight: 600 }}>Role</th>
                            <th style={{ padding: '0.65rem 0.75rem', fontWeight: 600 }}>Submitted</th>
                            <th style={{ padding: '0.65rem 0.75rem', fontWeight: 600 }}>Total</th>
                            <th style={{ padding: '0.65rem 0.75rem', fontWeight: 600 }}>Completion</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(performance.byInspector || []).length === 0 ? (
                            <tr>
                              <td colSpan={5} style={{ padding: '1rem', color: '#6b7280' }}>
                                No rows.
                              </td>
                            </tr>
                          ) : (
                            performance.byInspector.map((row) => (
                              <tr key={row.inspectorName} style={{ borderTop: '1px solid #e5e7eb' }}>
                                <td style={{ padding: '0.6rem 0.75rem' }}>{row.inspectorName}</td>
                                <td style={{ padding: '0.6rem 0.75rem' }}>{row.roleLabel || '—'}</td>
                                <td style={{ padding: '0.6rem 0.75rem' }}>{row.submitted}</td>
                                <td style={{ padding: '0.6rem 0.75rem' }}>{row.total}</td>
                                <td style={{ padding: '0.6rem 0.75rem' }}>{row.completionPct}%</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {tab === 'grades' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                    {!gradeRisk && (
                      <p style={{ color: '#6b7280' }}>No C/D grade data is available for this filter.</p>
                    )}
                    {gradeRisk?.error && (
                      <p style={{ color: '#b91c1c' }}>Could not load C/D analysis: {gradeRisk.error}</p>
                    )}
                    {gradeRisk && !gradeRisk.error && (
                      <>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: '0.75rem' }}>
                          {[
                            { k: 'C/D answers', v: gradeRisk.cdAnswerCount },
                            { k: 'Distinct blocks', v: gradeRisk.distinctBlocks },
                            { k: 'Distinct estates', v: gradeRisk.distinctEstates },
                          ].map((x) => (
                            <div
                              key={x.k}
                              style={{
                                padding: '0.75rem',
                                borderRadius: '0.5rem',
                                border: `1px solid ${photobook.softBorder}`,
                                backgroundColor: '#fff',
                              }}
                            >
                              <div style={{ fontSize: '0.7rem', color: '#6b7280' }}>{x.k}</div>
                              <div style={{ fontSize: '1.2rem', fontWeight: 700 }}>{x.v}</div>
                            </div>
                          ))}
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 18rem), 1fr))', gap: '1rem' }}>
                          <DonutChart
                            title="C vs D grade split"
                            description="Uses the existing filtered C and D counts shown in the location table."
                            segments={cdGradeSegments}
                          />
                          <HorizontalBarChart
                            title="C/D grades by location"
                            description="Locations with the highest filtered C/D totals."
                            data={gradeRisk.topBlocks || []}
                            labelKey="location_label"
                            valueKey="total_cd"
                            color="#d97706"
                          />
                        </div>
                        <div>
                          <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.05rem', color: photobook.heading }}>C/D trend by month</h2>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                            {(gradeRisk.byMonth || []).length === 0 && (
                              <p style={{ color: '#6b7280', fontSize: '0.9rem' }}>No C/D answers in this window.</p>
                            )}
                            {(gradeRisk.byMonth || []).map((m) => {
                              const n = Number(m.cd_count) || 0
                              const pct = Math.round((n / maxCdMonth) * 100)
                              return (
                                <div key={String(m.month_start)}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem' }}>
                                    <span style={{ color: '#6b7280' }}>{formatMonthLabel(m.month_start)}</span>
                                    <span style={{ fontWeight: 600 }}>{n}</span>
                                  </div>
                                  <div
                                    style={{
                                      height: 8,
                                      backgroundColor: photobook.soft,
                                      borderRadius: 4,
                                      overflow: 'hidden',
                                    }}
                                  >
                                    <div
                                      style={{
                                        width: `${pct}%`,
                                        height: '100%',
                                        backgroundColor: '#d97706',
                                        borderRadius: 4,
                                      }}
                                    />
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        </div>
                        <div>
                          <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.05rem', color: photobook.heading }}>By grading scheme</h2>
                          <ul style={{ margin: 0, paddingLeft: '1.2rem', fontSize: '0.9rem', color: '#374151' }}>
                            {(gradeRisk.byScheme || []).map((s) => (
                              <li key={s.grading_scheme_name}>
                                {s.grading_scheme_name}: <strong>{s.cnt}</strong>
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div>
                          <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.05rem', color: photobook.heading }}>Locations with most C/D grades</h2>
                          <div style={{ overflowX: 'auto' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
                              <thead>
                                <tr style={{ backgroundColor: photobook.soft }}>
                                  <th style={{ textAlign: 'left', padding: '0.6rem 0.75rem' }}>Location</th>
                                  <th style={{ textAlign: 'left', padding: '0.6rem 0.75rem' }}>Area</th>
                                  <th style={{ textAlign: 'left', padding: '0.6rem 0.75rem' }}>Form</th>
                                  <th style={{ textAlign: 'right', padding: '0.6rem 0.75rem' }}>C grades</th>
                                  <th style={{ textAlign: 'right', padding: '0.6rem 0.75rem' }}>D grades</th>
                                  <th style={{ textAlign: 'right', padding: '0.6rem 0.75rem' }}>Total C/D</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(gradeRisk.topBlocks || []).length === 0 ? (
                                  <tr>
                                    <td colSpan={6} style={{ padding: '0.75rem', color: '#6b7280' }}>No C/D answers in this window.</td>
                                  </tr>
                                ) : (
                                  (gradeRisk.topBlocks || []).map((b) => (
                                    <tr key={b.location_label} style={{ borderTop: '1px solid #e5e7eb' }}>
                                      <td style={{ padding: '0.6rem 0.75rem' }}>{b.location_label}</td>
                                      <td style={{ padding: '0.6rem 0.75rem' }}>{b.area || '—'}</td>
                                      <td style={{ padding: '0.6rem 0.75rem' }}>{b.form_name || '—'}</td>
                                      <td style={{ padding: '0.6rem 0.75rem', textAlign: 'right' }}>{b.c_count}</td>
                                      <td style={{ padding: '0.6rem 0.75rem', textAlign: 'right' }}>{b.d_count}</td>
                                      <td style={{ padding: '0.6rem 0.75rem', textAlign: 'right', fontWeight: 700 }}>{b.total_cd}</td>
                                    </tr>
                                  ))
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                        <div>
                          <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.05rem', color: photobook.heading }}>C/D grades by location and category</h2>
                          <GroupedBarChart
                            title="C and D counts by category / location"
                            description="Top filtered category and location rows, split into C and D counts."
                            data={gradeRisk.byLocationCategory || []}
                            labelKey={(row) => `${row.location_label} · ${row.category}`}
                            series={[
                              { label: 'C grades', valueKey: 'c_count', color: '#f59e0b' },
                              { label: 'D grades', valueKey: 'd_count', color: '#dc2626' },
                            ]}
                          />
                          <div style={{ overflowX: 'auto' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
                              <thead>
                                <tr style={{ backgroundColor: photobook.soft }}>
                                  <th style={{ textAlign: 'left', padding: '0.6rem 0.75rem' }}>Location / block</th>
                                  <th style={{ textAlign: 'left', padding: '0.6rem 0.75rem' }}>Area</th>
                                  <th style={{ textAlign: 'left', padding: '0.6rem 0.75rem' }}>Form</th>
                                  <th style={{ textAlign: 'left', padding: '0.6rem 0.75rem' }}>Category / question area</th>
                                  <th style={{ textAlign: 'right', padding: '0.6rem 0.75rem' }}>C count</th>
                                  <th style={{ textAlign: 'right', padding: '0.6rem 0.75rem' }}>D count</th>
                                  <th style={{ textAlign: 'right', padding: '0.6rem 0.75rem' }}>Total C/D</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(gradeRisk.byLocationCategory || []).length === 0 ? (
                                  <tr>
                                    <td colSpan={7} style={{ padding: '0.75rem', color: '#6b7280' }}>No C/D category rows in this window.</td>
                                  </tr>
                                ) : (
                                  (gradeRisk.byLocationCategory || []).map((row) => (
                                    <tr key={`${row.location_label}-${row.area}-${row.form_name}-${row.category}`} style={{ borderTop: '1px solid #e5e7eb' }}>
                                      <td style={{ padding: '0.6rem 0.75rem' }}>{row.location_label}</td>
                                      <td style={{ padding: '0.6rem 0.75rem' }}>{row.area || '—'}</td>
                                      <td style={{ padding: '0.6rem 0.75rem' }}>{row.form_name || '—'}</td>
                                      <td style={{ padding: '0.6rem 0.75rem' }}>{row.category}</td>
                                      <td style={{ padding: '0.6rem 0.75rem', textAlign: 'right' }}>{row.c_count}</td>
                                      <td style={{ padding: '0.6rem 0.75rem', textAlign: 'right' }}>{row.d_count}</td>
                                      <td style={{ padding: '0.6rem 0.75rem', textAlign: 'right', fontWeight: 700 }}>{row.total_cd}</td>
                                    </tr>
                                  ))
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </SignedIn>
    </>
  )
}
