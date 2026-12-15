import { TextStyle } from 'react-native';

// Outfit is loaded in App.tsx. Each weight is its own font file, so styles name the
// family; the app's <Text> (src/components/ui/Text) maps fontWeight to it as well.
export const fonts = {
  regular: 'Outfit_400Regular',
  medium: 'Outfit_500Medium',
  semibold: 'Outfit_600SemiBold',
  bold: 'Outfit_700Bold',
  extrabold: 'Outfit_800ExtraBold',
};

export const fontForWeight = (w?: TextStyle['fontWeight']): string => {
  switch (String(w ?? '400')) {
    case '500': return fonts.medium;
    case '600': return fonts.semibold;
    case '700':
    case 'bold': return fonts.bold;
    case '800':
    case '900': return fonts.extrabold;
    default: return fonts.regular;
  }
};

const fontFamily = fonts.regular;

export const typography: Record<string, TextStyle> = {
  display: { fontSize: 32, fontWeight: '800', letterSpacing: -0.8, lineHeight: 36 },
  h1: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },
  h2: { fontSize: 22, fontWeight: '800', letterSpacing: -0.4 },
  h3: { fontSize: 18, fontWeight: '800', letterSpacing: -0.2 },
  h4: { fontSize: 16, fontWeight: '700' },
  body: { fontSize: 15, fontWeight: '400', lineHeight: 22, fontFamily },
  bodySmall: { fontSize: 13, fontWeight: '400', lineHeight: 18, fontFamily },
  caption: { fontSize: 12, fontWeight: '600' },
  label: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.8 },
  button: { fontSize: 16, fontWeight: '800' },
  buttonSmall: { fontSize: 14, fontWeight: '700' },
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 };
export const radius = { sm: 8, md: 12, lg: 16, xl: 20, full: 9999 };
