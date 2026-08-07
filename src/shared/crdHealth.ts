import type { K8sObject } from './types'

// Health rules for operator CRDs, shared by the Overview (renderer) and the
// in-cluster alerting (server). Pure functions over listed objects.

export type HealthSeverity = 'warning' | 'critical'

export interface HealthFinding {
  /** Stable across refreshes, for dedupe and "new item" flashing. */
  key: string
  severity: HealthSeverity
  source: string
  obj: K8sObject
  title: string
  detail: string
}

const DAY = 86_400_000

const get = (o: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((acc, k) => (acc as Record<string, unknown> | undefined)?.[k], o)

const num = (v: unknown): number => (typeof v === 'number' ? v : 0)

const nsName = (o: K8sObject): string =>
  o.metadata?.namespace ? `${o.metadata.namespace}/${o.metadata?.name}` : (o.metadata?.name ?? '')

interface Condition {
  type?: string
  status?: string
  reason?: string
  message?: string
}

export function condition(o: K8sObject, type: string): Condition | undefined {
  return ((get(o, 'status.conditions') as Condition[] | undefined) ?? []).find((c) => c.type === type)
}

function days(ms: number): string {
  const d = Math.floor(ms / DAY)
  return d >= 1 ? `${d}d` : `${Math.max(1, Math.floor(ms / 3_600_000))}h`
}

/** Kyverno PolicyReport / ClusterPolicyReport with failing or erroring results. */
export function policyReportFindings(reports: K8sObject[]): HealthFinding[] {
  const out: HealthFinding[] = []
  for (const r of reports) {
    const fail = num(get(r, 'summary.fail')) + num(get(r, 'summary.error'))
    if (!fail) continue
    const results = (get(r, 'results') as Array<{ policy?: string; rule?: string; result?: string }> | undefined) ?? []
    const policies = [...new Set(results.filter((x) => x.result === 'fail' || x.result === 'error').map((x) => x.policy))]
    const kind = (get(r, 'scope.kind') as string) || 'resource'
    const name = (get(r, 'scope.name') as string) || r.metadata?.name
    const where = r.metadata?.namespace ? `${r.metadata.namespace}/${name}` : name
    out.push({
      key: `kyverno/${r.metadata?.uid ?? nsName(r)}`,
      severity: 'warning',
      source: 'Kyverno',
      obj: r,
      title: `${kind} ${where}: ${fail} failing`,
      detail: policies.length ? policies.join(', ') : 'policy check failed'
    })
  }
  return out
}

/** cert-manager Certificates that are not Ready, expired, or close to expiry. */
export function certificateFindings(certs: K8sObject[], now = Date.now(), warnDays = 14): HealthFinding[] {
  const out: HealthFinding[] = []
  for (const c of certs) {
    const ready = condition(c, 'Ready')
    const notAfter = Date.parse((get(c, 'status.notAfter') as string) ?? '')
    const left = notAfter - now
    if (!Number.isNaN(notAfter) && left < 0) {
      out.push({
        key: `cert-expired/${c.metadata?.uid}`,
        severity: 'critical',
        source: 'cert-manager',
        obj: c,
        title: `Certificate ${nsName(c)} expired`,
        detail: `Expired ${days(-left)} ago.`
      })
    } else if (ready?.status === 'False') {
      out.push({
        key: `cert-notready/${c.metadata?.uid}`,
        severity: 'critical',
        source: 'cert-manager',
        obj: c,
        title: `Certificate ${nsName(c)} not ready`,
        detail: ready.message || ready.reason || 'Ready=False'
      })
    } else if (!Number.isNaN(notAfter) && left < warnDays * DAY) {
      out.push({
        key: `cert-expiring/${c.metadata?.uid}`,
        severity: 'warning',
        source: 'cert-manager',
        obj: c,
        title: `Certificate ${nsName(c)} expires in ${days(left)}`,
        detail: `Renewal ${get(c, 'status.renewalTime') ? 'was due ' + String(get(c, 'status.renewalTime')) : 'has not happened'}.`
      })
    }
  }
  return out
}

function cnpgBackupsConfigured(c: K8sObject): boolean {
  if (get(c, 'spec.backup.barmanObjectStore') || get(c, 'spec.backup.volumeSnapshot')) return true
  const plugins = (get(c, 'spec.plugins') as Array<{ isWALArchiver?: boolean }> | undefined) ?? []
  return plugins.some((p) => p.isWALArchiver) || !!get(c, 'status.lastSuccessfulBackup')
}

/** CloudNativePG Clusters that are not healthy or whose last backup is stale. */
export function cnpgFindings(clusters: K8sObject[], now = Date.now(), maxBackupAgeMs = DAY): HealthFinding[] {
  const out: HealthFinding[] = []
  for (const c of clusters) {
    const phase = (get(c, 'status.phase') as string) ?? ''
    const ready = num(get(c, 'status.readyInstances'))
    const want = num(get(c, 'status.instances')) || num(get(c, 'spec.instances'))
    if (phase && !/healthy/i.test(phase)) {
      out.push({
        key: `cnpg-phase/${c.metadata?.uid}`,
        severity: /fail|unable|error|unrecoverable/i.test(phase) ? 'critical' : 'warning',
        source: 'CloudNativePG',
        obj: c,
        title: `Postgres ${nsName(c)}: ${phase}`,
        detail: (get(c, 'status.phaseReason') as string) || `${ready}/${want} instances ready`
      })
    } else if (want && ready < want) {
      out.push({
        key: `cnpg-instances/${c.metadata?.uid}`,
        severity: 'warning',
        source: 'CloudNativePG',
        obj: c,
        title: `Postgres ${nsName(c)}: ${ready}/${want} instances ready`,
        detail: 'Cluster is running with fewer replicas than requested.'
      })
    }
    if (!cnpgBackupsConfigured(c)) continue
    const last = Date.parse((get(c, 'status.lastSuccessfulBackup') as string) ?? '')
    const created = Date.parse(c.metadata?.creationTimestamp ?? '')
    if (Number.isNaN(last)) {
      if (!Number.isNaN(created) && now - created > maxBackupAgeMs)
        out.push({
          key: `cnpg-nobackup/${c.metadata?.uid}`,
          severity: 'warning',
          source: 'CloudNativePG',
          obj: c,
          title: `Postgres ${nsName(c)}: no successful backup`,
          detail: 'Backups are configured but none has completed.'
        })
    } else if (now - last > maxBackupAgeMs) {
      out.push({
        key: `cnpg-staleback/${c.metadata?.uid}`,
        severity: 'warning',
        source: 'CloudNativePG',
        obj: c,
        title: `Postgres ${nsName(c)}: last backup ${days(now - last)} ago`,
        detail: (get(c, 'status.lastFailedBackup') as string)
          ? `Last failed backup: ${String(get(c, 'status.lastFailedBackup'))}`
          : 'No backup in the last day.'
      })
    }
  }
  return out
}

/** Any custom resource with Ready=False or Synced=False (Crossplane and most operators). */
export function conditionFindings(objs: K8sObject[], source: string): HealthFinding[] {
  const out: HealthFinding[] = []
  for (const o of objs) {
    const bad = ['Ready', 'Synced'].map((t) => condition(o, t)).filter((c): c is Condition => c?.status === 'False')
    if (!bad.length) continue
    out.push({
      key: `cond/${o.metadata?.uid ?? `${o.kind}/${nsName(o)}`}`,
      severity: 'warning',
      source,
      obj: o,
      title: `${o.kind ?? 'Resource'} ${nsName(o)}: ${bad.map((c) => `${c.type}=False`).join(', ')}`,
      detail: bad.map((c) => c.message || c.reason).filter(Boolean).join('; ') || 'Condition is False'
    })
  }
  return out
}
