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

import type {DashboardPayload} from '../types'
import {TopBar} from './top-bar'

function node(kind: string, name: string) {
  return {ref: {group: 'gateway.networking.k8s.io', kind, namespace: 'default', name}, attributes: {}}
}

function countTexts(): string[] {
  const region = screen.getByRole('region', {name: 'Gateway API resource counts'})
  return [...region.children].map((item) => item.textContent ?? '')
}

describe('TopBar', () => {
  it('shows zero counts before data loads', () => {
    render(<TopBar colorScheme="light" onColorSchemeModeChange={() => {}} payload={null} />)

    expect(countTexts()).toEqual(['0 GatewayClasses', '0 Gateways', '0 Routes', '0 ReferenceGrants'])
  })

  it('shows resource counts from the payload', () => {
    const payload: DashboardPayload = {
      generatedAt: '2026-12-15T00:00:00Z',
      nodes: [node('GatewayClass', 'nginx'), node('Gateway', 'gw'), node('HTTPRoute', 'a'), node('GRPCRoute', 'b')],
      edges: [],
    }
    render(<TopBar colorScheme="light" onColorSchemeModeChange={() => {}} payload={payload} />)

    expect(countTexts()).toEqual(['1 GatewayClass', '1 Gateway', '2 Routes', '0 ReferenceGrants'])
    expect(screen.queryByRole('button', {name: /more/})).toBeNull()
  })

  it('puts extra resource kinds behind a "more" popover', () => {
    const payload: DashboardPayload = {
      generatedAt: '2026-12-15T00:00:00Z',
      nodes: [node('Gateway', 'gw'), node('BackendTLSPolicy', 'a'), node('BackendTLSPolicy', 'b'), node('ClientTLSPolicy', 'c')],
      edges: [],
    }
    render(<TopBar colorScheme="light" onColorSchemeModeChange={() => {}} payload={payload} />)

    expect(countTexts()).toEqual(['0 GatewayClasses', '1 Gateway', '0 Routes', '0 ReferenceGrants', '+2 more'])

    fireEvent.click(screen.getByRole('button', {name: '+2 more'}))

    const panel = screen.getByRole('dialog', {name: 'More resource counts'})
    expect([...panel.children].map((item) => item.textContent)).toEqual(['2 BackendTLSPolicies', '1 ClientTLSPolicy'])
  })

  it('marks the active theme and reports theme changes', () => {
    const onChange = vi.fn()
    render(<TopBar colorScheme="dark" onColorSchemeModeChange={onChange} payload={null} />)

    const light = screen.getByRole('button', {name: '☀️'})
    expect(light).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', {name: '🌙'})).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(light)
    expect(onChange).toHaveBeenCalledWith('light')
  })
})
