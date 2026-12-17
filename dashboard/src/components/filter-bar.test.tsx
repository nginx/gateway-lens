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

import {fireEvent, render, screen} from '@testing-library/react'
import {describe, expect, it, vi} from 'vitest'

import {FilterBar, type FilterProps} from './filter-bar'

function renderFilterBar(overrides: Partial<FilterProps> = {}) {
  const props: FilterProps = {
    kinds: ['Gateway', 'HTTPRoute'],
    namespaces: ['default'],
    gatewayClasses: ['nginx'],
    collapsibleKinds: new Set(),
    hiddenKinds: new Set(),
    namespaceFilter: new Set(),
    gatewayClassFilter: new Set(),
    searchFilter: '',
    collapsedKinds: new Set(),
    expandedGroups: new Set(),
    onToggleKind: vi.fn(),
    onHideAllKinds: vi.fn(),
    onShowAllKinds: vi.fn(),
    onToggleCollapsedKind: vi.fn(),
    onRecollapseGroup: vi.fn(),
    onToggleNamespace: vi.fn(),
    onToggleGatewayClass: vi.fn(),
    onSearchChange: vi.fn(),
    ...overrides,
  }
  render(<FilterBar {...props} />)
  return props
}

describe('FilterBar', () => {
  it('renders a chip per kind that toggles that kind', () => {
    const props = renderFilterBar({hiddenKinds: new Set(['HTTPRoute'])})

    expect(screen.getByRole('button', {name: 'Gateway'})).toHaveClass('filter-chip--visible')
    expect(screen.getByRole('button', {name: 'HTTPRoute'})).toHaveClass('filter-chip--hidden')

    fireEvent.click(screen.getByRole('button', {name: 'HTTPRoute'}))
    expect(props.onToggleKind).toHaveBeenCalledWith('HTTPRoute')
  })

  it('disables "Select all" when every kind is shown', () => {
    const props = renderFilterBar()

    expect(screen.getByRole('button', {name: 'Select all'})).toBeDisabled()
    fireEvent.click(screen.getByRole('button', {name: 'Deselect all'}))
    expect(props.onHideAllKinds).toHaveBeenCalledOnce()
  })

  it('disables "Deselect all" when every kind is hidden', () => {
    const props = renderFilterBar({hiddenKinds: new Set(['Gateway', 'HTTPRoute'])})

    expect(screen.getByRole('button', {name: 'Deselect all'})).toBeDisabled()
    fireEvent.click(screen.getByRole('button', {name: 'Select all'}))
    expect(props.onShowAllKinds).toHaveBeenCalledOnce()
  })

  it('disables both bulk buttons when there are no kinds', () => {
    renderFilterBar({kinds: []})

    expect(screen.getByRole('button', {name: 'Deselect all'})).toBeDisabled()
    expect(screen.getByRole('button', {name: 'Select all'})).toBeDisabled()
  })

  it('shows a collapse toggle only for visible collapsible kinds', () => {
    const props = renderFilterBar({collapsibleKinds: new Set(['HTTPRoute'])})

    expect(screen.queryByTitle('Collapse Gateway nodes into a group')).toBeNull()
    const toggle = screen.getByTitle('Collapse HTTPRoute nodes into a group')
    expect(toggle).toHaveTextContent('▾')

    fireEvent.click(toggle)
    expect(props.onToggleCollapsedKind).toHaveBeenCalledWith('HTTPRoute')
  })

  it('hides the collapse toggle when the kind is hidden', () => {
    renderFilterBar({collapsibleKinds: new Set(['HTTPRoute']), hiddenKinds: new Set(['HTTPRoute'])})

    expect(screen.queryByTitle(/HTTPRoute nodes/)).toBeNull()
  })

  it('lists expanded groups of a collapsed kind as chips that re-collapse them', () => {
    const props = renderFilterBar({
      collapsibleKinds: new Set(['HTTPRoute']),
      collapsedKinds: new Set(['HTTPRoute']),
      expandedGroups: new Set(['HTTPRoute|apps', 'HTTPRoute|', 'Service|apps']),
    })

    expect(screen.getByTitle('Expand HTTPRoute nodes')).toHaveTextContent('▸')
    expect(screen.getByRole('button', {name: 'apps ✕'})).toBeInTheDocument()
    expect(screen.getByRole('button', {name: '(cluster) ✕'})).toHaveAttribute('title', 'Re-collapse HTTPRoute in cluster-scoped')
    expect(screen.getAllByRole('button', {name: /✕$/})).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', {name: 'apps ✕'}))
    expect(props.onRecollapseGroup).toHaveBeenCalledWith('HTTPRoute', 'apps')
  })

  it('shows namespace and GatewayClass filters only when there is more than one option', () => {
    renderFilterBar()

    expect(screen.queryByRole('button', {name: 'Namespace'})).toBeNull()
    expect(screen.queryByRole('button', {name: 'GatewayClass'})).toBeNull()
  })

  it('wires the namespace and GatewayClass dropdowns to their callbacks', () => {
    const props = renderFilterBar({
      namespaces: ['apps', 'infra'],
      gatewayClasses: ['nginx', 'other'],
      gatewayClassFilter: new Set(['other']),
    })

    expect(screen.getByRole('button', {name: 'Namespace'})).toHaveTextContent('All')
    expect(screen.getByRole('button', {name: 'GatewayClass'})).toHaveTextContent('other')

    fireEvent.keyDown(screen.getByRole('button', {name: 'Namespace'}), {key: 'Enter'})
    fireEvent.click(screen.getByRole('menuitemcheckbox', {name: 'infra'}))
    expect(props.onToggleNamespace).toHaveBeenCalledWith('infra')
  })

  it('reports search input changes', () => {
    const props = renderFilterBar({searchFilter: 'gw'})

    const search = screen.getByRole('textbox', {name: 'Search'})
    expect(search).toHaveValue('gw')

    fireEvent.change(search, {target: {value: 'default/gw'}})
    expect(props.onSearchChange).toHaveBeenCalledWith('default/gw')
  })
})
