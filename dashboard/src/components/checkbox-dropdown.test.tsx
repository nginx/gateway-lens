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
import {describe, expect, it, vi} from 'vitest'

import {CheckboxDropdown} from './checkbox-dropdown'

describe('CheckboxDropdown', () => {
  it('shows the "all" label when nothing is selected', () => {
    render(
      <CheckboxDropdown
        allLabel="All"
        id="ns-filter"
        label="Namespace"
        onToggle={() => {}}
        options={['default', 'other']}
        selected={new Set()}
      />,
    )
    expect(screen.getByRole('button')).toHaveTextContent('All')
  })

  it('shows the single selected value on the trigger', () => {
    render(
      <CheckboxDropdown
        allLabel="All"
        id="ns-filter"
        label="Namespace"
        onToggle={() => {}}
        options={['default', 'other']}
        selected={new Set(['default'])}
      />,
    )
    expect(screen.getByRole('button')).toHaveTextContent('default')
  })

  it('shows a count when multiple values are selected', () => {
    render(
      <CheckboxDropdown
        allLabel="All"
        id="ns-filter"
        label="Namespace"
        onToggle={() => {}}
        options={['default', 'other']}
        selected={new Set(['default', 'other'])}
      />,
    )
    expect(screen.getByRole('button')).toHaveTextContent('2 selected')
  })

  it('is labelled by its visible label and opens a menu of checkbox items', () => {
    render(
      <CheckboxDropdown
        allLabel="All"
        id="ns-filter"
        label="Namespace"
        onToggle={() => {}}
        options={['default', 'other']}
        selected={new Set(['other'])}
      />,
    )

    const trigger = screen.getByRole('button', {name: 'Namespace'})
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
    expect(screen.queryByRole('menu')).toBeNull()

    fireEvent.keyDown(trigger, {key: 'Enter'})

    expect(screen.getByRole('menu', {name: 'Namespace'})).toBeTruthy()
    expect(trigger).toHaveAttribute('aria-controls', screen.getByRole('menu').id)
    expect(screen.getByRole('menuitemcheckbox', {name: 'default'})).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByRole('menuitemcheckbox', {name: 'other'})).toHaveAttribute('aria-checked', 'true')
  })

  it('focuses the first option on keyboard open and moves with arrow keys', async () => {
    render(
      <CheckboxDropdown
        allLabel="All"
        id="ns-filter"
        label="Namespace"
        onToggle={() => {}}
        options={['default', 'other']}
        selected={new Set()}
      />,
    )

    fireEvent.keyDown(screen.getByRole('button'), {key: 'ArrowDown'})
    const first = screen.getByRole('menuitemcheckbox', {name: 'default'})
    await waitFor(() => expect(first).toHaveFocus())

    fireEvent.keyDown(first, {key: 'ArrowDown'})
    await waitFor(() => expect(screen.getByRole('menuitemcheckbox', {name: 'other'})).toHaveFocus())
  })

  it('calls onToggle without closing the menu when an option is chosen', () => {
    const onToggle = vi.fn()
    render(
      <CheckboxDropdown
        allLabel="All"
        id="ns-filter"
        label="Namespace"
        onToggle={onToggle}
        options={['default', 'other']}
        selected={new Set()}
      />,
    )

    fireEvent.keyDown(screen.getByRole('button'), {key: 'Enter'})
    fireEvent.click(screen.getByRole('menuitemcheckbox', {name: 'default'}))

    expect(onToggle).toHaveBeenCalledWith('default')
    expect(screen.getByRole('menu')).toBeTruthy()
  })

  it('closes when clicking outside, preserving the selection', async () => {
    render(
      <div>
        <div data-testid="outside">outside</div>
        <CheckboxDropdown
          allLabel="All"
          id="ns-filter"
          label="Namespace"
          onToggle={() => {}}
          options={['default', 'other']}
          selected={new Set(['default'])}
        />
      </div>,
    )

    fireEvent.keyDown(screen.getByRole('button'), {key: 'Enter'})
    expect(screen.getByRole('menu')).toBeTruthy()

    // Radix attaches its outside-pointer listener on the next tick.
    await new Promise((resolve) => setTimeout(resolve, 0))
    fireEvent.pointerDown(screen.getByTestId('outside'))

    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(screen.getByRole('button')).toHaveTextContent('default')
  })

  it('closes on Escape and returns focus to the trigger', async () => {
    render(
      <CheckboxDropdown
        allLabel="All"
        id="ns-filter"
        label="Namespace"
        onToggle={() => {}}
        options={['default', 'other']}
        selected={new Set()}
      />,
    )

    const trigger = screen.getByRole('button')
    fireEvent.keyDown(trigger, {key: 'Enter'})
    fireEvent.keyDown(screen.getByRole('menuitemcheckbox', {name: 'default'}), {key: 'Escape'})

    expect(screen.queryByRole('menu')).toBeNull()
    await waitFor(() => expect(trigger).toHaveFocus())
  })
})
