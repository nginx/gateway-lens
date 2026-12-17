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
import type {DashboardEdge, DashboardNode, DashboardPayload} from '../types'
import {
  buildGraph,
  computeLayout,
  connectedNodeInDirection,
  nodeSize,
  routePath,
  targetAspectRatio,
  type NodeSizes,
} from './layout'
import {graphNodeHeight, graphNodeWidth, isNamespaceGroupNodeId, namespaceGroupNodeId, resourceKey} from './graph'

// jsdom has no Web Workers; elkjs ships an in-process worker with the same message API.
vi.mock('elkjs/lib/elk-worker.min.js?worker', async () => {
  // @ts-expect-error elkjs ships no typings for the worker script.
  const {Worker} = (await import('elkjs/lib/elk-worker.min.js')) as {Worker: new () => object}
  return {default: Worker}
})

function makeNode(kind: string, name: string, namespace?: string): DashboardNode {
  return {ref: {group: 'gateway.networking.k8s.io', kind, namespace, name}, attributes: {}}
}

function makeEdge(from: DashboardNode, to: DashboardNode, detail: string): DashboardEdge {
  return {from: from.ref, to: to.ref, type: 'relationship', detail}
}

function makePayload(nodes: DashboardNode[], edges: DashboardEdge[] = []): DashboardPayload {
  return {generatedAt: '', nodes, edges, annotations: []}
}

type Rect = {x: number; y: number; width: number; height: number}

// absoluteRect resolves a node's position through its parent container.
function absoluteRect(node: Node, nodes: Node[]): Rect {
  const parent = node.parentId ? nodes.find((n) => n.id === node.parentId) : undefined
  return {
    x: node.position.x + (parent?.position.x ?? 0),
    y: node.position.y + (parent?.position.y ?? 0),
    width: Number(node.style?.width ?? graphNodeWidth),
    height: Number(node.style?.height ?? graphNodeHeight),
  }
}

// onBorder reports whether a point lies on the outline of a node's measured rectangle.
function onBorder(
  point: {x: number; y: number},
  id: string,
  positions: Map<string, {x: number; y: number}>,
  sizes: NodeSizes,
) {
  const {x, y} = positions.get(id)!
  const {width, height} = nodeSize(sizes, id)
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5
  const withinX = point.x >= x - 0.5 && point.x <= x + width + 0.5
  const withinY = point.y >= y - 0.5 && point.y <= y + height + 0.5
  return (withinX && (near(point.y, y) || near(point.y, y + height))) || (withinY && (near(point.x, x) || near(point.x, x + width)))
}

function overlaps(a: Rect, b: Rect) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

function contains(outer: Rect, inner: Rect) {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  )
}

// A multi-namespace topology with a cluster-scoped GatewayClass.
function multiNamespaceSnapshot() {
  const gc = makeNode('GatewayClass', 'gc')
  const gw = makeNode('Gateway', 'gw', 'infra')
  const routes = ['a', 'b', 'c'].map((name) => makeNode('HTTPRoute', name, 'apps'))
  const services = ['a', 'b', 'c'].map((name) => makeNode('Service', name, 'apps'))
  const other = makeNode('HTTPRoute', 'other', 'team-2')
  const edges = [
    makeEdge(gw, gc, 'gatewayClass'),
    ...routes.map((route) => makeEdge(route, gw, 'parentRef')),
    ...routes.map((route, i) => makeEdge(route, services[i], 'backendRef')),
    makeEdge(other, gw, 'parentRef'),
  ]
  return makePayload([gc, gw, ...routes, ...services, other], edges)
}

