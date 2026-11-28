import { useState } from "react";
import type { ReactNode } from "react";
import { call } from "../api/client";
import { useAction } from "../api/hooks";
import { Button } from "../ds/button";
import { Combobox } from "../ds/select";
import { ui } from "./ui";

type Picker = { key: string; name: string; providers: string[]; launch(provider: string): void };

function ProviderPicker({ name, providers, disabled, onPick, onCancel }: { name: string; providers: string[]; disabled: boolean; onPick(provider: string): void; onCancel(): void }) {
  const [provider, setProvider] = useState<string | null>(null);
  return <form className={ui.row} onSubmit={(event) => { event.preventDefault(); if (provider && !disabled) onPick(provider); }}>
    <Combobox label={`${name} provider`} options={providers.map((value) => ({ value, label: value }))} value={provider} onValueChange={setProvider}
      placeholder="Find a provider" empty="No provider with that name" disabled={disabled} />
    <Button type="submit" size="sm" variant="primary" disabled={disabled || !provider}>Log in</Button>
    <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
  </form>;
}

export function useLoginProviders() {
  const [picker, setPicker] = useState<Picker | null>(null);
  const begin = useAction(async (key: string, name: string, connector: string, launch: (provider?: string) => void) => {
    setPicker(null);
    const providers: string[] = await call("loginProviders", { params: { connector } });
    if (providers.length) setPicker({ key, name, providers, launch });
    else launch();
  });
  const view = (key: string, disabled: boolean): ReactNode => picker?.key === key
    && <ProviderPicker name={picker.name} providers={picker.providers} disabled={disabled}
      onPick={(provider) => { setPicker(null); picker.launch(provider); }} onCancel={() => setPicker(null)} />;
  return { begin, view };
}
