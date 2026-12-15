import React, { useEffect, useState } from 'react';
import { View, Image, ActivityIndicator, StyleSheet } from 'react-native';
import { useFonts, Outfit_400Regular, Outfit_500Medium, Outfit_600SemiBold, Outfit_700Bold, Outfit_800ExtraBold } from '@expo-google-fonts/outfit';
import { Text } from './src/components/ui/Text';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import AppNavigator from './src/navigation/AppNavigator';
import { Toast } from './src/components/Toast';
import { setupAutoUpdates } from './src/utils/updateManager';
import { colors } from './src/theme/colors';

export default function App() {
  const [updateState, setUpdateState] = useState<{ isUpdating: boolean; text?: string }>({
    isUpdating: false,
  });
  // If a font fails to load, Text falls back to the system font, so never block on an error
  const [fontsLoaded, fontError] = useFonts({
    Outfit_400Regular, Outfit_500Medium, Outfit_600SemiBold, Outfit_700Bold, Outfit_800ExtraBold,
  });

  useEffect(() => {
    const cleanup = setupAutoUpdates((isUpdating, text) => {
      setUpdateState({ isUpdating, text });
    });
    return cleanup;
  }, []);

  if (updateState.isUpdating) {
    return (
      <View style={styles.updatingContainer}>
        <Image source={require('./assets/icon.png')} style={styles.updatingIcon} />
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.updatingTitle}>Updating Zappit Partner...</Text>
        <Text style={styles.updatingSubtitle}>
          {updateState.text || 'Applying the latest updates for you. Just a moment!'}
        </Text>
      </View>
    );
  }

  if (!fontsLoaded && !fontError) {
    return <View style={{ flex: 1, backgroundColor: colors.bgColor }} />;
  }

  return (
    <SafeAreaProvider>
      <AppNavigator />
      <Toast />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  updatingContainer: {
    flex: 1,
    backgroundColor: colors.bgColor,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  updatingIcon: {
    width: 84,
    height: 84,
    borderRadius: 22,
    marginBottom: 24,
  },
  updatingTitle: {
    color: colors.textMain,
    fontSize: 18,
    fontWeight: '700',
    marginTop: 18,
    textAlign: 'center',
  },
  updatingSubtitle: {
    color: colors.textMuted,
    fontSize: 14,
    marginTop: 8,
    textAlign: 'center',
    maxWidth: 280,
    lineHeight: 20,
  },
});

