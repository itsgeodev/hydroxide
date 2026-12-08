import { useState } from 'react';
import * as Popover from '@radix-ui/react-popover';

const channels = ['Red', 'Green', 'Blue'];

export default function ColorPicker({ label, value, onChange }) {
  const [trigger, setTrigger] = useState(null);
  const rgb = channels.map((_, index) => parseInt(value.slice(index * 2 + 1, index * 2 + 3), 16));
  return (
    <Popover.Root>
      <Popover.Trigger ref={setTrigger} type="button" className="color-picker-trigger"
        aria-label={`Choose ${label} color`} style={{ '--swatch': value }}>
        <span />
      </Popover.Trigger>
      <Popover.Portal container={trigger?.closest('dialog')}>
        <Popover.Content className="context-menu color-picker-menu" sideOffset={5} align="end" collisionPadding={12}
          aria-label={`${label} color picker`}>
          <strong>{label}</strong>
          {channels.map((channel, index) => (
            <label key={channel}>
              <span>{channel}</span>
              <input type="range" min={0} max={255} value={rgb[index]} onChange={(event) => {
                const next = rgb.map((part, offset) => offset === index ? Number(event.target.value) : part);
                onChange('#' + next.map((part) => part.toString(16).padStart(2, '0')).join(''));
              }} />
              <span aria-hidden="true">{rgb[index]}</span>
            </label>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
