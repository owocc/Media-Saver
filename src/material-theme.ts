import type { MaterialColors } from '@expo/ui/jetpack-compose';

export type AppTheme = {
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  secondary: string;
  onSecondary: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  tertiary: string;
  onTertiary: string;
  tertiaryContainer: string;
  onTertiaryContainer: string;
  background: string;
  onBackground: string;
  surface: string;
  surfaceContainerLowest: string;
  surfaceContainerLow: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  surfaceContainerHighest: string;
  surfaceVariant: string;
  onSurface: string;
  onSurfaceVariant: string;
  outline: string;
  outlineVariant: string;
  error: string;
  onError: string;
  errorContainer: string;
  onErrorContainer: string;
  inverseSurface: string;
  inverseOnSurface: string;
  success: string;
  successContainer: string;
  onSuccessContainer: string;
  warning: string;
  warningContainer: string;
  onWarningContainer: string;
  isDark: boolean;
};

/**
 * Fallback palette used before the native Material You palette is available.
 * The running app replaces this with createMaterialTheme() on the first render.
 */
export const materialTheme: AppTheme = {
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
  isDark: false,
};

/**
 * Maps Expo UI's Material You palette to the app's semantic roles.
 * Material 3 does not define success/warning roles, so tertiary/secondary
 * tones provide theme-aware status colors while error keeps its native role.
 */
export function createMaterialTheme(colors: MaterialColors, isDark: boolean): AppTheme {
  return {
    primary: colors.primary,
    onPrimary: colors.onPrimary,
    primaryContainer: colors.primaryContainer,
    onPrimaryContainer: colors.onPrimaryContainer,
    secondary: colors.secondary,
    onSecondary: colors.onSecondary,
    secondaryContainer: colors.secondaryContainer,
    onSecondaryContainer: colors.onSecondaryContainer,
    tertiary: colors.tertiary,
    onTertiary: colors.onTertiary,
    tertiaryContainer: colors.tertiaryContainer,
    onTertiaryContainer: colors.onTertiaryContainer,
    background: colors.background,
    onBackground: colors.onBackground,
    surface: colors.surface,
    surfaceContainerLowest: colors.surfaceContainerLowest,
    surfaceContainerLow: colors.surfaceContainerLow,
    surfaceContainer: colors.surfaceContainer,
    surfaceContainerHigh: colors.surfaceContainerHigh,
    surfaceContainerHighest: colors.surfaceContainerHighest,
    surfaceVariant: colors.surfaceVariant,
    onSurface: colors.onSurface,
    onSurfaceVariant: colors.onSurfaceVariant,
    outline: colors.outline,
    outlineVariant: colors.outlineVariant,
    error: colors.error,
    onError: colors.onError,
    errorContainer: colors.errorContainer,
    onErrorContainer: colors.onErrorContainer,
    inverseSurface: colors.inverseSurface,
    inverseOnSurface: colors.inverseOnSurface,
    success: colors.tertiary,
    successContainer: colors.tertiaryContainer,
    onSuccessContainer: colors.onTertiaryContainer,
    warning: colors.secondary,
    warningContainer: colors.secondaryContainer,
    onWarningContainer: colors.onSecondaryContainer,
    isDark,
  };
}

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

/** Let Expo UI's Host use the Android system scheme and wallpaper palette. */
export const nativeHostProps = {} as const;
