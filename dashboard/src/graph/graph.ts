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

import {MarkerType, type Edge, type Node} from '@xyflow/react'

import type {ColorScheme} from '../state/colorScheme'
import type {
  DashboardEdge,
  DashboardNode,
  DashboardPayload,
  DashboardResourceRef,
} from '../types'
import {dimmedRelationshipMarkerColor, highlightRelationshipStroke, nodeColor, relationshipStyle} from './theme'

export const graphNodeWidth = 232
export const graphNodeHeight = 122
export const groupNodeCollapseThreshold = 8
export const referenceGrantSummaryAttribute = 'ReferenceGrant Summary'
export const serviceReadyEndpointsAttribute = 'readyEndpoints'
export const serviceTotalEndpointsAttribute = 'totalEndpoints'

const selectionRingColor = 'rgba(37, 99, 235, 0.9)'
const selectionGlowColor = 'rgba(37, 99, 235, 0.55)'

const errorGlowColors = {
  light: {
    border: 'rgba(171, 32, 21, 1)',
    borderDim: 'rgba(171, 32, 21, 0.72)',
    ringSelected: 'rgba(193, 49, 38, 0.2)',
    ringUnselected: 'rgba(193, 49, 38, 0.16)',
  },
  dark: {
    border: 'rgba(255, 120, 105, 1)',
    borderDim: 'rgba(255, 120, 105, 0.75)',
    ringSelected: 'rgba(255, 120, 105, 0.28)',
    ringUnselected: 'rgba(255, 120, 105, 0.22)',
  },
} satisfies Record<ColorScheme, {border: string; borderDim: string; ringSelected: string; ringUnselected: string}>

const shadowColors = {
  light: {ambient: 'rgba(31, 43, 39, 0.1)', elevated: 'rgba(31, 43, 39, 0.18)'},
  dark: {ambient: 'rgba(0, 0, 0, 0.45)', elevated: 'rgba(0, 0, 0, 0.6)'},
} satisfies Record<ColorScheme, {ambient: string; elevated: string}>

const groupNodePrefix = '__group__'
const namespaceGroupPrefix = '__ns__'

export function groupNodeKey(kind: string, namespace?: string) {
  if (namespace) {
    return `${groupNodePrefix}${kind}__${namespace}`
  }
  return `${groupNodePrefix}${kind}`
}

export function namespaceGroupNodeId(namespace: string) {
  return `${namespaceGroupPrefix}${namespace}`
}

export function isNamespaceGroupNodeId(id: string) {
  return id.startsWith(namespaceGroupPrefix)
}

export function isGroupNodeKey(key: string) {
  return key.startsWith(groupNodePrefix)
}

export function resourceKey(ref: DashboardResourceRef) {
  return [ref.group, ref.kind, ref.namespace, ref.name].join('|')
}

export function edgeKey(edge: DashboardEdge) {
  return `${resourceKey(edge.from)}->${resourceKey(edge.to)}:${edge.type}:${edge.detail}`
}

export function formatResource(ref: DashboardResourceRef) {
  return ref.namespace ? `${ref.namespace}/${ref.name}` : ref.name
}

// errorConditionTypes are the condition types where False indicates an error
// warranting an error badge on the node.
const errorConditionTypes = new Set(['Accepted', 'Programmed', 'ResolvedRefs'])

function bareConditionType(conditionType: string) {
  // Condition types may be prefixed (e.g. "listener/http/Accepted"), so extract the suffix.
  if (!conditionType.includes('/')) return conditionType

  const segments = conditionType.split('/')
  return segments[segments.length - 1]
}

function isNegativeCondition(condition: {type: string; status: string}) {
  const bareType = bareConditionType(condition.type)
  return errorConditionTypes.has(bareType) && condition.status.toLowerCase() === 'false'
}

function isErrorDiagnostic(diagnostic: {severity: string}) {
  return diagnostic.severity.toLowerCase() === 'error'
}

export function nodeHasNegativeCondition(node: DashboardNode) {
  return (node.conditions ?? []).some(isNegativeCondition) || (node.diagnostics ?? []).some(isErrorDiagnostic)
}

export function matchesSearch(ref: DashboardResourceRef, searchFilter: string): boolean {
  const trimmed = searchFilter.trim()
  if (!trimmed) return true

  const slashIndex = trimmed.indexOf('/')
  if (slashIndex !== -1) {
    const namespaceTerm = trimmed.slice(0, slashIndex).trim().toLowerCase()
    const nameTerm = trimmed.slice(slashIndex + 1).trim().toLowerCase()
    const namespaceMatches = namespaceTerm === '' || (ref.namespace ?? '').toLowerCase().includes(namespaceTerm)
    const nameMatches = nameTerm === '' || ref.name.toLowerCase().includes(nameTerm)
    return namespaceMatches && nameMatches
  }

  const term = trimmed.toLowerCase()
  return ref.name.toLowerCase().includes(term) || (ref.namespace ?? '').toLowerCase().includes(term)
}

