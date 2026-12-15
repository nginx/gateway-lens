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

import {render, screen} from '@testing-library/react'
import {describe, expect, it} from 'vitest'

import type {DashboardNode} from '../types'
import {YamlPanel} from './yaml-panel'

function yamlText() {
  return screen.getByRole('region', {name: 'Selected resource YAML'}).querySelector('pre')?.textContent
}

describe('YamlPanel', () => {
  it('asks to wait while topology data is loading', () => {
    render(<YamlPanel hasData={false} selectedNode={null} />)

    expect(yamlText()).toBe('Waiting for topology data.')
  })

  it('prompts to pick a resource once data has loaded', () => {
    render(<YamlPanel hasData selectedNode={null} />)

    expect(yamlText()).toBe('Click a resource in the graph to view its YAML.')
  })

  it('shows the selected resource manifest', () => {
    const manifest = 'apiVersion: gateway.networking.k8s.io/v1\nkind: Gateway\nmetadata:\n  name: gw\n'
    const node: DashboardNode = {
      ref: {group: 'gateway.networking.k8s.io', kind: 'Gateway', namespace: 'infra', name: 'gw'},
      attributes: {},
      manifest,
    }
    render(<YamlPanel hasData selectedNode={node} />)

    expect(yamlText()).toBe(manifest)
  })

  it('notes when the selected resource has no manifest', () => {
    const node: DashboardNode = {
      ref: {group: 'gateway.networking.k8s.io', kind: 'Gateway', namespace: 'infra', name: 'gw'},
      attributes: {},
    }
    render(<YamlPanel hasData selectedNode={node} />)

    expect(yamlText()).toBe('# Manifest unavailable for this resource')
  })
})
