import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator, Image, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleProp,
  Text as RNText, TextInput, TextInputProps, TextStyle, View, ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import { bookingStatusStyle, elevation, radius, size, spacing, typography } from '@/theme/tokens';
import { initials } from '@/lib/format';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

// ---------- Text ----------
type Variant = keyof typeof typography;
export function Text({ variant = 'body', color, style, ...p }: React.ComponentProps<typeof RNText> & { variant?: Variant; color?: 'primary' | 'secondary' | 'danger' | 'success' | 'warning' | 'onPrimary' | 'disabled' }) {
  const t = useTheme();
  const c = color === 'secondary' ? t.textSecondary : color === 'danger' ? t.danger : color === 'success' ? t.success
    : color === 'warning' ? t.warning : color === 'onPrimary' ? t.onPrimary : color === 'primary' ? t.primary : color === 'disabled' ? t.textDisabled : t.textPrimary;
  // No numberOfLines by default: medical text and long names wrap instead of being cut off.
  return <RNText {...p} style={[typography[variant], { color: c }, style]} />;
}

// ---------- Screen ----------
export function Screen({
  children, scroll = true, onRefresh, refreshing = false, footer, padded = true, style, keyboard = false,
}: {
  children: React.ReactNode; scroll?: boolean; onRefresh?: () => void; refreshing?: boolean;
  footer?: React.ReactNode; padded?: boolean; style?: StyleProp<ViewStyle>; keyboard?: boolean;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const pad = padded ? { paddingHorizontal: spacing.lg } : null;
  const body = scroll ? (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={[{ paddingTop: spacing.md, paddingBottom: spacing.xl }, pad, style]}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.primary} /> : undefined}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[{ flex: 1, paddingTop: spacing.md }, pad, style]}>{children}</View>
  );
  const inner = (
    <>
      {body}
      {footer ? (
        <View style={{ padding: spacing.lg, paddingBottom: Math.max(spacing.lg, insets.bottom), backgroundColor: t.surface, borderTopWidth: 1, borderTopColor: t.border }}>
          {footer}
        </View>
      ) : null}
    </>
  );
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      {keyboard ? (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>{inner}</KeyboardAvoidingView>
      ) : inner}
    </View>
  );
}

// ---------- Button ----------
export function Button({
  title, onPress, variant = 'primary', icon, disabled, loading, style, accessibilityLabel,
}: {
  title: string; onPress: () => void | Promise<unknown>; variant?: 'primary' | 'secondary' | 'tertiary' | 'destructive';
  icon?: IconName; disabled?: boolean; loading?: boolean; style?: StyleProp<ViewStyle>; accessibilityLabel?: string;
}) {
  const t = useTheme();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  // Locks while the (async) handler runs so rapid taps cannot submit twice.
  const press = useCallback(async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await onPress();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, [onPress]);
  const isBusy = busy || !!loading;
  const off = disabled || isBusy;
  const bg = variant === 'primary' ? t.primary : variant === 'destructive' ? t.danger : variant === 'secondary' ? t.primarySoft : 'transparent';
  const fg = variant === 'primary' ? t.onPrimary : variant === 'destructive' ? '#FFFFFF' : t.primary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: off, busy: isBusy }}
      onPress={press}
      disabled={off}
      style={({ pressed }) => [
        { minHeight: size.buttonH, borderRadius: radius.md, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', paddingHorizontal: spacing.lg, gap: spacing.sm, opacity: off && !isBusy ? 0.5 : pressed ? 0.85 : 1 },
        style,
      ]}
    >
      {isBusy ? <ActivityIndicator color={fg} /> : icon ? <Ionicons name={icon} size={size.iconSm} color={fg} /> : null}
      <Text variant="bodyStrong" style={{ color: fg, flexShrink: 1, textAlign: 'center' }}>{title}</Text>
    </Pressable>
  );
}

