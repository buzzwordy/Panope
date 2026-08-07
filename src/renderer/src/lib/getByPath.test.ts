import { describe, it, expect } from 'vitest'
import { getByPath, parsePath } from './getByPath'

const obj = {
  metadata: { labels: { 'audit.kyverno.io/source': 'admission' } },
  status: {
    conditions: [
      { type: 'Issuing', status: 'False' },
      { type: 'Ready', status: 'True', message: 'Certificate is up to date' }
    ]
  }
}

describe('getByPath', () => {
  it('reads plain dot paths', () => {
    expect(getByPath(obj, 'status.conditions')).toHaveLength(2)
  })
  it('reads a condition by type, as CRD printer columns do', () => {
    expect(getByPath(obj, 'status.conditions[?(@.type == "Ready")].status')).toBe('True')
    expect(getByPath(obj, 'status.conditions[?(@.type == "Ready")].message')).toBe('Certificate is up to date')
    expect(getByPath(obj, 'status.conditions[?(@.type == "Missing")].status')).toBeUndefined()
  })
  it('reads quoted keys with escaped dots and array indexes', () => {
    expect(getByPath(obj, "metadata.labels['audit\\.kyverno\\.io/source']")).toBe('admission')
    expect(getByPath(obj, 'status.conditions[0].type')).toBe('Issuing')
  })
  it('rejects JSONPath it cannot evaluate', () => {
    expect(parsePath('status.conditions[*].type')).toBeNull()
    expect(parsePath('spec..name')).toBeNull()
  })
})
