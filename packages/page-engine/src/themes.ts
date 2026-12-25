import type { Theme } from './model';

const fonts = {
  sans: "'Inter Variable', Inter, system-ui, sans-serif",
  serif: "'Source Serif 4', Georgia, serif",
  mono: 'ui-monospace, Menlo, monospace',
};

/** Restrained: clean type, one accent. The default for ordinary coursework. */
export const academicTheme: Theme = {
  name: 'Academic',
  colors: {
    ink: '#1f2a26', muted: '#5f6b64', paper: '#ffffff', surface: '#f4f5f1', 'surface-2': '#eceee8',
    line: '#d9ddd5', accent: '#2f5d50', 'accent-soft': '#e6efe9', 'accent-2': '#8a5a3c', 'accent-2-soft': '#f5ece4', highlight: '#fff0a8',
  },
  fonts,
  text: {
    display: { font: 'serif', size: 46, weight: 600, lineHeight: 1.05, tracking: -0.02, color: '$ink' },
    title: { font: 'serif', size: 34, weight: 600, lineHeight: 1.1, tracking: -0.015, color: '$ink' },
    heading: { font: 'sans', size: 19, weight: 650, lineHeight: 1.25, color: '$ink' },
    subheading: { font: 'sans', size: 15, weight: 650, lineHeight: 1.3, color: '$ink' },
    lead: { font: 'sans', size: 17, weight: 400, lineHeight: 1.45, color: '$muted' },
    body: { font: 'sans', size: 13.5, weight: 400, lineHeight: 1.55, color: '$ink', paragraphGap: 9 },
    label: { font: 'sans', size: 10.5, weight: 650, lineHeight: 1.3, tracking: 0.12, transform: 'uppercase', color: '$accent' },
    caption: { font: 'sans', size: 11, weight: 400, lineHeight: 1.4, color: '$muted' },
    stat: { font: 'sans', size: 30, weight: 700, lineHeight: 1.05, tracking: -0.02, color: '$ink' },
    quote: { font: 'serif', size: 18, weight: 400, lineHeight: 1.45, italic: true, color: '$ink' },
    small: { font: 'sans', size: 9.5, weight: 400, lineHeight: 1.4, color: '$muted' },
  },
};

/** Expressive: heavy grotesque headlines, saturated blue and coral (CMN316 explainer). */
export const expressiveTheme: Theme = {
  name: 'Expressive',
  colors: {
    ink: '#0f1834', muted: '#4c5675', paper: '#ffffff', surface: '#eef3ff', 'surface-2': '#dfe7fb',
    line: '#cfd6e6', accent: '#1d4cff', 'accent-soft': '#e8eeff', 'accent-2': '#ff7a5c', 'accent-2-soft': '#fff0ec', highlight: '#fff0a8',
  },
  fonts,
  text: {
    display: { font: 'sans', size: 64, weight: 850, lineHeight: 0.98, tracking: -0.045, color: '$ink' },
    title: { font: 'sans', size: 40, weight: 800, lineHeight: 1.04, tracking: -0.035, color: '$ink' },
    heading: { font: 'sans', size: 24, weight: 700, lineHeight: 1.2, tracking: -0.015, color: '$ink' },
    subheading: { font: 'sans', size: 15, weight: 650, lineHeight: 1.3, color: '$ink' },
    lead: { font: 'sans', size: 20, weight: 400, lineHeight: 1.35, color: '$muted' },
    body: { font: 'sans', size: 15, weight: 400, lineHeight: 1.36, color: '$muted', paragraphGap: 10 },
    label: { font: 'sans', size: 12, weight: 700, lineHeight: 1.3, tracking: 0.14, transform: 'uppercase', color: '$accent' },
    caption: { font: 'sans', size: 12, weight: 400, lineHeight: 1.4, color: '$muted' },
    stat: { font: 'sans', size: 40, weight: 800, lineHeight: 1, tracking: -0.035, color: '$ink' },
    quote: { font: 'serif', size: 20, weight: 400, lineHeight: 1.4, italic: true, color: '$ink' },
    small: { font: 'sans', size: 10, weight: 400, lineHeight: 1.4, color: '$muted' },
  },
};

/** Polished: evergreen and lime with a serif accent (CRI500 reflection). */
export const polishedTheme: Theme = {
  name: 'Polished',
  colors: {
    ink: '#193d36', muted: '#5a6d5e', paper: '#f5f2e9', surface: '#ebe7da', 'surface-2': '#e1dccb',
    line: '#c9d0c3', accent: '#728346', 'accent-soft': '#e3edac', 'accent-2': '#193d36', 'accent-2-soft': '#dfe7e2', highlight: '#e3edac',
  },
  fonts,
  text: {
    display: { font: 'sans', size: 56, weight: 700, lineHeight: 1.04, tracking: -0.035, color: '$ink' },
    title: { font: 'sans', size: 38, weight: 700, lineHeight: 1.08, tracking: -0.03, color: '$ink' },
    heading: { font: 'sans', size: 21, weight: 700, lineHeight: 1.25, color: '$ink' },
    subheading: { font: 'sans', size: 15, weight: 700, lineHeight: 1.3, color: '$ink' },
    lead: { font: 'serif', size: 20, weight: 400, lineHeight: 1.4, italic: true, color: '$ink' },
    body: { font: 'sans', size: 15.5, weight: 400, lineHeight: 1.6, color: '$ink', paragraphGap: 10 },
    label: { font: 'sans', size: 10, weight: 700, lineHeight: 1.6, tracking: 0.13, transform: 'uppercase', color: '$muted' },
    caption: { font: 'sans', size: 11, weight: 400, lineHeight: 1.4, color: '$muted' },
    stat: { font: 'sans', size: 34, weight: 700, lineHeight: 1, tracking: -0.02, color: '$ink' },
    quote: { font: 'serif', size: 22, weight: 400, lineHeight: 1.35, italic: true, color: '$ink' },
    small: { font: 'sans', size: 10, weight: 400, lineHeight: 1.4, color: '$muted' },
  },
};

export const builtinThemes = [academicTheme, polishedTheme, expressiveTheme] as const;

/**
 * Restyle a document theme while keeping its own extra colors.
 * Role styles come from the new theme; colors the old theme defined and the new one lacks survive.
 */
export function swapTheme(current: Theme, next: Theme): Theme {
  return { ...next, colors: { ...current.colors, ...next.colors }, fonts: { ...current.fonts, ...next.fonts } };
}
