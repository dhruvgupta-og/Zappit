import React from 'react';
import { TextInput as RNTextInput, TextInputProps, StyleSheet } from 'react-native';
import { fontForWeight } from '../../theme/typography';
import { colors } from '../../theme/colors';

// react-native's TextInput with Outfit and the app's placeholder colour
export const TextInput = React.forwardRef<RNTextInput, TextInputProps>(function TextInput({ style, ...rest }, ref) {
  const flat = StyleSheet.flatten(style) || {};
  return (
    <RNTextInput
      ref={ref}
      placeholderTextColor={colors.textSubtle}
      {...rest}
      style={[style, { fontFamily: fontForWeight(flat.fontWeight), fontWeight: 'normal' }]}
    />
  );
});

export default TextInput;
