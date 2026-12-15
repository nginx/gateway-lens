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

import {
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react'

import {
  applyColorScheme,
  getSystemColorScheme,
  loadStoredColorSchemeMode,
  storeColorSchemeMode,
  watchSystemColorScheme,
  type ColorSchemeMode,
} from './state/colorScheme'
import type {DashboardIssue, DashboardIssuesPayload, DashboardPayload, DashboardResourceRef} from './types'
import {
  apiURL,
  applyCollapsing,
  applyFilters,
  applyGatewayClassFilter,
  collapseGroupKey,
  groupNodeCollapseThreshold,
  resourceKey,
  visibleGraphSnapshot,
  type GraphOrientation,
} from './graph/graph'
import {loadStoredGraphOrientation, storeGraphOrientation} from './state/layout'
import {loadViewStateFromLocation, writeViewStateToURL} from './state/urlState'
import {FilterBar} from './components/filter-bar'
import {GraphCanvas} from './components/graph-canvas'
import {InspectorPanel} from './components/inspector'
import {IssuesBar} from './components/issues-panel'
import {TopBar} from './components/top-bar'
import {YamlPanel} from './components/yaml-panel'
import './App.css'

export function App() {
  const [initialViewState] = useState(() => loadViewStateFromLocation())

  const [payload, setPayload] = useState<DashboardPayload | null>(null)
  const [selectedKey, setSelectedKey] = useState(initialViewState.selectedKey)
  const [errorMessage, setErrorMessage] = useState('')
  const [issues, setIssues] = useState<DashboardIssue[]>([])

  // Color scheme: mode is the user's preference ('light' | 'dark' | 'system'),
  // persisted across sessions. systemColorScheme tracks the live OS/browser
  // prefers-color-scheme setting (only consulted when mode is 'system').
  // colorScheme below derives the concrete resolved value from both.
  const [colorSchemeMode, setColorSchemeMode] = useState<ColorSchemeMode>(() => loadStoredColorSchemeMode())
  const [systemColorScheme, setSystemColorScheme] = useState(() => getSystemColorScheme())
  const colorScheme = colorSchemeMode === 'system' ? systemColorScheme : colorSchemeMode

  // Graph layout orientation: 'TB' (top-to-bottom, default) or 'LR'
  // (left-to-right), persisted across sessions.
  const [orientation, setOrientation] = useState<GraphOrientation>(() => loadStoredGraphOrientation())
  // Generation counter to discard stale fetch responses. When multiple SSE
  // events fire in quick succession, earlier fetches can resolve after later
  // ones; without this guard the graph would be overwritten with stale data.
  const refreshGenerationRef = useRef(0)

  // Filter state
  const [hiddenKinds, setHiddenKinds] = useState<Set<string>>(initialViewState.hiddenKinds)
  const [namespaceFilter, setNamespaceFilter] = useState<Set<string>>(initialViewState.namespaceFilter)
  const [searchFilter, setSearchFilter] = useState(initialViewState.searchFilter)
  const [gatewayClassFilter, setGatewayClassFilter] = useState<Set<string>>(initialViewState.gatewayClassFilter)
  const [collapsedKinds, setCollapsedKinds] = useState<Set<string>>(new Set())
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set())

  // Derive the set of all kinds and namespaces from the full payload for the filter UI.
  const allKinds = useMemo(() => {
    if (!payload) return []
    const kinds = new Set<string>()
    for (const node of payload.nodes) {
      kinds.add(node.ref.kind)
    }
    return [...kinds].sort()
  }, [payload])

  const allNamespaces = useMemo(() => {
    if (!payload) return []
    const namespaces = new Set<string>()
    for (const node of payload.nodes) {
      if (node.ref.namespace) {
        namespaces.add(node.ref.namespace)
      }
    }
    return [...namespaces].sort()
  }, [payload])

  const allGatewayClasses = useMemo(() => {
    if (!payload) return []
    const gatewayClasses = new Set<string>()
    for (const node of payload.nodes) {
      if (node.ref.kind === 'GatewayClass') {
        gatewayClasses.add(node.ref.name)
      }
    }
    return [...gatewayClasses].sort()
  }, [payload])

  // Kinds with enough nodes to be collapsible.
  const collapsibleKinds = useMemo(() => {
    if (!payload) return new Set<string>()
    const counts = new Map<string, number>()
    for (const node of payload.nodes) {
      counts.set(node.ref.kind, (counts.get(node.ref.kind) ?? 0) + 1)
    }
    const result = new Set<string>()
    for (const [kind, count] of counts) {
      if (count >= groupNodeCollapseThreshold) result.add(kind)
    }
    return result
  }, [payload])

  // Apply filters and collapsing to produce the graph-ready snapshot.
  const graphPayload = useMemo(() => {
    if (!payload) return null
    const filtered = applyFilters(payload, hiddenKinds, namespaceFilter, searchFilter)
    const scoped = applyGatewayClassFilter(filtered, gatewayClassFilter)
    return applyCollapsing(scoped, collapsedKinds, expandedGroups)
  }, [payload, hiddenKinds, namespaceFilter, searchFilter, gatewayClassFilter, collapsedKinds, expandedGroups])

  const deferredSelectedKey = useDeferredValue(selectedKey)
  const selectedNode = deferredSelectedKey
    ? payload?.nodes.find((node) => resourceKey(node.ref) === deferredSelectedKey) ?? null
    : null

  const relatedEdges = payload?.edges.filter((edge) => {
    if (!selectedNode) {
      return false
    }

    const nodeKey = resourceKey(selectedNode.ref)

    return resourceKey(edge.from) === nodeKey || resourceKey(edge.to) === nodeKey
  }) ?? []

  useEffect(() => {
    applyColorScheme(colorScheme)
  }, [colorScheme])

  useEffect(() => {
    storeColorSchemeMode(colorSchemeMode)
  }, [colorSchemeMode])

  useEffect(() => {
    return watchSystemColorScheme((scheme) => {
      setSystemColorScheme(scheme)
    })
  }, [])

  useEffect(() => {
    writeViewStateToURL({hiddenKinds, namespaceFilter, searchFilter, gatewayClassFilter, selectedKey})
  }, [hiddenKinds, namespaceFilter, searchFilter, gatewayClassFilter, selectedKey])

  useEffect(() => {
    storeGraphOrientation(orientation)
  }, [orientation])

  const refreshSnapshot = useEffectEvent(async () => {
    const generation = ++refreshGenerationRef.current

    try {
      const [dataResponse, issuesResponse] = await Promise.all([
        fetch(apiURL('/api/data'), {cache: 'no-store'}),
        fetch(apiURL('/api/issues'), {cache: 'no-store'}),
      ])

      if (generation !== refreshGenerationRef.current) return

      if (!dataResponse.ok) {
        throw new Error(`snapshot request failed with ${dataResponse.status}`)
      }

      const rawPayload = (await dataResponse.json()) as DashboardPayload
      const nextPayload = visibleGraphSnapshot(rawPayload)

      const nextIssues = issuesResponse.ok
        ? ((await issuesResponse.json()) as DashboardIssuesPayload).issues
        : []

      // Auto-collapse kinds that exceed the threshold.
      const kindCounts = new Map<string, number>()
      for (const node of nextPayload.nodes) {
        kindCounts.set(node.ref.kind, (kindCounts.get(node.ref.kind) ?? 0) + 1)
      }
      const autoCollapsed = new Set<string>()
      for (const [kind, count] of kindCounts) {
        if (count >= groupNodeCollapseThreshold) {
          autoCollapsed.add(kind)
        }
      }

      startTransition(() => {
        setPayload(nextPayload)
        setIssues(nextIssues)
        setCollapsedKinds((prev) => {
          // Merge: keep user's existing manual choices, add new auto-collapsed kinds.
          const merged = new Set(prev)
          for (const kind of autoCollapsed) {
            merged.add(kind)
          }
          return merged
        })
        // Reset per-namespace expansions on data refresh so newly auto-collapsed
        // kinds don't have stale expansion overrides.
        setExpandedGroups(new Set())
        setErrorMessage('')
      })
    } catch (error) {
      // Ignore errors from stale requests.
      if (generation !== refreshGenerationRef.current) return

      const message = error instanceof Error ? error.message : String(error)

      startTransition(() => {
        setErrorMessage(message)
      })
    }
  })

  const [, setSSEConnected] = useState(false)

  useEffect(() => {
    void refreshSnapshot()

    const eventSource = new EventSource(apiURL('/events'))

    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    eventSource.addEventListener('changed', () => {
      if (debounceTimer !== null) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => {
        debounceTimer = null
        void refreshSnapshot()
      }, 250)
    })

    eventSource.onopen = () => {
      setSSEConnected(true)
    }

    eventSource.onerror = () => {
      setSSEConnected(false)
    }

    return () => {
      if (debounceTimer !== null) clearTimeout(debounceTimer)
      eventSource.close()
    }
  }, [])

  const toggleKind = useCallback((kind: string) => {
    setHiddenKinds((prev) => {
      const next = new Set(prev)
      if (next.has(kind)) {
        next.delete(kind)
      } else {
        next.add(kind)
      }
      return next
    })
  }, [])

  const hideAllKinds = useCallback(() => {
    setHiddenKinds(new Set(allKinds))
  }, [allKinds])

  const showAllKinds = useCallback(() => {
    setHiddenKinds(new Set())
  }, [])

  const toggleNamespaceFilter = useCallback((namespace: string) => {
    setNamespaceFilter((prev) => {
      const next = new Set(prev)
      if (next.has(namespace)) {
        next.delete(namespace)
      } else {
        next.add(namespace)
      }
      return next
    })
  }, [])

  const toggleGatewayClassFilter = useCallback((gatewayClass: string) => {
    setGatewayClassFilter((prev) => {
      const next = new Set(prev)
      if (next.has(gatewayClass)) {
        next.delete(gatewayClass)
      } else {
        next.add(gatewayClass)
      }
      return next
    })
  }, [])

  const collapseAllOfKind = useCallback((kind: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev)
      for (const key of prev) {
        if (key.startsWith(`${kind}|`)) next.delete(key)
      }
      return next.size === prev.size ? prev : next
    })
  }, [])

  const toggleCollapsedKind = useCallback((kind: string) => {
    // If the kind is already globally collapsed but has per-namespace
    // expansions, the first click just re-collapses those expansions.
    // A second click will then toggle the global collapse off.
    const hasExpandedOverrides = [...expandedGroups].some((key) => key.startsWith(`${kind}|`))
    if (collapsedKinds.has(kind) && hasExpandedOverrides) {
      collapseAllOfKind(kind)
      return
    }

    setCollapsedKinds((prev) => {
      const next = new Set(prev)
      if (next.has(kind)) {
        next.delete(kind)
      } else {
        next.add(kind)
      }
      return next
    })
    collapseAllOfKind(kind)
  }, [expandedGroups, collapsedKinds, collapseAllOfKind])

  const expandGroup = useCallback((groupKey: string) => {
    setExpandedGroups((prev) => new Set(prev).add(groupKey))
  }, [])

  const recollapseGroup = useCallback((kind: string, namespace: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev)
      next.delete(collapseGroupKey(kind, namespace))
      return next
    })
  }, [])

  const handleIssueSelect = useCallback((ref: DashboardResourceRef) => {
    startTransition(() => {
      setSelectedKey(resourceKey(ref))
    })
  }, [])

  return (
    <main className="app-shell">
      <TopBar payload={payload} colorScheme={colorScheme} onColorSchemeModeChange={setColorSchemeMode} />
      <IssuesBar issues={issues} onSelectResource={handleIssueSelect} />
      <FilterBar
        kinds={allKinds}
        namespaces={allNamespaces}
        gatewayClasses={allGatewayClasses}
        collapsibleKinds={collapsibleKinds}
        hiddenKinds={hiddenKinds}
        namespaceFilter={namespaceFilter}
        gatewayClassFilter={gatewayClassFilter}
        searchFilter={searchFilter}
        collapsedKinds={collapsedKinds}
        expandedGroups={expandedGroups}
        onToggleKind={toggleKind}
        onHideAllKinds={hideAllKinds}
        onShowAllKinds={showAllKinds}
        onToggleCollapsedKind={toggleCollapsedKind}
        onRecollapseGroup={recollapseGroup}
        onToggleNamespace={toggleNamespaceFilter}
        onToggleGatewayClass={toggleGatewayClassFilter}
        onSearchChange={setSearchFilter}
      />

      <section className="workspace-grid">
        <section className="canvas-panel">
          <div className="panel-header">
            <div>
              <p className="panel-kicker">Topology</p>
              <h2>Resource Graph</h2>
            </div>
          </div>

          <GraphCanvas
            graphPayload={graphPayload}
            selectedKey={selectedKey}
            colorScheme={colorScheme}
            orientation={orientation}
            onOrientationChange={setOrientation}
            onSelectedKeyChange={setSelectedKey}
            onExpandGroup={expandGroup}
            onError={setErrorMessage}
          />

          <YamlPanel selectedNode={selectedNode} hasData={payload !== null} />

          {errorMessage ? <p className="banner banner-error">{errorMessage}</p> : null}
        </section>

        <InspectorPanel selectedNode={selectedNode} relatedEdges={relatedEdges} hasData={payload !== null} />
      </section>
    </main>
  )
}
