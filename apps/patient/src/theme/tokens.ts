// Synced from packages/design-tokens/index.ts (run scripts/sync-tokens.sh after changing it).
// Screens never use raw colours or sizes: they import from here or from useTheme().

export const palette = {
  navy900: '#0B1F3A',
  navy700: '#1D3557',
  navy500: '#4A6285',
  teal600: '#0E8F8A',
  teal500: '#14A8A2',
  teal100: '#D6F2F0',
  mint50: '#EEFAF8',
  green600: '#1F9D63',
  amber600: '#D98A00',
  red600: '#D64545',
  blue600: '#2F6FDE',
  white: '#FFFFFF',
  gray50: '#F6F8FA',
  gray100: '#EDF1F5',
  gray300: '#C9D2DC',
  gray500: '#7A8794',
  ink: '#0B1F3A',
  dark900: '#0A1220',
  dark800: '#111B2E',
  dark700: '#1A2740',
};

export interface Theme {
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  textDisabled: string;
  primary: string;
  onPrimary: string;
  primarySoft: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
  dangerSoft: string;
  warningSoft: string;
  successSoft: string;
  infoSoft: string;
  overlay: string;
  isDark: boolean;
}

export const lightTheme: Theme = {
  bg: palette.gray50,
  surface: palette.white,
  surfaceAlt: palette.mint50,
  border: palette.gray100,
  textPrimary: palette.navy900,
  textSecondary: palette.navy500,
  textDisabled: palette.gray500,
  primary: palette.teal600,
  onPrimary: palette.white,
  primarySoft: palette.teal100,
  success: palette.green600,
  warning: palette.amber600,
  danger: palette.red600,
  info: palette.blue600,
  dangerSoft: '#FBE9E9',
  warningSoft: '#FFF3DB',
  successSoft: '#DFF5EA',
  infoSoft: '#E3ECFC',
  overlay: 'rgba(11,31,58,0.45)',
  isDark: false,
};

export const darkTheme: Theme = {
  bg: palette.dark900,
  surface: palette.dark800,
  surfaceAlt: palette.dark700,
  border: '#243452',
  textPrimary: '#EAF1F8',
  textSecondary: '#9FB0C6',
  textDisabled: '#7C8CA3',
  primary: palette.teal500,
  onPrimary: palette.dark900,
  primarySoft: '#0F3B3A',
  success: '#3DBE85',
  warning: '#F0A92E',
  danger: '#F06A6A',
  info: '#5B93F0',
  dangerSoft: '#3A1A1E',
  warningSoft: '#3A2D10',
  successSoft: '#12362A',
  infoSoft: '#16294A',
  overlay: 'rgba(0,0,0,0.6)',
  isDark: true,
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 16, xl: 24, pill: 999 } as const;
export const size = {
  touchMin: 48,
  buttonH: 52,
  inputH: 52,
  iconSm: 20,
  iconMd: 24,
  iconLg: 32,
  avatarSm: 40,
  avatarMd: 56,
  avatarLg: 96,
  bottomTabH: 64,
} as const;

// Font sizes scale with the user's accessibility text size (React Native default).
export const typography = {
  display: { fontSize: 28, lineHeight: 36, fontWeight: '700' as const },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '700' as const },
  heading: { fontSize: 18, lineHeight: 24, fontWeight: '600' as const },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' as const },
  bodyStrong: { fontSize: 16, lineHeight: 24, fontWeight: '600' as const },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '400' as const },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '500' as const },
};

export const elevation = {
  none: { shadowOpacity: 0, elevation: 0 },
  card: { shadowColor: '#0B1F3A', shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  sheet: { shadowColor: '#0B1F3A', shadowOpacity: 0.14, shadowRadius: 24, shadowOffset: { width: 0, height: -6 }, elevation: 8 },
};

export const motion = { fast: 150, base: 250, slow: 400 } as const;
export const breakpoints = { phone: 0, tablet: 768, desktop: 1100 } as const;

export type StatusTone = 'warning' | 'info' | 'primary' | 'success' | 'danger';
export const bookingStatusStyle: Record<string, { tone: StatusTone; label: string; icon: string }> = {
  requested: { tone: 'warning', label: 'Requested', icon: 'time-outline' },
  accepted: { tone: 'info', label: 'Accepted', icon: 'checkmark-circle-outline' },
  en_route: { tone: 'info', label: 'On the way', icon: 'navigate-outline' },
  arrived: { tone: 'info', label: 'Arrived', icon: 'location-outline' },
  in_progress: { tone: 'primary', label: 'In progress', icon: 'medkit-outline' },
  completed: { tone: 'success', label: 'Completed', icon: 'checkmark-done-outline' },
  rejected: { tone: 'danger', label: 'Rejected', icon: 'close-circle-outline' },
  cancelled_by_patient: { tone: 'danger', label: 'Cancelled', icon: 'close-circle-outline' },
  cancelled_by_doctor: { tone: 'danger', label: 'Cancelled by doctor', icon: 'close-circle-outline' },
  no_show: { tone: 'danger', label: 'No show', icon: 'alert-circle-outline' },
  rescheduled: { tone: 'warning', label: 'Rescheduled', icon: 'repeat-outline' },
};