describe('computeLayout / buildGraph', () => {
  it('positions every resource node', async () => {
    const snapshot = multiNamespaceSnapshot()
    const layout = await computeLayout(snapshot, 'TB')

    expect(layout.positions.size).toBe(snapshot.nodes.length)
  })

  it('creates one container per namespace with children inside and no overlaps', async () => {
    const snapshot = multiNamespaceSnapshot()
    const {nodes} = buildGraph(await computeLayout(snapshot, 'TB'), '', 'light')

    const containers = nodes.filter((n) => isNamespaceGroupNodeId(n.id))
    expect(containers.map((n) => n.id).sort()).toEqual(
      ['apps', 'infra', 'team-2'].map(namespaceGroupNodeId).sort(),
    )

    const rects = nodes.map((n) => ({node: n, rect: absoluteRect(n, nodes)}))
    for (const {node, rect} of rects) {
      if (node.parentId) {
        expect(contains(absoluteRect(nodes.find((n) => n.id === node.parentId)!, nodes), rect)).toBe(true)
      }
    }

    // Containers never overlap each other, and top-level nodes never overlap containers.
    const topLevel = rects.filter(({node}) => !node.parentId)
    for (let i = 0; i < topLevel.length; i++) {
      for (let j = i + 1; j < topLevel.length; j++) {
        expect(overlaps(topLevel[i].rect, topLevel[j].rect)).toBe(false)
      }
    }
  })

  it('lists container nodes before their children', async () => {
    const {nodes} = buildGraph(await computeLayout(multiNamespaceSnapshot(), 'TB'), '', 'light')

    nodes.forEach((node, index) => {
      if (!node.parentId) return
      expect(nodes.findIndex((n) => n.id === node.parentId)).toBeLessThan(index)
    })
  })

  it.each(['TB', 'LR'] as const)('lists cards in reading order along the flow (%s)', async (orientation) => {
    const snapshot = multiNamespaceSnapshot()
    const {nodes} = buildGraph(await computeLayout(snapshot, orientation), '', 'light')
    const indexOf = (node: DashboardNode) => nodes.findIndex((n) => n.id === resourceKey(node.ref))
    const [gc, gw, routeA, , , serviceA] = snapshot.nodes

    expect(nodes.findLastIndex((n) => isNamespaceGroupNodeId(n.id))).toBeLessThan(
      nodes.findIndex((n) => !isNamespaceGroupNodeId(n.id)),
    )
    expect(nodes.filter((n) => isNamespaceGroupNodeId(n.id)).every((n) => n.focusable === false)).toBe(true)
    expect(indexOf(gc)).toBeLessThan(indexOf(gw))
    expect(indexOf(gw)).toBeLessThan(indexOf(routeA))
    expect(indexOf(routeA)).toBeLessThan(indexOf(serviceA))
  })

  it('skips namespace containers when only one namespace is present', async () => {
    const gw = makeNode('Gateway', 'gw', 'default')
    const route = makeNode('HTTPRoute', 'r', 'default')
    const snapshot = makePayload([gw, route], [makeEdge(route, gw, 'parentRef')])

    const {nodes} = buildGraph(await computeLayout(snapshot, 'TB'), '', 'light')

    expect(nodes.some((n) => isNamespaceGroupNodeId(n.id))).toBe(false)
  })

  it('ranks request flow along the chosen orientation', async () => {
    const gc = makeNode('GatewayClass', 'gc')
    const gw = makeNode('Gateway', 'gw', 'default')
    const route = makeNode('HTTPRoute', 'r', 'default')
    const snapshot = makePayload([gc, gw, route], [makeEdge(gw, gc, 'gatewayClass'), makeEdge(route, gw, 'parentRef')])

    const tb = await computeLayout(snapshot, 'TB')
    const lr = await computeLayout(snapshot, 'LR')
    const keys = [gc, gw, route].map((n) => resourceKey(n.ref))

    const tbY = keys.map((k) => tb.positions.get(k)!.y)
    const lrX = keys.map((k) => lr.positions.get(k)!.x)
    expect(tbY[0]).toBeLessThan(tbY[1])
    expect(tbY[1]).toBeLessThan(tbY[2])
    expect(lrX[0]).toBeLessThan(lrX[1])
    expect(lrX[1]).toBeLessThan(lrX[2])
  })

  it.each(['TB', 'LR'] as const)(
    'ends every edge exactly on the borders of its measured source and target nodes (%s)',
    async (orientation) => {
      const snapshot = multiNamespaceSnapshot()
      // Cards vary in height with their content (error badges, readiness, wrapped names).
      const sizes: NodeSizes = new Map(
        snapshot.nodes.map((node, i) => [resourceKey(node.ref), {width: graphNodeWidth, height: 78 + (i % 4) * 40}]),
      )
      const layout = await computeLayout(snapshot, orientation, sizes)
      const {edges} = buildGraph(layout, '', 'light')

      expect(edges).toHaveLength(snapshot.edges.length)
      for (const edge of edges) {
        expect(edge.type).toBe('routed')
        const points = edge.data!.points
        expect(points.length).toBeGreaterThanOrEqual(2)
        expect(onBorder(points[0], edge.source, layout.positions, sizes)).toBe(true)
        expect(onBorder(points[points.length - 1], edge.target, layout.positions, sizes)).toBe(true)
      }
    },
  )

  // Aspect ratio of the drawing's bounding box, measured as width / height.
  function aspectRatio(positions: Map<string, {x: number; y: number}>) {
    const boxes = [...positions.values()]
    const width = Math.max(...boxes.map((p) => p.x + graphNodeWidth)) - Math.min(...boxes.map((p) => p.x))
    const height = Math.max(...boxes.map((p) => p.y + graphNodeHeight)) - Math.min(...boxes.map((p) => p.y))
    return width / height
  }

  it.each(['TB', 'LR'] as const)('wraps a wide fan-out into a balanced grid (%s)', async (orientation) => {
    const gw = makeNode('Gateway', 'gw', 'default')
    const routes = Array.from({length: 16}, (_, i) => makeNode('HTTPRoute', `r${i}`, 'default'))
    const snapshot = makePayload([gw, ...routes], routes.map((route) => makeEdge(route, gw, 'parentRef')))

    const layout = await computeLayout(snapshot, orientation)
    const rankKey = orientation === 'LR' ? 'x' : 'y'
    const ranks = new Set(routes.map((route) => Math.round(layout.positions.get(resourceKey(route.ref))![rankKey])))

    expect(ranks.size).toBeGreaterThan(1)
    const aspect = aspectRatio(layout.positions)
    expect(Math.abs(Math.log(aspect / targetAspectRatio))).toBeLessThan(Math.log(2))
  })

  it('wraps many side-by-side namespaces into more than one row', async () => {
    const gw = makeNode('Gateway', 'gw', 'infra')
    const routes = Array.from({length: 12}, (_, i) => makeNode('HTTPRoute', 'r', `team-${i}`))
    const snapshot = makePayload([gw, ...routes], routes.map((route) => makeEdge(route, gw, 'parentRef')))

    const layout = await computeLayout(snapshot, 'TB')
    const rows = new Set(layout.namespaceRects.filter((rect) => rect.ns !== 'infra').map((rect) => Math.round(rect.y)))

    expect(rows.size).toBeGreaterThan(1)
    expect(aspectRatio(layout.positions)).toBeLessThan(targetAspectRatio * 2)
  })

  it('hides unmeasured nodes, their namespace box, and their edges until sizes are known', async () => {
    const snapshot = multiNamespaceSnapshot()
    const measuredKeys = snapshot.nodes.filter((n) => n.ref.namespace !== 'apps').map((n) => resourceKey(n.ref))
    const sizes: NodeSizes = new Map(measuredKeys.map((key) => [key, {width: graphNodeWidth, height: 90}]))

    const {nodes, edges} = buildGraph(await computeLayout(snapshot, 'TB', sizes), '', 'light')
    const hidden = (node: Node) => node.style?.visibility === 'hidden'

    for (const node of nodes) {
      const inApps = node.id === namespaceGroupNodeId('apps') || node.parentId === namespaceGroupNodeId('apps')
      expect(hidden(node)).toBe(inApps)
    }
    for (const edge of edges) {
      expect(edge.hidden).toBe(!measuredKeys.includes(edge.source) || !measuredKeys.includes(edge.target))
    }
  })

  it('applies selection styling without re-running layout', async () => {
    const gw = makeNode('Gateway', 'gw', 'default')
    const layout = await computeLayout(makePayload([gw]), 'TB')
    const key = resourceKey(gw.ref)

    const unselected = buildGraph(layout, '', 'light').nodes[0]
    const selected = buildGraph(layout, key, 'light').nodes[0]

    expect(selected.position).toEqual(unselected.position)
    expect(String(selected.style?.boxShadow)).toContain('37, 99, 235')
    expect(String(unselected.style?.boxShadow)).not.toContain('37, 99, 235')
  })
})

