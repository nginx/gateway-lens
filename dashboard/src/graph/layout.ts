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

import type {Edge, Node, XYPosition} from '@xyflow/react'
import type {ELK, ElkExtendedEdge, ElkNode} from 'elkjs/lib/elk-api.js'

import type {ColorScheme} from '../state/colorScheme'
import type {DashboardPayload} from '../types'
import {
  buildFlowElements,
  edgeKey,
  graphNodeHeight,
  graphNodeWidth,
  isNamespaceGroupNodeId,
  layoutEdgeEndpoints,
  namespaceGroupNodeId,
  namespacePadding,
  nestInNamespaceGroups,
  resourceKey,
  type GraphOrientation,
  type GroupRect,
  type NodePositions,
} from './graph'

// Loaded on first use so the large ELK worker stays out of the main bundle; layout runs off the main thread.
let elkPromise: Promise<ELK> | undefined
function loadElk() {
  elkPromise ??= Promise.all([import('elkjs/lib/elk-api.js'), import('elkjs/lib/elk-worker.min.js?worker')]).then(
    ([{default: ElkConstructor}, {default: ElkWorker}]) => new ElkConstructor({workerFactory: () => new ElkWorker()}),
  )
  return elkPromise
}

// All spacing and direction tuning for the ELK layout lives here.
function layoutOptions(orientation: GraphOrientation) {
  return {
    'elk.algorithm': 'layered',
    'elk.direction': orientation === 'LR' ? 'RIGHT' : 'DOWN',
    'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
    'elk.json.edgeCoords': 'ROOT',
    'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
    'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
    'elk.layered.mergeEdges': 'true',
    'elk.layered.spacing.nodeNodeBetweenLayers': '120',
    'elk.layered.spacing.edgeNodeBetweenLayers': '40',
    'elk.spacing.nodeNode': '60',
    'elk.spacing.edgeNode': '40',
    'elk.spacing.edgeEdge': '20',
    'elk.spacing.componentComponent': '80',
    'elk.padding': '[top=40,left=40,bottom=40,right=40]',
  }
}

const namespaceLayoutOptions = {
  'elk.padding': `[top=${namespacePadding.top},left=${namespacePadding.left},bottom=${namespacePadding.bottom},right=${namespacePadding.right}]`,
}

const wrapEdgePrefix = 'wrap:'

// Wide rows are folded until the drawing is roughly this wide relative to its height.
export const targetAspectRatio = 1.2
const wrapSearchSteps = 6

type NamespaceRect = Omit<GroupRect, 'children'>

export type RoutedEdgeData = {points: XYPosition[]}
export type RoutedEdge = Edge<RoutedEdgeData, 'routed'>

// NodeSizes holds rendered node sizes; ELK needs real sizes so edges end exactly on node borders.
export type NodeSizes = Map<string, {width: number; height: number}>

// GraphLayout is the layout for one snapshot+orientation, kept separate
// from styling so selection or theme changes don't re-run layout.
export type GraphLayout = {
  snapshot: DashboardPayload
  orientation: GraphOrientation
  sizes: NodeSizes
  positions: NodePositions
  namespaceRects: NamespaceRect[]
  // Absolute route points per edge id, ordered from visual source to visual target.
  edgeRoutes: Map<string, XYPosition[]>
}

function layoutEdgeId(edge: DashboardPayload['edges'][number], index: number) {
  return `${edgeKey(edge)}:${index}`
}

function namespacesInGraph(snapshot: DashboardPayload) {
  const namespaces = new Set(snapshot.nodes.flatMap((node) => (node.ref.namespace ? [node.ref.namespace] : [])))
  // A single namespace gets no container.
  return namespaces.size > 1 ? namespaces : new Set<string>()
}

// toElkGraph converts a snapshot to ELK input; wrapEdges are invisible
// layout-only edges that fold over-wide ranks into multiple rows.
function toElkGraph(
  snapshot: DashboardPayload,
  orientation: GraphOrientation,
  sizes: NodeSizes,
  wrapEdges: ElkExtendedEdge[],
): ElkNode {
  const namespaces = namespacesInGraph(snapshot)

  const rootChildren: ElkNode[] = []
  const containers = new Map<string, ElkNode>()
  for (const node of snapshot.nodes) {
    const id = resourceKey(node.ref)
    const elkNode: ElkNode = {id, ...nodeSize(sizes, id)}

    const ns = node.ref.namespace
    if (!ns || !namespaces.has(ns)) {
      rootChildren.push(elkNode)
      continue
    }

    let container = containers.get(ns)
    if (!container) {
      container = {id: namespaceGroupNodeId(ns), layoutOptions: namespaceLayoutOptions, children: []}
      containers.set(ns, container)
      rootChildren.push(container)
    }
    container.children!.push(elkNode)
  }

  const edges: ElkExtendedEdge[] = snapshot.edges.map((edge, index) => {
    const {source, target} = layoutEdgeEndpoints(edge)
    return {id: layoutEdgeId(edge, index), sources: [source], targets: [target]}
  })

  return {id: 'root', layoutOptions: layoutOptions(orientation), children: rootChildren, edges: [...edges, ...wrapEdges]}
}

