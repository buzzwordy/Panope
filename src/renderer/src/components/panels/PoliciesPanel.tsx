import React, { useEffect, useState } from 'react'
import type { K8sObject } from '@shared/types'
import { api } from '../../api'
import { useReloadTick } from '../../state/reload'
import { findCustomDef } from '../../hooks/useCatalog'
import { getByPath } from '../../lib/getByPath'
import { StatusPill } from '../cells/StatusPill'
import type { StatusVariant } from '../../lib/accessors'

interface Result {
  policy?: string
  rule?: string
  result?: string
  message?: string
  severity?: string
  category?: string
}

const ORDER = ['fail', 'error', 'warn', 'skip', 'pass']
const VARIANT: Record<string, StatusVariant> = { fail: 'failed', error: 'failed', warn: 'pending', pass: 'running' }

/** Kyverno results for this object, from the PolicyReport whose scope is it. */
export function PoliciesPanel({ obj }: { obj: K8sObject }): React.ReactElement {
  const [results, setResults] = useState<Result[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const reloadTick = useReloadTick()
  const uid = obj.metadata?.uid ?? ''
  const ns = obj.metadata?.namespace

  useEffect(() => setResults(null), [uid])

  useEffect(() => {
    let disposed = false
    const def = findCustomDef('wgpolicyk8s.io', ns ? 'PolicyReport' : 'ClusterPolicyReport')
    if (!def?.custom) {
      setResults([])
      return
    }
    api.listCustom(def.custom).then((res) => {
      if (disposed) return
      setError(res.error ?? null)
      // Kyverno names the report after the resource's UID and sets scope to it.
      const mine = res.items.filter(
        (r) => (getByPath(r, 'scope.uid') as string) === uid || (r.metadata?.name === uid && r.metadata?.namespace === ns)
      )
      const all = mine.flatMap((r) => (getByPath(r, 'results') as Result[] | undefined) ?? [])
      all.sort((a, b) => ORDER.indexOf(a.result ?? '') - ORDER.indexOf(b.result ?? '') || (a.policy ?? '').localeCompare(b.policy ?? ''))
      setResults(all)
    })
    return () => {
      disposed = true
    }
  }, [uid, ns, reloadTick])

  if (!results) return <div className="empty-hint">Loading...</div>
  if (error) return <div className="empty-hint">Could not read policy reports: {error}</div>
  if (!results.length)
    return <div className="empty-hint">No Kyverno policy results for this object. Background scans may not have reached it yet.</div>

  const count = (r: string): number => results.filter((x) => x.result === r).length
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
      <span style={{ color: 'var(--color-text-muted)', fontSize: 'var(--font-size-sm)' }}>
        {ORDER.map((r) => `${count(r)} ${r}`).join(' · ')}
      </span>
      <table className="table">
        <thead>
          <tr>
            <th>Result</th>
            <th>Policy</th>
            <th>Rule</th>
            <th>Severity</th>
            <th>Message</th>
          </tr>
        </thead>
        <tbody>
          {results.map((r, i) => (
            <tr key={`${r.policy}/${r.rule}/${i}`}>
              <td>
                <StatusPill label={r.result ?? '?'} variant={VARIANT[r.result ?? ''] ?? 'unknown'} />
              </td>
              <td>{r.policy}</td>
              <td>{r.rule}</td>
              <td>{r.severity ?? ''}</td>
              <td style={{ whiteSpace: 'normal', userSelect: 'text' }}>{r.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
