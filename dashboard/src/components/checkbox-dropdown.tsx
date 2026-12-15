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

import {DropdownMenu} from 'radix-ui'

interface CheckboxDropdownProps {
  id: string
  label: string
  options: string[]
  selected: Set<string>
  onToggle: (option: string) => void
  allLabel?: string
}

// summarizeSelection builds the trigger button's label: a placeholder when
// nothing is selected (meaning "no filter applied"), the single value when
// exactly one option is picked, and a count otherwise.
function summarizeSelection(selected: Set<string>, allLabel: string): string {
  if (selected.size === 0) return allLabel
  if (selected.size === 1) return [...selected][0]
  return `${selected.size} selected`
}

// CheckboxDropdown is a multi-select menu built on Radix DropdownMenu, which
// provides keyboard navigation, typeahead, focus return and collision-aware
// placement. The menu stays open while toggling so several options can be
// picked in one go.
export function CheckboxDropdown({id, label, options, selected, onToggle, allLabel = 'All'}: CheckboxDropdownProps) {
  return (
    <div className="filter-group">
      <label className="filter-label" htmlFor={id}>{label}</label>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger className="filter-select checkbox-dropdown-trigger" id={id}>
          {summarizeSelection(selected, allLabel)}
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="start"
            aria-label={label}
            className="checkbox-dropdown-panel"
            collisionPadding={8}
            sideOffset={4}
          >
            {options.map((option) => (
              <DropdownMenu.CheckboxItem
                checked={selected.has(option)}
                className="checkbox-dropdown-option"
                key={option}
                onCheckedChange={() => onToggle(option)}
                onSelect={(event) => event.preventDefault()}
              >
                <span aria-hidden="true" className="checkbox-dropdown-box">
                  <DropdownMenu.ItemIndicator>✓</DropdownMenu.ItemIndicator>
                </span>
                {option}
              </DropdownMenu.CheckboxItem>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  )
}