// ---------- Input ----------
export const Input = React.forwardRef<React.ElementRef<typeof TextInput>, TextInputProps & { label: string; error?: string | null; hint?: string; prefix?: string }>(
  function Input({ label, error, hint, prefix, style, ...p }, ref) {
    const t = useTheme();
    const [focus, setFocus] = useState(false);
    return (
      <View style={{ marginBottom: spacing.lg }}>
        <Text variant="label" color="secondary" style={{ marginBottom: spacing.xs }}>{label}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: size.inputH, borderRadius: radius.md, borderWidth: 1.5, borderColor: error ? t.danger : focus ? t.primary : t.border, backgroundColor: t.surface, paddingHorizontal: spacing.md }}>
          {prefix ? <Text variant="body" color="secondary" style={{ marginRight: spacing.sm }}>{prefix}</Text> : null}
          <TextInput
            ref={ref}
            accessibilityLabel={label}
            placeholderTextColor={t.textDisabled}
            onFocus={(e) => { setFocus(true); p.onFocus?.(e); }}
            onBlur={(e) => { setFocus(false); p.onBlur?.(e); }}
            style={[{ flex: 1, minHeight: size.inputH, color: t.textPrimary, fontSize: typography.body.fontSize, paddingVertical: spacing.md }, style]}
            {...p}
          />
        </View>
        {error ? <Text variant="caption" color="danger" style={{ marginTop: spacing.xs }} accessibilityLiveRegion="polite">{error}</Text>
          : hint ? <Text variant="caption" color="secondary" style={{ marginTop: spacing.xs }}>{hint}</Text> : null}
      </View>
    );
  },
);

// ---------- Card ----------
export function Card({ children, onPress, style, accessibilityLabel }: { children: React.ReactNode; onPress?: () => void; style?: StyleProp<ViewStyle>; accessibilityLabel?: string }) {
  const t = useTheme();
  const base: ViewStyle = { backgroundColor: t.surface, borderRadius: radius.lg, padding: spacing.lg, borderWidth: 1, borderColor: t.border, ...(t.isDark ? {} : elevation.card) };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} style={({ pressed }) => [base, { opacity: pressed ? 0.9 : 1 }, style]}>
      {children}
    </Pressable>
  );
}

// ---------- Chips ----------
export function Chip({ label, selected, onPress, icon }: { label: string; selected?: boolean; onPress?: () => void; icon?: IconName }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityState={{ selected: !!selected }} onPress={onPress}
      style={{ minHeight: 40, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, justifyContent: 'center',
        backgroundColor: selected ? t.primary : t.surface, borderColor: selected ? t.primary : t.border }}
    >
      {icon ? <Ionicons name={icon} size={16} color={selected ? t.onPrimary : t.textSecondary} /> : null}
      <Text variant="label" style={{ color: selected ? t.onPrimary : t.textPrimary }}>{label}</Text>
    </Pressable>
  );
}

/** Status chip: colour is always paired with an icon and a text label. */
export function StatusChip({ status }: { status: string }) {
  const t = useTheme();
  const s = bookingStatusStyle[status] ?? { tone: 'info' as const, label: status, icon: 'ellipse-outline' };
  const fg = s.tone === 'primary' ? t.primary : t[s.tone];
  const bg = s.tone === 'warning' ? t.warningSoft : s.tone === 'danger' ? t.dangerSoft : s.tone === 'success' ? t.successSoft : s.tone === 'info' ? t.infoSoft : t.primarySoft;
  return (
    <View accessible accessibilityLabel={`Status: ${s.label}`} style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: bg, borderRadius: radius.pill, paddingHorizontal: spacing.sm, paddingVertical: 4 }}>
      <Ionicons name={s.icon as IconName} size={14} color={fg} />
      <Text variant="caption" style={{ color: fg, fontWeight: '600' }}>{s.label}</Text>
    </View>
  );
}

export function Pill({ label, tone = 'info', icon }: { label: string; tone?: 'info' | 'success' | 'warning' | 'danger'; icon?: IconName }) {
  const t = useTheme();
  const fg = t[tone];
  const bg = tone === 'warning' ? t.warningSoft : tone === 'danger' ? t.dangerSoft : tone === 'success' ? t.successSoft : t.infoSoft;
  return (
    <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: bg, borderRadius: radius.pill, paddingHorizontal: spacing.sm, paddingVertical: 3 }}>
      {icon ? <Ionicons name={icon} size={13} color={fg} /> : null}
      <Text variant="caption" style={{ color: fg, fontWeight: '600' }}>{label}</Text>
    </View>
  );
}

