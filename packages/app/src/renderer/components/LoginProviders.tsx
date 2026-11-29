import { useState } from "react";
import { Button } from "../ds/button";
import { Inline } from "../ds/layout";
import { Combobox } from "../ds/select";

export function ProviderPicker({ name, providers, disabled, onPick, onCancel }: { name: string; providers: string[]; disabled: boolean; onPick(provider: string): void; onCancel(): void }) {
  const [provider, setProvider] = useState<string | null>(null);
  return <form onSubmit={(event) => { event.preventDefault(); if (provider && !disabled) onPick(provider); }}>
    <Inline>
      <Combobox label={`${name} provider`} options={providers.map((value) => ({ value, label: value }))} value={provider} onValueChange={setProvider}
        placeholder="Find a provider" empty="No provider with that name" disabled={disabled} />
      <Button type="submit" size="sm" variant="primary" disabled={disabled || !provider}>Log in</Button>
      <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
    </Inline>
  </form>;
}
