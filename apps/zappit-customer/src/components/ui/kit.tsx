import React from 'react';
import { View, TouchableOpacity, StyleSheet, ViewStyle, StyleProp, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './Text';
import { colors, statusStyle } from '../../theme/colors';

// Small building blocks shared by the redesigned screens.

export function StatusPill({ status, label }: { status: string; label?: string }) {
  const s = statusStyle[status] || { label: status, fg: colors.textMuted, bg: colors.raised };
  return (
    <View style={[kit.pill, { backgroundColor: s.bg }]}>
      <Text style={[kit.pillText, { color: s.fg }]}>{label || s.label}</Text>
    </View>
  );
}

export function Pill({ text, fg, bg, style }: { text: string; fg: string; bg: string; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[kit.pill, { backgroundColor: bg }, style]}>
      <Text style={[kit.pillText, { color: fg }]}>{text}</Text>
    </View>
  );
}

/** Indian veg (green dot) / non-veg (red triangle) mark */
export function VegMark({ veg, size = 14 }: { veg: boolean; size?: number }) {
  const c = veg ? colors.vegGreen : colors.nonVegRed;
  return (
    <View style={[kit.vegBox, { width: size, height: size, borderColor: c }]}>
      {veg ? (
        <View style={{ width: size * 0.43, height: size * 0.43, borderRadius: size, backgroundColor: c }} />
      ) : (
        <View style={{
          width: 0, height: 0, borderLeftWidth: size * 0.28, borderRightWidth: size * 0.28, borderBottomWidth: size * 0.45,
          borderLeftColor: 'transparent', borderRightColor: 'transparent', borderBottomColor: c,
        }} />
      )}
    </View>
  );
}

/** Green rating badge, or "New" until a store has real ratings */
export function RatingBadge({ rating, count }: { rating?: number | null; count?: number | null }) {
  if (!rating || !count) {
    return <Pill text="New" fg={colors.textMain} bg={colors.raised} />;
  }
  return (
    <View style={kit.rating}>
      <Text style={kit.ratingText}>{rating.toFixed(1)}</Text>
      <Ionicons name="star" size={11} color="#fff" />
    </View>
  );
}

export function IconButton({ icon, onPress, label, style, color = colors.textMain }: {
  icon: keyof typeof Ionicons.glyphMap; onPress?: () => void; label: string; style?: StyleProp<ViewStyle>; color?: string;
}) {
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={[kit.iconBtn, style]} activeOpacity={0.8}>
      <Ionicons name={icon} size={20} color={color} />
    </TouchableOpacity>
  );
}

export function PrimaryButton({ title, onPress, disabled, loading, style, variant = 'primary', icon }: {
  title: string; onPress?: () => void; disabled?: boolean; loading?: boolean; style?: StyleProp<ViewStyle>;
  variant?: 'primary' | 'secondary' | 'danger' | 'success'; icon?: keyof typeof Ionicons.glyphMap;
}) {
  const v = {
    primary: { bg: colors.primary, fg: colors.onPrimary, border: colors.primary },
    secondary: { bg: colors.raised, fg: colors.textMain, border: colors.borderStrong },
    danger: { bg: colors.errorGlow, fg: colors.errorText, border: 'rgba(248,113,113,0.4)' },
    success: { bg: colors.addGreen, fg: '#fff', border: colors.addGreen },
  }[variant];
  return (
    <TouchableOpacity
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || loading}
      activeOpacity={0.85}
      style={[kit.btn, { backgroundColor: v.bg, borderColor: v.border, opacity: disabled ? 0.5 : 1 }, style]}
    >
      {loading ? <ActivityIndicator color={v.fg} /> : (
        <>
          {icon && <Ionicons name={icon} size={18} color={v.fg} />}
          <Text style={[kit.btnText, { color: v.fg }]}>{title}</Text>
        </>
      )}
    </TouchableOpacity>
  );
}

export function SectionTitle({ children, action, onAction }: { children: string; action?: string; onAction?: () => void }) {
  return (
    <View style={kit.sectionRow}>
      <Text style={kit.sectionTitle}>{children}</Text>
      {action && (
        <TouchableOpacity onPress={onAction} hitSlop={10}>
          <Text style={kit.sectionAction}>{action}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

export function EmptyState({ icon, title, text, action, onAction }: {
  icon: keyof typeof Ionicons.glyphMap; title: string; text?: string; action?: string; onAction?: () => void;
}) {
  return (
    <View style={kit.empty}>
      <View style={kit.emptyIcon}><Ionicons name={icon} size={36} color={colors.primary} /></View>
      <Text style={kit.emptyTitle}>{title}</Text>
      {text ? <Text style={kit.emptyText}>{text}</Text> : null}
      {action ? <PrimaryButton title={action} onPress={onAction} variant="secondary" style={{ marginTop: 16, paddingHorizontal: 20 }} /> : null}
    </View>
  );
}

export const kit = StyleSheet.create({
  pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, alignSelf: 'flex-start' },
  pillText: { fontSize: 12, fontWeight: '700' },
  vegBox: { borderWidth: 1.5, borderRadius: 3, alignItems: 'center', justifyContent: 'center' },
  rating: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: colors.ratingGreen, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 8 },
  ratingText: { color: '#fff', fontSize: 13, fontWeight: '800' },
  iconBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.cardBg, borderWidth: 1, borderColor: colors.borderColor, alignItems: 'center', justifyContent: 'center' },
  btn: { height: 52, borderRadius: 16, borderWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16 },
  btnText: { fontSize: 16, fontWeight: '800' },
  sectionRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 12 },
  sectionTitle: { fontSize: 18, fontWeight: '800', color: colors.textMain, letterSpacing: -0.2 },
  sectionAction: { fontSize: 14, fontWeight: '700', color: colors.primary },
  empty: { alignItems: 'center', paddingVertical: 40, paddingHorizontal: 28 },
  emptyIcon: { width: 80, height: 80, borderRadius: 40, backgroundColor: colors.cardBg, alignItems: 'center', justifyContent: 'center', marginBottom: 14 },
  emptyTitle: { fontSize: 19, fontWeight: '800', color: colors.textMain, textAlign: 'center' },
  emptyText: { fontSize: 14, color: colors.textMuted, textAlign: 'center', lineHeight: 20, marginTop: 6 },
});
