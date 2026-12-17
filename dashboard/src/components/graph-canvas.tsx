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
  Background,
  BaseEdge,
  ControlButton,
  Controls,
  Handle,
  MiniMap,
  Panel,
  ReactFlow,
  Position,
  type Edge,
  type EdgeMouseHandler,
  type EdgeProps,
  type Node,
  type NodeMouseHandler,
  type OnNodesChange,
  type NodeProps,
  type ReactFlowInstance,
  type Viewport,
} from '@xyflow/react'
import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
// React Flow's base styles must load first so graph-canvas.css overrides win.
import '@xyflow/react/dist/style.css'
import './graph-canvas.css'

import type {ColorScheme} from '../state/colorScheme'
import type {DashboardPayload} from '../types'
import {
  applyEdgeHover,
  collapseGroupKey,
  isNamespaceGroupNodeId,
  resolveSelectedKey,
  type GraphOrientation,
  type GroupNodeData,
  type NamespaceGroupNodeData,
} from '../graph/graph'
import {
  buildGraph,
  computeLayout,
  connectedNodeInDirection,
  routePath,
  type GraphLayout,
  type NodeSizes,
  type RoutedEdge,
} from '../graph/layout'
import {nodeColor} from '../graph/theme'

// Automatic fits stop here so large graphs stay legible; the Fit View button can still zoom out further.
const autoFitOptions = {minZoom: 0.5}

type ResourceNodeData = {
  displayName: string
  detailText?: string
  hasNegativeCondition: boolean
  kind: string
  readinessBadge?: string
}

// React Flow only draws edges between nodes that have handles; routed edges ignore their position.
function EdgeAnchors() {
  return (
    <>
      <Handle className="resource-handle" position={Position.Top} type="target" />
      <Handle className="resource-handle" position={Position.Bottom} type="source" />
    </>
  )
}

const nodeTypes = {
  resource: memo(function ResourceNode({data}: NodeProps<Node<ResourceNodeData>>) {
    return (
      <>
        <EdgeAnchors />
        <article className="flow-node-card">
          {data.hasNegativeCondition ? <span className="flow-node-alert">! Error Status</span> : null}
          <span className="flow-node-kind">{data.kind}</span>
          <strong>{data.displayName}</strong>
          {data.readinessBadge ? (
            <span
              className={
                data.hasNegativeCondition
                  ? 'flow-node-readiness flow-node-readiness-error'
                  : 'flow-node-readiness'
              }
            >
              {data.readinessBadge}
            </span>
          ) : null}
          {data.detailText ? <span className="flow-node-summary">{data.detailText}</span> : null}
        </article>
      </>
    )
  }),
  group: memo(function GroupNode({data}: NodeProps<Node<GroupNodeData>>) {
    return (
      <>
        <EdgeAnchors />
        <article className="flow-node-card flow-node-group">
          <span className="flow-node-kind">{data.kind}</span>
          <strong className="flow-node-group-count">{data.count}</strong>
          {data.namespace ? (
            <span className="flow-node-summary">{data.namespace} · Click to expand</span>
          ) : (
            <span className="flow-node-summary">Click to expand</span>
          )}
        </article>
      </>
    )
  }),
  namespaceGroup: memo(function NamespaceGroupNode({data}: NodeProps<Node<NamespaceGroupNodeData>>) {
    return (
      <div className="namespace-group-container">
        <span className="namespace-group-label">{data.namespace}</span>
      </div>
    )
  }),
}

const edgeTypes = {
  routed: memo(function RoutedEdgePath({data, markerEnd, style}: EdgeProps<RoutedEdge>) {
    return <BaseEdge markerEnd={markerEnd} path={routePath(data?.points ?? [])} style={style} />
  }),
}

export type GraphCanvasProps = {
  graphPayload: DashboardPayload | null
  selectedKey: string
  colorScheme: ColorScheme
  orientation: GraphOrientation
  onOrientationChange: (orientation: GraphOrientation) => void
  onSelectedKeyChange: (key: string) => void
  onExpandGroup: (groupKey: string) => void
  onError: (message: string) => void
}

