'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { blockOptions } from '@/lib/walkabout-schedule/block-options'

const card = {
  background: '#fff',
  border: '1px solid #e5e7eb',
  borderRadius: 8,
  padding: '1rem 1.25rem',
  marginBottom: '1rem',
}

function currentQuarter(date = new Date()) {
  const month = date.getMonth() + 1
  const year = date.getFullYear()
  if (month >= 4) return { fy: String(year), quarter: String(Math.floor((month - 4) / 3) + 1) }
  return { fy: String(year - 1), quarter: '4' }
}

export default function WalkaboutSchedulePage() {
  const defaults = currentQuarter()
  const [allowed, setAllowed] = useState(null)
  const [fy, setFy] = useState(defaults.fy)
  const [quarter, setQuarter] = useState(defaults.quarter)
  const [report, setReport] = useState(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [preview, setPreview] = useState(null)
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [external, setExternal] = useState({ locationId: '', completedOn: '', evidenceNote: '', evidenceReference: '' })
  const [linkQuery, setLinkQuery] = useState('')
  const [linkChoice, setLinkChoice] = useState({})
  const [splitLocationId, setSplitLocationId] = useState('')
  const [splitQuery, setSplitQuery] = useState('')
  const [splitBlockIds, setSplitBlockIds] = useState([])
  const [splitSameAddress, setSplitSameAddress] = useState(true)
  const [splitPreview, setSplitPreview] = useState(null)
  const [selectedMatches, setSelectedMatches] = useState([])
  const [matchNotice, setMatchNotice] = useState('')
  const [matchNoticeError, setMatchNoticeError] = useState(false)
  const [matchNoticeId, setMatchNoticeId] = useState('')

  const loadReport = useCallback(async (year, quarterNumber) => {
    setError('')
    const response = await fetch(`/api/walkabout-schedule?fy=${year}&quarter=${quarterNumber}`, { credentials: 'include' })
    const body = await response.json().catch(() => ({}))
    if (response.status === 503) {
      setReport(null)
      setMessage(body.error || 'The schedule tables are not in the database yet.')
      return
    }
    if (!response.ok) {
      setError(body.error || 'The schedule could not be loaded.')
      return
    }
    setMessage('')
    setReport(body)
  }, [])

  useEffect(() => {
    fetch('/api/admin/access', { credentials: 'include' })
      .then((response) => {
        setAllowed(response.ok)
        if (response.ok) return loadReport(defaults.fy, defaults.quarter)
        return null
      })
      .catch(() => setAllowed(false))
  }, [defaults.fy, defaults.quarter, loadReport])

  async function dryRun() {
    if (!file) return
    setBusy(true)
    setError('')
    const form = new FormData()
    form.set('file', file)
    const response = await fetch('/api/walkabout-schedule/dry-run', { method: 'POST', body: form, credentials: 'include' })
    const body = await response.json().catch(() => ({}))
    setBusy(false)
    if (!response.ok) {
      setError(body.error || 'The dry run failed.')
      return
    }
    setPreview(body)
  }

  async function commitImport() {
    if (!file) return
    setBusy(true)
    setError('')
    const form = new FormData()
    form.set('file', file)
    const response = await fetch('/api/walkabout-schedule/import', { method: 'POST', body: form, credentials: 'include' })
    const body = await response.json().catch(() => ({}))
    setBusy(false)
    if (!response.ok) {
      setError(body.error || 'The import was not saved.')
      return
    }
    setPreview(body)
    setMessage('Import saved. Reimporting the same file updates these visits instead of adding a second copy.')
    await loadReport(fy, quarter)
  }

  async function reverseLatestImport() {
    const importId = report?.latestImport?.id
    if (!importId || !report.latestImport.summary?.reversible) return
    const confirmed = window.confirm(
      'Reverse this import only? Visits it added are removed unless someone has rearranged, cancelled, confirmed, or manually linked them. Other schedules and inspection records stay.'
    )
    if (!confirmed) return
    setBusy(true)
    setError('')
    const response = await fetch(`/api/walkabout-schedule/imports/${importId}/reverse`, {
      method: 'POST',
      credentials: 'include',
    })
    const body = await response.json().catch(() => ({}))
    setBusy(false)
    if (!response.ok) {
      setError(body.error || 'The import was not reversed.')
      return
    }
    setMessage(`Import reversed. ${body.deletedVisits || 0} visits and ${body.deletedLocations || 0} locations removed. ${body.keptCount || 0} protected records were left in place.`)
    await loadReport(fy, quarter)
  }

  function showMatchNotice(text, isError, id = '') {
    setMatchNotice(text)
    setMatchNoticeError(isError)
    setMatchNoticeId(id)
    if (isError) setError(text)
  }

  async function review(id, action) {
    setError('')
    setMatchNotice('')
    setBusy(true)
    const response = await fetch(`/api/walkabout-schedule/matches/${id}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    })
    const body = await response.json().catch(() => ({}))
    setBusy(false)
    if (!response.ok) {
      showMatchNotice(body.error || 'The match was not saved.', true, id)
      return
    }
    await loadReport(fy, quarter)
    setSelectedMatches((current) => current.filter((item) => item !== id))
    showMatchNotice(action === 'confirm' ? 'Match confirmed.' : 'Match rejected.', false, id)
  }

  async function confirmSelected() {
    const ids = selectedMatches.filter((id) => (report?.review || []).some((match) => match.id === id && !match.competing))
    if (!ids.length) {
      showMatchNotice('Select reviewed matches that do not have another possible inspection.', true)
      return
    }
    setError('')
    setMatchNotice('')
    setBusy(true)
    const response = await fetch('/api/walkabout-schedule/matches/bulk', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    })
    const body = await response.json().catch(() => ({}))
    setBusy(false)
    if (!response.ok) {
      showMatchNotice(body.error || 'The selected matches were not saved.', true)
      return
    }
    await loadReport(fy, quarter)
    setSelectedMatches([])
    showMatchNotice(body.message || 'The selected matches were reviewed.', Boolean(body.failed?.length) || !body.confirmedCount)
  }

  function clearSplitPreview() {
    setSplitPreview(null)
  }

  async function requestSplit(confirm) {
    if (!splitLocationId || splitBlockIds.length < 2) return
    setError('')
    setBusy(true)
    const response = await fetch(`/api/walkabout-schedule/locations/${splitLocationId}/split`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ blockIds: splitBlockIds, sameAddress: splitSameAddress, confirm }),
    })
    const body = await response.json().catch(() => ({}))
    setBusy(false)
    if (!response.ok) {
      setError(body.error || 'The split was not saved.')
      return
    }
    setSplitPreview(body)
    if (confirm && body.saved) {
      setMessage('Split saved. The visit is unchanged apart from the new block rows, and the original address is in the visit history.')
      setSplitBlockIds([])
      setSplitQuery('')
      await loadReport(fy, quarter)
    }
  }

  async function linkBlock(locationId, sameAddress) {
    const blockId = linkChoice[locationId]
    if (!blockId) return
    setError('')
    const response = await fetch(`/api/walkabout-schedule/locations/${locationId}/block`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ blockId, sameAddress }),
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) {
      setError(body.error || 'The block was not linked.')
      return
    }
    setMessage('Block link saved. A later import of the same workbook will keep this manual link.')
    await loadReport(fy, quarter)
  }

  async function saveExternal(event) {
    event.preventDefault()
    setError('')
    const response = await fetch(`/api/walkabout-schedule/locations/${external.locationId}/external`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(external),
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) {
      setError(body.error || 'The outside-the-app completion was not saved.')
      return
    }
    setExternal({ locationId: '', completedOn: '', evidenceNote: '', evidenceReference: '' })
    await loadReport(fy, quarter)
  }

  if (allowed === null) return <main style={{ padding: '1.5rem' }}>Checking access…</main>
  if (!allowed) {
    return (
      <main style={{ padding: '1.5rem' }}>
        <p>You do not have permission to manage the walkabout schedule.</p>
        <Link href="/admin">Back to admin</Link>
      </main>
    )
  }

  const figures = report?.report
  const blockChoices = blockOptions(report?.blocks, linkQuery)
  return (
    <main style={{ padding: '1.5rem', maxWidth: 1100, margin: '0 auto' }}>
      <p style={{ marginTop: 0 }}><Link href="/admin">Admin</Link></p>
      <h1 style={{ marginBottom: '0.25rem' }}>Walkabout schedule</h1>
      <p style={{ color: '#374151' }}>
        Quarterly PMG reporting for estate walkabouts. This schedule does not change inspection forms, submissions, PDFs, emails, or analytics.
        From 2027/28, visits are grouped by walkabout ID. The 2026/27 spreadsheet can still be imported as a legacy file.
      </p>
      {error ? <p style={{ color: '#991b1b' }}>{error}</p> : null}
      {message ? <p style={{ color: '#14532d' }}>{message}</p> : null}

      <section style={card}>
        <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Template and website export</h2>
        <p>
          <a href="/api/walkabout-schedule/template?fy=2027">Download the 2027/28 template</a>
          {' '}with current block IDs and staff.
        </p>
        <p>
          <a href={`/api/walkabout-schedule/website-export?fy=${fy}`}>Download the website schedule for {fy}/{String(Number(fy) + 1).slice(-2)}</a>
        </p>
      </section>

      <section style={card}>
        <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Import</h2>
        <input type="file" accept=".xlsx" onChange={(event) => setFile(event.target.files?.[0] || null)} />
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button type="button" onClick={dryRun} disabled={!file || busy}>Dry run</button>
          <button type="button" onClick={commitImport} disabled={!file || busy || !preview}>Save import</button>
        </div>
        {preview ? <Preview preview={preview} /> : null}
        {report?.latestImport?.summary?.reversible ? (
          <p style={{ marginBottom: 0 }}>
            <button type="button" onClick={reverseLatestImport} disabled={busy}>
              Reverse the latest import
            </button>
            {' '}
            This removes only that import. Rearranged dates, cancellations, confirmed completions, manual block links, other schedules, and inspection records are kept.
          </p>
        ) : null}
      </section>

      <section style={card}>
        <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Quarter</h2>
        <label>
          Financial year starting April{' '}
          <input value={fy} onChange={(event) => setFy(event.target.value)} style={{ width: 80 }} />
        </label>
        <label style={{ marginLeft: 12 }}>
          Quarter{' '}
          <select value={quarter} onChange={(event) => setQuarter(event.target.value)}>
            <option value="1">Q1 Apr–Jun</option>
            <option value="2">Q2 Jul–Sep</option>
            <option value="3">Q3 Oct–Dec</option>
            <option value="4">Q4 Jan–Mar</option>
          </select>
        </label>
        <button type="button" style={{ marginLeft: 12 }} onClick={() => loadReport(fy, quarter)}>Show quarter</button>
        {figures ? <Figures figures={figures} /> : null}
      </section>

      <section style={card}>
        <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Locations that need a block</h2>
        <p>These scheduled addresses were not linked automatically. Choose the catalogue block. The link is stored on the schedule only, and a later import keeps it.</p>
        {(report?.unmatchedLocations || []).length === 0 ? <p>No unmatched addresses in the saved schedule.</p> : (
          <>
            <label style={{ display: 'block', marginBottom: 8 }}>
              Find a block by name or postcode
              <input
                value={linkQuery}
                onChange={(event) => setLinkQuery(event.target.value)}
                placeholder="For example, Brigstock Road or CR7 7JB"
                style={{ display: 'block', width: '100%', marginTop: 4 }}
              />
            </label>
            <p style={{ marginTop: 0 }}>
              {linkQuery.trim()
                ? `${blockChoices.length} matching active blocks. The search covers the whole active catalogue.`
                : 'Type a name or postcode. The list searches the whole active catalogue, not the first page of names.'}
            </p>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  {['Walkabout', 'Address', 'Why it is unmatched', 'Block', ''].map((heading) => (
                    <th key={heading} style={{ textAlign: 'left', borderBottom: '1px solid #e5e7eb', padding: 6 }}>{heading}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.unmatchedLocations.map((location) => (
                  <tr key={location.id}>
                    <td style={{ padding: 6 }}>{location.walkaboutCode}<br />{location.scheduledDate}</td>
                    <td style={{ padding: 6 }}>{location.address}<br />{location.postcode}</td>
                    <td style={{ padding: 6 }}>{location.method}</td>
                    <td style={{ padding: 6 }}>
                      <select
                        value={linkChoice[location.id] || ''}
                        onChange={(event) => setLinkChoice((current) => ({ ...current, [location.id]: event.target.value }))}
                      >
                        <option value="">{linkQuery.trim() ? 'Choose a block' : 'Type a name or postcode'}</option>
                        {blockChoices.map((block) => (
                          <option key={block.id} value={block.id}>{block.name} ({block.postcode})</option>
                        ))}
                      </select>
                    </td>
                    <td style={{ padding: 6, whiteSpace: 'nowrap' }}>
                      <button type="button" onClick={() => linkBlock(location.id, false)}>Link this date</button>
                      <button type="button" onClick={() => linkBlock(location.id, true)} style={{ marginLeft: 6 }}>Link every unmatched date</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ marginTop: 16 }}>
              <h3 style={{ marginBottom: 8, fontSize: '1rem' }}>Split one unmatched address</h3>
              <p style={{ marginTop: 0 }}>
                One scheduled row can hold one block. Choose two or more active blocks to keep them on the same walkabout.
                The first block you add stays on the existing row, and each further block is a new location on that visit.
                Chertsey Crescent 1–17, for example, can become 1–11 and 13–17. Preview the dates before saving.
                Leave an address unmatched when its catalogue coverage is not confirmed.
              </p>
              <label style={{ display: 'block', marginBottom: 8 }}>
                Unmatched location
                <select
                  value={splitLocationId}
                  onChange={(event) => {
                    setSplitLocationId(event.target.value)
                    clearSplitPreview()
                  }}
                  style={{ display: 'block', width: '100%', marginTop: 4 }}
                >
                  <option value="">Choose an unmatched address</option>
                  {report.unmatchedLocations.map((location) => (
                    <option key={location.id} value={location.id}>
                      {location.scheduledDate} · {location.walkaboutCode} · {location.address}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: 'block', marginBottom: 8 }}>
                Find active blocks
                <input
                  value={splitQuery}
                  onChange={(event) => setSplitQuery(event.target.value)}
                  placeholder="Name or postcode, such as Chertsey Crescent"
                  style={{ display: 'block', width: '100%', marginTop: 4 }}
                />
              </label>
              {splitBlockChoices(report.blocks, splitQuery, splitBlockIds).length > 0 ? (
                <ul style={{ marginTop: 0 }}>
                  {splitBlockChoices(report.blocks, splitQuery, splitBlockIds).map((block) => (
                    <li key={block.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSplitBlockIds((current) => [...current, block.id])
                          clearSplitPreview()
                        }}
                      >
                        Add {block.name} ({block.postcode})
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {splitBlockIds.length > 0 ? (
                <ol>
                  {splitBlockIds.map((id) => {
                    const block = (report.blocks || []).find((item) => item.id === id)
                    return (
                      <li key={id}>
                        {block ? `${block.name} (${block.postcode})` : id}
                        <button
                          type="button"
                          style={{ marginLeft: 8 }}
                          onClick={() => {
                            setSplitBlockIds((current) => current.filter((item) => item !== id))
                            clearSplitPreview()
                          }}
                        >
                          Remove
                        </button>
                      </li>
                    )
                  })}
                </ol>
              ) : null}
              <label style={{ display: 'block', marginBottom: 8 }}>
                <input
                  type="checkbox"
                  checked={splitSameAddress}
                  onChange={(event) => {
                    setSplitSameAddress(event.target.checked)
                    clearSplitPreview()
                  }}
                />
                {' '}Apply this split to every unmatched date for the same address
              </label>
              <button type="button" onClick={() => requestSplit(false)} disabled={busy || !splitLocationId || splitBlockIds.length < 2}>
                Preview split
              </button>
              {splitPreview ? (
                <div style={{ marginTop: 12 }}>
                  <p>
                    {splitPreview.originalAddress} stays on the same walkabout. The date, officer, meeting point and walkabout ID do not change.
                    The original address is kept in the visit history.
                  </p>
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr>
                        {['Date', 'Walkabout', 'Original address', 'Locations after the split'].map((heading) => (
                          <th key={heading} style={{ textAlign: 'left', borderBottom: '1px solid #e5e7eb', padding: 6 }}>{heading}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(splitPreview.dates || []).map((date) => (
                        <tr key={date.locationId}>
                          <td style={{ padding: 6 }}>{date.scheduledDate}{date.changed ? '' : ' (already split)'}</td>
                          <td style={{ padding: 6 }}>{date.walkaboutCode}</td>
                          <td style={{ padding: 6 }}>{date.originalAddress}</td>
                          <td style={{ padding: 6 }}>
                            {(date.locations || []).map((item) => `${item.address} (${item.postcode})`).join('; ')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <button
                    type="button"
                    style={{ marginTop: 8 }}
                    onClick={() => requestSplit(true)}
                    disabled={busy || splitPreview.unchanged || splitPreview.saved}
                  >
                    Save split
                  </button>
                </div>
              ) : null}
            </div>
          </>
        )}
      </section>

      <section style={card}>
        <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Matches that need confirmation</h2>
        <p>
          An uncertain match does not count as completed until you confirm it. A different housing officer, or a completion within 21 days of the scheduled date, stays here until you confirm it is the same walkabout.
          Rows with more than one possible inspection are left out of Confirm selected.
        </p>
        {matchNotice ? (
          <p style={{ color: matchNoticeError ? '#991b1b' : '#14532d', fontWeight: 600 }}>{matchNotice}</p>
        ) : null}
        {(report?.review || []).length === 0 ? <p>No uncertain matches in the saved schedule.</p> : (
          <>
            <p>
              <button
                type="button"
                onClick={confirmSelected}
                disabled={busy || !selectedMatches.some((id) => report.review.some((match) => match.id === id && !match.competing))}
              >
                Confirm selected
              </button>
            </p>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', borderBottom: '1px solid #e5e7eb', padding: 6 }}>
                    <input
                      type="checkbox"
                      aria-label="Select matches that can be confirmed together"
                      checked={report.review.some((match) => !match.competing) && report.review.filter((match) => !match.competing).every((match) => selectedMatches.includes(match.id))}
                      onChange={(event) => {
                        const eligible = report.review.filter((match) => !match.competing).map((match) => match.id)
                        setSelectedMatches(event.target.checked ? eligible : [])
                      }}
                    />
                  </th>
                  {['Walkabout', 'Address', 'Inspection', 'Why it is uncertain', ''].map((heading) => (
                    <th key={heading} style={{ textAlign: 'left', borderBottom: '1px solid #e5e7eb', padding: 6 }}>{heading}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.review.map((match) => (
                  <tr key={match.id}>
                    <td style={{ padding: 6 }}>
                      {match.competing ? (
                        <span style={{ color: '#374151' }}>Review on its own</span>
                      ) : (
                        <input
                          type="checkbox"
                          aria-label={`Select ${match.walkaboutCode || 'match'} ${match.address || ''}`}
                          checked={selectedMatches.includes(match.id)}
                          onChange={() => {
                            setSelectedMatches((current) => (
                              current.includes(match.id)
                                ? current.filter((item) => item !== match.id)
                                : [...current, match.id]
                            ))
                          }}
                        />
                      )}
                    </td>
                    <td style={{ padding: 6 }}>{match.walkaboutCode}<br />{match.scheduledDate}</td>
                    <td style={{ padding: 6 }}>{match.address}</td>
                    <td style={{ padding: 6 }}>{match.inspectionId}</td>
                    <td style={{ padding: 6 }}>{match.reason} {match.officerNote}</td>
                    <td style={{ padding: 6 }}>
                      <div style={{ whiteSpace: 'nowrap' }}>
                        <button type="button" onClick={() => review(match.id, 'confirm')} disabled={busy}>Confirm</button>
                        <button type="button" onClick={() => review(match.id, 'reject')} disabled={busy} style={{ marginLeft: 6 }}>Reject</button>
                      </div>
                      {matchNoticeId === match.id && matchNotice ? (
                        <div style={{ color: matchNoticeError ? '#991b1b' : '#14532d', fontWeight: 600, marginTop: 6, maxWidth: 280 }}>
                          {matchNotice}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      <section style={card}>
        <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Completed outside the app</h2>
        <p>Record a historical walkabout that was not submitted in this app. Evidence is required and the previous note is kept if you update it.</p>
        <form onSubmit={saveExternal}>
          <label style={{ display: 'block', marginBottom: 8 }}>
            Location
            <select
              value={external.locationId}
              onChange={(event) => setExternal((current) => ({ ...current, locationId: event.target.value }))}
              style={{ display: 'block', width: '100%', marginTop: 4 }}
              required
            >
              <option value="">Choose a scheduled block</option>
              {(report?.incompleteLocations || []).map((location) => (
                <option key={location.id} value={location.id}>
                  {location.walkaboutCode} · {location.scheduledDate} · {location.address}
                </option>
              ))}
            </select>
          </label>
          <label style={{ display: 'block', marginBottom: 8 }}>
            Date completed
            <input type="date" value={external.completedOn} onChange={(event) => setExternal((current) => ({ ...current, completedOn: event.target.value }))} required />
          </label>
          <label style={{ display: 'block', marginBottom: 8 }}>
            Evidence
            <textarea value={external.evidenceNote} onChange={(event) => setExternal((current) => ({ ...current, evidenceNote: event.target.value }))} required rows={3} style={{ width: '100%' }} />
          </label>
          <label style={{ display: 'block', marginBottom: 8 }}>
            Reference, such as a file name or link
            <input value={external.evidenceReference} onChange={(event) => setExternal((current) => ({ ...current, evidenceReference: event.target.value }))} style={{ width: '100%' }} />
          </label>
          <button type="submit">Save outside-the-app completion</button>
        </form>
      </section>
    </main>
  )
}

function splitBlockChoices(blocks, query, selectedIds) {
  const needle = String(query || '').trim().toLowerCase()
  if (!needle) return []
  const selected = new Set(selectedIds || [])
  return (blocks || []).filter((block) => (
    block.active !== false
    && !selected.has(block.id)
    && `${block.name} ${block.postcode}`.toLowerCase().includes(needle)
  ))
}

function Figures({ figures }) {
  const items = [
    ['Scheduled', figures.scheduled],
    ['Completed', figures.completed],
    ['Partially completed', figures.partiallyCompleted],
    ['Not yet due', figures.notYetDue],
    ['Due today', figures.dueToday],
    ['Overdue', figures.overdue],
    ['Cancelled', figures.cancelled],
    ['Rescheduled', figures.rescheduled],
  ]
  return (
    <div>
      <p>{figures.range?.label}. Figures use the current scheduled date. A visit due after today is not overdue. Rescheduled visits stay in their original quarter as rescheduled, and in the new quarter on the new date. The original date is kept.</p>
      <ul>
        {items.map(([label, value]) => <li key={label}><strong>{label}:</strong> {value}</li>)}
      </ul>
    </div>
  )
}

function Preview({ preview }) {
  const findings = preview.findings || {}
  return (
    <div style={{ marginTop: 12 }}>
      <p>
        {preview.kind === 'standard_template' ? 'Standard template' : 'Legacy 2026/27 workbook'}.
        {' '}Visits {preview.counts?.visits}, new {preview.counts?.visitsToCreate}, updated {preview.counts?.visitsToUpdate}.
        {' '}Locations new {preview.counts?.locationsToCreate}. Vacant-officer visits {preview.counts?.vacantVisits}.
        {' '}Tables {preview.tablesReady ? 'are ready' : 'are not in the database yet, so this is a preview only'}.
      </p>
      <p>Unmatched or conflicting addresses: {(findings.unmatchedAddresses || []).length}. Visits where the two meeting-point columns differ: {(findings.meetingPointVariants || []).length}. Same officer and day kept as separate visits: {(findings.sameDaySeparateVisits || []).length}. Duplicate rows: {(findings.duplicates || []).length}.</p>
      <p>Inspection matches that would be confirmed automatically: {preview.proposals?.confirmed}. Uncertain matches that need confirmation: {preview.proposals?.needsConfirmation}.</p>
    </div>
  )
}
