import { PRICING_FIELDS } from '../../shared/model-pricing.js';
import ChoiceMenu from './ChoiceMenu.jsx';

const rateLabels = {
  perRequest: 'USD per request',
  input: 'Input USD per 1M tokens',
  output: 'Output USD per 1M tokens',
};
const billingOptions = [
  { value: '', label: 'Unconfigured' },
  { value: 'request', label: 'Flat rate per request' },
  { value: 'tokens', label: 'Input / output tokens' },
];

export default function ModelPricing({ model, onChange }) {
  const pricing = model.pricing;
  return (
    <div className="model-pricing-fields" role="group" aria-label={`Pricing for ${model.id}`}>
      <div className="settings-field">
        <span>Billing</span>
        <ChoiceMenu label="Billing" value={pricing?.mode || ''} options={billingOptions}
          onChange={(mode) => onChange(mode ? { mode } : undefined)} />
      </div>
      {pricing &&
        PRICING_FIELDS[pricing.mode].map((field) => (
          <label className="settings-field" key={field}>
            <span>{rateLabels[field]}</span>
            <input
              type="number"
              min="0"
              step="any"
              placeholder="Unset"
              value={pricing[field] ?? ''}
              onChange={(event) => {
                const { value, valueAsNumber, validity } = event.currentTarget;
                if (
                  validity.badInput ||
                  (value && (!Number.isFinite(valueAsNumber) || valueAsNumber < 0))
                )
                  return;
                onChange({ ...pricing, [field]: value ? valueAsNumber : undefined });
              }}
            />
          </label>
        ))}
    </div>
  );
}