export function applyFilters(
  snapshot: DashboardPayload,
  hiddenKinds: Set<string>,
  namespaceFilter: Set<string>,
  searchFilter: string,
): DashboardPayload {
  const nodes = snapshot.nodes.filter((node) => {
    if (hiddenKinds.has(node.ref.kind)) return false
    if (namespaceFilter.size > 0 && !namespaceFilter.has(node.ref.namespace ?? '')) return false
    if (!matchesSearch(node.ref, searchFilter)) return false
    return true
  })

  const nodeKeys = new Set(nodes.map((n) => resourceKey(n.ref)))
  const edges = snapshot.edges.filter(
    (e) => nodeKeys.has(resourceKey(e.from)) && nodeKeys.has(resourceKey(e.to)),
  )
  const annotations = (snapshot.annotations ?? []).filter((a) =>
    nodeKeys.has(resourceKey(a.ref)),
  )

  return {...snapshot, nodes, edges, annotations}
}

export function applyGatewayClassFilter(
  snapshot: DashboardPayload,
  gatewayClassFilter: Set<string>,
): DashboardPayload {
  if (gatewayClassFilter.size === 0) return snapshot

  const startNodes = snapshot.nodes.filter(
    (node) => node.ref.kind === 'GatewayClass' && gatewayClassFilter.has(node.ref.name),
  )
  if (startNodes.length === 0) {
    return {...snapshot, nodes: [], edges: [], annotations: []}
  }

  const adjacency = new Map<string, string[]>()
  for (const edge of snapshot.edges) {
    const fromKey = resourceKey(edge.from)
    const toKey = resourceKey(edge.to)
    ;(adjacency.get(fromKey) ?? adjacency.set(fromKey, []).get(fromKey)!).push(toKey)
    ;(adjacency.get(toKey) ?? adjacency.set(toKey, []).get(toKey)!).push(fromKey)
  }

  const reachable = new Set<string>()
  const queue: string[] = []
  for (const startNode of startNodes) {
    const startKey = resourceKey(startNode.ref)
    if (reachable.has(startKey)) continue
    reachable.add(startKey)
    queue.push(startKey)
  }
  while (queue.length > 0) {
    const current = queue.shift()!
    for (const neighbor of adjacency.get(current) ?? []) {
      if (reachable.has(neighbor)) continue
      reachable.add(neighbor)
      queue.push(neighbor)
    }
  }

  const nodes = snapshot.nodes.filter((node) => reachable.has(resourceKey(node.ref)))
  const edges = snapshot.edges.filter(
    (edge) => reachable.has(resourceKey(edge.from)) && reachable.has(resourceKey(edge.to)),
  )
  const annotations = (snapshot.annotations ?? []).filter((a) => reachable.has(resourceKey(a.ref)))

  return {...snapshot, nodes, edges, annotations}
}

export function collapseGroupKey(kind: string, namespace: string) {
  return `${kind}|${namespace}`
}

