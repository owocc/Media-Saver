/**
 * Material 3 baseline palette for a blue seed.
 *
 * The Android-native controls use the same seed through Expo UI's Host, while
 * React Native surfaces use these roles directly so the whole screen keeps a
 * consistent tonal hierarchy.
 */
export const materialTheme = {
  primary: '#415F91',
  onPrimary: '#FFFFFF',
  primaryContainer: '#D6E3FF',
  onPrimaryContainer: '#284777',
  secondary: '#565F71',
  onSecondary: '#FFFFFF',
  secondaryContainer: '#DAE2F9',
  onSecondaryContainer: '#131C2B',
  tertiary: '#705575',
  onTertiary: '#FFFFFF',
  tertiaryContainer: '#FAD8FD',
  onTertiaryContainer: '#28132D',
  background: '#F9F9FF',
  onBackground: '#191C20',
  surface: '#F9F9FF',
  surfaceContainerLowest: '#FFFFFF',
  surfaceContainerLow: '#F3F3FA',
  surfaceContainer: '#EDEEF4',
  surfaceContainerHigh: '#E7E8EE',
  surfaceContainerHighest: '#E1E2E8',
  surfaceVariant: '#E0E2EC',
  onSurface: '#191C20',
  onSurfaceVariant: '#44474F',
  outline: '#74777F',
  outlineVariant: '#C4C6D0',
  error: '#BA1A1A',
  onError: '#FFFFFF',
  errorContainer: '#FFDAD6',
  onErrorContainer: '#410002',
  inverseSurface: '#2E3036',
  inverseOnSurface: '#F0F0F7',
  success: '#386A20',
  successContainer: '#B9F397',
  onSuccessContainer: '#0F2106',
  warning: '#805600',
  warningContainer: '#FFDEA6',
  onWarningContainer: '#291800',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const shapes = {
  extraSmall: 4,
  small: 8,
  medium: 12,
  large: 16,
  extraLarge: 28,
  full: 999,
} as const;

export const nativeHostProps = {
  colorScheme: 'light' as const,
  seedColor: materialTheme.primary,
};
