import type { K8sObject } from '@shared/types'
import { getByPath } from './getByPath'

export type StatusVariant = 'running' | 'pending' | 'failed' | 'succeeded' | 'unknown'
export interface StatusValue {
  label: string
  variant: StatusVariant
}

const RUNNING = /^(Running|Active|Ready|Bound|Available|Normal|True|Established)$/i
const PENDING =
  /^(Pending|ContainerCreating|PodInitializing|Progressing|Terminating|Released|Waiting|Init:|Warning)/i
const FAILED =
  /(Failed|Error|CrashLoopBackOff|ImagePullBackOff|ErrImagePull|Evicted|OOMKilled|Lost|BackOff|Unschedulable|NotReady|InvalidImageName)/i
const SUCCEEDED = /^(Succeeded|Completed)$/i

export function statusVariant(text: string): StatusVariant {
  if (!text) return 'unknown'
  if (/^false$/i.test(text)) return 'failed' // a condition's status, e.g. Ready=False
  if (SUCCEEDED.test(text)) return 'succeeded'
  if (FAILED.test(text)) return 'failed'
  if (RUNNING.test(text)) return 'running'
  if (PENDING.test(text)) return 'pending'
  return 'unknown'
}

interface ContainerStatus {
  name?: string
  ready?: boolean
  started?: boolean
  restartCount?: number
  state?: {
    waiting?: { reason?: string }
    terminated?: { reason?: string; exitCode?: number; signal?: number }
    running?: unknown
  }
}

// Native sidecars: init containers with restartPolicy Always keep running for the pod's lifetime.
function sidecarNames(pod: K8sObject): Set<string> {
  const init = (getByPath(pod, 'spec.initContainers') as Array<{ name?: string; restartPolicy?: string }>) ?? []
  return new Set(init.filter((c) => c.restartPolicy === 'Always').map((c) => c.name ?? ''))
}

function sidecarStatuses(pod: K8sObject): ContainerStatus[] {
  const names = sidecarNames(pod)
  const init = (getByPath(pod, 'status.initContainerStatuses') as ContainerStatus[]) ?? []
  return init.filter((c) => names.has(c.name ?? ''))
}

/** kubectl-like Pod status column. */
export function podStatus(pod: K8sObject): string {
  const meta = pod.metadata ?? {}
  const st = (pod.status ?? {}) as {
    phase?: string
    reason?: string
    initContainerStatuses?: ContainerStatus[]
    containerStatuses?: ContainerStatus[]
  }
  if (meta.deletionTimestamp) return 'Terminating'
  let reason = st.reason || st.phase || 'Unknown'

  const init = st.initContainerStatuses ?? []
  const sidecars = sidecarNames(pod)
  for (let i = 0; i < init.length; i++) {
    const c = init[i]
    const t = c.state?.terminated
    const w = c.state?.waiting
    if (t && t.exitCode === 0) continue
    if (sidecars.has(c.name ?? '') && c.started) continue
    if (t) {
      reason = t.reason ? `Init:${t.reason}` : `Init:ExitCode:${t.exitCode}`
    } else if (w && w.reason && w.reason !== 'PodInitializing') {
      reason = `Init:${w.reason}`
    } else {
      reason = `Init:${i}/${init.length}`
    }
    return reason
  }

  const cs = st.containerStatuses ?? []
  let running = false
  let hasReason = false
  for (const c of cs) {
    const w = c.state?.waiting
    const t = c.state?.terminated
    if (w?.reason) {
      reason = w.reason
      hasReason = true
    } else if (t?.reason) {
      reason = t.reason
      hasReason = true
    } else if (t && t.reason === undefined) {
      reason = t.signal ? `Signal:${t.signal}` : `ExitCode:${t.exitCode}`
      hasReason = true
    } else if (c.state?.running && c.ready) {
      running = true
    }
  }
  if (!hasReason && reason === 'Completed' && running) reason = 'Running'
  return reason
}

function readyPair(ready: number, total: number): string {
  return `${ready}/${total}`
}

function abbrevAccessMode(m: string): string {
  switch (m) {
    case 'ReadWriteOnce':
      return 'RWO'
    case 'ReadOnlyMany':
      return 'ROX'
    case 'ReadWriteMany':
      return 'RWX'
    case 'ReadWriteOncePod':
      return 'RWOP'
    default:
      return m
  }
}

const num = (v: unknown): number => (typeof v === 'number' ? v : 0)

