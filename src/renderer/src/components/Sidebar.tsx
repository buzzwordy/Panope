import React, { useEffect, useRef, useState } from 'react'
import type { CategoryGroup } from '@shared/catalog'
import type { CrdSection } from '../hooks/useCatalog'
import { Icon } from './Icon'
import { loadPrefs, savePrefs } from '../lib/prefs'

export interface FavItem {
  key: string
  label: string
  icon: string
}

interface Props {
  groups: CategoryGroup[]
  crdSections: CrdSection[]
  favorites: FavItem[]
  activeKey: string
  counts: Record<string, number | undefined>
  onSelect: (key: string) => void
  onUnfavorite: (key: string) => void
}

export function Sidebar({
  groups,
  crdSections,
  favorites,
  activeKey,
  counts,
  onSelect,
  onUnfavorite
}: Props): React.ReactElement {
  const [open, setOpen] = useState<Set<string>>(new Set())
  // Built-in sections start open, operator and CRD sections closed; a toggle is remembered.
  const [sections, setSections] = useState<Record<string, boolean>>(() => loadPrefs().sidebarSections ?? {})
  const isBuiltIn = (group: CategoryGroup): boolean => group.items.some((i) => !i.custom)
  const sectionOpen = (name: string, byDefault: boolean): boolean => sections[name] ?? byDefault
  function setSection(name: string, value: boolean): void {
    setSections((prev) => {
      const next = { ...prev, [name]: value }
      savePrefs({ sidebarSections: next })
      return next
    })
  }

  // Open the section holding the active resource once per selection, so
  // navigation never lands in a closed one but a later collapse sticks.
  // Waits for CRD sections to load when the active resource is a CRD.
  const revealed = useRef('')
  useEffect(() => {
    if (revealed.current === activeKey) return
    const flat = groups.find((g) => g.items.some((i) => i.key === activeKey))
    const crd = crdSections.find((s) => s.groups.some((g) => g.items.some((i) => i.key === activeKey)))
    if (!flat && !crd) return
    revealed.current = activeKey
    if (flat && !sectionOpen(flat.name, isBuiltIn(flat))) setSection(flat.name, true)
    if (crd && !sectionOpen(crd.name, false)) setSection(crd.name, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, groups, crdSections])

  // auto-expand the CRD group that contains the active resource
  useEffect(() => {
    for (const section of crdSections) {
      const g = section.groups.find((grp) => grp.items.some((i) => i.key === activeKey))
      if (g && !open.has(g.name)) {
        setOpen((prev) => new Set(prev).add(g.name))
        break
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, crdSections])

  function toggle(name: string): void {
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  return (
    <aside className="sidebar">
      <button className="sidebar__logo" onClick={() => onSelect('overview')} title="Cluster Overview">
        <span className="sidebar__logo-mark">
          <Icon name="cube" size={20} />
        </span>
        <span className="sidebar__logo-text">Panope</span>
      </button>
      <div className="sidebar__scroll">
        {/* cross-cluster views, above the per-cluster resource groups */}
        <div className="nav-section" key="__global">
          <div className="nav-section__label">Cluster</div>
          <button
            className={`nav-item${activeKey === 'overview' ? ' is-active' : ''}`}
            onClick={() => onSelect('overview')}
            title="This cluster's dashboard"
          >
            <span className="nav-item__icon">
              <Icon name="chart" size={15} />
            </span>
            <span className="nav-item__label">Cluster Overview</span>
          </button>
          <button
            className={`nav-item${activeKey === 'fleet' ? ' is-active' : ''}`}
            onClick={() => onSelect('fleet')}
            title="Every kubeconfig context at once"
          >
            <span className="nav-item__icon">
              <Icon name="layers" size={15} />
            </span>
            <span className="nav-item__label">Fleet</span>
          </button>
          <button
            className={`nav-item${activeKey === 'rightsizing' ? ' is-active' : ''}`}
            onClick={() => onSelect('rightsizing')}
            title="Container usage vs requests: waste, risk, missing limits"
          >
            <span className="nav-item__icon">
              <Icon name="scale" size={15} />
            </span>
            <span className="nav-item__label">Right-sizing</span>
          </button>
          <button
            className={`nav-item${activeKey === 'access' ? ' is-active' : ''}`}
            onClick={() => onSelect('access')}
            title="What can I (or a teammate) actually do here?"
          >
            <span className="nav-item__icon">
              <Icon name="lock" size={15} />
            </span>
            <span className="nav-item__label">Access</span>
          </button>
          <button
            className={`nav-item${activeKey === 'audit' ? ' is-active' : ''}`}
            onClick={() => onSelect('audit')}
            title="Every mutation performed through Panope"
          >
            <span className="nav-item__icon">
              <Icon name="list" size={15} />
            </span>
            <span className="nav-item__label">Audit</span>
          </button>
        </div>
        {favorites.length > 0 && (
          <div className="nav-section" key="__favorites">
            <div className="nav-section__label">Favorites</div>
            {favorites.map((item) => {
              const count = counts[item.key]
              return (
                <div
                  key={item.key}
                  className={`nav-item nav-fav${item.key === activeKey ? ' is-active' : ''}`}
                >
                  <button className="nav-fav__main" onClick={() => onSelect(item.key)} title={item.label}>
                    <span className="nav-item__icon">
                      <Icon name={item.icon} size={15} />
                    </span>
                    <span className="nav-item__label">{item.label}</span>
                  </button>
                  {count !== undefined && count > 0 && <span className="nav-item__count">{count}</span>}
                  <button
                    className="nav-fav__pin"
                    title="Remove from favorites"
                    onClick={(e) => {
                      e.stopPropagation()
                      onUnfavorite(item.key)
                    }}
                  >
                    <Icon name="star" size={13} filled />
                  </button>
                </div>
              )
            })}
          </div>
        )}
        {groups.map((group) => {
          const sOpen = sectionOpen(group.name, isBuiltIn(group))
          return (
          <div className={`nav-section${sOpen ? ' is-open' : ''}`} key={group.name}>
            <SectionLabel name={group.name} open={sOpen} count={group.items.length} onToggle={() => setSection(group.name, !sOpen)} />
            {sOpen && group.items.map((item) => {
              const count = counts[item.key]
              return (
                <button
                  key={item.key}
                  className={`nav-item${item.key === activeKey ? ' is-active' : ''}`}
                  onClick={() => onSelect(item.key)}
                  title={item.label}
                >
                  <span className="nav-item__icon">
                    <Icon name={item.icon} size={15} />
                  </span>
                  <span className="nav-item__label">{item.label}</span>
                  {count !== undefined && count > 0 && <span className="nav-item__count">{count}</span>}
                </button>
              )
            })}
          </div>
          )
        })}

        {crdSections.map((section) => {
          const sOpen = sectionOpen(section.name, false)
          return (
          <div className={`nav-section${sOpen ? ' is-open' : ''}`} key={section.name}>
            <SectionLabel
              name={section.name}
              open={sOpen}
              count={section.groups.reduce((n, g) => n + g.items.length, 0)}
              onToggle={() => setSection(section.name, !sOpen)}
            />
            {sOpen && section.groups.map((group) => {
              const isOpen = open.has(group.name)
              return (
                <div className={`nav-group${isOpen ? ' is-open' : ''}`} key={group.name}>
                  <button className="nav-group__header" onClick={() => toggle(group.name)} title={group.name}>
                    <span className="nav-group__chevron">
                      <Icon name="chevron-right" size={13} />
                    </span>
                    <span className="nav-item__label">{group.name}</span>
                    <span className="nav-item__count">{group.items.length}</span>
                  </button>
                  {isOpen &&
                    group.items.map((item, i) => (
                      <React.Fragment key={item.key}>
                      {group.subs?.[i] && group.subs[i] !== group.subs[i - 1] && (
                        <div className="nav-subheading">{group.subs[i]}</div>
                      )}
                      <button
                        key={item.key}
                        className={`nav-item nav-item--nested${item.key === activeKey ? ' is-active' : ''}`}
                        onClick={() => onSelect(item.key)}
                        title={`${item.kind} · ${group.name}`}
                      >
                        <span className="nav-item__icon">
                          <Icon name={item.icon} size={14} />
                        </span>
                        <span className="nav-item__label">{item.label}</span>
                      </button>
                      </React.Fragment>
                    ))}
                </div>
              )
            })}
          </div>
          )
        })}
      </div>
    </aside>
  )
}

function SectionLabel({
  name,
  open,
  count,
  onToggle
}: {
  name: string
  open: boolean
  count: number
  onToggle: () => void
}): React.ReactElement {
  return (
    <button className="nav-section__label nav-section__toggle" onClick={onToggle} aria-expanded={open} title={open ? `Collapse ${name}` : `Expand ${name}`}>
      <span className="nav-section__chevron">
        <Icon name="chevron-right" size={11} />
      </span>
      <span className="nav-section__name">{name}</span>
      {!open && <span className="nav-section__count">{count}</span>}
    </button>
  )
}