export function applyCollapsing(
  snapshot: DashboardPayload,
  collapsedKinds: Set<string>,
  expandedGroups: Set<string> = new Set(),
): DashboardPayload {
  if (collapsedKinds.size === 0) return snapshot

  // Collect collapsed groups keyed by kind+namespace.
  // A node is collapsed if its kind is in collapsedKinds AND its
  // kind|namespace pair is NOT in expandedGroups.
  const groupedNodes = new Map<string, DashboardNode[]>()
  const keptNodes: DashboardNode[] = []

  for (const node of snapshot.nodes) {
    const ns = node.ref.namespace ?? ''
    if (collapsedKinds.has(node.ref.kind) && !expandedGroups.has(collapseGroupKey(node.ref.kind, ns))) {
      const mapKey = `${node.ref.kind}|${ns}`
      const list = groupedNodes.get(mapKey) ?? []
      list.push(node)
      groupedNodes.set(mapKey, list)
    } else {
      keptNodes.push(node)
    }
  }

  // Create synthetic group nodes for each collapsed kind+namespace pair.
  for (const [, nodes] of groupedNodes) {
    const kind = nodes[0].ref.kind
    const ns = nodes[0].ref.namespace ?? ''
    keptNodes.push({
      ref: {group: nodes[0].ref.group, kind, namespace: ns || undefined, name: groupNodeKey(kind, ns || undefined)},
      attributes: {'__count': String(nodes.length)},
      conditions: [],
    })
  }

  // For collapsed kinds, redirect edges to/from any member to the group node.
  const collapsedNodeKeys = new Map<string, string>()
  for (const [, nodes] of groupedNodes) {
    const kind = nodes[0].ref.kind
    const ns = nodes[0].ref.namespace ?? ''
    const gKey = resourceKey({group: nodes[0].ref.group, kind, namespace: ns || undefined, name: groupNodeKey(kind, ns || undefined)})
    for (const node of nodes) {
      collapsedNodeKeys.set(resourceKey(node.ref), gKey)
    }
  }

  const seenEdges = new Set<string>()
  const edges: DashboardEdge[] = []
  for (const edge of snapshot.edges) {
    const fromKey = collapsedNodeKeys.get(resourceKey(edge.from))
    const toKey = collapsedNodeKeys.get(resourceKey(edge.to))

    const mappedEdge: DashboardEdge = {
      ...edge,
      from: fromKey ? refFromKey(fromKey) : edge.from,
      to: toKey ? refFromKey(toKey) : edge.to,
    }

    // Deduplicate edges between the same group endpoints.
    const dedupeKey = `${resourceKey(mappedEdge.from)}→${resourceKey(mappedEdge.to)}:${mappedEdge.detail}`
    if (seenEdges.has(dedupeKey)) continue
    seenEdges.add(dedupeKey)

    edges.push(mappedEdge)
  }

  const nodeKeys = new Set(keptNodes.map((n) => resourceKey(n.ref)))
  const validEdges = edges.filter(
    (e) => nodeKeys.has(resourceKey(e.from)) && nodeKeys.has(resourceKey(e.to)),
  )

  return {...snapshot, nodes: keptNodes, edges: validEdges, annotations: []}
}

function refFromKey(key: string): DashboardResourceRef {
  const [group, kind, namespace, name] = key.split('|')
  return {group, kind, namespace: namespace || undefined, name}
}

// GraphOrientation selects the layout direction: 'TB' (top-to-bottom, the
// default) reads request flow downward; 'LR' reads it left-to-right.
export type GraphOrientation = 'TB' | 'LR'

export const defaultGraphOrientation: GraphOrientation = 'TB'

export type GroupNodeData = {
  kind: string
  namespace?: string
  count: number
}

export type NamespaceGroupNodeData = {
  namespace: string
}

// NodePositions maps resource keys to the absolute top-left corner of each laid-out node.
export type NodePositions = Map<string, {x: number; y: number}>

const maxNodeBorderWidth = 2.6

// buildFlowElements turns laid-out resources into styled React Flow nodes and edges.
export function buildFlowElements(
  snapshot: DashboardPayload,
  positions: NodePositions,
  selectedResourceKey: string,
  colorScheme: ColorScheme,
) {
  const edgeStyle = relationshipStyle(colorScheme)
  const edges = snapshot.edges.map(
    (edge, index) =>
      ({
        animated: edgeStyle.animated,
        id: `${edgeKey(edge)}:${index}`,
        markerEnd: {type: MarkerType.ArrowClosed, width: 18, height: 18},
        source: resourceKey(edge.from),
        style: edgeStyle.lineStyle,
        target: resourceKey(edge.to),
      }) satisfies Edge,
  )

  const errorGlow = errorGlowColors[colorScheme]
  const shadow = shadowColors[colorScheme]

  const resourceNodes = snapshot.nodes.map((node) => {
    const key = resourceKey(node.ref)
    const position = positions.get(key)!
    const tone = nodeColor(node.ref.kind, colorScheme)
    const isSelected = key === selectedResourceKey
    const isGroup = isGroupNodeKey(node.ref.name)

    if (isGroup) {
      // Count how many original nodes this group represents.
      // The count is encoded into the node name via the collapsing pass.
      const groupCount = Number(node.attributes?.['__count'] ?? 0)
      return {
        data: {
          kind: node.ref.kind,
          namespace: node.ref.namespace,
          count: groupCount,
        } satisfies GroupNodeData,
        draggable: false,
        id: key,
        position: {...position},
        selectable: true,
        style: {
          background: tone.fill,
          border: `2px dashed ${tone.selectedStroke}`,
          borderRadius: 22,
          boxShadow: `0 12px 30px ${shadow.ambient}`,
          padding: 0,
          width: graphNodeWidth,
        },
        type: 'group',
      } satisfies Node
    }

    const hasNegativeCondition = nodeHasNegativeCondition(node)
    const borderColor = hasNegativeCondition
      ? isSelected
        ? errorGlow.border
        : errorGlow.borderDim
      : isSelected
        ? tone.selectedStroke
        : tone.stroke
    const borderWidth = hasNegativeCondition || isSelected ? maxNodeBorderWidth : 1
    const selectionRing = isSelected
      ? `0 0 0 4px ${selectionRingColor}, 0 0 24px 2px ${selectionGlowColor}`
      : ''
    const conditionGlow = hasNegativeCondition
      ? isSelected
        ? `0 0 0 4px ${errorGlow.ringSelected}, 0 22px 60px ${shadow.elevated}`
        : `0 0 0 3px ${errorGlow.ringUnselected}, 0 12px 30px ${shadow.ambient}`
      : isSelected
        ? `0 22px 60px ${shadow.elevated}`
        : `0 12px 30px ${shadow.ambient}`
    const boxShadow = selectionRing ? `${selectionRing}, ${conditionGlow}` : conditionGlow

    return {
      data: {
        displayName: formatResource(node.ref),
        detailText: referenceGrantNodeSummary(node),
        hasNegativeCondition,
        kind: node.ref.kind,
        readinessBadge: serviceReadinessBadge(node),
      },
      draggable: false,
      id: key,
      position: {...position},
      selectable: true,
      style: {
        background: isSelected ? tone.selectedFill : tone.fill,
        border: `${borderWidth}px solid ${borderColor}`,
        borderRadius: 22,
        boxShadow,
        // Keeps the measured node size stable when selection/errors thicken the border.
        padding: maxNodeBorderWidth - borderWidth,
        width: graphNodeWidth,
      },
      type: 'resource',
    } satisfies Node
  })

  return {edges, nodes: resourceNodes}
}

