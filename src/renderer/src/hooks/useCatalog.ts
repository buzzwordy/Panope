import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { useReloadTick } from '../state/reload'
import { CATALOG, groupedCatalog, type CategoryGroup, type ResourceDef } from '@shared/catalog'
import { crdToDef } from '../lib/customCatalog'

/** A named super-section of CRDs (e.g. Crossplane, Custom Resources), itself
 * divided into collapsible per-API-group subgroups. */
export interface CrdSection {
  name: string
  groups: CategoryGroup[]
}

export interface Catalog {
  byKey: Map<string, ResourceDef>
  /** Static built-in groups + flat CRD sections (ArgoCD, Kyverno, ...). */
  groups: CategoryGroup[]
  /** CRD super-sections (Longhorn, Crossplane, Custom Resources) with per-group subgroups. */
  crdSections: CrdSection[]
  crdsLoaded: boolean
}

const STATIC_GROUPS = groupedCatalog()

// The current context's CRD defs, for panels that need a custom kind by name
// (Policies tab, related objects) without threading the catalog through.
let liveCustomDefs: ResourceDef[] = []
export function findCustomDef(group: string, kind: string): ResourceDef | undefined {
  return liveCustomDefs.find((d) => d.custom?.group === group && d.kind === kind)
}
export function findCustomDefByKey(key: string): ResourceDef | undefined {
  return liveCustomDefs.find((d) => d.key === key)
}

interface SectionDef {
  name: string
  match: (group: string) => boolean
  icon?: string
  /** Kinds listed first, in this order; the rest follow alphabetically. */
  order?: string[]
  /** Flat list like the built-in sections, or collapsible subgroups. */
  flat: boolean
  /** Subgroup for an API group (default: the API group itself), an optional
   *  heading inside it, and the hint shown next to a kind whose name repeats
   *  under the same heading. */
  bucket?: (group: string) => Bucket
  /** Only these kinds join the section; the rest of the group stays in Custom Resources. */
  kinds?: string[]
  /** Append to a built-in group (e.g. Networking) instead of a section of its own. */
  into?: string
}

interface Bucket {
  name: string
  sub?: string
  hint: string
}

const XP_CORE = new Set(['apiextensions', 'pkg', 'ops', 'protection', 'secrets'])

// Crossplane by provider, not API group: identity.vault.upbound.io and
// identity.vault.m.upbound.io (v2 namespaced) both land in "vault" under an
// "identity" heading, the namespaced kinds marked "(ns)".
export function crossplaneBucket(group: string): Bucket {
  const labels = group.replace(/\.?(crossplane|upbound)\.io$/, '').split('.').filter(Boolean)
  const hint = labels.includes('m') ? 'ns' : 'cluster'
  const parts = labels.filter((l) => l !== 'm')
  if (!parts.length || (parts.length === 1 && XP_CORE.has(parts[0]))) return { name: 'core', hint: parts[0] ?? 'core' }
  return { name: parts[parts.length - 1], sub: parts.slice(0, -1).join('.') || undefined, hint }
}

