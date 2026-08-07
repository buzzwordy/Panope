import { describe, it, expect } from 'vitest'
import { crdToDef } from '../lib/customCatalog'
import { buildSections, crossplaneBucket } from './useCatalog'

const crd = (group: string, kind: string, namespaced = true) =>
  crdToDef({ group, version: 'v1', plural: kind.toLowerCase() + 's', kind, namespaced, categories: [], name: '', printerColumns: [] })

describe('crossplaneBucket', () => {
  it('groups by provider with the sub-API as heading', () => {
    expect(crossplaneBucket('identity.vault.upbound.io')).toEqual({ name: 'vault', sub: 'identity', hint: 'cluster' })
    expect(crossplaneBucket('identity.vault.m.upbound.io')).toEqual({ name: 'vault', sub: 'identity', hint: 'ns' })
    expect(crossplaneBucket('kubernetes.m.crossplane.io')).toEqual({ name: 'kubernetes', sub: undefined, hint: 'ns' })
    expect(crossplaneBucket('apiextensions.crossplane.io')).toMatchObject({ name: 'core' })
    expect(crossplaneBucket('pkg.crossplane.io')).toMatchObject({ name: 'core' })
  })
})

describe('buildSections', () => {
  const defs = [
    crd('kyverno.io', 'PolicyException'),
    crd('policies.kyverno.io', 'PolicyException'),
    crd('kyverno.io', 'Policy'),
    crd('kyverno.io', 'ClusterPolicy', false),
    crd('identity.vault.upbound.io', 'Entity', false),
    crd('identity.vault.m.upbound.io', 'Entity'),
    crd('aws.vault.upbound.io', 'SecretBackend', false),
    crd('crd.projectcalico.org', 'NetworkPolicy'),
    crd('crd.projectcalico.org', 'BGPPeer', false),
    crd('example.com', 'Widget')
  ]
  const { groups, crdSections } = buildSections(defs)

  it('orders a flat section and names repeated kinds', () => {
    const kyverno = groups.find((g) => g.name === 'Kyverno')!
    expect(kyverno.items.map((d) => d.label)).toEqual([
      'ClusterPolicy',
      'Policy',
      'PolicyException (kyverno)',
      'PolicyException (policies)'
    ])
  })

  it('puts Crossplane kinds under their provider with headings', () => {
    const vault = crdSections.find((s) => s.name === 'Crossplane')!.groups.find((g) => g.name === 'vault')!
    expect(vault.items.map((d) => d.label)).toEqual(['SecretBackend', 'Entity (cluster)', 'Entity (ns)'])
    expect(vault.subs).toEqual(['aws', 'identity', 'identity'])
  })

  it('adds selected Calico kinds to Networking and leaves the rest in Custom Resources', () => {
    const net = groups.find((g) => g.name === 'Networking')!
    expect(net.items.map((d) => d.label)).toContain('NetworkPolicy (Calico)')
    const rest = crdSections.find((s) => s.name === 'Custom Resources')!.groups.map((g) => g.name)
    expect(rest).toEqual(['crd.projectcalico.org', 'example.com'])
  })
})
