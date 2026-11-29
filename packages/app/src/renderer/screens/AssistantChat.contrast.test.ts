import { agentColors } from "@pecore/schemas";
import { expect, it } from "vitest";
import chatStyles from "../ds/chat.module.css?raw";
import tokens from "../ds/tokens.css?inline";

type Rgba = [number, number, number, number];
type Theme = { name: string; vars: Record<string, string> };

function declarations(css: string, selector: string): Record<string, string> {
  const start: number = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`Missing ${selector}`);
  const open: number = css.indexOf("{", start);
  const close: number = css.indexOf("}", open);
  return Object.fromEntries(css.slice(open + 1, close).split(";").map((line) => line.trim()).filter(Boolean).map((line) => {
    const colon: number = line.indexOf(":");
    return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
  }));
}

function color(value: string): Rgba {
  const hex: RegExpExecArray | null = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return [parseInt(hex[1]!.slice(0, 2), 16), parseInt(hex[1]!.slice(2, 4), 16), parseInt(hex[1]!.slice(4, 6), 16), 1];
  const rgb: RegExpExecArray | null = /^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*([\d.]+)\s*\)$/.exec(value);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Number(rgb[4])];
  throw new Error(`Unsupported colour ${value}`);
}

function mix(over: Rgba, under: Rgba, weight: number): Rgba {
  return [over[0] * weight + under[0] * (1 - weight), over[1] * weight + under[1] * (1 - weight), over[2] * weight + under[2] * (1 - weight), 1];
}

function composite(over: Rgba, under: Rgba): Rgba {
  return mix([over[0], over[1], over[2], 1], under, over[3]);
}

function luminance(value: Rgba): number {
  const [r, g, b] = value.slice(0, 3).map((channel) => {
    const scaled: number = channel / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgba, b: Rgba): number {
  const first: number = luminance(a);
  const second: number = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function lightDark(value: string, dark: boolean): string {
  return /^light-dark\(([^,]+), ([^)]+)\)$/.exec(value)?.[dark ? 2 : 1] ?? value;
}

function themes(): Theme[] {
  const light: Record<string, string> = declarations(tokens, ":root");
  const dark: Record<string, string> = { ...light, ...declarations(tokens, ':root[data-theme="dark"]') };
  const list: Theme[] = [{ name: "default-light", vars: light }, { name: "default-dark", vars: dark }];
  for (const palette of ["autumn", "spring", "woodlands", "summer", "winter", "monochrome"]) {
    list.push({ name: `${palette}-light`, vars: { ...light, ...declarations(tokens, `:root[data-palette="${palette}-light"]`) } });
    list.push({ name: `${palette}-dark`, vars: { ...dark, ...declarations(tokens, `:root[data-palette="${palette}-dark"]`) } });
  }
  return list;
}

function panel(theme: Theme): Rgba {
  return mix(color(theme.vars["--surface"]!), color(theme.vars["--bg"]!), 0.55);
}

it("uses the panel, user bubble and tinted bubble backgrounds from the chat styles", () => {
  expect(chatStyles).toMatch(/\.region \{[^}]*background: color-mix\(in srgb, var\(--surface\) 55%, var\(--bg\)\);/s);
  expect(chatStyles).toMatch(/\.user \.bubble \{[^}]*background: var\(--fill\);/s);
  expect(chatStyles).toMatch(/\.tinted \.bubble \{[^}]*background: color-mix\(in srgb, var\(--bubble-tint\) 14%, transparent\);/s);
});

it("keeps the user bubble text at 4.5:1 or more in every built-in theme", () => {
  for (const theme of themes()) {
    const ratio: number = contrast(color(theme.vars["--text"]!), composite(color(theme.vars["--fill"]!), panel(theme)));
    expect(ratio, `${theme.name} user bubble`).toBeGreaterThanOrEqual(4.5);
  }
});

it("keeps tinted bubble text at 4.5:1 or more in every built-in theme", () => {
  for (const theme of themes()) {
    const text: Rgba = color(theme.vars["--text"]!);
    const ground: Rgba = panel(theme);
    const dark: boolean = theme.name.endsWith("-dark");
    const tints: string[] = [theme.vars["--accent"]!, ...agentColors.map(({ hue }) => lightDark(theme.vars[`--hue-${hue}`]!, dark))];
    for (const tint of tints) {
      expect(contrast(text, mix(color(tint), ground, 0.14)), `${theme.name} ${tint}`).toBeGreaterThanOrEqual(4.5);
    }
  }
});

it("keeps syntax colours at 4.5:1 or more on code backgrounds in every built-in theme", () => {
  for (const theme of themes()) {
    const dark: boolean = theme.name.endsWith("-dark");
    const ground: Rgba = composite(color(theme.vars["--fill"]!), panel(theme));
    for (const token of ["--code-name", "--code-string", "--code-number", "--code-keyword", "--code-comment"]) {
      const resolved: string = lightDark(theme.vars[token]!, dark);
      expect(contrast(color(resolved), ground), `${theme.name} ${token}`).toBeGreaterThanOrEqual(4.5);
    }
  }
});