export function applyEdgeHover(edges: Edge[], hoveredKey: string, colorScheme: ColorScheme = 'light'): Edge[] {
  if (!hoveredKey) return edges

  const highlightStroke = highlightRelationshipStroke(colorScheme)
  const dimmedMarkerColor = dimmedRelationshipMarkerColor(colorScheme)

  return edges.map((edge) => {
    const isHighlighted = edge.id === hoveredKey || edge.source === hoveredKey || edge.target === hoveredKey

    const baseLineStyle = edge.style ?? {}
    const style = isHighlighted
      ? {
          ...baseLineStyle,
          stroke: highlightStroke,
          strokeWidth: (typeof baseLineStyle.strokeWidth === 'number' ? baseLineStyle.strokeWidth : 1.8) + 0.8,
        }
      : {...baseLineStyle, opacity: 0.35}

    const markerEnd =
      typeof edge.markerEnd === 'object' && edge.markerEnd
        ? {...edge.markerEnd, color: isHighlighted ? highlightStroke : dimmedMarkerColor}
        : edge.markerEnd

    return {
      ...edge,
      markerEnd,
      style,
      zIndex: isHighlighted ? 1 : undefined,
    } satisfies Edge
  })
}

// Padding inside namespace group boxes around child nodes.
export const namespacePadding = {top: 40, right: 24, bottom: 24, left: 24}

export interface GroupRect {
  ns: string
  x: number
  y: number
  width: number
  height: number
  children: Node[]
}

// nestInNamespaceGroups creates a container node per rect and re-parents its
// children (given in absolute positions) relative to that container.
export function nestInNamespaceGroups(groupRects: GroupRect[], ungrouped: Node[]): Node[] {
  const parentNodes: Node[] = []

  for (const rect of groupRects) {
    const parentId = namespaceGroupNodeId(rect.ns)

    parentNodes.push({
      data: {namespace: rect.ns} satisfies NamespaceGroupNodeData,
      draggable: false,
      focusable: false,
      id: parentId,
      position: {x: rect.x, y: rect.y},
      selectable: false,
      style: {
        height: rect.height,
        width: rect.width,
      },
      type: 'namespaceGroup',
    } satisfies Node)

    // Convert children to relative positions within the parent.
    for (const child of rect.children) {
      child.parentId = parentId
      child.position = {
        x: child.position.x - rect.x,
        y: child.position.y - rect.y,
      }
    }
  }

  // React Flow requires parents before children in the array.
  const childNodes = groupRects.flatMap((rect) => rect.children)

  return [...parentNodes, ...ungrouped, ...childNodes]
}

