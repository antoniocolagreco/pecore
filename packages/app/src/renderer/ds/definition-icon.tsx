import type { ReactNode } from "react";
import { IconTile, MaskIcon } from "./data";
import { BoxIcon, BookIcon, selectableAppIcons } from "./icons";
import type { IconSize } from "./icons";
import { IconSelect } from "./select";
import type { IconOption } from "./select";

export type DefinitionType = "node" | "workflow";
type IconLibrary = ReadonlyMap<string, string>;
export const defaultDefinitionIcon: Record<DefinitionType, string> = { node: "node-default", workflow: "workflow-default" };

export function definitionIconName(icons: IconLibrary | undefined, type: DefinitionType, name: string): string {
  const currentName: string = `${type}-${name}`;
  return icons?.has(currentName) ? currentName : defaultDefinitionIcon[type];
}

export function NodeIconTile({ size, children }: { size: IconSize | "lg"; children: ReactNode }) {
  return <IconTile size={size}>{children}</IconTile>;
}

export function DefinitionIcon({ icons, type, name, selected, size = "md" }: {
  icons: IconLibrary | undefined;
  type: DefinitionType;
  name: string;
  selected?: string;
  size?: IconSize | "lg";
}) {
  const icon: string = selected || definitionIconName(icons, type, name);
  const image: string | undefined = icons?.get(icon);
  const Glyph = selectableAppIcons.get(icon) ?? (type === "node" ? BoxIcon : BookIcon);
  const glyphSize: IconSize = size === "lg" ? "md" : size;
  const glyph = image ? <MaskIcon image={image} size={glyphSize} />
    : <Glyph size={glyphSize} />;
  return <NodeIconTile size={size}>{glyph}</NodeIconTile>;
}

export function DefinitionIconField({ icons, type, name, value, disabled, labelAction, onChange }: {
  icons: IconLibrary | undefined;
  type: DefinitionType;
  name: string;
  value: string;
  disabled: boolean;
  labelAction?: ReactNode;
  onChange(value: string): void;
}) {
  const defaultIcon: string = defaultDefinitionIcon[type];
  const selected: string = value || definitionIconName(icons, type, name);
  const available: Set<string> = new Set([...(icons?.keys() ?? []), ...selectableAppIcons.keys()]);
  available.delete(defaultIcon);
  if (value && value !== defaultIcon) available.add(value);
  const options: IconOption[] = [
    { value: defaultIcon, label: type === "node" ? "Box" : "Book", icon: <DefinitionIcon icons={icons} type={type} name={name} selected={defaultIcon} size="sm" /> },
    ...[...available].map((icon) => ({ value: icon, label: icon, icon: <DefinitionIcon icons={icons} type={type} name={name} selected={icon} size="sm" /> })),
  ];
  return <IconSelect label="Icon" labelAction={labelAction} value={selected} options={options} disabled={disabled} onValueChange={onChange} />;
}
