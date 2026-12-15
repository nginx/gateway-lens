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

import {Popover} from 'radix-ui'

import type {ColorScheme, ColorSchemeMode} from '../state/colorScheme'
import type {DashboardPayload} from '../types'
import {buildSummaryCards, coreSummaryCardCount, type SummaryCard} from '../graph/summary'

function ResourceCount({card}: {card: SummaryCard}) {
  return (
    <span className="resource-count">
      <strong>{card.value}</strong> {card.label}
    </span>
  )
}

function ResourceCounts({payload}: {payload: DashboardPayload | null}) {
  const cards = buildSummaryCards(payload ?? undefined)
  const core = cards.slice(0, coreSummaryCardCount)
  const extra = cards.slice(coreSummaryCardCount)

  return (
    <section aria-label="Gateway API resource counts" className="resource-counts">
      {core.map((card) => <ResourceCount card={card} key={card.label} />)}
      {extra.length > 0 ? (
        <Popover.Root>
          <Popover.Trigger className="resource-counts-more">+{extra.length} more</Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              align="start"
              aria-label="More resource counts"
              className="resource-counts-panel"
              collisionPadding={8}
              sideOffset={6}
            >
              {extra.map((card) => <ResourceCount card={card} key={card.label} />)}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      ) : null}
    </section>
  )
}

export function TopBar({
  payload,
  colorScheme,
  onColorSchemeModeChange,
}: {
  payload: DashboardPayload | null
  colorScheme: ColorScheme
  onColorSchemeModeChange: (mode: ColorSchemeMode) => void
}) {
  return (
    <header className="top-bar">
      <div className="top-bar-brand">
        <h1 className="top-bar-title">Gateway Lens</h1>
        <span className="top-bar-subtitle">Gateway API Dashboard</span>
      </div>

      <ResourceCounts payload={payload} />

      <div aria-label="Color theme" className="theme-toggle-group" role="group">
        <button
          aria-pressed={colorScheme === 'light'}
          className="theme-toggle-option"
          onClick={() => onColorSchemeModeChange('light')}
          title="Light theme"
          type="button"
        >
          ☀️
        </button>
        <button
          aria-pressed={colorScheme === 'dark'}
          className="theme-toggle-option"
          onClick={() => onColorSchemeModeChange('dark')}
          title="Dark theme"
          type="button"
        >
          🌙
        </button>
      </div>
    </header>
  )
}
