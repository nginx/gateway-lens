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

import {describe, expect, it, vi} from 'vitest'

import type {Node} from '@xyflow/react'
import type {ColorScheme} from '../state/colorScheme'
import type {DashboardEdge, DashboardNode, DashboardPayload, DashboardResourceRef} from '../types'

import {
  apiURL,
  applyCollapsing,
  applyEdgeHover,
  applyFilters,
  applyGatewayClassFilter,
  buildFlowElements,
  buildSelectedResourceYAML,
  collapseGroupKey,
  edgeKey,
  formatResource,
  groupNodeCollapseThreshold,
  groupNodeKey,
  isGroupNodeKey,
  isNamespaceGroupNodeId,
  matchesSearch,
  namespaceGroupNodeId,
  nestInNamespaceGroups,
  nodeHasNegativeCondition,
  resolveSelectedKey,
  resourceKey,
  visibleGraphSnapshot,
  type GroupRect,
  type NodePositions,
} from './graph'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRef(
  kind: string,
  name: string,
  namespace?: string,
  group = 'gateway.networking.k8s.io',
): DashboardResourceRef {
  return {group, kind, namespace, name}
}

function makeNode(kind: string, name: string, namespace?: string, group?: string): DashboardNode {
  return {ref: makeRef(kind, name, namespace, group), attributes: {}}
}

function makeEdge(
  fromKind: string,
  fromName: string,
  toKind: string,
  toName: string,
  detail: string,
  namespace?: string,
): DashboardEdge {
  return {
    from: makeRef(fromKind, fromName, namespace),
    to: makeRef(toKind, toName, namespace),
    type: 'relationship',
    detail,
  }
}

function makePayload(
  nodes: DashboardNode[],
  edges: DashboardEdge[] = [],
  annotations: DashboardPayload['annotations'] = [],
): DashboardPayload {
  return {generatedAt: new Date().toISOString(), nodes, edges, annotations}
}

// ---------------------------------------------------------------------------
// resourceKey / edgeKey / formatResource
// ---------------------------------------------------------------------------

describe('resourceKey', () => {
  it('joins all ref parts with pipe', () => {
    expect(resourceKey(makeRef('Gateway', 'gw-1', 'default'))).toBe(
      'gateway.networking.k8s.io|Gateway|default|gw-1',
    )
  })

  it('handles missing namespace', () => {
    expect(resourceKey(makeRef('GatewayClass', 'gc-1'))).toBe(
      'gateway.networking.k8s.io|GatewayClass||gc-1',
    )
  })
})

describe('edgeKey', () => {
  it('combines from→to with type and detail', () => {
    const edge = makeEdge('Gateway', 'gw-1', 'HTTPRoute', 'route-1', 'listener')
    const key = edgeKey(edge)
    expect(key).toContain('->')
    expect(key).toContain('listener')
    expect(key).toContain('relationship')
  })
})

describe('formatResource', () => {
  it('includes namespace when present', () => {
    expect(formatResource(makeRef('Gateway', 'gw-1', 'default'))).toBe('default/gw-1')
  })

  it('omits namespace when absent', () => {
    expect(formatResource(makeRef('GatewayClass', 'gc-1'))).toBe('gc-1')
  })
})

// ---------------------------------------------------------------------------
// groupNodeKey / isGroupNodeKey
// ---------------------------------------------------------------------------

describe('groupNodeKey', () => {
  it('prefixes kind with group marker', () => {
    const key = groupNodeKey('HTTPRoute')
    expect(key).toContain('HTTPRoute')
    expect(isGroupNodeKey(key)).toBe(true)
  })

  it('encodes namespace when provided', () => {
    const key = groupNodeKey('Service', 'team-alpha')
    expect(key).toContain('Service')
    expect(key).toContain('team-alpha')
    expect(isGroupNodeKey(key)).toBe(true)
  })

  it('produces distinct keys for different namespaces', () => {
    expect(groupNodeKey('Service', 'ns-a')).not.toBe(groupNodeKey('Service', 'ns-b'))
  })
})

