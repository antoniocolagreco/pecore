import { z } from "zod";

export const Hue = z.enum([
  "red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal", "cyan", "sky",
  "blue", "indigo", "violet", "purple", "fuchsia", "pink", "rose", "gray",
]);
export type Hue = z.infer<typeof Hue>;

export type AgentColor = { readonly hue: Hue; readonly name: string; readonly agent: string };

export const agentColors: readonly AgentColor[] = [
  { hue: "red", name: "Red", agent: "Chris" },
  { hue: "orange", name: "Orange", agent: "Amber" },
  { hue: "amber", name: "Amber", agent: "Aura" },
  { hue: "yellow", name: "Yellow", agent: "Lena" },
  { hue: "lime", name: "Lime", agent: "Liam" },
  { hue: "green", name: "Green", agent: "Greta" },
  { hue: "emerald", name: "Emerald", agent: "Emmett" },
  { hue: "teal", name: "Teal", agent: "Talia" },
  { hue: "cyan", name: "Cyan", agent: "Aki" },
  { hue: "sky", name: "Sky", agent: "Azra" },
  { hue: "blue", name: "Blue", agent: "Cole" },
  { hue: "indigo", name: "Indigo", agent: "Indra" },
  { hue: "violet", name: "Violet", agent: "Violet" },
  { hue: "purple", name: "Purple", agent: "Perla" },
  { hue: "fuchsia", name: "Fuchsia", agent: "Magda" },
  { hue: "pink", name: "Pink", agent: "Rosie" },
  { hue: "rose", name: "Rose", agent: "Rosa" },
  { hue: "gray", name: "Gray", agent: "Sloane" },
];

export function hueVar(hue: Hue): string {
  return `var(--hue-${hue})`;
}
