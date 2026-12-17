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

import type {DashboardEdge, DashboardNode} from '../types'
import {resourceKey} from './graph'

export function humanizeAttributeLabel(label: string): string {
  if (label.includes(' ')) {
    return label
  }
  const spaced = label
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

// splitRelationships divides a node's edges into those pointing at it and those leaving it.
export function splitRelationships(edges: DashboardEdge[], selectedNode: DashboardNode) {
  const selectedNodeKey = resourceKey(selectedNode.ref)
  const incoming: DashboardEdge[] = []
  const outgoing: DashboardEdge[] = []

  for (const edge of edges) {
    if (resourceKey(edge.to) === selectedNodeKey) {
      incoming.push(edge)
    } else {
      outgoing.push(edge)
    }
  }

  return {incoming, outgoing}
}