// ---------- Avatar ----------
export function Avatar({ name, uri, dim = size.avatarMd }: { name: string; uri?: string | null; dim?: number }) {
  const t = useTheme();
  if (uri) return <Image source={{ uri }} accessibilityLabel={name} style={{ width: dim, height: dim, borderRadius: dim / 2, backgroundColor: t.border }} />;
  return (
    <View accessibilityLabel={name} style={{ width: dim, height: dim, borderRadius: dim / 2, backgroundColor: t.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
      <Text variant={dim > 70 ? 'title' : 'bodyStrong'} color="primary">{initials(name)}</Text>
    </View>
  );
}

// ---------- Rating ----------
export function Stars({ value, count, dim = 14 }: { value: number; count?: number; dim?: number }) {
  const t = useTheme();
  const v = Number(value) || 0;
  return (
    <View accessible accessibilityLabel={count === 0 ? 'No reviews yet' : `Rated ${v.toFixed(1)} out of 5${count !== undefined ? ` from ${count} reviews` : ''}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Ionicons name={count === 0 ? 'star-outline' : 'star'} size={dim} color={t.warning} />
      <Text variant="label">{count === 0 ? 'New' : v.toFixed(1)}</Text>
      {count !== undefined && count > 0 ? <Text variant="caption" color="secondary">({count})</Text> : null}
    </View>
  );
}

export function StarInput({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  const t = useTheme();
  return (
    <View accessibilityRole="adjustable" accessibilityLabel={`${label}: ${value} of 5`} style={{ flexDirection: 'row', gap: spacing.xs }}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Pressable key={n} accessibilityRole="button" accessibilityLabel={`${n} star${n > 1 ? 's' : ''}`} onPress={() => { Haptics.selectionAsync().catch(() => {}); onChange(n); }} hitSlop={4} style={{ width: size.touchMin - 6, height: size.touchMin - 6, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={n <= value ? 'star' : 'star-outline'} size={30} color={n <= value ? t.warning : t.textDisabled} />
        </Pressable>
      ))}
    </View>
  );
}

// ---------- States ----------
export function Loading({ label = 'Loading' }: { label?: string }) {
  const t = useTheme();
  return (
    <View accessibilityLabel={label} accessibilityLiveRegion="polite" style={{ paddingVertical: spacing.xxl, alignItems: 'center' }}>
      <ActivityIndicator color={t.primary} size="large" />
    </View>
  );
}

export function Skeleton({ h = 88, style }: { h?: number; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return <View style={[{ height: h, borderRadius: radius.lg, backgroundColor: t.border, marginBottom: spacing.md, opacity: 0.6 }, style]} />;
}

export function SkeletonList({ n = 4, h }: { n?: number; h?: number }) {
  return <View accessibilityLabel="Loading" accessibilityLiveRegion="polite">{Array.from({ length: n }).map((_, i) => <Skeleton key={i} h={h} />)}</View>;
}

export function EmptyState({ icon = 'file-tray-outline', title, message, action }: { icon?: IconName; title: string; message?: string; action?: { title: string; onPress: () => void } }) {
  const t = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingVertical: spacing.xxl, paddingHorizontal: spacing.lg, gap: spacing.sm }}>
      <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: t.primarySoft, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.sm }}>
        <Ionicons name={icon} size={32} color={t.primary} />
      </View>
      <Text variant="heading" style={{ textAlign: 'center' }}>{title}</Text>
      {message ? <Text color="secondary" style={{ textAlign: 'center' }}>{message}</Text> : null}
      {action ? <Button title={action.title} onPress={action.onPress} variant="secondary" style={{ marginTop: spacing.md, alignSelf: 'stretch' }} /> : null}
    </View>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const msg = (error as any)?.message ?? 'Something went wrong.';
  const network = (error as any)?.status === 0;
  return (
    <EmptyState icon={network ? 'cloud-offline-outline' : 'alert-circle-outline'} title={network ? "You're offline" : 'Could not load'} message={msg}
      action={onRetry ? { title: 'Try again', onPress: onRetry } : undefined} />
  );
}

export function SectionTitle({ children, action }: { children: string; action?: { label: string; onPress: () => void } }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.lg, marginBottom: spacing.md }}>
      <Text variant="heading" accessibilityRole="header" style={{ flexShrink: 1 }}>{children}</Text>
      {action ? <Pressable accessibilityRole="button" onPress={action.onPress} hitSlop={8} style={{ minHeight: 40, justifyContent: 'center' }}><Text variant="label" color="primary">{action.label}</Text></Pressable> : null}
    </View>
  );
}

export function Row({ icon, label, value, onPress, danger, right }: { icon?: IconName; label: string; value?: string; onPress?: () => void; danger?: boolean; right?: React.ReactNode }) {
  const t = useTheme();
  const content = (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: size.touchMin + 4, gap: spacing.md }}>
      {icon ? <Ionicons name={icon} size={size.iconMd} color={danger ? t.danger : t.textSecondary} /> : null}
      <View style={{ flex: 1 }}>
        <Text style={danger ? { color: t.danger } : undefined}>{label}</Text>
        {value ? <Text variant="caption" color="secondary">{value}</Text> : null}
      </View>
      {right ?? (onPress ? <Ionicons name="chevron-forward" size={20} color={t.textDisabled} /> : null)}
    </View>
  );
  if (!onPress) return content;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>{content}</Pressable>;
}

export const Divider = () => {
  const t = useTheme();
  return <View style={{ height: 1, backgroundColor: t.border }} />;
};

// ---------- Banners ----------
export function Banner({ tone, icon, title, message, action }: { tone: 'warning' | 'danger' | 'info' | 'success'; icon?: IconName; title?: string; message: string; action?: { label: string; onPress: () => void } }) {
  const t = useTheme();
  const fg = t[tone];
  const bg = tone === 'warning' ? t.warningSoft : tone === 'danger' ? t.dangerSoft : tone === 'success' ? t.successSoft : t.infoSoft;
  return (
    <View accessibilityRole="alert" style={{ flexDirection: 'row', gap: spacing.md, backgroundColor: bg, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.md }}>
      <Ionicons name={icon ?? (tone === 'danger' ? 'warning' : 'information-circle')} size={size.iconMd} color={fg} />
      <View style={{ flex: 1, gap: 2 }}>
        {title ? <Text variant="bodyStrong" style={{ color: fg }}>{title}</Text> : null}
        <Text variant="caption" style={{ color: t.textPrimary }}>{message}</Text>
        {action ? <Pressable accessibilityRole="button" onPress={action.onPress} style={{ minHeight: 36, justifyContent: 'center' }}><Text variant="label" style={{ color: fg }}>{action.label}</Text></Pressable> : null}
      </View>
    </View>
  );
}

// ---------- Dialog / sheet ----------
export function ConfirmDialog({
  visible, title, message, confirmLabel, cancelLabel = 'Cancel', destructive, onConfirm, onCancel, children,
}: { visible: boolean; title: string; message?: string; confirmLabel: string; cancelLabel?: string; destructive?: boolean; onConfirm: () => void | Promise<unknown>; onCancel: () => void; children?: React.ReactNode }) {
  const t = useTheme();
  return (
    // onRequestClose handles the Android Back button before any underlying navigation.
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: t.overlay, justifyContent: 'center', padding: spacing.xl }}>
        <View accessibilityViewIsModal style={{ backgroundColor: t.surface, borderRadius: radius.xl, padding: spacing.xl, gap: spacing.md }}>
          <Text variant="title" accessibilityRole="header">{title}</Text>
          {message ? <Text color="secondary">{message}</Text> : null}
          {children}
          <View style={{ gap: spacing.sm, marginTop: spacing.sm }}>
            <Button title={confirmLabel} onPress={onConfirm} variant={destructive ? 'destructive' : 'primary'} />
            <Button title={cancelLabel} onPress={onCancel} variant="tertiary" />
          </View>
        </View>
      </View>
    </Modal>
  );
}

export function BottomSheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title?: string; children: React.ReactNode }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable accessibilityLabel="Close" onPress={onClose} style={{ flex: 1, backgroundColor: t.overlay }} />
      <View accessibilityViewIsModal style={{ backgroundColor: t.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, maxHeight: '85%', paddingBottom: Math.max(insets.bottom, spacing.lg) }}>
        <View style={{ alignItems: 'center', paddingTop: spacing.sm }}><View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: t.border }} /></View>
        {title ? <Text variant="heading" accessibilityRole="header" style={{ padding: spacing.lg, paddingBottom: spacing.sm }}>{title}</Text> : null}
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: spacing.lg, paddingTop: spacing.sm }}>{children}</ScrollView>
      </View>
    </Modal>
  );
}

export const IconButton = ({ icon, onPress, label, badge }: { icon: IconName; onPress: () => void; label: string; badge?: number }) => {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={badge ? `${label}, ${badge} unread` : label} onPress={onPress} hitSlop={6} style={{ width: size.touchMin, height: size.touchMin, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={icon} size={size.iconMd} color={t.textPrimary} />
      {badge ? (
        <View style={{ position: 'absolute', top: 6, right: 4, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: t.danger, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}>
          <Text variant="caption" style={{ color: '#fff', fontSize: 11, lineHeight: 14, fontWeight: '700' }}>{badge > 99 ? '99+' : badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
};

export type { IconName };