// A row item is a top-level card or a whole namespace box, with its cards' absolute boxes.
type RowItem = {id: string; rank: number; cross: number; crossSize: number; leaves: LeafSpan[]}
type LeafSpan = {id: string; rank: number; rankEnd: number}

// rowLevels returns, per sibling level (the root and each namespace box), its items.
function rowLevels(result: ElkNode, orientation: GraphOrientation): RowItem[][] {
  const lr = orientation === 'LR'
  const rankOf = (n: ElkNode) => (lr ? n.x : n.y) ?? 0
  const crossOf = (n: ElkNode) => (lr ? n.y : n.x) ?? 0
  const rankSize = (n: ElkNode) => (lr ? n.width : n.height) ?? 0
  const crossSize = (n: ElkNode) => (lr ? n.height : n.width) ?? 0
  const leaf = (n: ElkNode, offset: number): LeafSpan => ({id: n.id, rank: offset + rankOf(n), rankEnd: offset + rankOf(n) + rankSize(n)})
  const item = (n: ElkNode, leaves: LeafSpan[]): RowItem => ({id: n.id, rank: rankOf(n), cross: crossOf(n), crossSize: crossSize(n), leaves})

  const root: RowItem[] = []
  const levels = [root]
  for (const child of result.children ?? []) {
    if (!isNamespaceGroupNodeId(child.id)) {
      root.push(item(child, [leaf(child, 0)]))
      continue
    }
    const inner = child.children ?? []
    root.push(item(child, inner.map((n) => leaf(n, rankOf(child)))))
    levels.push(inner.map((n) => item(n, [leaf(n, 0)])))
  }
  return levels
}

// findWrapEdges folds every row of items wider than maxRowSize into chunks and
// places each chunk after the previous one together with everything that hangs
// only off it, so a fan-out grows as a grid instead of one ever-wider row.
function findWrapEdges(levels: RowItem[][], successors: Map<string, string[]>, maxRowSize: number) {
  const wrapEdges: ElkExtendedEdge[] = []

  for (const items of levels) {
    const itemOf = new Map(items.flatMap((item) => item.leaves.map((leaf) => [leaf.id, item] as const)))
    const next = (item: RowItem) => {
      const ids = item.leaves.flatMap((leaf) => successors.get(leaf.id) ?? []).map((id) => itemOf.get(id))
      return ids.filter((other): other is RowItem => other !== undefined && other !== item)
    }

    const rows = new Map<number, RowItem[]>()
    for (const item of items) {
      const rank = Math.round(item.rank)
      rows.set(rank, [...(rows.get(rank) ?? []), item])
    }

    // Items already moved with an earlier wrapped row stay with it.
    const claimed = new Set<RowItem>()
    for (const [, row] of [...rows].sort(([a], [b]) => a - b)) {
      const chunks: RowItem[][] = [[]]
      let size = 0
      for (const item of row.filter((i) => !claimed.has(i)).sort((a, b) => a.cross - b.cross)) {
        if (chunks.at(-1)!.length > 0 && size + item.crossSize > maxRowSize) {
          chunks.push([])
          size = 0
        }
        chunks.at(-1)!.push(item)
        size += item.crossSize + rowItemSpacing
      }
      if (chunks.length < 2) continue

      const reached = chunks.map((chunk) => descendants(chunk, next))
      const reachCount = new Map<RowItem, number>()
      for (const set of reached) for (const item of set) reachCount.set(item, (reachCount.get(item) ?? 0) + 1)
      const owned = reached.map((set) => [...set].filter((item) => reachCount.get(item) === 1))

      owned.forEach((block, j) => {
        block.forEach((item) => claimed.add(item))
        if (j === 0) return
        // One edge per wrapped item, from the deepest card above to the item's first card.
        const deepest = owned[j - 1].flatMap((item) => item.leaves).reduce((a, b) => (b.rankEnd > a.rankEnd ? b : a))
        for (const item of chunks[j]) {
          const first = item.leaves.reduce((a, b) => (b.rank < a.rank ? b : a))
          wrapEdges.push({id: `${wrapEdgePrefix}${wrapEdges.length}`, sources: [deepest.id], targets: [first.id]})
        }
      })
    }
  }

  return wrapEdges
}

const rowItemSpacing = 60

