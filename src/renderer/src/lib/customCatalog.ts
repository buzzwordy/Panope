import type { CrdInfo } from '@shared/types'
import type { ColumnDef, ResourceDef } from '@shared/catalog'
import { parsePath } from './getByPath'

const AGE: ColumnDef = {
  id: 'age',
  header: 'Age',
  kind: 'age',
  field: 'metadata.creationTimestamp',
  align: 'right',
  sortable: true
}

/** ArgoCD Application gets sync/health status columns. */
function argoColumns(kind: string): ColumnDef[] {
  if (kind === 'Application') {
    return [
      { id: 'argo.sync', header: 'Sync', kind: 'status', sortable: true },
      { id: 'argo.health', header: 'Health', kind: 'status', sortable: true },
      { id: 'argo.project', header: 'Project', kind: 'text', field: 'spec.project' },
      { id: 'argo.revision', header: 'Revision', kind: 'text', field: 'status.sync.revision' },
      AGE
    ]
  }
  return [AGE]
}

// Columns that replace or extend a CRD's printer columns, by group and kind.
function extraColumns(crd: CrdInfo): { lead?: ColumnDef[]; tail?: ColumnDef[]; drop?: string[] } {
  const k = crd.kind
  if (crd.group === 'wgpolicyk8s.io' && (k === 'PolicyReport' || k === 'ClusterPolicyReport'))
    return { lead: [{ id: 'kyverno.result', header: 'Result', kind: 'status', sortable: true }] }
  if (crd.group === 'cert-manager.io' && k === 'Certificate')
    return { tail: [{ id: 'cert.expiry', header: 'Expires', kind: 'status', sortable: true }] }
  if (crd.group === 'postgresql.cnpg.io' && k === 'Cluster')
    return {
      lead: [
        { id: 'cnpg.ready', header: 'Ready', kind: 'ready', sortable: true },
        { id: 'cnpg.status', header: 'Status', kind: 'status', sortable: true }
      ],
      tail: [
        { id: 'cnpg.backup', header: 'Last backup', kind: 'age', field: 'status.lastSuccessfulBackup', align: 'right', sortable: true }
      ],
      drop: ['Instances', 'Ready', 'Status']
    }
  if (crd.group === 'argoproj.io' && k === 'Rollout')
    return {
      lead: [
        { id: 'rollout.status', header: 'Status', kind: 'status', sortable: true },
        { id: 'rollout.step', header: 'Step', kind: 'text' },
        { id: 'rollout.weight', header: 'Canary weight', kind: 'text', field: 'status.canary.weights.canary.weight' }
      ]
    }
  if (crd.group === 'kargo.akuity.io' && k === 'Stage')
    return { lead: [{ id: 'kargo.health', header: 'Health', kind: 'status', sortable: true }], drop: ['Health'] }
  if (crd.group === 'monitoring.coreos.com' && k === 'PrometheusRule')
    return { lead: [{ id: 'prom.rules', header: 'Rules', kind: 'text', sortable: true }] }
  if (crd.group === 'longhorn.io' && k === 'Volume')
    return {
      lead: [{ id: 'lh.robustness', header: 'Robustness', kind: 'status', sortable: true }],
      tail: [{ id: 'lh.replicas', header: 'Replicas', kind: 'text', field: 'spec.numberOfReplicas' }],
      drop: ['Robustness']
    }
  if (crd.group === 'velero.io' && (k === 'Backup' || k === 'Restore'))
    return {
      lead: [{ id: 'velero.phase', header: 'Phase', kind: 'status', field: 'status.phase', sortable: true }],
      tail: [
        { id: 'velero.errors', header: 'Errors', kind: 'text', field: 'status.errors' },
        { id: 'velero.started', header: 'Started', kind: 'age', field: 'status.startTimestamp', align: 'right', sortable: true }
      ]
    }
  return {}
}

export function crdKey(crd: { group: string; version: string; plural: string }): string {
  return `crd:${crd.group}/${crd.version}/${crd.plural}`
}

/** Build table columns from a CRD's additionalPrinterColumns (skipping ones with
 * jsonpath filters/arrays we can't resolve), always ending with Age. */
function crdColumns(crd: CrdInfo): ColumnDef[] {
  if (crd.group === 'argoproj.io' && crd.kind === 'Application') return argoColumns(crd.kind)
  const extra = extraColumns(crd)
  const cols: ColumnDef[] = [...(extra.lead ?? [])]
  for (const pc of crd.printerColumns ?? []) {
    const path = pc.jsonPath.replace(/^\./, '')
    if (/creationtimestamp/i.test(path) || /^age$/i.test(pc.name)) continue // Age added below
    if (extra.drop?.includes(pc.name)) continue
    if (!path || !parsePath(path)) continue // unresolvable jsonpath expression
    // A condition's status (True/False) reads better as a pill.
    const kind = /\)\]\.status$/.test(path) ? 'status' : 'text'
    cols.push({ id: `pc:${pc.name}`, header: pc.name, kind, field: path })
  }
  cols.push(...(extra.tail ?? []), AGE)
  return cols
}

export function crdToDef(crd: CrdInfo): ResourceDef {
  const isArgo = crd.group === 'argoproj.io'
  return {
    key: crdKey(crd),
    label: crd.kind,
    kind: crd.kind,
    // Every CRD lives under a single "Custom Resources" area, divided by API group.
    category: 'Custom Resources',
    icon: isArgo ? 'argo' : 'crd',
    apiVersion: `${crd.group}/${crd.version}`,
    group: crd.group,
    namespaced: crd.namespaced,
    api: 'custom',
    listMethod: '',
    watchPath: `/apis/${crd.group}/${crd.version}/${crd.plural}`,
    custom: { group: crd.group, version: crd.version, plural: crd.plural, namespaced: crd.namespaced },
    // ArgoCD Application keeps its sync/health columns; other CRDs use their
    // additionalPrinterColumns (falling back to just Age).
    columns: crdColumns(crd)
  }
}
