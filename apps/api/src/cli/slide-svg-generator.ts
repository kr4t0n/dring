interface SlideTheme {
  bg: string;
  surface: string;
  accent: string;
  accentSoft: string;
  text: string;
  muted: string;
  layoutStyle: 'editorial' | 'bold-cards' | 'data-grid' | 'minimal-split';
}

const THEMES: Record<string, SlideTheme> = {
  'Prism-Slide-v2': {
    bg: '#0F172A',
    surface: '#1E293B',
    accent: '#38BDF8',
    accentSoft: '#0EA5E9',
    text: '#F8FAFC',
    muted: '#94A3B8',
    layoutStyle: 'editorial',
  },
  'Atelier-Pro-4': {
    bg: '#FAF7F2',
    surface: '#FFFFFF',
    accent: '#C2410C',
    accentSoft: '#FDBA74',
    text: '#1C1917',
    muted: '#57534E',
    layoutStyle: 'minimal-split',
  },
  'Canvas-Nova': {
    bg: '#ECFDF5',
    surface: '#FFFFFF',
    accent: '#047857',
    accentSoft: '#6EE7B7',
    text: '#064E3B',
    muted: '#4B5563',
    layoutStyle: 'data-grid',
  },
  'DeckCraft-Lite': {
    bg: '#F8FAFC',
    surface: '#E2E8F0',
    accent: '#4F46E5',
    accentSoft: '#A5B4FC',
    text: '#1E293B',
    muted: '#64748B',
    layoutStyle: 'bold-cards',
  },
};

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function renderSyntheticSlideSvg(params: {
  modelName: string;
  trial: number;
  domain: string;
  taskTitle: string;
  slideIndex: number;
  slideCount: number;
  headline: string;
  bullets: string[];
  metricLabel: string;
  metricValue: string;
}): string {
  const theme = THEMES[params.modelName] ?? THEMES['DeckCraft-Lite']!;
  const slideNum = `${params.slideIndex + 1} / ${params.slideCount}`;
  const barHeights = [140, 210, 175, 260, 310].map(
    (h, idx) => Math.max(60, h + ((params.trial * 23 + idx * 17 + params.slideIndex * 31) % 70) - 35),
  );

  const bulletMarkup = params.bullets
    .map(
      (b, idx) => `
      <g transform="translate(96, ${340 + idx * 78})">
        <circle cx="8" cy="-6" r="5" fill="${theme.accent}" />
        <text x="28" y="0" font-family="Inter, system-ui, sans-serif" font-size="26" fill="${theme.text}" font-weight="500">${escapeXml(b)}</text>
      </g>`,
    )
    .join('');

  const barsMarkup = barHeights
    .map(
      (h, idx) => `
      <rect x="${810 + idx * 72}" y="${580 - h}" width="44" height="${h}" rx="6" fill="${idx === barHeights.length - 1 ? theme.accent : theme.accentSoft}" opacity="${idx === barHeights.length - 1 ? '1' : '0.65'}" />`,
    )
    .join('');

  if (params.slideIndex === 0) {
    // Cover slide
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <rect width="1280" height="720" fill="${theme.bg}" />
  <rect x="0" y="0" width="18" height="720" fill="${theme.accent}" />
  <rect x="860" y="84" width="336" height="552" rx="20" fill="${theme.surface}" />
  <circle cx="1028" cy="280" r="108" fill="${theme.accent}" opacity="0.18" />
  <circle cx="1028" cy="280" r="64" fill="${theme.accent}" opacity="0.9" />
  <text x="1028" y="456" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="52" font-weight="800" fill="${theme.text}">${escapeXml(params.metricValue)}</text>
  <text x="1028" y="498" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="18" font-weight="600" letter-spacing="2" fill="${theme.muted}">${escapeXml(params.metricLabel.toUpperCase())}</text>
  <text x="96" y="138" font-family="Inter, system-ui, sans-serif" font-size="18" font-weight="700" letter-spacing="3" fill="${theme.accent}">${escapeXml(params.domain.toUpperCase())} BRIEF</text>
  <text x="96" y="250" font-family="Inter, system-ui, sans-serif" font-size="58" font-weight="800" fill="${theme.text}">${escapeXml(params.taskTitle)}</text>
  <text x="96" y="328" font-family="Inter, system-ui, sans-serif" font-size="28" font-weight="400" fill="${theme.muted}">${escapeXml(params.headline)}</text>
  <line x1="96" y1="590" x2="780" y2="590" stroke="${theme.muted}" stroke-opacity="0.35" stroke-width="1.5" />
  <text x="96" y="636" font-family="Inter, system-ui, sans-serif" font-size="18" fill="${theme.muted}">Q4 Executive Deck</text>
  <text x="780" y="636" text-anchor="end" font-family="Inter, system-ui, sans-serif" font-size="18" fill="${theme.muted}">${slideNum}</text>
</svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <rect width="1280" height="720" fill="${theme.bg}" />
  <rect x="64" y="56" width="1152" height="608" rx="18" fill="${theme.surface}" />
  <rect x="96" y="96" width="120" height="6" rx="3" fill="${theme.accent}" />
  <text x="96" y="148" font-family="Inter, system-ui, sans-serif" font-size="16" font-weight="700" letter-spacing="2.4" fill="${theme.muted}">${escapeXml(params.domain.toUpperCase())} · ${escapeXml(params.taskTitle.toUpperCase())}</text>
  <text x="96" y="218" font-family="Inter, system-ui, sans-serif" font-size="42" font-weight="800" fill="${theme.text}">${escapeXml(params.headline)}</text>
  <line x1="96" y1="256" x2="1184" y2="256" stroke="${theme.muted}" stroke-opacity="0.25" stroke-width="1.5" />
  ${bulletMarkup}
  <rect x="780" y="294" width="388" height="316" rx="14" fill="${theme.bg}" />
  <text x="812" y="340" font-family="Inter, system-ui, sans-serif" font-size="16" font-weight="700" letter-spacing="1.6" fill="${theme.muted}">${escapeXml(params.metricLabel.toUpperCase())}</text>
  <text x="1138" y="342" text-anchor="end" font-family="Inter, system-ui, sans-serif" font-size="28" font-weight="800" fill="${theme.accent}">${escapeXml(params.metricValue)}</text>
  ${barsMarkup}
  <text x="1184" y="642" text-anchor="end" font-family="Inter, system-ui, sans-serif" font-size="16" font-weight="600" fill="${theme.muted}">${slideNum}</text>
</svg>`;
}
