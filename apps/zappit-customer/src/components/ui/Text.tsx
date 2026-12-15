import React from 'react';
import { Text as RNText, TextProps, StyleSheet } from 'react-native';
import { fontForWeight } from '../../theme/typography';

// Drop-in for react-native's Text that renders Outfit at the requested weight.
// Custom fonts ship one file per weight, so fontWeight alone would fall back to a
// synthetic bold of the regular file (or to the system font).
export const Text = React.forwardRef<RNText, TextProps>(function Text({ style, ...rest }, ref) {
  const flat = StyleSheet.flatten(style) || {};
  const family = flat.fontFamily && flat.fontFamily !== 'System' ? flat.fontFamily : fontForWeight(flat.fontWeight);
  return <RNText ref={ref} {...rest} style={[style, { fontFamily: family, fontWeight: 'normal' }]} />;
});

export default Text;