// First match wins. A section only shows when the cluster has its CRDs.
const SECTIONS: SectionDef[] = [
  {
    name: 'Gateway API',
    match: (g) => g === 'gateway.networking.k8s.io' || g === 'policy.networking.k8s.io',
    icon: 'ingress',
    flat: true,
    into: 'Networking',
    order: ['Gateway', 'GatewayClass', 'HTTPRoute', 'GRPCRoute', 'TLSRoute', 'TCPRoute', 'UDPRoute', 'ReferenceGrant']
  },
  {
    name: 'Calico',
    match: (g) => g === 'crd.projectcalico.org' || g === 'projectcalico.org',
    icon: 'netpol',
    flat: true,
    into: 'Networking',
    kinds: ['GlobalNetworkPolicy', 'NetworkPolicy', 'GlobalNetworkSet', 'NetworkSet']
  },
  { name: 'ArgoCD', match: (g) => g === 'argoproj.io', flat: true, order: ['Application', 'ApplicationSet', 'AppProject', 'Rollout'] },
  {
    name: 'Kargo',
    match: (g) => g === 'kargo.akuity.io',
    icon: 'git-branch',
    flat: true,
    order: ['Project', 'Warehouse', 'Stage', 'Freight', 'Promotion']
  },
  {
    name: 'Flux',
    match: (g) => g.endsWith('.toolkit.fluxcd.io'),
    icon: 'git-branch',
    flat: true,
    order: ['Kustomization', 'HelmRelease', 'GitRepository', 'OCIRepository', 'HelmRepository', 'HelmChart', 'Bucket']
  },
  {
    name: 'Kyverno',
    match: (g) => g === 'kyverno.io' || g.endsWith('.kyverno.io') || g === 'wgpolicyk8s.io',
    icon: 'lock',
    flat: true,
    order: [
      'ClusterPolicy',
      'Policy',
      'PolicyReport',
      'ClusterPolicyReport',
      'ValidatingPolicy',
      'NamespacedValidatingPolicy',
      'MutatingPolicy',
      'NamespacedMutatingPolicy',
      'GeneratingPolicy',
      'NamespacedGeneratingPolicy',
      'ImageValidatingPolicy',
      'NamespacedImageValidatingPolicy',
      'DeletingPolicy',
      'NamespacedDeletingPolicy',
      'PolicyException',
      'ClusterCleanupPolicy',
      'CleanupPolicy',
      'GlobalContextEntry',
      'UpdateRequest'
    ]
  },
  {
    name: 'cert-manager',
    match: (g) => g === 'cert-manager.io' || g.endsWith('.cert-manager.io'),
    icon: 'secret',
    flat: true,
    order: ['Certificate', 'Issuer', 'ClusterIssuer', 'CertificateRequest', 'Order', 'Challenge']
  },
  {
    name: 'External Secrets',
    match: (g) => g === 'external-secrets.io' || g.endsWith('.external-secrets.io'),
    icon: 'secret',
    flat: true,
    order: ['ExternalSecret', 'ClusterExternalSecret', 'SecretStore', 'ClusterSecretStore', 'PushSecret']
  },
  {
    name: 'Vault Secrets',
    match: (g) => g === 'secrets.hashicorp.com' || g === 'ricoberger.de',
    icon: 'secret',
    flat: true,
    order: ['VaultStaticSecret', 'VaultDynamicSecret', 'VaultPKISecret', 'VaultSecret', 'VaultAuth', 'VaultConnection']
  },
  {
    name: 'CloudNativePG',
    match: (g) => g === 'postgresql.cnpg.io',
    icon: 'volume',
    flat: true,
    order: ['Cluster', 'Backup', 'ScheduledBackup', 'Pooler', 'Database']
  },
  {
    name: 'Velero',
    match: (g) => g === 'velero.io',
    icon: 'save',
    flat: true,
    order: ['Backup', 'Schedule', 'Restore', 'BackupStorageLocation', 'VolumeSnapshotLocation']
  },
  {
    name: 'Istio',
    match: (g) => g.endsWith('.istio.io'),
    icon: 'netpol',
    flat: true,
    order: ['VirtualService', 'DestinationRule', 'Gateway', 'ServiceEntry', 'AuthorizationPolicy', 'PeerAuthentication']
  },
  {
    name: 'NGINX',
    match: (g) => g === 'k8s.nginx.org' || g === 'externaldns.nginx.org' || g.endsWith('.f5.com'),
    icon: 'ingress',
    flat: true,
    order: ['VirtualServer', 'VirtualServerRoute', 'TransportServer', 'Policy', 'GlobalConfiguration']
  },
  {
    name: 'KEDA',
    match: (g) => g === 'keda.sh' || g.endsWith('.keda.sh'),
    icon: 'autoscaler',
    flat: true,
    order: ['ScaledObject', 'ScaledJob', 'TriggerAuthentication', 'ClusterTriggerAuthentication']
  },
  {
    name: 'Monitoring',
    match: (g) => g === 'monitoring.coreos.com',
    icon: 'chart',
    flat: true,
    order: ['ServiceMonitor', 'PodMonitor', 'PrometheusRule', 'Prometheus', 'Alertmanager']
  },
  {
    name: 'Tekton',
    match: (g) => g === 'tekton.dev' || g.endsWith('.tekton.dev'),
    icon: 'job',
    flat: true,
    order: ['PipelineRun', 'TaskRun', 'Pipeline', 'Task', 'EventListener', 'TriggerTemplate', 'TriggerBinding']
  },
  {
    name: 'Longhorn',
    match: (g) => g === 'longhorn.io',
    icon: 'claim',
    flat: true,
    order: ['Volume', 'Backup', 'BackupTarget', 'RecurringJob', 'Snapshot', 'Node', 'Replica', 'Engine', 'Setting']
  },
  {
    name: 'Crossplane',
    match: (g) => g === 'crossplane.io' || g.endsWith('.crossplane.io') || g.endsWith('.upbound.io'),
    flat: false,
    bucket: crossplaneBucket
  }
]

const groupOf = (d: ResourceDef): string => d.custom?.group || d.group || 'core'

function sortByOrder(items: ResourceDef[], order: string[] = []): ResourceDef[] {
  const rank = (k: string): number => (order.includes(k) ? order.indexOf(k) : order.length)
  return items.sort((a, b) => rank(a.kind) - rank(b.kind) || a.kind.localeCompare(b.kind) || groupOf(a).localeCompare(groupOf(b)))
}

