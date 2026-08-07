import React, { useEffect, useRef, useState } from 'react'
import type { ResourceDef } from '@shared/catalog'
import type { CrdAction, K8sObject, MutationResult } from '@shared/types'
import { api } from '../api'
import { findCustomDef } from '../hooks/useCatalog'
import { getByPath } from '../lib/getByPath'
import { humanDuration } from '../lib/format'
import { Icon } from './Icon'

export interface ConfirmSpec {
  title: string
  body: React.ReactNode
  label: string
  danger?: boolean
  run: () => Promise<void>
}

interface Props {
  def: ResourceDef
  obj: K8sObject
  act: (p: Promise<MutationResult>, okMsg: string) => Promise<void>
  confirm: (c: ConfirmSpec) => void
}

/** A select inside a confirm dialog; the choice is read through a ref when the dialog confirms. */
function Pick({ options, pick }: { options: Array<{ value: string; label: string }>; pick: React.MutableRefObject<string> }): React.ReactElement {
  const [v, setV] = useState(pick.current)
  return (
    <select
      className="input"
      value={v}
      onChange={(e) => {
        pick.current = e.target.value
        setV(e.target.value)
      }}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

/** Freight a Stage may be promoted to: from its requested origins, direct or verified upstream. */
function eligibleFreight(stage: K8sObject, freight: K8sObject[]): K8sObject[] {
  const reqs =
    (getByPath(stage, 'spec.requestedFreight') as Array<{
      origin?: { kind?: string; name?: string }
      sources?: { direct?: boolean; stages?: string[] }
    }>) ?? []
  return freight
    .filter((f) => f.metadata?.namespace === stage.metadata?.namespace)
    .filter((f) =>
      reqs.some((r) => {
        const origin = getByPath(f, 'origin') as { kind?: string; name?: string } | undefined
        if (origin?.kind !== r.origin?.kind || origin?.name !== r.origin?.name) return false
        if (r.sources?.direct) return true
        const verified = Object.keys((getByPath(f, 'status.verifiedIn') as object) ?? {})
        const approved = Object.keys((getByPath(f, 'status.approvedFor') as object) ?? {})
        return approved.includes(stage.metadata?.name ?? '') || (r.sources?.stages ?? []).some((s) => verified.includes(s))
      })
    )
    .sort((a, b) => Date.parse(b.metadata?.creationTimestamp ?? '') - Date.parse(a.metadata?.creationTimestamp ?? ''))
}

export function OperatorActions({ def, obj, act, confirm }: Props): React.ReactElement | null {
  const group = def.custom?.group ?? ''
  const name = obj.metadata?.name ?? ''
  const ns = obj.metadata?.namespace ?? ''
  const pick = useRef('')
  const [freight, setFreight] = useState<K8sObject[] | null>(null)
  const run = (action: CrdAction, ok: string, arg?: string): Promise<void> => act(api.crdAction(action, ns, name, arg), ok)

  const isStage = group === 'kargo.akuity.io' && def.kind === 'Stage'
  useEffect(() => {
    if (!isStage) return
    const fd = findCustomDef('kargo.akuity.io', 'Freight')
    if (!fd?.custom) return setFreight([])
    void api.listCustom(fd.custom).then((r) => setFreight(eligibleFreight(obj, r.items)))
  }, [isStage, obj])

  if (group === 'postgresql.cnpg.io' && def.kind === 'Cluster') {
    const primary = getByPath(obj, 'status.currentPrimary') as string
    const replicas = ((getByPath(obj, 'status.instanceNames') as string[]) ?? []).filter((n) => n !== primary)
    return (
      <>
        <button
          className="btn btn--secondary"
          onClick={() =>
            confirm({
              title: `Back up ${name}`,
              body: <>Create an on-demand Backup of <strong>{name}</strong> with its configured method?</>,
              label: 'Back up',
              run: () => run('cnpgBackup', 'Backup requested')
            })
          }
        >
          <Icon name="save" size={13} /> Backup now
        </button>
        <button
          className="btn btn--secondary"
          disabled={!replicas.length}
          title={replicas.length ? 'Promote a replica to primary (kubectl cnpg promote)' : 'No replica to switch to'}
          onClick={() => {
            pick.current = replicas[0]
            confirm({
              title: `Switchover ${name}`,
              body: (
                <>
                  <p>
                    Current primary is <strong>{primary}</strong>. Clients reconnect during the switch. Promote:
                  </p>
                  <Pick options={replicas.map((r) => ({ value: r, label: r }))} pick={pick} />
                </>
              ),
              label: 'Switchover',
              danger: true,
              run: () => run('cnpgSwitchover', 'Switchover requested', pick.current)
            })
          }}
        >
          <Icon name="refresh" size={13} /> Switchover
        </button>
      </>
    )
  }

  if (group === 'cert-manager.io' && def.kind === 'Certificate') {
    return (
      <button
        className="btn btn--secondary"
        onClick={() =>
          confirm({
            title: `Renew ${name}`,
            body: <>Re-issue certificate <strong>{name}</strong> now (cmctl renew)?</>,
            label: 'Renew',
            run: () => run('certRenew', 'Renewal triggered')
          })
        }
      >
        <Icon name="refresh" size={13} /> Renew
      </button>
    )
  }

  if (isStage) {
    const now = Date.now()
    const options = (freight ?? []).map((f) => {
      const alias = (getByPath(f, 'alias') as string) || f.metadata?.name || ''
      return { value: f.metadata?.name ?? '', label: `${alias} (${humanDuration(f.metadata?.creationTimestamp, now)} old)` }
    })
    return (
      <button
        className="btn btn--secondary"
        disabled={!options.length}
        title={freight === null ? 'Loading Freight...' : options.length ? 'Promote Freight to this Stage' : 'No eligible Freight'}
        onClick={() => {
          pick.current = options[0]?.value ?? ''
          confirm({
            title: `Promote to ${name}`,
            body: (
              <>
                <p>Freight to promote to Stage <strong>{name}</strong>:</p>
                <Pick options={options} pick={pick} />
              </>
            ),
            label: 'Promote',
            run: () => run('kargoPromote', 'Promotion created', pick.current)
          })
        }}
      >
        <Icon name="forward" size={13} /> Promote
      </button>
    )
  }

  if (group === 'argoproj.io' && def.kind === 'Rollout') {
    return (
      <>
        <button className="btn btn--secondary" title="Continue to the next step" onClick={() => run('rolloutPromote', 'Rollout promoted')}>
          <Icon name="forward" size={13} /> Promote
        </button>
        <button
          className="btn btn--secondary"
          onClick={() =>
            confirm({
              title: `Promote ${name} fully`,
              body: <>Skip the remaining steps and analysis and make the new version stable?</>,
              label: 'Promote full',
              danger: true,
              run: () => run('rolloutPromoteFull', 'Full promotion requested')
            })
          }
        >
          Promote full
        </button>
        <button
          className="btn btn--secondary"
          onClick={() =>
            confirm({
              title: `Abort ${name}`,
              body: <>Abort the update and scale back to the stable version?</>,
              label: 'Abort',
              danger: true,
              run: () => run('rolloutAbort', 'Rollout aborted')
            })
          }
        >
          Abort
        </button>
        <button
          className="btn btn--secondary"
          onClick={() =>
            confirm({
              title: `Restart ${name}`,
              body: <>Restart the Rollout's pods, one at a time?</>,
              label: 'Restart',
              run: () => run('rolloutRestart', 'Restart requested')
            })
          }
        >
          <Icon name="refresh" size={13} /> Restart
        </button>
      </>
    )
  }

  return null
}
