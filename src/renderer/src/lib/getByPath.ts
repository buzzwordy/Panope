type Step = { key: string } | { index: number } | { where: string; equals: string }

// Subset of kubectl JSONPath used by CRD additionalPrinterColumns:
// a.b, ['quoted\.key'], [0], [?(@.type == "Ready")]. Anything else is null.
export function parsePath(path: string): Step[] | null {
  const steps: Step[] = []
  let rest = path.replace(/^\./, '')
  while (rest) {
    let m: RegExpExecArray | null
    if ((m = /^\.?([^.[\]]+)/.exec(rest))) steps.push({ key: m[1] })
    else if ((m = /^\['((?:[^'\\]|\\.)*)'\]/.exec(rest))) steps.push({ key: m[1].replace(/\\(.)/g, '$1') })
    else if ((m = /^\[(\d+)\]/.exec(rest))) steps.push({ index: Number(m[1]) })
    else if ((m = /^\[\?\(@\.([\w.-]+)\s*==\s*(["'])(.*?)\2\)\]/.exec(rest)))
      steps.push({ where: m[1], equals: m[3] })
    else return null
    rest = rest.slice(m[0].length)
  }
  return steps
}

/** Read a dot-path (e.g. "status.nodeInfo.kubeletVersion") out of an object.
 *  Also accepts the JSONPath subset in parsePath. */
export function getByPath(obj: unknown, path: string): unknown {
  if (!path) return undefined
  let cur: unknown = obj
  if (!path.includes('[')) {
    for (const part of path.split('.')) {
      if (cur == null || typeof cur !== 'object') return undefined
      cur = (cur as Record<string, unknown>)[part]
    }
    return cur
  }
  const steps = parsePath(path)
  if (!steps) return undefined
  for (const s of steps) {
    if (cur == null || typeof cur !== 'object') return undefined
    if ('key' in s) cur = (cur as Record<string, unknown>)[s.key]
    else if ('index' in s) cur = Array.isArray(cur) ? cur[s.index] : undefined
    else cur = Array.isArray(cur) ? cur.find((el) => String(getByPath(el, s.where)) === s.equals) : undefined
  }
  return cur
}