function descendants(start: RowItem[], next: (item: RowItem) => RowItem[]) {
  const seen = new Set(start)
  const queue = [...start]
  while (queue.length > 0) {
    for (const item of next(queue.pop()!)) {
      if (!seen.has(item)) {
        seen.add(item)
        queue.push(item)
      }
    }
  }
  return seen
}

// crossExtent is the drawing's size across ranks; stretch > 1 means it is wider than targeted.
function crossExtent(result: ElkNode, orientation: GraphOrientation) {
  return (orientation === 'LR' ? result.height : result.width) ?? 0
}

function stretch(result: ElkNode, orientation: GraphOrientation) {
  const aspect = (result.width ?? 1) / (result.height ?? 1)
  return orientation === 'LR' ? targetAspectRatio / aspect : aspect / targetAspectRatio
}

// nodeSize falls back to the default card size until a node has been measured.
export function nodeSize(sizes: NodeSizes, id: string) {
  return sizes.get(id) ?? {width: graphNodeWidth, height: graphNodeHeight}
}

export async function computeLayout(
  snapshot: DashboardPayload,
  orientation: GraphOrientation,
  sizes: NodeSizes = new Map(),
): Promise<GraphLayout> {
  const elk = await loadElk()
  let result = await elk.layout(toElkGraph(snapshot, orientation, sizes, []))

  // Too wide: binary-search the row size limit that brings the drawing closest to targetAspectRatio.
  if (stretch(result, orientation) > 1) {
    const successors = new Map<string, string[]>()
    for (const edge of snapshot.edges) {
      const {source, target} = layoutEdgeEndpoints(edge)
      successors.set(source, [...(successors.get(source) ?? []), target])
    }
    const levels = rowLevels(result, orientation)
    let low = 0
    let high = crossExtent(result, orientation)
    for (let step = 0; step < wrapSearchSteps; step++) {
      const maxRowSize = (low + high) / 2
      const candidate = await elk.layout(
        toElkGraph(snapshot, orientation, sizes, findWrapEdges(levels, successors, maxRowSize)),
      )
      const candidateStretch = stretch(candidate, orientation)
      if (Math.abs(Math.log(candidateStretch)) < Math.abs(Math.log(stretch(result, orientation)))) {
        result = candidate
      }
      if (candidateStretch > 1) high = maxRowSize
      else low = maxRowSize
    }
  }

  const namespaceByContainerId = new Map([...namespacesInGraph(snapshot)].map((ns) => [namespaceGroupNodeId(ns), ns]))
  const positions: NodePositions = new Map()
  const namespaceRects: NamespaceRect[] = []
  for (const child of result.children ?? []) {
    const x = child.x ?? 0
    const y = child.y ?? 0
    const ns = namespaceByContainerId.get(child.id)
    if (ns === undefined) {
      positions.set(child.id, {x, y})
      continue
    }

    namespaceRects.push({ns, x, y, width: child.width ?? 0, height: child.height ?? 0})
    // ELK child coordinates are relative to their container.
    for (const grandchild of child.children ?? []) {
      positions.set(grandchild.id, {x: x + (grandchild.x ?? 0), y: y + (grandchild.y ?? 0)})
    }
  }

  const reversedEdgeIds = new Set(
    snapshot.edges.flatMap((edge, index) =>
      layoutEdgeEndpoints(edge).source !== resourceKey(edge.from) ? [layoutEdgeId(edge, index)] : [],
    ),
  )
  const edgeRoutes = new Map<string, XYPosition[]>()
  for (const edge of result.edges ?? []) {
    if (edge.id.startsWith(wrapEdgePrefix)) continue
    const points = (edge.sections ?? []).flatMap((section) => [
      section.startPoint,
      ...(section.bendPoints ?? []),
      section.endPoint,
    ])
    edgeRoutes.set(edge.id, reversedEdgeIds.has(edge.id) ? points.reverse() : points)
  }

  return {snapshot, orientation, sizes, positions, namespaceRects, edgeRoutes}
}

// routePath draws an orthogonal route as an SVG path with rounded corners.
export function routePath(points: XYPosition[], radius = 12): string {
  if (points.length === 0) return ''

  let path = `M ${points[0].x} ${points[0].y}`
  for (let i = 1; i < points.length - 1; i++) {
    const [prev, corner, next] = [points[i - 1], points[i], points[i + 1]]
    const r = Math.min(radius, distance(prev, corner) / 2, distance(corner, next) / 2)
    const before = towards(corner, prev, r)
    const after = towards(corner, next, r)
    path += ` L ${before.x} ${before.y} Q ${corner.x} ${corner.y} ${after.x} ${after.y}`
  }
  const last = points[points.length - 1]
  return `${path} L ${last.x} ${last.y}`
}

