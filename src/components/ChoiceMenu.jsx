import { useState } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { CaretDown, Check } from '@phosphor-icons/react';

export default function ChoiceMenu({
  label, value, options, onChange, placeholder = 'Choose an option',
  disabled, className = '', icon: Icon, showCaret = true,
}) {
  const [trigger, setTrigger] = useState(null);
  const selected = options.find((option) => option.value === value)?.label ?? placeholder;
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger
        ref={setTrigger}
        type="button"
        className={`choice-trigger ${className}`}
        aria-label={`${label}, ${selected}`}
        disabled={disabled}
      >
        {Icon && <Icon size={17} />}
        <span>{selected}</span>
        {showCaret && <CaretDown size={13} />}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={trigger?.closest('dialog')}>
        <DropdownMenu.Content className="context-menu choice-menu" align="start" sideOffset={5} collisionPadding={10} aria-label={label}>
          <DropdownMenu.RadioGroup value={value} onValueChange={onChange}>
            {options.map((option) => (
              <DropdownMenu.RadioItem key={option.value} value={option.value} textValue={option.label} disabled={option.disabled}>
                <span>{option.label}</span>
                <DropdownMenu.ItemIndicator><Check size={15} /></DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
