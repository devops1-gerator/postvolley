export const DEFAULT_ACCENT_COLOR = "#2563EB";

export function isHexColor(value: string): boolean {
  return /^#[\da-f]{6}$/i.test(value);
}

function toHsl(hex: string) {
  const value = hex.slice(1);
  const r = parseInt(value.slice(0, 2), 16) / 255;
  const g = parseInt(value.slice(2, 4), 16) / 255;
  const b = parseInt(value.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function applyAccentColor(color: string, dark: boolean) {
  if (!isHexColor(color)) return;
  const root = document.documentElement;
  const { h, s, l } = toHsl(color);
  const primary = `hsl(${h} ${s}% ${l}%)`;
  const contrast = luminance(color) > 0.179 ? "hsl(222 47% 11%)" : "hsl(0 0% 100%)";
  const tint = dark ? `hsl(${h} ${Math.min(s, 55)}% 23%)` : `hsl(${h} ${Math.min(s, 75)}% 95%)`;
  const disabled = dark ? `hsl(${h} ${Math.min(s, 60)}% 30%)` : `hsl(${h} ${Math.min(s, 70)}% 76%)`;
  const disabledForeground = dark ? "hsl(0 0% 100%)" : "hsl(222 47% 11%)";

  root.style.setProperty("--primary", primary);
  root.style.setProperty("--primary-foreground", contrast);
  root.style.setProperty("--primary-disabled", disabled);
  root.style.setProperty("--primary-disabled-foreground", disabledForeground);
  root.style.setProperty("--ring", primary);
  root.style.setProperty("--accent", tint);
  root.style.setProperty("--accent-foreground", "var(--foreground)");
  root.style.setProperty("--sidebar-primary", primary);
  root.style.setProperty("--sidebar-primary-foreground", contrast);
  root.style.setProperty("--sidebar-accent", tint);
  root.style.setProperty("--sidebar-accent-foreground", "var(--sidebar-foreground)");
  root.style.setProperty("--sidebar-ring", primary);
  root.style.setProperty("--chart-1", primary);
  root.style.setProperty("--app-color-primary", color.toUpperCase());
}