function distance(a: XYPosition, b: XYPosition) {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

function towards(from: XYPosition, to: XYPosition, length: number): XYPosition {
  const total = distance(from, to) || 1
  return {x: from.x + ((to.x - from.x) * length) / total, y: from.y + ((to.y - from.y) * length) / total}
}

export function buildGraph(layout: GraphLayout, selectedResourceKey: string, colorScheme: ColorScheme) {
  const flow = buildFlowElements(layout.snapshot, layout.positions, selectedResourceKey, colorScheme)

  // Unmeasured cards (and their namespace box and edges) render invisibly so they can be
  // measured; they appear once the relayout with real sizes lands.
  const pending = (id: string) => !layout.sizes.has(id)
  const pendingIds = new Set<string>()

  const namespaceByKey = new Map(layout.snapshot.nodes.map((node) => [resourceKey(node.ref), node.ref.namespace]))
  const rects: GroupRect[] = layout.namespaceRects.map((rect) => ({...rect, children: []}))
  const rectByNamespace = new Map(rects.map((rect) => [rect.ns, rect]))
  const ungrouped = []
  for (const node of flow.nodes) {
    const ns = namespaceByKey.get(node.id) ?? ''
    if (pending(node.id)) {
      pendingIds.add(node.id)
      if (rectByNamespace.has(ns)) pendingIds.add(namespaceGroupNodeId(ns))
    }
    const rect = rectByNamespace.get(ns)
    if (rect) {
      rect.children.push(node)
    } else {
      ungrouped.push(node)
    }
  }

  // Namespace boxes have no reading position, so they stay ahead of their children.
  const order = readingOrder(layout)
  const nodes = nestInNamespaceGroups(rects, ungrouped)
    .map((node): Node => (pendingIds.has(node.id) ? {...node, style: {...node.style, visibility: 'hidden'}} : node))
    .sort((a, b) => (order.get(a.id) ?? -1) - (order.get(b.id) ?? -1))

  const edges = flow.edges.map(
    (edge): RoutedEdge => ({
      ...edge,
      type: 'routed',
      data: {points: layout.edgeRoutes.get(edge.id) ?? []},
      hidden: pending(edge.source) || pending(edge.target),
    }),
  )

  return {edges, nodes}
}

// readingOrder numbers cards row by row along the flow direction, so Tab follows the drawing.
function readingOrder(layout: GraphLayout): Map<string, number> {
  const lr = layout.orientation === 'LR'
  const cards = [...layout.positions].map(([id, {x, y}]) => {
    const {width, height} = nodeSize(layout.sizes, id)
    return lr ? {id, rank: x, rankEnd: x + width, cross: y} : {id, rank: y, rankEnd: y + height, cross: x}
  })
  cards.sort((a, b) => a.rank - b.rank)

  // A card joins the current row while it overlaps every card already in it along the rank axis.
  const rows: (typeof cards)[] = []
  let rowEnd = -Infinity
  for (const card of cards) {
    if (card.rank >= rowEnd) {
      rows.push([])
      rowEnd = card.rankEnd
    } else {
      rowEnd = Math.min(rowEnd, card.rankEnd)
    }
    rows.at(-1)!.push(card)
  }

  const ordered = rows.flatMap((row) => row.sort((a, b) => a.cross - b.cross))
  return new Map(ordered.map((card, index) => [card.id, index]))
}

const arrowDirections = new Map<string, XYPosition>([
  ['ArrowUp', {x: 0, y: -1}],
  ['ArrowDown', {x: 0, y: 1}],
  ['ArrowLeft', {x: -1, y: 0}],
  ['ArrowRight', {x: 1, y: 0}],
])

// connectedNodeInDirection returns the node linked to fromId that lies most directly toward the arrow key.
export function connectedNodeInDirection(layout: GraphLayout, fromId: string, key: string): string | undefined {
  const direction = arrowDirections.get(key)
  if (!direction || !layout.positions.has(fromId)) return undefined

  const center = (id: string) => {
    const {x, y} = layout.positions.get(id)!
    const {width, height} = nodeSize(layout.sizes, id)
    return {x: x + width / 2, y: y + height / 2}
  }
  const from = center(fromId)

  let best: string | undefined
  let bestScore = Infinity
  for (const edge of layout.snapshot.edges) {
    const source = resourceKey(edge.from)
    const target = resourceKey(edge.to)
    const other = source === fromId ? target : target === fromId ? source : undefined
    if (!other || !layout.positions.has(other)) continue

    const to = center(other)
    const dx = to.x - from.x
    const dy = to.y - from.y
    const along = dx * direction.x + dy * direction.y
    if (along <= 0) continue

    // Sideways offset counts double so the most direct neighbor wins over a closer diagonal one.
    const score = along + 2 * Math.abs(dx * direction.y - dy * direction.x)
    if (score < bestScore) {
      best = other
      bestScore = score
    }
  }
  return best
}