describe('connectedNodeInDirection', () => {
  it.each([
    ['TB', 'ArrowUp', 'ArrowDown'],
    ['LR', 'ArrowLeft', 'ArrowRight'],
  ] as const)('follows edges against and along the flow (%s)', async (orientation, backward, forward) => {
    const snapshot = multiNamespaceSnapshot()
    const layout = await computeLayout(snapshot, orientation)
    const [gc, gw, routeA, , , serviceA] = snapshot.nodes.map((node) => resourceKey(node.ref))

    expect(connectedNodeInDirection(layout, gw, backward)).toBe(gc)
    expect(connectedNodeInDirection(layout, routeA, backward)).toBe(gw)
    expect(connectedNodeInDirection(layout, routeA, forward)).toBe(serviceA)
    expect(connectedNodeInDirection(layout, gc, backward)).toBeUndefined()
  })

  it('ignores non-arrow keys and unknown nodes', async () => {
    const snapshot = multiNamespaceSnapshot()
    const layout = await computeLayout(snapshot, 'TB')
    const gw = resourceKey(snapshot.nodes[1].ref)

    expect(connectedNodeInDirection(layout, gw, 'Enter')).toBeUndefined()
    expect(connectedNodeInDirection(layout, 'missing', 'ArrowUp')).toBeUndefined()
  })
})

describe('routePath', () => {
  it('returns an empty path for no points', () => {
    expect(routePath([])).toBe('')
  })

  it('draws a straight line between two points', () => {
    expect(routePath([{x: 0, y: 0}, {x: 0, y: 100}])).toBe('M 0 0 L 0 100')
  })

  it('rounds corners, clamping the radius to half the shorter segment', () => {
    expect(routePath([{x: 0, y: 0}, {x: 0, y: 10}, {x: 100, y: 10}], 12)).toBe('M 0 0 L 0 5 Q 0 10 5 10 L 100 10')
  })
})
