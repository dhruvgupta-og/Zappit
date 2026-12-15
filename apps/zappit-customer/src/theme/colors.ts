// Zappit design tokens ("Night shift"): navy surfaces, one amber action colour.
// Shared by the customer and partner apps; keep both copies identical.
export const colors = {
  primary: '#FFC107',
  primaryDark: '#FF9100',
  onPrimary: '#0B132B', // text and icons on amber

  bgColor: '#0B132B',
  cardBg: '#131E3A',
  raised: '#1A2747', // chips, icon buttons, inputs on cards
  navBg: '#0E1733',

  textMain: '#FFFFFF',
  textMuted: '#A3ADC2',
  textSubtle: '#7C88A6',

  borderColor: '#24314F',
  borderStrong: '#2C3A5E',
  divider: '#1E2A48',

  success: '#34D399',
  error: '#F87171',
  errorText: '#FCA5A5',
  warning: '#FFB74D',
  info: '#60A5FA',

  // Food app cues
  vegGreen: '#34D399',
  nonVegRed: '#F87171',
  ratingGreen: '#16A34A',
  offerBlue: '#2563EB',
  addGreen: '#16A34A', // "ADD" label and cart bar

  // Partner role accents
  storeAccent: '#34D399',
  deliveryAccent: '#FF9100',
  adminAccent: '#A78BFA',
  adminAccentText: '#C4B5FD',

  // Transparent tints
  overlay: 'rgba(0,0,0,0.6)',
  cardShadow: 'rgba(0,0,0,0.35)',
  primaryGlow: 'rgba(255,193,7,0.14)',
  successGlow: 'rgba(52,211,153,0.14)',
  warningGlow: 'rgba(255,145,0,0.16)',
  adminGlow: 'rgba(167,139,250,0.16)',
  errorGlow: 'rgba(248,113,113,0.12)',
};

// Order status → label and pill colours, used by every app surface
export const statusStyle: Record<string, { label: string; fg: string; bg: string }> = {
  pending: { label: 'Awaiting payment', fg: colors.textMuted, bg: colors.raised },
  confirmed: { label: 'New', fg: '#FFD54F', bg: colors.primaryGlow },
  preparing: { label: 'Preparing', fg: colors.adminAccentText, bg: colors.adminGlow },
  ready: { label: 'Ready', fg: '#93C5FD', bg: 'rgba(96,165,250,0.14)' },
  out_for_delivery: { label: 'On the way', fg: colors.warning, bg: colors.warningGlow },
  picked_up: { label: 'On the way', fg: colors.warning, bg: colors.warningGlow },
  delivered: { label: 'Delivered', fg: colors.success, bg: colors.successGlow },
  completed: { label: 'Delivered', fg: colors.success, bg: colors.successGlow },
  cancelled: { label: 'Cancelled', fg: colors.errorText, bg: colors.errorGlow },
};
