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

import {fireEvent, render, screen, waitFor} from '@testing-library/react'
import {beforeAll, describe, expect, it, vi} from 'vitest'

import type {DashboardNode, DashboardPayload} from '../types'
import {applyCollapsing, collapseGroupKey, resourceKey} from '../graph/graph'
import {GraphCanvas, type GraphCanvasProps} from './graph-canvas'

// jsdom has no Web Workers; elkjs ships an in-process worker with the same message API.
vi.mock('elkjs/lib/elk-worker.min.js?worker', async () => {
  // @ts-expect-error elkjs ships no typings for the worker script.
  const {Worker} = (await import('elkjs/lib/elk-worker.min.js')) as {Worker: new () => object}
  return {default: Worker}
})

beforeAll(() => {
  // React Flow and GraphCanvas observe element sizes, which jsdom doesn't implement.
  globalThis.ResizeObserver ??= class ResizeObserverStub implements ResizeObserver {
    readonly callback: ResizeObserverCallback
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

function makeNode(kind: string, name: string, namespace?: string): DashboardNode {
  return {ref: {group: 'gateway.networking.k8s.io', kind, namespace, name}, attributes: {}}
}

const gatewayClass = makeNode('GatewayClass', 'nginx')
const gateway = makeNode('Gateway', 'gw', 'infra')
const routes = [makeNode('HTTPRoute', 'a', 'apps'), makeNode('HTTPRoute', 'b', 'apps')]

const payload: DashboardPayload = {
  generatedAt: '',
  nodes: [gatewayClass, gateway, ...routes],
  edges: [
    {from: gateway.ref, to: gatewayClass.ref, type: 'relationship', detail: 'gatewayClassName'},
    ...routes.map((route) => ({from: route.ref, to: gateway.ref, type: 'relationship', detail: 'parentRef'})),
  ],
}

function renderCanvas(overrides: Partial<GraphCanvasProps> = {}) {
  const props: GraphCanvasProps = {
    graphPayload: payload,
    selectedKey: '',
    colorScheme: 'light',
    orientation: 'TB',
    onOrientationChange: vi.fn(),
    onSelectedKeyChange: vi.fn(),
    onExpandGroup: vi.fn(),
    onError: vi.fn(),
    ...overrides,
  }
  const result = render(<GraphCanvas {...props} />)
  return {props, ...result}
}

function nodeCard(text: string) {
  return screen.getByText(text).closest('.react-flow__node') as HTMLElement
}

describe('GraphCanvas', () => {
  it('renders a card per resource and a box per namespace after layout', async () => {
    const {container} = renderCanvas()

    await waitFor(() => expect(screen.getByText('infra/gw')).toBeInTheDocument())
    expect(screen.getByText('nginx')).toBeInTheDocument()
    expect(screen.getByText('apps/a')).toBeInTheDocument()
    expect(screen.getByText('apps/b')).toBeInTheDocument()
    expect([...container.querySelectorAll('.namespace-group-label')].map((el) => el.textContent).sort()).toEqual([
      'apps',
      'infra',
    ])
    expect(container.querySelectorAll('.react-flow__node[tabindex]')).toHaveLength(payload.nodes.length)
    expect(container.querySelectorAll('.react-flow__edge[tabindex]')).toHaveLength(0)
  })

  it('selects a clicked resource and clears the selection when it is clicked again', async () => {
    const gatewayKey = resourceKey(gateway.ref)
    const {props, rerender} = renderCanvas()
    await waitFor(() => expect(screen.getByText('infra/gw')).toBeInTheDocument())

    fireEvent.click(nodeCard('infra/gw'))
    await waitFor(() => expect(props.onSelectedKeyChange).toHaveBeenLastCalledWith(gatewayKey))

    rerender(<GraphCanvas {...props} selectedKey={gatewayKey} />)
    fireEvent.click(nodeCard('infra/gw'))
    await waitFor(() => expect(props.onSelectedKeyChange).toHaveBeenLastCalledWith(''))
  })

  it('toggles selection of the focused resource with Enter and Space', async () => {
    const gatewayKey = resourceKey(gateway.ref)
    const {props, rerender} = renderCanvas()
    await waitFor(() => expect(screen.getByText('infra/gw')).toBeInTheDocument())

    fireEvent.keyDown(nodeCard('infra/gw'), {key: 'Enter'})
    await waitFor(() => expect(props.onSelectedKeyChange).toHaveBeenLastCalledWith(gatewayKey))

    rerender(<GraphCanvas {...props} selectedKey={gatewayKey} />)
    fireEvent.keyDown(nodeCard('infra/gw'), {key: ' '})
    await waitFor(() => expect(props.onSelectedKeyChange).toHaveBeenLastCalledWith(''))
  })

  it('moves focus to a connected resource with the arrow keys', async () => {
    renderCanvas()
    await waitFor(() => expect(screen.getByText('infra/gw')).toBeInTheDocument())

    nodeCard('apps/a').focus()
    fireEvent.keyDown(nodeCard('apps/a'), {key: 'ArrowUp'})
    expect(document.activeElement).toBe(nodeCard('infra/gw'))

    // Nothing is connected above the Gateway, so focus stays put.
    fireEvent.keyDown(nodeCard('infra/gw'), {key: 'ArrowUp'})
    expect(document.activeElement).toBe(nodeCard('infra/gw'))
  })

  it('expands a collapsed group when its card is clicked', async () => {
    const {props} = renderCanvas({graphPayload: applyCollapsing(payload, new Set(['HTTPRoute']))})
    await waitFor(() => expect(screen.getByText('apps · Click to expand')).toBeInTheDocument())

    fireEvent.click(nodeCard('apps · Click to expand'))

    expect(props.onExpandGroup).toHaveBeenCalledWith(collapseGroupKey('HTTPRoute', 'apps'))
    expect(props.onSelectedKeyChange).not.toHaveBeenCalledWith(expect.stringContaining('__group__'))
  })

  it('marks the current orientation and reports orientation changes', () => {
    const {props} = renderCanvas({orientation: 'TB'})

    expect(screen.getByRole('button', {name: 'Top-to-bottom layout'})).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', {name: 'Left-to-right layout'})).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(screen.getByRole('button', {name: 'Left-to-right layout'}))
    expect(props.onOrientationChange).toHaveBeenCalledWith('LR')
  })

  it('offers a fullscreen toggle', () => {
    renderCanvas()

    expect(screen.getByRole('button', {name: 'Enter fullscreen'})).toBeInTheDocument()
  })

  it('toggles the minimap on and off', async () => {
    const {container} = renderCanvas()
    await waitFor(() => expect(screen.getByText('infra/gw')).toBeInTheDocument())
    expect(container.querySelector('.react-flow__minimap')).toBeNull()

    fireEvent.click(screen.getByRole('button', {name: 'Show minimap'}))
    expect(container.querySelector('.react-flow__minimap')).not.toBeNull()
    expect(screen.getByRole('button', {name: 'Hide minimap'})).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', {name: 'Hide minimap'}))
    expect(container.querySelector('.react-flow__minimap')).toBeNull()
  })

  it('renders nothing but the controls before data arrives', () => {
    const {container, props} = renderCanvas({graphPayload: null})

    expect(container.querySelectorAll('.react-flow__node')).toHaveLength(0)
    expect(props.onError).not.toHaveBeenCalled()
  })
})
