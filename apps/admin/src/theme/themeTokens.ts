export type AdminTheme = "light" | "dark";

export interface ChartPaletteTokens {
  midnight: string;
  slate: string;
  sky: string;
  fog: string;
  camel: string;
  sand: string;
  emerald: string;
  mint: string;
  amber: string;
  rose: string;
  track: string;
  cardFill: string;
  cardHoverFill: string;
  cardStroke: string;
  gridStroke: string;
  hubFill: string;
  hubStroke: string;
  svgPrimaryText: string;
  svgSecondaryText: string;
  thumbnailBg: string;
}

export const LIGHT_CHART_TOKENS: ChartPaletteTokens = {
  midnight: "#071739",
  slate: "#4B6382",
  sky: "#7393B3",
  fog: "#CDD5DB",
  camel: "#A68868",
  sand: "#D4A872",
  emerald: "#059669",
  mint: "#10B981",
  amber: "#D97706",
  rose: "#BE123C",
  track: "#DCE3EB",
  cardFill: "#FAF8F5",
  cardHoverFill: "#FFFFFF",
  cardStroke: "#C2CDD8",
  gridStroke: "#9DB0C4",
  hubFill: "#A68868",
  hubStroke: "#FAF8F5",
  svgPrimaryText: "#071739",
  svgSecondaryText: "#4B6382",
  thumbnailBg: "#ECE6DC",
};

export const DARK_CHART_TOKENS: ChartPaletteTokens = {
  midnight: "#93C5FD", // Luminous ice-blue so dark navy slices & legend dots shine on #101D36 cards
  slate: "#6B8BAE",
  sky: "#A4B5C4",
  fog: "#475B75",
  camel: "#C59B6D",
  sand: "#E3C39D",
  emerald: "#34D399",
  mint: "#10B981",
  amber: "#FBBF24",
  rose: "#FB7185",
  track: "#1D2F54",
  cardFill: "#101D36",
  cardHoverFill: "#172A4D",
  cardStroke: "#2B4476",
  gridStroke: "#324D82",
  hubFill: "#E3C39D",
  hubStroke: "#081122",
  svgPrimaryText: "#F4EFE6",
  svgSecondaryText: "#A4B5C4",
  thumbnailBg: "#192A4C",
};

export function getChartTokens(theme: AdminTheme): ChartPaletteTokens {
  return theme === "dark" ? DARK_CHART_TOKENS : LIGHT_CHART_TOKENS;
}