// Same kind twice in one list (Kyverno's two PolicyException, Crossplane's
// cluster and namespaced variants): say which is which.
function labelDuplicates(items: ResourceDef[], hint: (d: ResourceDef) => string): ResourceDef[] {
  const dup = new Set(items.map((d) => d.kind).filter((k, i, all) => all.indexOf(k) !== i))
  return items.map((d) => (dup.has(d.kind) ? { ...d, label: `${d.kind} (${hint(d)})` } : d))
}

function bucketed(defs: ResourceDef[], bucket: (group: string) => Bucket = (g) => ({ name: g, hint: g })): CategoryGroup[] {
  const byName = new Map<string, Array<{ d: ResourceDef; b: Bucket }>>()
  for (const d of defs) {
    const b = bucket(groupOf(d))
    byName.set(b.name, [...(byName.get(b.name) ?? []), { d, b }])
  }
  return Array.from(byName.entries())
    .map(([name, entries]) => {
      // Kinds without a heading first, then by heading; duplicates labelled per heading.
      const bySub = new Map<string, Array<{ d: ResourceDef; b: Bucket }>>()
      for (const e of entries) bySub.set(e.b.sub ?? '', [...(bySub.get(e.b.sub ?? '') ?? []), e])
      const items: ResourceDef[] = []
      const subs: string[] = []
      for (const sub of [...bySub.keys()].sort()) {
        const list = bySub.get(sub)!
        const hints = new Map(list.map((e) => [e.d.key, e.b.hint]))
        const labelled = labelDuplicates(
          list.map((e) => e.d),
          (d) => hints.get(d.key) ?? ''
        ).sort((a, b) => a.label.localeCompare(b.label))
        items.push(...labelled)
        subs.push(...labelled.map(() => sub))
      }
      return { name, items, subs: subs.some(Boolean) ? subs : undefined }
    })
    .sort((a, b) => (a.name === 'core' ? -1 : b.name === 'core' ? 1 : a.name.localeCompare(b.name)))
}

/** Split CRD defs into flat sidebar sections and collapsible CRD sections. */
export function buildSections(customDefs: ResourceDef[]): { groups: CategoryGroup[]; crdSections: CrdSection[] } {
  const groups: CategoryGroup[] = [...STATIC_GROUPS]
  const crdSections: CrdSection[] = []
  const bySection = new Map<SectionDef, ResourceDef[]>()
  const others: ResourceDef[] = []
  for (const d of customDefs) {
    const sec = SECTIONS.find((x) => x.match(groupOf(d)) && (!x.kinds || x.kinds.includes(d.kind)))
    if (!sec) others.push(d)
    else bySection.set(sec, [...(bySection.get(sec) ?? []), sec.icon ? { ...d, icon: sec.icon } : d])
  }
  for (const sec of SECTIONS) {
    const items = bySection.get(sec)
    if (!items) continue
    if (!sec.flat) {
      crdSections.push({ name: sec.name, groups: bucketed(items, sec.bucket) })
      continue
    }
    const labelled = labelDuplicates(items, (d) => groupOf(d).split('.')[0])
    const host = sec.into ? groups.findIndex((g) => g.name === sec.into) : -1
    if (host < 0) {
      groups.push({ name: sec.name, items: sortByOrder(labelled, sec.order) })
      continue
    }
    // Joining a built-in group: a kind it already has gets the section's name.
    const taken = new Set(groups[host].items.map((d) => d.kind))
    const extra = sortByOrder(labelled, sec.order).map((d) => (taken.has(d.kind) ? { ...d, label: `${d.label} (${sec.name})` } : d))
    groups[host] = { ...groups[host], items: [...groups[host].items, ...extra] }
  }
  if (others.length) crdSections.push({ name: 'Custom Resources', groups: bucketed(others) })
  return { groups, crdSections }
}

export function useCatalog(contextVersion: number): Catalog {
  const [customDefs, setCustomDefs] = useState<ResourceDef[]>([])
  const [crdsLoaded, setCrdsLoaded] = useState(false)
  const reloadTick = useReloadTick()

  // Cleared on a context switch only. Clearing on a reload would drop the def
  // of an open CRD list for a moment and unmount it.
  useEffect(() => {
    liveCustomDefs = []
    setCustomDefs([])
    setCrdsLoaded(false)
  }, [contextVersion])

  useEffect(() => {
    let disposed = false
    api.listCRDs().then((crds) => {
      if (disposed) return
      liveCustomDefs = crds.map(crdToDef)
      setCustomDefs(liveCustomDefs)
      setCrdsLoaded(true)
    })
    return () => {
      disposed = true
    }
  }, [contextVersion, reloadTick])

  return useMemo(() => {
    const byKey = new Map<string, ResourceDef>()
    for (const d of CATALOG) byKey.set(d.key, d)
    for (const d of customDefs) byKey.set(d.key, d)

    const { groups, crdSections } = buildSections(customDefs)
    return { byKey, groups, crdSections, crdsLoaded }
  }, [customDefs, crdsLoaded])
}