/** Computed accessors keyed by ColumnDef.id. Return string | number | StatusValue. */
export const COMPUTE: Record<string, (o: K8sObject) => string | number | StatusValue> = {
  // Namespaces
  'ns.status': (o) => {
    const p = (getByPath(o, 'status.phase') as string) ?? 'Active'
    return { label: p, variant: p === 'Active' ? 'running' : p === 'Terminating' ? 'pending' : 'unknown' }
  },

  // Nodes
  'node.status': (o) => {
    const conds = (getByPath(o, 'status.conditions') as Array<{ type?: string; status?: string }>) ?? []
    const ready = conds.find((c) => c.type === 'Ready')
    let label = ready?.status === 'True' ? 'Ready' : 'NotReady'
    if (getByPath(o, 'spec.unschedulable')) label += ',SchedulingDisabled'
    return { label, variant: ready?.status === 'True' ? 'running' : 'failed' }
  },
  'node.roles': (o) => {
    const labels = (o.metadata?.labels ?? {}) as Record<string, string>
    const roles = Object.keys(labels)
      .filter((k) => k.startsWith('node-role.kubernetes.io/'))
      .map((k) => k.replace('node-role.kubernetes.io/', ''))
      .filter(Boolean)
    return roles.length ? roles.join(',') : '<none>'
  },
  'node.ip': (o) => {
    const addrs = (getByPath(o, 'status.addresses') as Array<{ type?: string; address?: string }>) ?? []
    return addrs.find((a) => a.type === 'InternalIP')?.address ?? ''
  },

  // Pods
  'pod.status': (o) => {
    const label = podStatus(o)
    return { label, variant: statusVariant(label) }
  },
  'pod.ready': (o) => {
    const cs = [...((getByPath(o, 'status.containerStatuses') as ContainerStatus[]) ?? []), ...sidecarStatuses(o)]
    const ready = cs.filter((c) => c.ready).length
    return readyPair(ready, cs.length)
  },
  'pod.restarts': (o) => {
    const cs = [...((getByPath(o, 'status.containerStatuses') as ContainerStatus[]) ?? []), ...sidecarStatuses(o)]
    return cs.reduce((a, c) => a + num(c.restartCount), 0)
  },

  // Deployments / StatefulSets
  'deploy.ready': (o) =>
    readyPair(num(getByPath(o, 'status.readyReplicas')), num(getByPath(o, 'status.replicas')) || num(getByPath(o, 'spec.replicas'))),
  'sts.ready': (o) =>
    readyPair(num(getByPath(o, 'status.readyReplicas')), num(getByPath(o, 'status.replicas')) || num(getByPath(o, 'spec.replicas'))),

  // Jobs
  'job.status': (o) => {
    const conds = (getByPath(o, 'status.conditions') as Array<{ type?: string; status?: string }>) ?? []
    if (conds.some((c) => c.type === 'Complete' && c.status === 'True'))
      return { label: 'Complete', variant: 'succeeded' }
    if (conds.some((c) => c.type === 'Failed' && c.status === 'True'))
      return { label: 'Failed', variant: 'failed' }
    return { label: 'Running', variant: 'running' }
  },
  'job.completions': (o) =>
    readyPair(num(getByPath(o, 'status.succeeded')), num(getByPath(o, 'spec.completions')) || 1),
  'job.duration': (o) => {
    const start = getByPath(o, 'status.startTime') as string | undefined
    if (!start) return '-'
    const end = getByPath(o, 'status.completionTime') as string | undefined
    const ms = (end ? Date.parse(end) : Date.now()) - Date.parse(start)
    if (ms < 0) return '-'
    const s = Math.floor(ms / 1000)
    if (s < 60) return `${s}s`
    if (s < 3600) return `${Math.floor(s / 60)}m${s % 60 ? `${s % 60}s` : ''}`
    return `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60)}m`
  },

  // CronJobs
  'cron.active': (o) => ((getByPath(o, 'status.active') as unknown[]) ?? []).length,

  // Events
  'event.type': (o) => {
    const t = (getByPath(o, 'type') as string) ?? ''
    return { label: t || 'Normal', variant: t === 'Warning' ? 'pending' : 'unknown' }
  },
  'event.object': (o) => {
    const k = getByPath(o, 'involvedObject.kind') as string
    const n = getByPath(o, 'involvedObject.name') as string
    return k && n ? `${k}/${n}` : n || ''
  },

  // ConfigMaps / Secrets / ServiceAccounts
  'cm.keys': (o) =>
    Object.keys((o.data as object) ?? {}).length + Object.keys((o.binaryData as object) ?? {}).length,
  'secret.keys': (o) => Object.keys((o.data as object) ?? {}).length,
  'sa.secrets': (o) => ((o.secrets as unknown[]) ?? []).length,

  // HPA
  'hpa.reference': (o) => {
    const k = getByPath(o, 'spec.scaleTargetRef.kind') as string
    const n = getByPath(o, 'spec.scaleTargetRef.name') as string
    return k && n ? `${k}/${n}` : n || ''
  },

  // Services / Ingress / Endpoints
  'svc.external': (o) => {
    const lb = (getByPath(o, 'status.loadBalancer.ingress') as Array<{ ip?: string; hostname?: string }>) ?? []
    const lbIps = lb.map((i) => i.ip || i.hostname).filter(Boolean)
    if (lbIps.length) return lbIps.join(', ')
    const ext = (getByPath(o, 'spec.externalIPs') as string[]) ?? []
    if (ext.length) return ext.join(', ')
    return (getByPath(o, 'spec.type') as string) === 'LoadBalancer' ? '<pending>' : '<none>'
  },
  'svc.ports': (o) => {
    const ports = (getByPath(o, 'spec.ports') as Array<{ port?: number; nodePort?: number; protocol?: string }>) ?? []
    return ports
      .map((p) => `${p.port}${p.nodePort ? ':' + p.nodePort : ''}/${p.protocol ?? 'TCP'}`)
      .join(', ')
  },
  'ing.hosts': (o) => {
    const rules = (getByPath(o, 'spec.rules') as Array<{ host?: string }>) ?? []
    const hosts = rules.map((r) => r.host).filter(Boolean)
    return hosts.length ? hosts.join(', ') : '*'
  },
  'ing.address': (o) => {
    const lb = (getByPath(o, 'status.loadBalancer.ingress') as Array<{ ip?: string; hostname?: string }>) ?? []
    const addrs = lb.map((i) => i.ip || i.hostname).filter(Boolean)
    return addrs.length ? addrs.join(', ') : '<pending>'
  },
  'ep.addresses': (o) => {
    const subsets = (getByPath(o, 'subsets') as Array<{ addresses?: Array<{ ip?: string }>; ports?: Array<{ port?: number }> }>) ?? []
    const ips = subsets.flatMap((s) => (s.addresses ?? []).map((a) => a.ip)).filter(Boolean)
    const ports = subsets.flatMap((s) => (s.ports ?? []).map((p) => p.port)).filter(Boolean)
    if (!ips.length) return '<none>'
    const head = ips.slice(0, 2).map((ip) => (ports[0] ? `${ip}:${ports[0]}` : `${ip}`))
    return head.join(', ') + (ips.length > 2 ? ` +${ips.length - 2}` : '')
  },

  // PV / PVC
  'pv.access': (o) =>
    (((getByPath(o, 'spec.accessModes') as string[]) ?? []).map(abbrevAccessMode)).join(',') || '',
  'pv.status': (o) => {
    const phase = (getByPath(o, 'status.phase') as string) ?? 'Unknown'
    return { label: phase, variant: statusVariant(phase) }
  },
  'pv.claim': (o) => {
    const ns = getByPath(o, 'spec.claimRef.namespace') as string
    const n = getByPath(o, 'spec.claimRef.name') as string
    return n ? (ns ? `${ns}/${n}` : n) : ''
  },
  'pvc.status': (o) => {
    const phase = (getByPath(o, 'status.phase') as string) ?? 'Unknown'
    return { label: phase, variant: statusVariant(phase) }
  },

  // RBAC bindings
  'rb.role': (o) => (getByPath(o, 'roleRef.name') as string) ?? '',
  'crb.role': (o) => (getByPath(o, 'roleRef.name') as string) ?? '',

  // Helm releases
  'rel.status': (o) => {
    // status is a string on helm release pseudo-objects; guard against being
    // rendered mid-switch with a real k8s object (whose status is an object).
    const raw = getByPath(o, 'status')
    const s = typeof raw === 'string' ? raw : 'unknown'
    let variant: StatusVariant = 'unknown'
    if (s === 'deployed') variant = 'running'
    else if (s === 'failed') variant = 'failed'
    else if (s.startsWith('pending') || s === 'uninstalling') variant = 'pending'
    else if (s === 'superseded') variant = 'succeeded'
    return { label: s, variant }
  },

  // ArgoCD Applications
  'argo.sync': (o) => {
    const s = (getByPath(o, 'status.sync.status') as string) ?? 'Unknown'
    const variant: StatusVariant = s === 'Synced' ? 'running' : s === 'OutOfSync' ? 'pending' : 'unknown'
    return { label: s, variant }
  },
  'argo.health': (o) => {
    const h = (getByPath(o, 'status.health.status') as string) ?? 'Unknown'
    let variant: StatusVariant = 'unknown'
    if (h === 'Healthy') variant = 'running'
    else if (h === 'Progressing') variant = 'pending'
    else if (h === 'Degraded' || h === 'Missing') variant = 'failed'
    else if (h === 'Suspended') variant = 'unknown'
    return { label: h, variant }
  },

  // Kyverno PolicyReport / ClusterPolicyReport (summary is top-level, not under spec)
  'kyverno.result': (o) => {
    const fail = num(getByPath(o, 'summary.fail')) + num(getByPath(o, 'summary.error'))
    const warn = num(getByPath(o, 'summary.warn'))
    if (fail) return { label: `${fail} failing`, variant: 'failed' }
    if (warn) return { label: `${warn} warning`, variant: 'pending' }
    if (!num(getByPath(o, 'summary.pass'))) return { label: 'Skipped', variant: 'unknown' }
    return { label: 'Pass', variant: 'running' }
  },

  // Argo Rollouts
  'rollout.status': (o) => {
    const p = (getByPath(o, 'status.phase') as string) ?? 'Unknown'
    const variant: StatusVariant =
      p === 'Healthy' ? 'running' : p === 'Degraded' ? 'failed' : p === 'Progressing' || p === 'Paused' ? 'pending' : 'unknown'
    return { label: p, variant }
  },
  'rollout.step': (o) => {
    const steps = (getByPath(o, 'spec.strategy.canary.steps') as unknown[]) ?? []
    if (!steps.length) return ''
    return `${Math.min(num(getByPath(o, 'status.currentStepIndex')), steps.length)}/${steps.length}`
  },

  // Kargo Stage
  'kargo.health': (o) => {
    const h = (getByPath(o, 'status.health.status') as string) ?? ''
    const variant: StatusVariant = h === 'Healthy' ? 'running' : h === 'Unhealthy' ? 'failed' : h === 'Progressing' ? 'pending' : 'unknown'
    return { label: h || 'Unknown', variant }
  },

  // Prometheus Operator PrometheusRule
  'prom.rules': (o) => {
    const groups = (getByPath(o, 'spec.groups') as Array<{ rules?: unknown[] }>) ?? []
    const rules = groups.reduce((n, g) => n + (g.rules?.length ?? 0), 0)
    return `${rules} in ${groups.length} group${groups.length === 1 ? '' : 's'}`
  },

  // Longhorn Volume
  'lh.robustness': (o) => {
    const r = (getByPath(o, 'status.robustness') as string) ?? ''
    const variant: StatusVariant = r === 'healthy' ? 'running' : r === 'degraded' ? 'pending' : r === 'faulted' ? 'failed' : 'unknown'
    return { label: r || 'unknown', variant }
  },

  // cert-manager Certificate
  'cert.expiry': (o) => {
    const at = Date.parse((getByPath(o, 'status.notAfter') as string) ?? '')
    if (Number.isNaN(at)) return { label: '', variant: 'unknown' }
    const days = Math.floor((at - Date.now()) / 86_400_000)
    if (days < 0) return { label: 'Expired', variant: 'failed' }
    return { label: `in ${days}d`, variant: days < 14 ? 'pending' : 'running' }
  },

  // CloudNativePG Cluster
  'cnpg.ready': (o) =>
    readyPair(num(getByPath(o, 'status.readyInstances')), num(getByPath(o, 'status.instances')) || num(getByPath(o, 'spec.instances'))),
  'cnpg.status': (o) => {
    const phase = (getByPath(o, 'status.phase') as string) ?? ''
    let variant: StatusVariant = 'pending'
    if (!phase) variant = 'unknown'
    else if (/healthy/i.test(phase)) variant = 'running'
    else if (/fail|unable|error|unrecoverable/i.test(phase)) variant = 'failed'
    return { label: phase || 'Unknown', variant }
  }
}