export function visibleGraphSnapshot(snapshot: DashboardPayload): DashboardPayload {
  const referenceGrantFromNamespaces = new Map<string, Set<string>>()
  const referenceGrantTargets = new Map<string, Set<string>>()

  snapshot.edges.forEach((edge) => {
    if (edge.detail === 'referenceGrantFrom' && edge.to.kind === 'ReferenceGrant') {
      const fromNamespace = edge.from.namespace || 'all namespaces'
      addToSetMap(referenceGrantFromNamespaces, resourceKey(edge.to), fromNamespace)
    }

    if (edge.detail === 'referenceGrantTo' && edge.from.kind === 'ReferenceGrant') {
      addToSetMap(referenceGrantTargets, resourceKey(edge.from), formatResource(edge.to))
    }
  })

  const nodes = snapshot.nodes
    .filter((node) => !isSyntheticWildcardRoute(node.ref))
    .map((node) => {
      if (node.ref.kind !== 'ReferenceGrant') {
        return node
      }

      const nodeKey = resourceKey(node.ref)
      const fromNamespaces = Array.from(referenceGrantFromNamespaces.get(nodeKey) ?? [])
      const targets = Array.from(referenceGrantTargets.get(nodeKey) ?? [])
      const summary = describeReferenceGrant(fromNamespaces, targets)
      if (!summary) {
        return node
      }

      return {
        ...node,
        attributes: {
          ...node.attributes,
          [referenceGrantSummaryAttribute]: summary,
        },
      }
    })

  const nodeKeys = new Set(nodes.map((node) => resourceKey(node.ref)))
  const edges = snapshot.edges.filter((edge) => {
    if (isSyntheticWildcardRoute(edge.from) || isSyntheticWildcardRoute(edge.to)) {
      return false
    }

    return nodeKeys.has(resourceKey(edge.from)) && nodeKeys.has(resourceKey(edge.to))
  })
  const annotations = (snapshot.annotations ?? []).filter((annotation) => {
    return nodeKeys.has(resourceKey(annotation.ref))
  })

  return {
    ...snapshot,
    annotations,
    edges,
    nodes,
  }
}

export function resolveSelectedKey(snapshot: DashboardPayload, currentSelectedKey: string) {
  if (!currentSelectedKey) {
    return ''
  }

  if (snapshot.nodes.some((node) => resourceKey(node.ref) === currentSelectedKey)) {
    return currentSelectedKey
  }

  return ''
}

// layoutEdgeEndpoints reverses "upward" references so layout ranks follow request flow.
export function layoutEdgeEndpoints(edge: DashboardEdge) {
  if (shouldReverseForLayout(edge)) {
    return {
      source: resourceKey(edge.to),
      target: resourceKey(edge.from),
    }
  }

  return {
    source: resourceKey(edge.from),
    target: resourceKey(edge.to),
  }
}

function shouldReverseForLayout(edge: DashboardEdge) {
  return edge.detail === 'gatewayClass' || edge.detail === 'parentRef'
}

function isSyntheticWildcardRoute(ref: DashboardResourceRef) {
  return ref.name === '*' && ref.kind.endsWith('Route')
}

function referenceGrantNodeSummary(node: DashboardNode) {
  if (node.ref.kind !== 'ReferenceGrant') {
    return undefined
  }

  return node.attributes?.[referenceGrantSummaryAttribute]
}

function serviceReadinessBadge(node: DashboardNode) {
  if (node.ref.kind !== 'Service') {
    return undefined
  }

  const ready = node.attributes?.[serviceReadyEndpointsAttribute]
  const total = node.attributes?.[serviceTotalEndpointsAttribute]
  if (ready === undefined || total === undefined) {
    return undefined
  }

  return `${ready}/${total} ready`
}

function addToSetMap(collection: Map<string, Set<string>>, key: string, value: string) {
  const existingValues = collection.get(key)
  if (existingValues) {
    existingValues.add(value)
    return
  }

  collection.set(key, new Set([value]))
}

function describeReferenceGrant(fromNamespaces: string[], targets: string[]) {
  if (!fromNamespaces.length || !targets.length) {
    return ''
  }

  const namespacedFrom = fromNamespaces.map((namespace) => {
    if (namespace === 'all namespaces') {
      return namespace
    }

    return `${namespace} namespace`
  })
  const fromLabel =
    namespacedFrom.length === 1
      ? `HTTPRoutes in ${namespacedFrom[0]}`
      : `HTTPRoutes in ${namespacedFrom.join(', ')}`
  const targetLabel = targets.length === 1 ? targets[0] : targets.join(', ')

  return `${fromLabel} can reference ${targetLabel}`
}

export function buildSelectedResourceYAML(node: DashboardNode) {
  return node.manifest || '# Manifest unavailable for this resource'
}

export function apiURL(pathname: string) {
  const apiBaseURL = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? ''
  if (apiBaseURL) {
    return `${apiBaseURL}${pathname}`
  }

  return pathname.replace(/^\/+/, '')
}
