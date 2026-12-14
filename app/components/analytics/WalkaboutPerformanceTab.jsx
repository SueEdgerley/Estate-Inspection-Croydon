'use client'

import { useEffect, useMemo, useState } from 'react'

const card = {
  padding: '0.85rem',
  borderRadius: '0.65rem',
  border: '1px solid #e5e7eb',
  backgroundColor: '#fff',
  textAlign: 'left',
  cursor: 'pointer',
}

function currentFinancialPeriod(date = new Date()) {
  const month = date.getMonth() + 1
  const year = date.getFullYear()
  if (month >= 4) return { fy: String(year), quarter: String(Math.floor((month - 4) / 3) + 1) }
  return { fy: String(year - 1), quarter: '4' }
}

function queryFrom(filters) {
  const params = new URLSearchParams()
  if (filters.from && filters.to) {
    params.set('from', filters.from)
    params.set('to', filters.to)
  } else {
    params.set('fy', filters.fy)
    params.set('quarter', filters.quarter)
  }
  for (const [key, value] of [
    ['officer', filters.officer],
    ['tom', filters.tom],
    ['etm', filters.etm],
    ['rio', filters.rio],
    ['place', filters.place],
  ]) {
    if (value) params.set(key, value)
  }
  return params
}

function downloadQuery(filters, commentary, format) {
  const params = queryFrom(filters)
  if (commentary) params.set('commentary', commentary)
  params.set('format', format)
  return params
}

const DRILL = {
  scheduled: { title: 'Scheduled walkabouts', match: (visit) => visit.performance !== 'cancelled' },
  completed: { title: 'Completed walkabouts', match: (visit) => visit.performance === 'completed' },
  partial: { title: 'Partially completed walkabouts', match: (visit) => visit.performance === 'partially_completed' },
  outstanding: { title: 'Outstanding walkabouts', match: (visit) => visit.performance === 'overdue' || visit.performance === 'due_today' },
  unverified: { title: 'Unverified historical walkabouts', match: (visit) => visit.performance === 'unverified' },
  overdue: { title: 'Confirmed overdue walkabouts', match: (visit) => visit.performance === 'overdue' },
  cancelled: { title: 'Cancelled walkabouts', match: (visit) => visit.performance === 'cancelled' },
  rescheduled: { title: 'Rescheduled walkabouts', match: (visit) => visit.rescheduled && visit.performance !== 'cancelled' },
  future: { title: 'Walkabouts not yet due', match: (visit) => visit.performance === 'not_yet_due' },
}