export function GraphCanvas({
  graphPayload,
  selectedKey,
  colorScheme,
  orientation,
  onOrientationChange,
  onSelectedKeyChange,
  onExpandGroup,
  onError,
}: GraphCanvasProps) {
  const [flowNodes, setFlowNodes] = useState<Node[]>([])
  const [flowEdges, setFlowEdges] = useState<Edge[]>([])
  const [hoveredKey, setHoveredKey] = useState('')
  const [graphLayout, setGraphLayout] = useState<GraphLayout | null>(null)
  const [nodeSizes, setNodeSizes] = useState<NodeSizes>(() => new Map())

  const reactFlowInstanceRef = useRef<ReactFlowInstance | null>(null)
  const flowShellRef = useRef<HTMLDivElement | null>(null)
  const lastFitOrientationRef = useRef(orientation)
  const pendingOrientationFitRef = useRef(false)
  const fullscreenResizePendingRef = useRef(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [graphOverflows, setGraphOverflows] = useState(false)
  // A manual toggle only lasts until graphOverflows next changes; null means auto.
  const [minimapPreference, setMinimapPreference] = useState<boolean | null>(null)

  // Resolves the next selected key using the latest selectedKey without needing
  // it as an effect dependency (selectedKey is only read, not reacted to, here).
  const resolveNextSelectedKey = useEffectEvent((currentGraphPayload: DashboardPayload) => {
    return resolveSelectedKey(currentGraphPayload, selectedKey)
  })

  const reportError = useEffectEvent((message: string) => onError(message))

  // Layout is async, so it only re-runs when the graph or orientation
  // changes; selection/theme styling is applied on top in the effect below.
  useEffect(() => {
    if (!graphPayload) return

    let cancelled = false
    computeLayout(graphPayload, orientation, nodeSizes)
      .then((layout) => {
        if (!cancelled) setGraphLayout(layout)
      })
      .catch((error: unknown) => {
        if (!cancelled) reportError(`Graph layout failed: ${error instanceof Error ? error.message : String(error)}`)
      })

    return () => {
      cancelled = true
    }
  }, [graphPayload, orientation, nodeSizes])

  // Record rendered card sizes; a changed size re-runs layout so edges meet the real borders.
  const handleNodesChange = useCallback<OnNodesChange>((changes) => {
    const dimensionChanges = changes.getByType('dimensions')
    setNodeSizes((prev) => {
      let next: NodeSizes | undefined
      for (const change of dimensionChanges) {
        if (!change.dimensions || isNamespaceGroupNodeId(change.id)) continue
        const known = prev.get(change.id)
        const {width, height} = change.dimensions
        if (known && Math.abs(known.width - width) < 1 && Math.abs(known.height - height) < 1) continue
        next ??= new Map(prev)
        next.set(change.id, {width, height})
      }
      return next ?? prev
    })
  }, [])

  const syncSelectedKey = useEffectEvent((key: string) => onSelectedKeyChange(key))

  // Restyle the laid-out graph whenever the layout, selection, or theme changes.
  useEffect(() => {
    // Keep showing the previous graph until layout of the current one finishes.
    if (!graphPayload || graphLayout?.snapshot !== graphPayload || graphLayout.orientation !== orientation) return

    const nextSelectedKey = resolveNextSelectedKey(graphPayload)
    const graph = buildGraph(graphLayout, nextSelectedKey, colorScheme)

    if (lastFitOrientationRef.current !== orientation) {
      pendingOrientationFitRef.current = true
    }
    lastFitOrientationRef.current = orientation

    startTransition(() => {
      syncSelectedKey(nextSelectedKey)
      setFlowNodes(graph.nodes)
      setFlowEdges(graph.edges)
    })
  }, [graphPayload, selectedKey, colorScheme, orientation, graphLayout])

  useEffect(() => {
    if (!pendingOrientationFitRef.current) return
    pendingOrientationFitRef.current = false

    void reactFlowInstanceRef.current?.fitView({...autoFitOptions, duration: 300})
  }, [flowNodes])

  const displayedEdges = useMemo(
    () => applyEdgeHover(flowEdges, hoveredKey, colorScheme),
    [flowEdges, hoveredKey, colorScheme],
  )

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === flowShellRef.current)
      fullscreenResizePendingRef.current = true
    }

    document.addEventListener('fullscreenchange', handleFullscreenChange)

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange)
    }
  }, [])

  useEffect(() => {
    const shell = flowShellRef.current
    if (!shell) return

    const observer = new ResizeObserver(() => {
      if (!fullscreenResizePendingRef.current) return
      fullscreenResizePendingRef.current = false
      const padding = document.fullscreenElement === flowShellRef.current ? 0.75 : undefined
      void reactFlowInstanceRef.current?.fitView({...autoFitOptions, duration: 300, padding})
    })

    observer.observe(shell)

    return () => {
      observer.disconnect()
    }
  }, [])

  const toggleFullscreen = useCallback(() => {
    if (!flowShellRef.current) return

    if (document.fullscreenElement) {
      void document.exitFullscreen()
    } else {
      void flowShellRef.current.requestFullscreen()
    }
  }, [])

  const activateNode = (node: Node) => {
    if (!graphPayload) {
      return
    }

    // Namespace group containers are not selectable.
    if (isNamespaceGroupNodeId(node.id)) {
      return
    }

    // Clicking a group node expands that specific namespace group.
    if (node.type === 'group') {
      const groupData = node.data as GroupNodeData
      onExpandGroup(collapseGroupKey(groupData.kind, groupData.namespace ?? ''))
      return
    }

    const nextSelectedKey = node.id === selectedKey ? '' : node.id
    startTransition(() => {
      onSelectedKeyChange(nextSelectedKey)
    })
  }

  const handlePaneClick = () => {
    startTransition(() => {
      onSelectedKeyChange('')
    })
  }

  const handleNodeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target
    if (!(target instanceof HTMLElement) || !target.classList.contains('react-flow__node')) return
    const node = flowNodes.find((n) => n.id === target.dataset.id)
    if (!node) return

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      activateNode(node)
      return
    }

    if (!event.key.startsWith('Arrow')) return
    event.preventDefault()
    const neighborId = graphLayout ? connectedNodeInDirection(graphLayout, node.id, event.key) : undefined
    const nodeElements = [...(flowShellRef.current?.querySelectorAll<HTMLElement>('.react-flow__node') ?? [])]
    nodeElements.find((element) => element.dataset.id === neighborId)?.focus()
  }

  const handleNodeMouseEnter: NodeMouseHandler = (_, node) => {
    if (isNamespaceGroupNodeId(node.id)) return
    setHoveredKey(node.id)
  }

  const handleEdgeMouseEnter: EdgeMouseHandler = (_, edge) => {
    setHoveredKey(edge.id)
  }

  const clearHover = useCallback(() => {
    setHoveredKey('')
  }, [])

  const updateGraphOverflow = (_: unknown, viewport: Viewport) => {
    const instance = reactFlowInstanceRef.current
    const shell = flowShellRef.current
    if (!instance || !shell) return
    const bounds = instance.getNodesBounds(instance.getNodes())
    const left = bounds.x * viewport.zoom + viewport.x
    const top = bounds.y * viewport.zoom + viewport.y
    const right = left + bounds.width * viewport.zoom
    const bottom = top + bounds.height * viewport.zoom
    // 1px slack absorbs rounding after a Fit View.
    const overflows = left < -1 || top < -1 || right > shell.clientWidth + 1 || bottom > shell.clientHeight + 1
    if (overflows === graphOverflows) return
    setGraphOverflows(overflows)
    setMinimapPreference(null)
  }

  const showMinimap = minimapPreference ?? graphOverflows

  const minimapNodeColor = (node: Node) =>
    isNamespaceGroupNodeId(node.id) ? 'transparent' : nodeColor((node.data as {kind: string}).kind, colorScheme).selectedStroke

  const minimapNodeStrokeColor = (node: Node) =>
    isNamespaceGroupNodeId(node.id) ? 'var(--color-chip-action-border)' : 'transparent'

  const centerOnMinimapPoint = (_: unknown, position: {x: number; y: number}) => {
    const instance = reactFlowInstanceRef.current
    if (!instance) return
    void instance.setCenter(position.x, position.y, {zoom: instance.getZoom(), duration: 200})
  }

  return (
    <div className="flow-shell" onKeyDown={handleNodeKeyDown} ref={flowShellRef}>
      <ReactFlow
        connectOnClick={false}
        // Tab moves between nodes only; arrow keys follow edges instead.
        edgesFocusable={false}
        edgesReconnectable={false}
        fitView
        fitViewOptions={autoFitOptions}
        // Low enough for Fit View to show large topologies whole.
        minZoom={0.1}
        edges={displayedEdges}
        nodes={flowNodes}
        nodesConnectable={false}
        nodesDraggable={false}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onInit={(instance) => {
          reactFlowInstanceRef.current = instance
        }}
        onEdgeMouseEnter={handleEdgeMouseEnter}
        onEdgeMouseLeave={clearHover}
        onMoveEnd={updateGraphOverflow}
        onNodeClick={(_, node) => activateNode(node)}
        onNodeMouseEnter={handleNodeMouseEnter}
        onNodeMouseLeave={clearHover}
        onNodesChange={handleNodesChange}
        onPaneClick={handlePaneClick}
        panOnScroll
        proOptions={{hideAttribution: true}}
      >
        <Background color={colorScheme === 'dark' ? 'rgba(200, 220, 210, 0.1)' : 'rgba(35, 63, 53, 0.12)'} gap={20} />
        <Controls showInteractive={false}>
          <ControlButton
            aria-label="Left-to-right layout"
            aria-pressed={orientation === 'LR'}
            className="orientation-switch-option"
            onClick={() => onOrientationChange('LR')}
            title="Left-to-right layout"
          >
            <RightArrowIcon />
          </ControlButton>
          <ControlButton
            aria-label="Top-to-bottom layout"
            aria-pressed={orientation === 'TB'}
            className="orientation-switch-option"
            onClick={() => onOrientationChange('TB')}
            title="Top-to-bottom layout"
          >
            <DownArrowIcon />
          </ControlButton>
        </Controls>
        {showMinimap ? (
          <MiniMap
            ariaLabel="Graph overview"
            nodeBorderRadius={22}
            nodeColor={minimapNodeColor}
            nodeStrokeColor={minimapNodeStrokeColor}
            nodeStrokeWidth={8}
            onClick={centerOnMinimapPoint}
            pannable
            position="top-right"
            zoomable
          />
        ) : null}
        <Panel className="canvas-actions" position="bottom-right">
          <button
            aria-label={showMinimap ? 'Hide minimap' : 'Show minimap'}
            aria-pressed={showMinimap}
            className="canvas-action-toggle"
            onClick={() => setMinimapPreference(!showMinimap)}
            title={showMinimap ? 'Hide minimap' : 'Show minimap'}
            type="button"
          >
            <MinimapIcon />
          </button>
          <button
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            className="canvas-action-toggle"
            onClick={toggleFullscreen}
            title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            type="button"
          >
            {isFullscreen ? <ExitFullscreenIcon /> : <EnterFullscreenIcon />}
          </button>
        </Panel>
      </ReactFlow>
    </div>
  )
}

function RightArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
      <path d="M2 10v4h12v4l8-6-8-6v4z" />
    </svg>
  )
}

function DownArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
      <path d="M10 2h4v12h4l-6 8-6-8h4z" />
    </svg>
  )
}

function MinimapIcon() {
  return (
    <svg fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
      <rect height="16" rx="2" width="20" x="2" y="4" />
      <rect height="6" width="8" x="11" y="11" />
    </svg>
  )
}

function EnterFullscreenIcon() {
  return (
    <svg fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
      <polyline points="15 3 21 3 21 9" />
      <polyline points="9 21 3 21 3 15" />
      <line x1="21" x2="14" y1="3" y2="10" />
      <line x1="3" x2="10" y1="21" y2="14" />
    </svg>
  )
}

function ExitFullscreenIcon() {
  return (
    <svg fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
      <polyline points="4 14 10 14 10 20" />
      <polyline points="20 10 14 10 14 4" />
      <line x1="14" x2="21" y1="10" y2="3" />
      <line x1="3" x2="10" y1="21" y2="14" />
    </svg>
  )
}
