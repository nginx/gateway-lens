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

import type {ReactNode} from 'react'
import type {DashboardEdge, DashboardNode, DashboardResourceRef} from '../types'
import {formatResource} from '../graph/graph'
import {humanizeAttributeLabel, splitRelationships} from '../graph/inspect'

interface InspectorItem {
  label: string
  value: string
}

export function hasAttributes(node: DashboardNode) {
  return Object.keys(node.attributes ?? {}).length > 0
}

export function hasDiagnostics(node: DashboardNode) {
  return (node.diagnostics ?? []).length > 0
}

export function InspectorSection({children, title}: {children: ReactNode; title: string}) {
  return (
    <section className="inspector-section">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

export function InspectorList({items}: {items: InspectorItem[]}) {
  return (
    <div className="inspector-list">
      {items.map((item) => {
        return (
          <article className="inspector-item" key={`${item.label}:${item.value}`}>
            <p>{item.label}</p>
            <strong>{item.value}</strong>
          </article>
        )
      })}
    </div>
  )
}

export function renderAttributes(node: DashboardNode) {
  const entries = Object.entries(node.attributes ?? {})
  if (!entries.length) {
    return <div className="empty-state">No resource attributes were attached.</div>
  }

  return (
    <InspectorList
      items={entries.map(([label, value]) => {
        return {label: humanizeAttributeLabel(label), value}
      })}
    />
  )
}

function resourceKey(ref: DashboardResourceRef) {
  return [ref.group, ref.kind, ref.namespace, ref.name].join('|')
}

function edgeKey(edge: DashboardEdge) {
  return `${resourceKey(edge.from)}->${resourceKey(edge.to)}:${edge.type}:${edge.detail}`
}

function RelationshipGroup({
  direction,
  edges,
  refSide,
}: {
  direction: string
  edges: DashboardEdge[]
  refSide: (edge: DashboardEdge) => DashboardResourceRef
}) {
  if (!edges.length) return null

  return (
    <div className="relationship-group">
      <p className="relationship-direction">{direction}</p>
      <ul className="relationship-list">
        {edges.map((edge) => {
          const ref = refSide(edge)
          return (
            <li className="relationship-row" key={edgeKey(edge)}>
              <span className="relationship-kind">{ref.kind}</span>
              <span className="relationship-label">{edge.detail || edge.type}</span>
              <span className="relationship-target">{formatResource(ref)}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export function renderRelationships(edges: DashboardEdge[], selectedNode: DashboardNode) {
  if (!edges.length) {
    return <div className="empty-state">No relationships for this resource.</div>
  }

  const {incoming, outgoing} = splitRelationships(edges, selectedNode)

  return (
    <div className="relationship-groups">
      <RelationshipGroup direction="Outgoing" edges={outgoing} refSide={(e) => e.to} />
      <RelationshipGroup direction="Incoming" edges={incoming} refSide={(e) => e.from} />
    </div>
  )
}

export function renderConditions(node: DashboardNode) {
  const conditions = node.conditions ?? []

  if (!conditions.length) {
    return <div className="empty-state">No Gateway API conditions are present.</div>
  }

  return (
    <div className="condition-list">
      {conditions.map((condition) => (
        <div key={`${condition.type}:${condition.status}:${condition.reason}`} className="condition-card">
          <div className="condition-header">
            <span className="condition-type">{condition.type}</span>
            <span className="condition-status">{condition.status}</span>
          </div>
          {condition.reason && <div className="condition-detail"><span className="condition-label">Reason:</span> {condition.reason}</div>}
          {condition.message && <div className="condition-detail">{condition.message}</div>}
        </div>
      ))}
    </div>
  )
}

export function renderDiagnostics(node: DashboardNode) {
  const diagnostics = node.diagnostics ?? []

  return (
    <div className="condition-list">
      {diagnostics.map((diagnostic) => (
        <div key={`${diagnostic.severity}:${diagnostic.reason}`} className="condition-card">
          <div className="condition-header">
            <span className="condition-type">{diagnostic.severity}</span>
          </div>
          {diagnostic.reason && <div className="condition-detail"><span className="condition-label">Reason:</span> {diagnostic.reason}</div>}
          {diagnostic.message && <div className="condition-detail">{diagnostic.message}</div>}
        </div>
      ))}
    </div>
  )
}

export function InspectorPanel({
  selectedNode,
  relatedEdges,
  hasData,
}: {
  selectedNode: DashboardNode | null
  relatedEdges: DashboardEdge[]
  hasData: boolean
}) {
  return (
    <aside className="inspector-panel">
      <div className="panel-header">
        <div>
          <p className="panel-kicker">Inspector</p>
          <h2>{selectedNode ? formatResource(selectedNode.ref) : 'No resource selected'}</h2>
        </div>
      </div>

      {selectedNode ? (
        <>
          <InspectorSection title="Identity">
            <InspectorList
              items={[
                {label: 'Kind', value: selectedNode.ref.kind},
                {label: 'Name', value: selectedNode.ref.name},
                {label: 'Namespace', value: selectedNode.ref.namespace || '-'},
                {label: 'API Group', value: selectedNode.ref.group || 'core'},
              ]}
            />
          </InspectorSection>

          {hasAttributes(selectedNode) ? (
            <InspectorSection title="Attributes">{renderAttributes(selectedNode)}</InspectorSection>
          ) : null}

          {selectedNode.ref.kind !== 'Service' ? (
            <InspectorSection title="Conditions">{renderConditions(selectedNode)}</InspectorSection>
          ) : null}

          {hasDiagnostics(selectedNode) ? (
            <InspectorSection title="Diagnostics">{renderDiagnostics(selectedNode)}</InspectorSection>
          ) : null}

          <InspectorSection title="Relationships">{renderRelationships(relatedEdges, selectedNode)}</InspectorSection>
        </>
      ) : (
        <div className="empty-state">
          {hasData ? 'Click a resource in the graph to inspect it.' : 'Waiting for topology data.'}
        </div>
      )}
    </aside>
  )
}