export default function WalkaboutPerformanceTab() {
  const defaults = useMemo(() => currentFinancialPeriod(), [])
  const [filters, setFilters] = useState({
    fy: defaults.fy,
    quarter: defaults.quarter,
    from: '',
    to: '',
    officer: '',
    tom: '',
    etm: '',
    rio: '',
    place: '',
  })
  const [commentary, setCommentary] = useState('')
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [drill, setDrill] = useState('')
  const [theme, setTheme] = useState('')

  useEffect(() => {
    const params = queryFrom(filters)
    const controller = new AbortController()
    setLoading(true)
    fetch(`/api/analytics/walkabout-performance?${params}`, { credentials: 'include', signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(body.error || 'The walkabout performance report could not be loaded.')
        setReport(body)
        setError('')
      })
      .catch((reason) => {
        if (reason.name === 'AbortError') return
        setError(reason.message)
      })
      .finally(() => setLoading(false))
    return () => controller.abort()
  }, [filters])

  function update(key, value) {
    setDrill('')
    setTheme('')
    setFilters((current) => ({ ...current, [key]: value }))
  }

  const summary = report?.summary
  const options = report?.filterOptions || {}
  const figures = summary ? [
    ['scheduled', 'Scheduled', summary.scheduled],
    ['completed', 'Confirmed completed', summary.completed],
    ['rate', 'Visits due confirmed complete', report.headline.dueCompletionPct == null ? '—' : `${report.headline.completed} of ${report.headline.visitsDue} (${report.headline.dueCompletionPct}%)`],
    ['partial', 'Partially completed', summary.partiallyCompleted],
    ['unverified', 'Unverified historical', summary.unverified],
    ['overdue', 'Confirmed overdue', summary.overdue],
    ['future', 'Not yet due', summary.notYetDue],
    ['cancelled', 'Cancelled', summary.cancelled],
    ['rescheduled', 'Rescheduled', summary.rescheduled],
  ] : []
  const drilled = drill && DRILL[drill] && report ? report.visits.filter(DRILL[drill].match) : []
  const themeActions = theme && report
    ? (report.actions?.items || []).filter((action) => action.theme === theme)
    : []

  return (
    <div style={{ fontFamily: 'Calibri, Carlito, "Segoe UI", sans-serif', color: '#111827' }}>
      <h2 style={{ margin: '0 0 0.35rem', fontSize: '1.35rem', color: '#8A1566' }}>Walkabout performance</h2>
      <p style={{ marginTop: 0, color: '#4b5563', fontSize: '0.95rem' }}>
        Quarterly figures for estate walkabouts. Each scheduled walkabout is counted once.
        Reporting date {report?.reportingDateLabel || '…'}.
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
        <label>Financial year
          <input value={filters.fy} onChange={(event) => update('fy', event.target.value)} style={{ display: 'block', width: '100%', marginTop: 4 }} />
        </label>
        <label>Quarter
          <select value={filters.quarter} onChange={(event) => update('quarter', event.target.value)} style={{ display: 'block', width: '100%', marginTop: 4 }}>
            <option value="1">Q1 Apr–Jun</option>
            <option value="2">Q2 Jul–Sep</option>
            <option value="3">Q3 Oct–Dec</option>
            <option value="4">Q4 Jan–Mar</option>
          </select>
        </label>
        <label>From
          <input type="date" value={filters.from} onChange={(event) => update('from', event.target.value)} style={{ display: 'block', width: '100%', marginTop: 4 }} />
        </label>
        <label>To
          <input type="date" value={filters.to} onChange={(event) => update('to', event.target.value)} style={{ display: 'block', width: '100%', marginTop: 4 }} />
        </label>
        {[
          ['officer', 'Housing officer', options.housingOfficers],
          ['tom', 'Tenancy operational manager', options.tenancyOperationalManagers],
          ['etm', 'Estate team manager', options.estateTeamManagers],
          ['rio', 'Resident involvement officer', options.rios],
        ].map(([key, label, values]) => (
          <label key={key}>{label}
            <select value={filters[key]} onChange={(event) => update(key, event.target.value)} style={{ display: 'block', width: '100%', marginTop: 4 }}>
              <option value="">All</option>
              {(values || []).map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
        ))}
        <label>Estate or location
          <input value={filters.place} onChange={(event) => update('place', event.target.value)} style={{ display: 'block', width: '100%', marginTop: 4 }} />
        </label>
      </div>
      {loading ? <p>Loading walkabout performance…</p> : null}
      {error ? <p style={{ color: '#991b1b' }}>{error}</p> : null}
      {summary ? (
        <>
          <p style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginTop: 0 }}>
            <a href={`/api/analytics/walkabout-performance?${downloadQuery(filters, commentary, 'pdf')}`} style={{ display: 'inline-block', background: '#8A1566', color: '#fff', textDecoration: 'none', fontWeight: 700, padding: '0.55rem 0.9rem', borderRadius: 6 }}>
              Download PDF report
            </a>
            <span style={{ color: '#4b5563', fontSize: '0.9rem' }}>Uses this quarter, the officer, manager and estate filters, and the management commentary.</span>
          </p>
          <p style={{ margin: '0 0 0.75rem', fontSize: '1.15rem', fontWeight: 700, color: '#1E3A8A' }}>
            {report.headline.completionHeadline}
            <span style={{ color: '#B45309', marginLeft: 16 }}>{report.headline.unverified} unverified</span>
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
            {figures.map(([id, label, value]) => (
              <button key={id} type="button" style={{ ...card, outline: drill === id ? '2px solid #1d4e89' : 'none' }} onClick={() => DRILL[id] && setDrill(drill === id ? '' : id)}>
                <div style={{ fontSize: '0.72rem', color: '#6b7280' }}>{label}</div>
                <div style={{ fontSize: '1.25rem', fontWeight: 700 }}>{value}</div>
              </button>
            ))}
          </div>
          <p style={{ fontSize: '0.95rem', color: '#374151', background: '#FDF2F8', border: '1px solid #F5D0E6', borderRadius: 8, padding: '0.75rem 0.9rem' }}>
            Visits due {report.headline.visitsDue} (scheduled minus not yet due). {report.locationExplanation} Confirmed in the app {summary.inAppCompletions}. Recorded outside the app {summary.externalCompletions}.
            {summary.uncertainMatches ? ` ${summary.uncertainMatches} match${summary.uncertainMatches === 1 ? '' : 'es'} still need review and do not count as complete.` : ''}
            {' '}{report.completionExplanation}
          </p>
          <h3 style={{ fontSize: '1.05rem', color: '#8A1566' }}>Quarterly comparison</h3>
          <div style={{ overflowX: 'auto', marginBottom: '1rem' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
              <thead>
                <tr>{['Quarter', 'Scheduled', 'Confirmed completed', 'Unverified', 'Confirmed overdue', 'Not yet due'].map((heading) => <th key={heading} style={{ textAlign: 'left', padding: '0.4rem', borderBottom: '1px solid #e5e7eb' }}>{heading}</th>)}</tr>
              </thead>
              <tbody>
                {(report.quarterComparison || []).map((quarter) => (
                  <tr key={quarter.label}>
                    <td style={{ padding: '0.4rem' }}>{quarter.label}</td>
                    <td>{quarter.scheduled}</td>
                    <td>{quarter.completed}</td>
                    <td>{quarter.unverified}</td>
                    <td>{quarter.overdue}</td>
                    <td>{quarter.notYetDue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3 style={{ fontSize: '1.05rem', color: '#8A1566' }}>Themes</h3>
          {(report.themes || []).length === 0 ? <p style={{ color: '#6b7280' }}>No walkabout actions were mapped to a theme in this period.</p> : null}
          {(report.themes || []).map((item) => {
            const max = report.themes[0]?.count || 1
            return (
              <button key={item.theme} type="button" onClick={() => setTheme(theme === item.theme ? '' : item.theme)} style={{ display: 'grid', gridTemplateColumns: '180px 1fr 40px', gap: 8, alignItems: 'center', width: '100%', border: 0, background: theme === item.theme ? '#eff6ff' : 'transparent', padding: '0.25rem 0', cursor: 'pointer' }}>
                <span style={{ textAlign: 'left' }}>{item.theme}</span>
                <span style={{ height: 10, background: '#e5e7eb', borderRadius: 99 }}><span style={{ display: 'block', height: 10, width: `${Math.max(4, (item.count / max) * 100)}%`, background: '#8A1566', borderRadius: 99 }} /></span>
                <strong>{item.count}</strong>
              </button>
            )
          })}
          <h3 style={{ fontSize: '1rem' }}>Actions</h3>
          <p style={{ fontSize: '0.9rem' }}>
            {report.actions.raised} raised, {report.actions.completed} completed ({report.actions.completedPct == null ? '—' : `${report.actions.completedPct}%`}), {report.actions.outstanding} outstanding.
            {report.actions.completedDuringPeriod} were completed during the period and {report.actions.completedAfterPeriod} were completed afterwards.
          </p>
          {report.recurring?.length ? (
            <>
              <h3 style={{ fontSize: '1rem' }}>Recurring issues</h3>
              <ul>
                {report.recurring.map((issue) => <li key={`${issue.address}-${issue.theme}`}>{issue.address}: {issue.theme} ({issue.count})</li>)}
              </ul>
            </>
          ) : null}
          {drill ? (
            <Drill title={DRILL[drill].title} visits={drilled} />
          ) : null}
          {theme ? (
            <div style={{ marginTop: '1rem' }}>
              <h3 style={{ fontSize: '1rem' }}>{theme}</h3>
              {themeActions.length === 0 ? <p>Nothing to show.</p> : null}
              <ul>
                {themeActions.map((action) => (
                  <li key={action.id}>
                    {action.title || theme}
                    {' · '}{action.timing === 'during' ? 'completed during the period' : action.timing === 'after' ? 'completed after the period' : 'outstanding'}
                    {action.inspectionId ? <a href={`/inspections/${action.inspectionId}`}> Inspection report</a> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <section style={{ marginTop: '1.25rem', padding: '0.9rem', border: '1px solid #8A1566', borderRadius: 8 }}>
            <h3 style={{ margin: '0 0 0.35rem', fontSize: '1.05rem', color: '#8A1566' }}>Management commentary</h3>
            <p style={{ marginTop: 0, color: '#4b5563', fontSize: '0.9rem' }}>
              What affected delivery, and what is being done next. The PDF uses this wording.
            </p>
            <textarea value={commentary} onChange={(event) => setCommentary(event.target.value)} rows={5} style={{ display: 'block', width: '100%', font: 'inherit' }} />
          </section>
          <p style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
            <a href={`/api/analytics/walkabout-performance?${downloadQuery(filters, commentary, 'pdf')}`} style={{ display: 'inline-block', background: '#8A1566', color: '#fff', textDecoration: 'none', fontWeight: 700, padding: '0.55rem 0.9rem', borderRadius: 6 }}>
              Download PDF report
            </a>
            <a href={`/api/analytics/walkabout-performance?${downloadQuery(filters, commentary, 'csv')}`}>Download figures (CSV)</a>
            <a href={`/api/analytics/walkabout-performance?${downloadQuery(filters, commentary, 'xlsx')}`}>Download figures (Excel)</a>
          </p>
        </>
      ) : null}
    </div>
  )
}

function Drill({ title, visits }) {
  return (
    <div style={{ marginTop: '1rem' }}>
      <h3 style={{ fontSize: '1rem' }}>{title}</h3>
      {visits.length === 0 ? <p>Nothing to show.</p> : null}
      {visits.map((visit) => (
        <article key={visit.id} style={{ borderTop: '1px solid #e5e7eb', padding: '0.6rem 0' }}>
          <strong>{visit.walkaboutCode}</strong>
          <span> · original {visit.originalScheduledDate}</span>
          {visit.rescheduled ? <span> · now {visit.scheduledDate}</span> : null}
          <span> · {visit.performance.replaceAll('_', ' ')}</span>
          <span> · {visit.housingOfficerName}</span>
          <ul>
            {visit.locations.map((location) => (
              <li key={location.id}>
                {location.address}
                {location.outcome === 'in_app' && location.inspectionId ? <a href={`/inspections/${location.inspectionId}`}> Inspection report</a> : null}
                {location.outcome === 'external' ? ' · recorded outside the app' : null}
                {location.outcome === 'needs_review' ? ' · needs review' : null}
                {location.outcome === 'no_record' ? ' · no confirmed record' : null}
              </li>
            ))}
          </ul>
        </article>
      ))}
    </div>
  )
}
