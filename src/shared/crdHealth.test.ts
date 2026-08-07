import { describe, it, expect } from 'vitest'
import type { K8sObject } from './types'
import { certificateFindings, cnpgFindings, conditionFindings, policyReportFindings } from './crdHealth'

const DAY = 86_400_000
const NOW = Date.parse('2026-12-15T12:00:00Z')
const iso = (offsetMs: number): string => new Date(NOW + offsetMs).toISOString()
const o = (x: Record<string, unknown>): K8sObject =>
  ({ metadata: { name: 'x', namespace: 'ns', uid: 'u1', creationTimestamp: iso(-30 * DAY) }, ...x }) as unknown as K8sObject

describe('policyReportFindings', () => {
  it('lists failing policies and skips clean reports', () => {
    const f = policyReportFindings([
      o({
        scope: { kind: 'Deployment', name: 'web' },
        summary: { pass: 3, fail: 2 },
        results: [
          { policy: 'require-limits', result: 'fail' },
          { policy: 'require-limits', result: 'fail' },
          { policy: 'disallow-latest', result: 'pass' }
        ]
      }),
      o({ metadata: { name: 'clean', uid: 'u2' }, summary: { pass: 4 } })
    ])
    expect(f).toHaveLength(1)
    expect(f[0].title).toBe('Deployment ns/web: 2 failing')
    expect(f[0].detail).toBe('require-limits')
  })
})

describe('certificateFindings', () => {
  const cert = (notAfter: number, ready = 'True'): K8sObject =>
    o({ status: { notAfter: iso(notAfter), conditions: [{ type: 'Ready', status: ready, message: 'issuer down' }] } })
  it('flags expired, not ready and expiring certificates', () => {
    expect(certificateFindings([cert(-DAY)], NOW)[0]).toMatchObject({ severity: 'critical', title: 'Certificate ns/x expired' })
    expect(certificateFindings([cert(60 * DAY, 'False')], NOW)[0]).toMatchObject({ severity: 'critical', detail: 'issuer down' })
    expect(certificateFindings([cert(5 * DAY)], NOW)[0]).toMatchObject({ severity: 'warning', title: 'Certificate ns/x expires in 5d' })
    expect(certificateFindings([cert(60 * DAY)], NOW)).toHaveLength(0)
  })
})

describe('cnpgFindings', () => {
  const healthy = { phase: 'Cluster in healthy state', instances: 2, readyInstances: 2 }
  it('flags an unhealthy phase', () => {
    const f = cnpgFindings([o({ status: { ...healthy, phase: 'Failing over' } })], NOW)
    expect(f[0]).toMatchObject({ severity: 'critical', title: 'Postgres ns/x: Failing over' })
  })
  it('flags missing replicas while healthy', () => {
    expect(cnpgFindings([o({ status: { ...healthy, readyInstances: 1 } })], NOW)[0].title).toBe(
      'Postgres ns/x: 1/2 instances ready'
    )
  })
  it('flags a stale backup only when backups are configured', () => {
    const stale = { ...healthy, lastSuccessfulBackup: iso(-3 * DAY) }
    expect(cnpgFindings([o({ status: stale })], NOW)[0].title).toBe('Postgres ns/x: last backup 3d ago')
    expect(cnpgFindings([o({ status: { ...healthy, lastSuccessfulBackup: iso(-DAY / 2) } })], NOW)).toHaveLength(0)
    expect(cnpgFindings([o({ status: healthy })], NOW)).toHaveLength(0)
    const plugin = o({ spec: { plugins: [{ name: 'barman-cloud.cloudnative-pg.io', isWALArchiver: true }] }, status: healthy })
    expect(cnpgFindings([plugin], NOW)[0].title).toBe('Postgres ns/x: no successful backup')
  })
})

describe('conditionFindings', () => {
  it('reports Ready or Synced False', () => {
    const f = conditionFindings(
      [
        o({ kind: 'Bucket', status: { conditions: [{ type: 'Synced', status: 'False', message: 'auth failed' }, { type: 'Ready', status: 'True' }] } }),
        o({ kind: 'Bucket', metadata: { name: 'ok', uid: 'u2' }, status: { conditions: [{ type: 'Ready', status: 'True' }] } })
      ],
      'Crossplane'
    )
    expect(f).toHaveLength(1)
    expect(f[0]).toMatchObject({ title: 'Bucket ns/x: Synced=False', detail: 'auth failed', source: 'Crossplane' })
  })
})