describe('isGroupNodeKey', () => {
  it('returns false for regular names', () => {
    expect(isGroupNodeKey('my-route')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// nodeHasNegativeCondition
// ---------------------------------------------------------------------------

describe('nodeHasNegativeCondition', () => {
  it('returns false for node with no conditions', () => {
    expect(nodeHasNegativeCondition(makeNode('Gateway', 'gw-1'))).toBe(false)
  })

  it('returns false when conditions are all True', () => {
    const node: DashboardNode = {
      ...makeNode('Gateway', 'gw-1'),
      conditions: [
        {type: 'Accepted', status: 'True'},
        {type: 'Programmed', status: 'True'},
      ],
    }
    expect(nodeHasNegativeCondition(node)).toBe(false)
  })

  it('returns true when Accepted is False', () => {
    const node: DashboardNode = {
      ...makeNode('Gateway', 'gw-1'),
      conditions: [{type: 'Accepted', status: 'False'}],
    }
    expect(nodeHasNegativeCondition(node)).toBe(true)
  })

  it('returns true when Programmed is False', () => {
    const node: DashboardNode = {
      ...makeNode('Gateway', 'gw-1'),
      conditions: [{type: 'Programmed', status: 'False'}],
    }
    expect(nodeHasNegativeCondition(node)).toBe(true)
  })

  it('returns true when ResolvedRefs is False', () => {
    const node: DashboardNode = {
      ...makeNode('HTTPRoute', 'route-1'),
      conditions: [{type: 'ResolvedRefs', status: 'False'}],
    }
    expect(nodeHasNegativeCondition(node)).toBe(true)
  })

  it('handles prefixed condition types (e.g. listener/http/Accepted)', () => {
    const node: DashboardNode = {
      ...makeNode('Gateway', 'gw-1'),
      conditions: [{type: 'listener/http/Accepted', status: 'False'}],
    }
    expect(nodeHasNegativeCondition(node)).toBe(true)
  })

  it('ignores non-error condition types', () => {
    const node: DashboardNode = {
      ...makeNode('Gateway', 'gw-1'),
      conditions: [{type: 'CustomCondition', status: 'False'}],
    }
    expect(nodeHasNegativeCondition(node)).toBe(false)
  })

  it('is case-insensitive on status', () => {
    const node: DashboardNode = {
      ...makeNode('Gateway', 'gw-1'),
      conditions: [{type: 'Accepted', status: 'false'}],
    }
    expect(nodeHasNegativeCondition(node)).toBe(true)
  })

  it('returns true when an Error-severity diagnostic is present', () => {
    const node: DashboardNode = {
      ...makeNode('Service', 'svc-1'),
      diagnostics: [{severity: 'Error', reason: 'NoReadyEndpoints', message: 'The Service has no ready endpoints.'}],
    }
    expect(nodeHasNegativeCondition(node)).toBe(true)
  })

  it('returns false when only Info-severity diagnostics are present', () => {
    const node: DashboardNode = {
      ...makeNode('Service', 'svc-1'),
      diagnostics: [{severity: 'Info', reason: 'SomeInfo', message: 'Just some info.'}],
    }
    expect(nodeHasNegativeCondition(node)).toBe(false)
  })

  it('returns false when node has no diagnostics', () => {
    const node: DashboardNode = {
      ...makeNode('Service', 'svc-1'),
      diagnostics: [],
    }
    expect(nodeHasNegativeCondition(node)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// matchesSearch
// ---------------------------------------------------------------------------

describe('matchesSearch', () => {
  const ref = makeRef('HTTPRoute', 'route-1', 'ns-a')

  it('returns true for an empty search', () => {
    expect(matchesSearch(ref, '')).toBe(true)
    expect(matchesSearch(ref, '   ')).toBe(true)
  })

  it('matches by name (case-insensitive) when there is no slash', () => {
    expect(matchesSearch(ref, 'ROUTE-1')).toBe(true)
    expect(matchesSearch(ref, 'nope')).toBe(false)
  })

  it('matches by namespace (case-insensitive) when there is no slash', () => {
    expect(matchesSearch(ref, 'ns-a')).toBe(true)
    expect(matchesSearch(ref, 'NS-A')).toBe(true)
  })

  it('does not match kind when there is no slash', () => {
    expect(matchesSearch(ref, 'httproute')).toBe(false)
  })

  it('supports "namespace/name" syntax requiring both to match', () => {
    expect(matchesSearch(ref, 'ns-a/route-1')).toBe(true)
    expect(matchesSearch(ref, 'ns-a/nope')).toBe(false)
    expect(matchesSearch(ref, 'wrong-ns/route-1')).toBe(false)
  })

  it('allows leaving one side of the slash blank', () => {
    // "namespace/" matches any name in that namespace.
    expect(matchesSearch(ref, 'ns-a/')).toBe(true)
    expect(matchesSearch(ref, 'wrong-ns/')).toBe(false)
    // "/name" matches that name regardless of namespace.
    expect(matchesSearch(ref, '/route-1')).toBe(true)
    expect(matchesSearch(ref, '/nope')).toBe(false)
  })

  it('trims whitespace around each side of the slash', () => {
    expect(matchesSearch(ref, ' ns-a / route-1 ')).toBe(true)
  })

  it('handles a resource with no namespace', () => {
    const clusterScoped = makeRef('GatewayClass', 'gc-1', undefined)
    expect(matchesSearch(clusterScoped, 'gc-1')).toBe(true)
    expect(matchesSearch(clusterScoped, '/gc-1')).toBe(true)
    expect(matchesSearch(clusterScoped, 'default/gc-1')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// applyFilters
// ---------------------------------------------------------------------------

describe('applyFilters', () => {
  const snapshot = makePayload(
    [
      makeNode('GatewayClass', 'gc-1'),
      makeNode('Gateway', 'gw-1', 'ns-a'),
      makeNode('Gateway', 'gw-2', 'ns-b'),
      makeNode('HTTPRoute', 'route-1', 'ns-a'),
    ],
    [
      makeEdge('Gateway', 'gw-1', 'HTTPRoute', 'route-1', 'listener', 'ns-a'),
    ],
    [{ref: makeRef('Gateway', 'gw-1', 'ns-a'), source: 'test', key: 'k', value: 'v'}],
  )

  it('returns everything when no filters applied', () => {
    const result = applyFilters(snapshot, new Set(), new Set(), '')
    expect(result.nodes).toHaveLength(4)
    expect(result.edges).toHaveLength(1)
  })

  it('filters by hidden kinds', () => {
    const result = applyFilters(snapshot, new Set(['HTTPRoute']), new Set(), '')
    expect(result.nodes).toHaveLength(3)
    expect(result.nodes.every((n) => n.ref.kind !== 'HTTPRoute')).toBe(true)
    // Edge to HTTPRoute should be removed since one endpoint is gone
    expect(result.edges).toHaveLength(0)
  })

  it('filters by namespace', () => {
    const result = applyFilters(snapshot, new Set(), new Set(['ns-a']), '')
    const names = result.nodes.map((n) => n.ref.name)
    expect(names).toContain('gw-1')
    expect(names).toContain('route-1')
    expect(names).not.toContain('gw-2')
    // GatewayClass has no namespace, filtered out
    expect(names).not.toContain('gc-1')
  })

  it('filters by multiple namespaces', () => {
    const result = applyFilters(snapshot, new Set(), new Set(['ns-a', 'ns-b']), '')
    const names = result.nodes.map((n) => n.ref.name)
    expect(names).toContain('gw-1')
    expect(names).toContain('gw-2')
    expect(names).toContain('route-1')
    // GatewayClass has no namespace, filtered out even with multiple namespaces selected
    expect(names).not.toContain('gc-1')
  })

  it('filters by search string (case-insensitive)', () => {
    const result = applyFilters(snapshot, new Set(), new Set(), 'ROUTE')
    expect(result.nodes).toHaveLength(1)
    expect(result.nodes[0].ref.name).toBe('route-1')
  })

  it('filters by search string matching namespace', () => {
    const result = applyFilters(snapshot, new Set(), new Set(), 'ns-b')
    expect(result.nodes).toHaveLength(1)
    expect(result.nodes[0].ref.name).toBe('gw-2')
  })

  it('does not match search strings against kind', () => {
    const result = applyFilters(snapshot, new Set(), new Set(), 'gatewayclass')
    expect(result.nodes).toHaveLength(0)
  })

  it('filters by "namespace/name" syntax', () => {
    const result = applyFilters(snapshot, new Set(), new Set(), 'ns-a/gw-1')
    expect(result.nodes).toHaveLength(1)
    expect(result.nodes[0].ref.name).toBe('gw-1')
  })

  it('filters annotations along with nodes', () => {
    const result = applyFilters(snapshot, new Set(['Gateway']), new Set(), '')
    expect(result.annotations).toHaveLength(0)
  })

  it('combines filters', () => {
    const result = applyFilters(snapshot, new Set(['GatewayClass']), new Set(['ns-a']), 'gw')
    expect(result.nodes).toHaveLength(1)
    expect(result.nodes[0].ref.name).toBe('gw-1')
  })
})

// ---------------------------------------------------------------------------
// applyGatewayClassFilter
// ---------------------------------------------------------------------------

describe('applyGatewayClassFilter', () => {
  // Two independent GatewayClass "trees" sharing nothing:
  // gc-a -> gw-a -> route-a -> svc-a, with a BackendTLSPolicy targeting svc-a
  // gc-b -> gw-b -> route-b -> svc-b
  // Plus an unrelated/orphan ReferenceGrant not connected to either tree.
  const snapshot = makePayload(
    [
      makeNode('GatewayClass', 'gc-a'),
      makeNode('GatewayClass', 'gc-b'),
      makeNode('Gateway', 'gw-a', 'ns-a'),
      makeNode('Gateway', 'gw-b', 'ns-b'),
      makeNode('HTTPRoute', 'route-a', 'ns-a'),
      makeNode('HTTPRoute', 'route-b', 'ns-b'),
      makeNode('Service', 'svc-a', 'ns-a'),
      makeNode('Service', 'svc-b', 'ns-b'),
      makeNode('BackendTLSPolicy', 'policy-a', 'ns-a'),
      makeNode('ReferenceGrant', 'grant-orphan', 'ns-c'),
    ],
    [
      {from: makeRef('Gateway', 'gw-a', 'ns-a'), to: makeRef('GatewayClass', 'gc-a'), type: 'relationship', detail: 'gatewayClass'},
      {from: makeRef('Gateway', 'gw-b', 'ns-b'), to: makeRef('GatewayClass', 'gc-b'), type: 'relationship', detail: 'gatewayClass'},
      {from: makeRef('HTTPRoute', 'route-a', 'ns-a'), to: makeRef('Gateway', 'gw-a', 'ns-a'), type: 'relationship', detail: 'parentRef'},
      {from: makeRef('HTTPRoute', 'route-b', 'ns-b'), to: makeRef('Gateway', 'gw-b', 'ns-b'), type: 'relationship', detail: 'parentRef'},
      {from: makeRef('HTTPRoute', 'route-a', 'ns-a'), to: makeRef('Service', 'svc-a', 'ns-a'), type: 'relationship', detail: 'backendRef'},
      {from: makeRef('HTTPRoute', 'route-b', 'ns-b'), to: makeRef('Service', 'svc-b', 'ns-b'), type: 'relationship', detail: 'backendRef'},
      {from: makeRef('BackendTLSPolicy', 'policy-a', 'ns-a'), to: makeRef('Service', 'svc-a', 'ns-a'), type: 'relationship', detail: 'targetRef'},
    ],
    [{ref: makeRef('Gateway', 'gw-a', 'ns-a'), source: 'test', key: 'k', value: 'v'}],
  )

  it('returns the snapshot unchanged when no GatewayClass is selected', () => {
    const result = applyGatewayClassFilter(snapshot, new Set())
    expect(result).toBe(snapshot)
  })

  it('includes the selected GatewayClass and all reachable descendants', () => {
    const result = applyGatewayClassFilter(snapshot, new Set(['gc-a']))
    const names = result.nodes.map((n) => n.ref.name).sort()
    expect(names).toEqual(['gc-a', 'gw-a', 'policy-a', 'route-a', 'svc-a'])
  })

  it('excludes nodes belonging to a different GatewayClass tree', () => {
    const result = applyGatewayClassFilter(snapshot, new Set(['gc-a']))
    const names = result.nodes.map((n) => n.ref.name)
    expect(names).not.toContain('gc-b')
    expect(names).not.toContain('gw-b')
    expect(names).not.toContain('route-b')
    expect(names).not.toContain('svc-b')
  })

  it('excludes unrelated/orphan nodes not connected to the tree', () => {
    const result = applyGatewayClassFilter(snapshot, new Set(['gc-a']))
    expect(result.nodes.map((n) => n.ref.name)).not.toContain('grant-orphan')
  })

  it('filters edges to only those within the selected tree', () => {
    const result = applyGatewayClassFilter(snapshot, new Set(['gc-a']))
    // gw-a->gc-a, route-a->gw-a, route-a->svc-a, policy-a->svc-a
    expect(result.edges).toHaveLength(4)
  })

  it('filters annotations to only nodes within the selected tree', () => {
    const resultA = applyGatewayClassFilter(snapshot, new Set(['gc-a']))
    expect(resultA.annotations).toHaveLength(1)

    const resultB = applyGatewayClassFilter(snapshot, new Set(['gc-b']))
    expect(resultB.annotations).toHaveLength(0)
  })

  it('returns an empty snapshot when the named GatewayClass does not exist', () => {
    const result = applyGatewayClassFilter(snapshot, new Set(['does-not-exist']))
    expect(result.nodes).toHaveLength(0)
    expect(result.edges).toHaveLength(0)
    expect(result.annotations).toHaveLength(0)
  })

  it('unions the reachable trees when multiple GatewayClasses are selected', () => {
    const result = applyGatewayClassFilter(snapshot, new Set(['gc-a', 'gc-b']))
    const names = result.nodes.map((n) => n.ref.name).sort()
    expect(names).toEqual(['gc-a', 'gc-b', 'gw-a', 'gw-b', 'policy-a', 'route-a', 'route-b', 'svc-a', 'svc-b'])
    expect(names).not.toContain('grant-orphan')
  })
})

// ---------------------------------------------------------------------------
// applyCollapsing
// ---------------------------------------------------------------------------

describe('applyCollapsing', () => {
  it('returns snapshot unchanged when no kinds collapsed', () => {
    const snapshot = makePayload([makeNode('Gateway', 'gw-1')])
    const result = applyCollapsing(snapshot, new Set())
    expect(result).toBe(snapshot) // same reference, not a copy
  })

  it('collapses nodes of a kind in a single namespace into one group node', () => {
    const nodes = Array.from({length: 10}, (_, i) =>
      makeNode('HTTPRoute', `route-${i}`, 'default'),
    )
    const snapshot = makePayload(nodes)
    const result = applyCollapsing(snapshot, new Set(['HTTPRoute']))

    const routeNodes = result.nodes.filter((n) => n.ref.kind === 'HTTPRoute')
    expect(routeNodes).toHaveLength(1)
    expect(isGroupNodeKey(routeNodes[0].ref.name)).toBe(true)
    expect(routeNodes[0].attributes['__count']).toBe('10')
    // Group node inherits the namespace of its members.
    expect(routeNodes[0].ref.namespace).toBe('default')
  })

  it('creates separate group nodes per namespace', () => {
    const alphaNodes = Array.from({length: 5}, (_, i) =>
      makeNode('HTTPRoute', `alpha-route-${i}`, 'team-alpha'),
    )
    const betaNodes = Array.from({length: 5}, (_, i) =>
      makeNode('HTTPRoute', `beta-route-${i}`, 'team-beta'),
    )
    const snapshot = makePayload([...alphaNodes, ...betaNodes])
    const result = applyCollapsing(snapshot, new Set(['HTTPRoute']))

    const groupNodes = result.nodes.filter((n) => isGroupNodeKey(n.ref.name))
    expect(groupNodes).toHaveLength(2)

    const alphaGroup = groupNodes.find((n) => n.ref.namespace === 'team-alpha')!
    const betaGroup = groupNodes.find((n) => n.ref.namespace === 'team-beta')!
    expect(alphaGroup.attributes['__count']).toBe('5')
    expect(betaGroup.attributes['__count']).toBe('5')
  })

  it('expandedGroups overrides collapsing for a specific namespace', () => {
    const alphaNodes = Array.from({length: 5}, (_, i) =>
      makeNode('HTTPRoute', `alpha-route-${i}`, 'team-alpha'),
    )
    const betaNodes = Array.from({length: 3}, (_, i) =>
      makeNode('HTTPRoute', `beta-route-${i}`, 'team-beta'),
    )
    const snapshot = makePayload([...alphaNodes, ...betaNodes])

    // Expand only team-alpha, keep team-beta collapsed.
    const expanded = new Set([collapseGroupKey('HTTPRoute', 'team-alpha')])
    const result = applyCollapsing(snapshot, new Set(['HTTPRoute']), expanded)

    // team-alpha routes should be individual nodes.
    const alphaRoutes = result.nodes.filter(
      (n) => n.ref.kind === 'HTTPRoute' && n.ref.namespace === 'team-alpha' && !isGroupNodeKey(n.ref.name),
    )
    expect(alphaRoutes).toHaveLength(5)

    // team-beta routes should be collapsed into a group.
    const betaGroups = result.nodes.filter(
      (n) => n.ref.kind === 'HTTPRoute' && n.ref.namespace === 'team-beta' && isGroupNodeKey(n.ref.name),
    )
    expect(betaGroups).toHaveLength(1)
    expect(betaGroups[0].attributes['__count']).toBe('3')
  })

  it('redirects edges to group nodes', () => {
    const snapshot = makePayload(
      [
        makeNode('Gateway', 'gw-1', 'default'),
        makeNode('HTTPRoute', 'route-1', 'default'),
        makeNode('HTTPRoute', 'route-2', 'default'),
      ],
      [
        makeEdge('Gateway', 'gw-1', 'HTTPRoute', 'route-1', 'listener', 'default'),
        makeEdge('Gateway', 'gw-1', 'HTTPRoute', 'route-2', 'listener', 'default'),
      ],
    )

    const result = applyCollapsing(snapshot, new Set(['HTTPRoute']))
    // Two edges from gw-1→route-1 and gw-1→route-2 should be deduplicated into one gw-1→group
    expect(result.edges).toHaveLength(1)
    expect(isGroupNodeKey(result.edges[0].to.name)).toBe(true)
  })

  it('preserves non-collapsed nodes', () => {
    const snapshot = makePayload([
      makeNode('Gateway', 'gw-1'),
      makeNode('HTTPRoute', 'route-1'),
    ])
    const result = applyCollapsing(snapshot, new Set(['HTTPRoute']))
    expect(result.nodes.some((n) => n.ref.kind === 'Gateway' && n.ref.name === 'gw-1')).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// collapseGroupKey
// ---------------------------------------------------------------------------

describe('collapseGroupKey', () => {
  it('joins kind and namespace with a pipe', () => {
    expect(collapseGroupKey('HTTPRoute', 'default')).toBe('HTTPRoute|default')
  })

  it('handles empty namespace', () => {
    expect(collapseGroupKey('GatewayClass', '')).toBe('GatewayClass|')
  })
})

// ---------------------------------------------------------------------------
// visibleGraphSnapshot
// ---------------------------------------------------------------------------

describe('visibleGraphSnapshot', () => {
  it('filters out synthetic wildcard routes', () => {
    const snapshot = makePayload([
      makeNode('Gateway', 'gw-1'),
      makeNode('HTTPRoute', '*'),
    ])
    const result = visibleGraphSnapshot(snapshot)
    expect(result.nodes).toHaveLength(1)
    expect(result.nodes[0].ref.kind).toBe('Gateway')
  })

  it('does not filter non-wildcard routes', () => {
    const snapshot = makePayload([makeNode('HTTPRoute', 'real-route')])
    const result = visibleGraphSnapshot(snapshot)
    expect(result.nodes).toHaveLength(1)
  })

  it('enriches ReferenceGrant nodes with summary attribute', () => {
    const rg = makeNode('ReferenceGrant', 'rg-1', 'backend')
    const gw = makeNode('Gateway', 'gw-1', 'frontend')
    const svc = makeNode('Service', 'svc-1', 'backend')

    const edges: DashboardEdge[] = [
      {
        from: makeRef('HTTPRoute', 'route-1', 'frontend'),
        to: makeRef('ReferenceGrant', 'rg-1', 'backend'),
        type: 'relationship',
        detail: 'referenceGrantFrom',
      },
      {
        from: makeRef('ReferenceGrant', 'rg-1', 'backend'),
        to: makeRef('Service', 'svc-1', 'backend'),
        type: 'relationship',
        detail: 'referenceGrantTo',
      },
    ]

    const snapshot = makePayload([rg, gw, svc], edges)
    const result = visibleGraphSnapshot(snapshot)

    const rgNode = result.nodes.find((n) => n.ref.kind === 'ReferenceGrant')!
    expect(rgNode.attributes['ReferenceGrant Summary']).toContain('frontend namespace')
    expect(rgNode.attributes['ReferenceGrant Summary']).toContain('backend/svc-1')
  })

  it('filters edges whose endpoints were removed', () => {
    const snapshot = makePayload(
      [makeNode('Gateway', 'gw-1'), makeNode('HTTPRoute', '*')],
      [makeEdge('Gateway', 'gw-1', 'HTTPRoute', '*', 'listener')],
    )
    const result = visibleGraphSnapshot(snapshot)
    expect(result.edges).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// resolveSelectedKey
// ---------------------------------------------------------------------------

describe('resolveSelectedKey', () => {
  it('returns empty string for empty snapshot', () => {
    expect(resolveSelectedKey(makePayload([]), 'anything')).toBe('')
  })

  it('keeps current key if it still exists in snapshot', () => {
    const node = makeNode('Gateway', 'gw-1')
    const key = resourceKey(node.ref)
    expect(resolveSelectedKey(makePayload([node]), key)).toBe(key)
  })

  it('clears selection if current key no longer exists in snapshot', () => {
    const node = makeNode('Gateway', 'gw-1')
    const result = resolveSelectedKey(makePayload([node]), 'nonexistent')
    expect(result).toBe('')
  })

  it('never auto-selects when nothing was previously selected (deselect persists)', () => {
    const node = makeNode('Gateway', 'gw-1')
    expect(resolveSelectedKey(makePayload([node]), '')).toBe('')
  })
})

// ---------------------------------------------------------------------------
// buildSelectedResourceYAML
// ---------------------------------------------------------------------------

describe('buildSelectedResourceYAML', () => {
  it('returns manifest when present', () => {
    const node: DashboardNode = {
      ...makeNode('Gateway', 'gw-1'),
      manifest: 'apiVersion: v1\nkind: Gateway',
    }
    expect(buildSelectedResourceYAML(node)).toBe('apiVersion: v1\nkind: Gateway')
  })

  it('returns fallback when no manifest', () => {
    expect(buildSelectedResourceYAML(makeNode('Gateway', 'gw-1'))).toContain('unavailable')
  })
})

// ---------------------------------------------------------------------------
// apiURL
// ---------------------------------------------------------------------------

describe('apiURL', () => {
  it('strips the leading slash so the path resolves relative to the current document', () => {
    // import.meta.env.VITE_API_BASE_URL is undefined in test, so base is ""
    expect(apiURL('/api/graph')).toBe('api/graph')
  })

  it('leaves pathnames without a leading slash unchanged', () => {
    expect(apiURL('data')).toBe('data')
  })

  it('prefixes with VITE_API_BASE_URL when configured', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8080')

    expect(apiURL('/data')).toBe('http://localhost:8080/data')

    vi.unstubAllEnvs()
  })
})

// ---------------------------------------------------------------------------
// buildFlowElements
// ---------------------------------------------------------------------------

// buildGraph styles a snapshot with every node placed in a simple row.
function buildGraph(snapshot: DashboardPayload, selectedKey: string, colorScheme: ColorScheme = 'light') {
  const positions: NodePositions = new Map(snapshot.nodes.map((node, i) => [resourceKey(node.ref), {x: i * 300, y: 0}]))
  return buildFlowElements(snapshot, positions, selectedKey, colorScheme)
}

describe('buildFlowElements', () => {
  it('produces nodes and edges for a basic snapshot', () => {
    const gc = makeNode('GatewayClass', 'gc-1')
    const gw = makeNode('Gateway', 'gw-1', 'default')
    const edge: DashboardEdge = {
      from: gw.ref,
      to: gc.ref,
      type: 'relationship',
      detail: 'gatewayClass',
    }
    const snapshot = makePayload([gc, gw], [edge])

    const graph = buildGraph(snapshot, '')
    expect(graph.nodes).toHaveLength(2)
    expect(graph.edges).toHaveLength(1)
  })

  it('places each node at its laid-out top-left position', () => {
    const gw = makeNode('Gateway', 'gw-1', 'default')
    const positions: NodePositions = new Map([[resourceKey(gw.ref), {x: 12, y: 34}]])
    const graph = buildFlowElements(makePayload([gw]), positions, '', 'light')

    expect(graph.nodes[0].position).toEqual({x: 12, y: 34})
  })

  it('connects edges from the visual source to the visual target', () => {
    const gc = makeNode('GatewayClass', 'gc-1')
    const gw = makeNode('Gateway', 'gw-1', 'default')
    const edge: DashboardEdge = {from: gw.ref, to: gc.ref, type: 'relationship', detail: 'gatewayClass'}
    const graph = buildGraph(makePayload([gc, gw], [edge]), '')

    expect(graph.edges[0].source).toBe(resourceKey(gw.ref))
    expect(graph.edges[0].target).toBe(resourceKey(gc.ref))
  })

  it('keeps the card outer size stable when selection thickens the border', () => {
    const node = makeNode('Gateway', 'gw-1', 'default')
    const key = resourceKey(node.ref)
    const outer = (n: Node) => flowNodeBorderWidth(n) + Number(n.style?.padding ?? 0)

    expect(outer(buildGraph(makePayload([node]), key).nodes[0])).toBe(outer(buildGraph(makePayload([node]), '').nodes[0]))
  })

  it('marks a node as selected', () => {
    const node = makeNode('Gateway', 'gw-1', 'default')
    const key = resourceKey(node.ref)
    const snapshot = makePayload([node])

    const graph = buildGraph(snapshot, key)
    const flowNode = graph.nodes[0]

    // Selected node should have selectedFill background
    expect(flowNode.style?.background).toContain('1)')
  })

  it('applies a distinct selection glow ring to the selected node only', () => {
    const selectedNode = makeNode('Gateway', 'gw-1', 'default')
    const otherNode = makeNode('Gateway', 'gw-2', 'default')
    const key = resourceKey(selectedNode.ref)
    const snapshot = makePayload([selectedNode, otherNode])

    const graph = buildGraph(snapshot, key)
    const selectedFlowNode = graph.nodes.find((n) => n.id === key)
    const otherFlowNode = graph.nodes.find((n) => n.id !== key)

    expect(String(selectedFlowNode?.style?.boxShadow)).toContain('37, 99, 235')
    expect(String(otherFlowNode?.style?.boxShadow)).not.toContain('37, 99, 235')
  })

  it('shows both the selection glow and the error glow when a selected node has an error', () => {
    const node: DashboardNode = {
      ...makeNode('Gateway', 'gw-1', 'default'),
      conditions: [{type: 'Accepted', status: 'False'}],
    }
    const key = resourceKey(node.ref)
    const snapshot = makePayload([node])

    const graph = buildGraph(snapshot, key)
    const boxShadow = String(graph.nodes[0].style?.boxShadow)

    expect(boxShadow).toContain('37, 99, 235')
    expect(boxShadow).toContain('193, 49, 38')
  })

  it('creates group-type nodes for group keys', () => {
    const groupNode: DashboardNode = {
      ref: makeRef('HTTPRoute', groupNodeKey('HTTPRoute'), ''),
      attributes: {'__count': '5'},
    }
    const snapshot = makePayload([groupNode])
    const graph = buildGraph(snapshot, '')

    expect(graph.nodes[0].type).toBe('group')
    expect(graph.nodes[0].data.count).toBe(5)
  })

  it('creates resource-type nodes for regular nodes', () => {
    const snapshot = makePayload([makeNode('Gateway', 'gw-1', 'default')])
    const graph = buildGraph(snapshot, '')
    expect(graph.nodes[0].type).toBe('resource')
  })

  it('sets error styling on nodes with negative conditions', () => {
    const node: DashboardNode = {
      ...makeNode('Gateway', 'gw-1', 'default'),
      conditions: [{type: 'Accepted', status: 'False'}],
    }
    const snapshot = makePayload([node])
    const graph = buildGraph(snapshot, '')

    // Error node should have a wider border
    expect(flowNodeBorderWidth(graph.nodes[0])).toBeGreaterThan(1)
  })

  it('includes a readiness badge for a Service node with endpoint attributes', () => {
    const node: DashboardNode = {
      ...makeNode('Service', 'svc-1', 'default', ''),
      attributes: {readyEndpoints: '2', totalEndpoints: '3'},
    }
    const snapshot = makePayload([node])
    const graph = buildGraph(snapshot, '')

    expect(graph.nodes[0].data.readinessBadge).toBe('2/3 ready')
  })

  it('omits the readiness badge for non-Service nodes', () => {
    const node: DashboardNode = {
      ...makeNode('Gateway', 'gw-1', 'default'),
      attributes: {readyEndpoints: '2', totalEndpoints: '3'},
    }
    const snapshot = makePayload([node])
    const graph = buildGraph(snapshot, '')

    expect(graph.nodes[0].data.readinessBadge).toBeUndefined()
  })

  it('applies error styling to a Service node with zero ready endpoints', () => {
    const node: DashboardNode = {
      ...makeNode('Service', 'svc-1', 'default', ''),
      attributes: {readyEndpoints: '0', totalEndpoints: '3'},
      diagnostics: [{severity: 'Error', reason: 'NoReadyEndpoints', message: 'The Service has no ready endpoints.'}],
    }
    const snapshot = makePayload([node])
    const graph = buildGraph(snapshot, '')

    expect(graph.nodes[0].data.readinessBadge).toBe('0/3 ready')
    expect(graph.nodes[0].data.hasNegativeCondition).toBe(true)
    expect(flowNodeBorderWidth(graph.nodes[0])).toBeGreaterThan(1)
  })

  it('disables dragging on all nodes', () => {
    const snapshot = makePayload([makeNode('Gateway', 'gw-1', 'default')])
    const graph = buildGraph(snapshot, '')
    expect(graph.nodes[0].draggable).toBe(false)
  })

  it('applies dark-scheme colors to node fill/stroke', () => {
    const gw = makeNode('Gateway', 'gw-1', 'default')
    const route = makeNode('HTTPRoute', 'route-1', 'default')
    const edge = makeEdge('Gateway', 'gw-1', 'HTTPRoute', 'route-1', 'listener', 'default')
    const snapshot = makePayload([gw, route], [edge])

    const lightGraph = buildGraph(snapshot, '', 'light')
    const darkGraph = buildGraph(snapshot, '', 'dark')

    expect(darkGraph.nodes[0].style?.background).not.toEqual(lightGraph.nodes[0].style?.background)
  })

  it('applies a distinct dark-scheme error glow color', () => {
    const node: DashboardNode = {
      ...makeNode('Gateway', 'gw-1', 'default'),
      conditions: [{type: 'Accepted', status: 'False'}],
    }
    const snapshot = makePayload([node])

    const lightBoxShadow = String(buildGraph(snapshot, '', 'light').nodes[0].style?.boxShadow)
    const darkBoxShadow = String(buildGraph(snapshot, '', 'dark').nodes[0].style?.boxShadow)

    expect(lightBoxShadow).toContain('193, 49, 38')
    expect(darkBoxShadow).not.toContain('193, 49, 38')
    expect(darkBoxShadow).toContain('255, 120, 105')
  })

  it('keeps the selection ring color identical across schemes', () => {
    const node = makeNode('Gateway', 'gw-1', 'default')
    const key = resourceKey(node.ref)
    const snapshot = makePayload([node])

    const lightBoxShadow = String(buildGraph(snapshot, key, 'light').nodes[0].style?.boxShadow)
    const darkBoxShadow = String(buildGraph(snapshot, key, 'dark').nodes[0].style?.boxShadow)

    expect(lightBoxShadow).toContain('37, 99, 235')
    expect(darkBoxShadow).toContain('37, 99, 235')
  })
})

// ---------------------------------------------------------------------------
// applyEdgeHover
// ---------------------------------------------------------------------------

describe('applyEdgeHover', () => {
  function buildTwoEdgeGraph() {
    const gw = makeNode('Gateway', 'gw-1', 'default')
    const routeA = makeNode('HTTPRoute', 'route-a', 'default')
    const routeB = makeNode('HTTPRoute', 'route-b', 'default')
    const edgeA = makeEdge('Gateway', 'gw-1', 'HTTPRoute', 'route-a', 'listener', 'default')
    const edgeB = makeEdge('Gateway', 'gw-1', 'HTTPRoute', 'route-b', 'listener', 'default')
    const snapshot = makePayload([gw, routeA, routeB], [edgeA, edgeB])
    return buildGraph(snapshot, '', 'light')
  }

  it('returns the same array when no key is hovered', () => {
    const graph = buildTwoEdgeGraph()
    expect(applyEdgeHover(graph.edges, '')).toBe(graph.edges)
  })

  it('highlights edges connected to a hovered node and dims the rest', () => {
    const graph = buildTwoEdgeGraph()
    const gwKey = resourceKey(makeNode('Gateway', 'gw-1', 'default').ref)
    const result = applyEdgeHover(graph.edges, gwKey, 'light')

    // Both edges are connected to the hovered gateway, so both are highlighted.
    for (const edge of result) {
      expect(edge.zIndex).toBe(1)
      expect(edge.style?.opacity).toBeUndefined()
    }
  })

  it('dims edges not connected to the hovered node', () => {
    const graph = buildTwoEdgeGraph()
    const routeAKey = resourceKey(makeNode('HTTPRoute', 'route-a', 'default').ref)
    const result = applyEdgeHover(graph.edges, routeAKey, 'light')

    const connected = result.find((e) => e.target === routeAKey)!
    const unconnected = result.find((e) => e.target !== routeAKey)!

    expect(connected.zIndex).toBe(1)

    expect(unconnected.zIndex).toBeUndefined()
    expect(unconnected.style?.opacity).toBe(0.35)
  })

  it('highlights a specific hovered edge by its own id', () => {
    const graph = buildTwoEdgeGraph()
    const targetEdgeId = graph.edges[0].id
    const result = applyEdgeHover(graph.edges, targetEdgeId, 'light')

    const highlighted = result.find((e) => e.id === targetEdgeId)!
    const other = result.find((e) => e.id !== targetEdgeId)!

    expect(highlighted.zIndex).toBe(1)
    expect(other.zIndex).toBeUndefined()
    expect(other.style?.opacity).toBe(0.35)
  })

  it('sets a distinct marker color for highlighted vs dimmed edges', () => {
    const graph = buildTwoEdgeGraph()
    const targetEdgeId = graph.edges[0].id
    const result = applyEdgeHover(graph.edges, targetEdgeId, 'light')

    const highlighted = result.find((e) => e.id === targetEdgeId)!
    const other = result.find((e) => e.id !== targetEdgeId)!

    const highlightedColor = (highlighted.markerEnd as {color?: string}).color
    const otherColor = (other.markerEnd as {color?: string}).color
    expect(highlightedColor).toBeTruthy()
    expect(otherColor).toBeTruthy()
    expect(highlightedColor).not.toBe(otherColor)
  })
})

// ---------------------------------------------------------------------------
// groupNodeCollapseThreshold
// ---------------------------------------------------------------------------

describe('groupNodeCollapseThreshold', () => {
  it('is a reasonable positive number', () => {
    expect(groupNodeCollapseThreshold).toBeGreaterThan(0)
    expect(groupNodeCollapseThreshold).toBe(8)
  })
})

// ---------------------------------------------------------------------------
// Helpers for extracting style info from flow nodes
// ---------------------------------------------------------------------------

function flowNodeBorderWidth(node: {style?: {border?: string | number}}): number {
  const border = String(node.style?.border ?? '')
  const match = border.match(/^([\d.]+)px/)
  return match ? parseFloat(match[1]) : 0
}

// ---------------------------------------------------------------------------
// namespaceGroupNodeId / isNamespaceGroupNodeId
// ---------------------------------------------------------------------------

describe('namespaceGroupNodeId', () => {
  it('prefixes namespace with namespace marker', () => {
    const id = namespaceGroupNodeId('default')
    expect(id).toContain('default')
    expect(isNamespaceGroupNodeId(id)).toBe(true)
  })
})

describe('isNamespaceGroupNodeId', () => {
  it('returns false for regular node ids', () => {
    expect(isNamespaceGroupNodeId('gateway.networking.k8s.io|Gateway|default|gw-1')).toBe(false)
  })

  it('returns true for namespace group ids', () => {
    expect(isNamespaceGroupNodeId(namespaceGroupNodeId('kube-system'))).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// nestInNamespaceGroups
// ---------------------------------------------------------------------------

describe('nestInNamespaceGroups', () => {
  it('re-parents children relative to their container and lists parents first', () => {
    const child: Node = {id: 'child', position: {x: 130, y: 250}, data: {}}
    const loose: Node = {id: 'loose', position: {x: 0, y: 0}, data: {}}
    const rect: GroupRect = {ns: 'ns-a', x: 100, y: 200, width: 300, height: 200, children: [child]}

    const result = nestInNamespaceGroups([rect], [loose])

    expect(result.map((n) => n.id)).toEqual([namespaceGroupNodeId('ns-a'), 'loose', 'child'])
    expect(result[0]).toMatchObject({type: 'namespaceGroup', position: {x: 100, y: 200}, style: {width: 300, height: 200}})
    expect(child.parentId).toBe(namespaceGroupNodeId('ns-a'))
    expect(child.position).toEqual({x: 30, y: 50})
    expect(loose.parentId).toBeUndefined()
  })
})


