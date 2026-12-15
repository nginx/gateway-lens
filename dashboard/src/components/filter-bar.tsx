/*
Copyright 2026 F5, Inc.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

	http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import {CheckboxDropdown} from './checkbox-dropdown'

export type FilterProps = {
  kinds: string[]
  namespaces: string[]
  gatewayClasses: string[]
  collapsibleKinds: Set<string>
  hiddenKinds: Set<string>
  namespaceFilter: Set<string>
  gatewayClassFilter: Set<string>
  searchFilter: string
  collapsedKinds: Set<string>
  expandedGroups: Set<string>
  onToggleKind: (kind: string) => void
  onHideAllKinds: () => void
  onShowAllKinds: () => void
  onToggleCollapsedKind: (kind: string) => void
  onRecollapseGroup: (kind: string, namespace: string) => void
  onToggleNamespace: (namespace: string) => void
  onToggleGatewayClass: (gatewayClass: string) => void
  onSearchChange: (value: string) => void
}

export function FilterBar({
  kinds,
  namespaces,
  gatewayClasses,
  collapsibleKinds,
  hiddenKinds,
  namespaceFilter,
  gatewayClassFilter,
  searchFilter,
  collapsedKinds,
  expandedGroups,
  onToggleKind,
  onHideAllKinds,
  onShowAllKinds,
  onToggleCollapsedKind,
  onRecollapseGroup,
  onToggleNamespace,
  onToggleGatewayClass,
  onSearchChange,
}: FilterProps) {
  return (
    <section className="filter-bar" aria-label="Graph filters">
      <div className="filter-group">
        <label className="filter-label">Kinds</label>
        <div className="filter-chips">
          <button
            className="filter-chip filter-chip--action"
            disabled={kinds.length === 0 || hiddenKinds.size === kinds.length}
            onClick={onHideAllKinds}
            type="button"
          >
            Deselect all
          </button>
          <button
            className="filter-chip filter-chip--action"
            disabled={hiddenKinds.size === 0}
            onClick={onShowAllKinds}
            type="button"
          >
            Select all
          </button>
          {kinds.map((kind) => {
            const isHidden = hiddenKinds.has(kind)
            const isCollapsible = collapsibleKinds.has(kind)
            const isCollapsed = collapsedKinds.has(kind)
            const kindExpandedNs = isCollapsed
              ? [...expandedGroups]
                  .filter((key) => key.startsWith(`${kind}|`))
                  .map((key) => key.slice(kind.length + 1))
              : []

            return (
              <span className="filter-chip-wrapper" key={kind}>
                <button
                  className={`filter-chip ${isHidden ? 'filter-chip--hidden' : 'filter-chip--visible'}`}
                  onClick={() => onToggleKind(kind)}
                  type="button"
                >
                  {kind}
                </button>
                {isCollapsible && !isHidden ? (
                  <button
                    className={`filter-collapse-toggle ${isCollapsed ? 'filter-collapse-toggle--collapsed' : ''}`}
                    onClick={() => onToggleCollapsedKind(kind)}
                    title={isCollapsed ? `Expand ${kind} nodes` : `Collapse ${kind} nodes into a group`}
                    type="button"
                  >
                    {isCollapsed ? '▸' : '▾'}
                  </button>
                ) : null}
                {kindExpandedNs.map((ns) => (
                  <button
                    className="filter-expanded-group-chip"
                    key={ns}
                    onClick={() => onRecollapseGroup(kind, ns)}
                    title={`Re-collapse ${kind} in ${ns || 'cluster-scoped'}`}
                    type="button"
                  >
                    {ns || '(cluster)'} ✕
                  </button>
                ))}
              </span>
            )
          })}
        </div>
      </div>
      {namespaces.length > 1 ? (
        <CheckboxDropdown
          allLabel="All"
          id="ns-filter"
          label="Namespace"
          onToggle={onToggleNamespace}
          options={namespaces}
          selected={namespaceFilter}
        />
      ) : null}
      {gatewayClasses.length > 1 ? (
        <CheckboxDropdown
          allLabel="All"
          id="gateway-class-filter"
          label="GatewayClass"
          onToggle={onToggleGatewayClass}
          options={gatewayClasses}
          selected={gatewayClassFilter}
        />
      ) : null}
      <div className="filter-group">
        <label className="filter-label" htmlFor="search-filter">Search</label>
        <div className="search-control">
          <input
            aria-describedby="search-hint"
            className="filter-input search-input"
            id="search-filter"
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="name or namespace/name"
            title="Type any text to match name or namespace. Use namespace/name (e.g. default/my-gateway) to match both."
            type="text"
            value={searchFilter}
          />
        </div>
      </div>
    </section>
  )
}
